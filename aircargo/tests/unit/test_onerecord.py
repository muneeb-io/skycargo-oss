"""Unit tests — ONE Record JSON-LD v2 (IATA-Cargo/ONE-Record ontology).

Covers: mandatory @context/@id/@type, HTTPS IRIs, StatusUpdateEvent mapping
(official XFSU guidance), three document forms, strict inbound validation
(IRI/duplicate/prototype-pollution/depth limits).
"""
import pytest

from app.services.onerecord import (OneRecordError, serialize, valid_iri,
                                    validate_document, waybill_objects)

BASE = "https://acms.test"


def build_graph():
    return waybill_objects(
        awb={"awb_no": "176-12345675", "origin": "DXB", "destination": "LHE",
             "gross_weight": 250.0, "carrier_code": "EK", "charges_code": "C",
             "wt_val": "PP"},
        lines=[{"pieces": 2, "gross_weight": 250.0, "description": "SPARE PARTS",
                "hs_code": "8803"}],
        events=[{"status": "RCS", "station": "DXB",
                 "created_at": "2026-11-03T10:00:00+00:00", "actor": "ops.dxb", "seq": 1}],
        base_url=BASE)


def test_context_is_official_namespace():
    doc = serialize(build_graph(), "flattened")
    assert doc["@context"] == "https://onerecord.iata.org/ns/cargo"


def test_waybill_id_is_https_iri_and_typed():
    g = build_graph()
    wb = g[0]
    assert wb["@type"] == "Waybill"
    assert wb["@id"].startswith("https://acms.test/onr/Waybill/")


def test_status_update_event_mapping():
    g = build_graph()
    ev = next(o for o in g if o["@type"] == "StatusUpdateEvent")
    assert ev["eventCode"] == "RCS"
    assert ev["eventLocation"]["code"] == "DXB"
    assert ev["recordingActor"]["displayName"] == "ops.dxb"


def test_three_document_forms():
    g = build_graph()
    compacted = serialize(g, "compacted")
    flattened = serialize(g, "flattened")
    expanded = serialize(g, "expanded")
    assert flattened["@graph"] and len(flattened["@graph"]) == len(g)
    assert expanded["@type"] == "https://onerecord.iata.org/ns/cargo#Waybill"
    assert any(k.endswith("#waybillNumber") for k in expanded)
    assert compacted["@id"] == g[0]["@id"]


def test_valid_iri_https_only():
    assert valid_iri("https://acms.test/onr/Waybill/x")
    assert not valid_iri("http://acms.test/x")          # https only
    assert not valid_iri("javascript:alert(1)")
    assert not valid_iri("https://acms.test/has space")


# ---------------- inbound validation ----------------

def _doc(**over):
    d = {"@context": "https://onerecord.iata.org/ns/cargo",
         "@id": "https://partner.example/Waybill/1", "@type": "Waybill",
         "waybillNumber": "176-12345675"}
    d.update(over)
    return d


def test_valid_document_passes():
    assert validate_document(_doc())


def test_missing_or_bad_iri_rejected():
    with pytest.raises(OneRecordError):
        validate_document(_doc(**{"@id": "not an IRI"}))


def test_duplicate_id_rejected():
    dup = {"@graph": [_doc(), _doc()]}
    with pytest.raises(OneRecordError):
        validate_document(dup)


def test_unknown_type_rejected():
    with pytest.raises(OneRecordError):
        validate_document(_doc(**{"@type": "NotARealClass"}))


def test_prototype_pollution_rejected():
    with pytest.raises(OneRecordError):
        validate_document(_doc(**{"__proto__": {"admin": True}}))
    with pytest.raises(OneRecordError):
        validate_document(_doc(**{"constructor": {"prototype": {}}}))


def test_depth_limit():
    deep = cur = {}
    for _ in range(30):
        cur["child"] = {}
        cur = cur["child"]
    with pytest.raises(OneRecordError):
        validate_document(_doc(**{"payload": deep}))


def test_illegal_property_names_rejected():
    with pytest.raises(OneRecordError):
        validate_document(_doc(**{"bad prop!": 1}))
