"""Unit tests — ONE Record <-> Cargo-XML bidirectional mapping (spec point 7).

Locks the round-trip contract from the official IATA mapping guidance:
XFWB -> ONE Record -> XFWB must be semantically lossless, and any unmapped
element must raise (no silent data loss).
"""
import pytest

from app.edi import mapping, xmlmsg
from app.edi.mapping import MappingError


def unwrap(parsed):
    """parse() returns {masterWaybill: {...}}} — take the inner dict."""
    return parsed["payload"]["masterWaybill"]

PAYLOAD = {
    "prefix": "074", "serial": "12345675", "origin": "LHE", "destination": "DXB",
    "shipper_name": "GLOBAL TRADING", "shipper_city": "DUBAI", "shipper_country": "AE",
    "consignee_name": "AL MADINA", "consignee_city": "LAHORE", "consignee_country": "PK",
    "agent_name": "SKY FREIGHT", "agent_city": "DUBAI",
    "currency": "USD",
    "lines": [{"description": "SPARE PARTS", "pieces": 4, "gross_weight": 250.0,
               "weight_code": "K"}],
    "pieces": 4, "weight_kg": 250.0,
}


def test_xfwb_to_onr_graph_shape():
    xml = xmlmsg.build("XFWB", "4.00", PAYLOAD)
    parsed = xmlmsg.parse(xml)["payload"]
    graph = mapping.xfwb_to_onr(parsed)
    types = [o["@type"] for o in graph]
    assert "Waybill" in types and "Shipment" in types and "Piece" in types
    wb = graph[0]
    assert wb["@type"] == "Waybill"
    assert wb["departureLocation"]["code"] == "LHE"
    assert wb["arrivalLocation"]["code"] == "DXB"
    # parties per official role mapping
    roles = {o["partyRole"]: o for o in graph if o["@type"] == "Company"}
    assert roles["SHP"]["companyName"] == "GLOBAL TRADING"
    assert roles["CNE"]["companyName"] == "AL MADINA"
    assert roles["AGT"]["companyName"] == "SKY FREIGHT"


def test_goods_description_shipment_level_aggregation():
    # official rule: multiple NC/NG groupings aggregate into Shipment#goodsDescription
    p = dict(PAYLOAD)
    p["lines"] = [{"description": "ELECTRICALS", "pieces": 2, "gross_weight": 80.0, "weight_code": "K"},
                  {"description": "NOT RESTRICTED", "pieces": 2, "gross_weight": 40.0, "weight_code": "K"}]
    xml = xmlmsg.build("XFWB", "4.00", p)
    graph = mapping.xfwb_to_onr(xmlmsg.parse(xml)["payload"])
    shipment = next(o for o in graph if o["@type"] == "Shipment")
    assert "ELECTRICALS" in shipment["goodsDescription"]
    assert "NOT RESTRICTED" in shipment["goodsDescription"]


def test_round_trip_semantic_equality():
    xml = xmlmsg.build("XFWB", "4.00", PAYLOAD)
    graph = mapping.xfwb_to_onr(unwrap(xmlmsg.parse(xml)))
    wb = next(o for o in graph if o["@type"] == "Waybill")
    payload_back = mapping.onr_to_xfwb(wb, graph)
    # round-trip: canonical XFWB payload -> ONR -> back, must be lossless
    assert mapping.round_trip_equal(PAYLOAD, payload_back), (PAYLOAD, payload_back)


def test_reverse_direction_piece_aggregation():
    # when Shipment#goodsDescription is absent, Piece#goodsDescription aggregates
    xml = xmlmsg.build("XFWB", "4.00", PAYLOAD)
    graph = mapping.xfwb_to_onr(xmlmsg.parse(xml)["payload"])
    shipment = next(o for o in graph if o["@type"] == "Shipment")
    shipment.pop("goodsDescription")  # force the piece-level fallback
    wb = next(o for o in graph if o["@type"] == "Waybill")
    back = mapping.onr_to_xfwb(wb, graph)
    assert back["lines"][0]["description"] == "SPARE PARTS"


def test_unmapped_xfwb_element_raises():
    bad = dict(unwrap(xmlmsg.parse(xmlmsg.build("XFWB", "4.00", PAYLOAD))))
    bad["mysteryElement"] = "X"
    with pytest.raises(MappingError, match="mysteryElement"):
        mapping.xfwb_to_onr(bad)


def test_unmapped_waybill_property_raises():
    wb = {"@id": "https://x/Waybill/1", "@type": "Waybill",
          "waybillNumber": "074-12345675", "totallyUnknownProp": 1}
    with pytest.raises(MappingError):
        mapping.onr_to_xfwb(wb, [wb])


def test_piece_level_descriptions_flow_back():
    p = dict(PAYLOAD)
    p["lines"] = [{"description": "CLOTHING", "pieces": 3, "gross_weight": 60.0, "weight_code": "K"},
                  {"description": "BOOKS", "pieces": 1, "gross_weight": 12.0, "weight_code": "K"}]
    # totals must stay consistent with the overridden lines (they are derived,
    # never stored, per the official mapping — 3+1 pieces / 60+12 kg)
    p["pieces"] = 4
    p["weight_kg"] = 72.0
    xml = xmlmsg.build("XFWB", "4.00", p)
    graph = mapping.xfwb_to_onr(unwrap(xmlmsg.parse(xml)))
    wb = next(o for o in graph if o["@type"] == "Waybill")
    back = mapping.onr_to_xfwb(wb, graph)
    assert mapping.round_trip_equal(p, back)
