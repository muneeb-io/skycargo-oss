"""Unit tests — Cargo-XML engine (user spec point 5).

Covers: all 7 generators with version gating, XSD validation (positive and
negative), XXE/DOCTYPE rejection, XML bomb defenses (size + node limits),
namespace handling and payload parsing.
"""
import pytest

from app.edi import xmlmsg
from app.edi.xmlmsg import XMLError

XFWB_PAYLOAD = {
    "prefix": 74, "serial": 12345675, "origin": "LHE", "destination": "DXB",
    "shipper_name": "GLOBAL TRADING", "shipper_city": "DUBAI", "shipper_country": "AE",
    "consignee_name": "AL MADINA", "consignee_city": "LAHORE", "consignee_country": "PK",
    "handling_information": "KEEP COOL", "currency": "USD",
    "lines": [{"description": "SPARE PARTS", "pieces": 4, "gross_weight": 250.0,
               "weight_code": "K"}],
    "pieces": 4, "weight_kg": 250.0,
}


def test_all_seven_types_generate_and_validate():
    payloads = {
        "XFWB": ("4.00", XFWB_PAYLOAD),
        "XFZB": ("4.00", {"prefix": 74, "serial": 12345675,
                          "events": [{"status": "RCS", "station": "DXB",
                                      "timestamp": "2026-11-04T06:20:00+00:00",
                                      "flight": "EK611"}]}),
        "XFFM": ("3.00", {"airline_code": "EK", "flight_number": "611",
                          "departure_date": "2026-11-04", "origin": "DXB",
                          "destination": "LHE", "aircraft_type": "77F",
                          "consignments": [{"prefix": 74, "serial": 12345675,
                                            "pieces": 4, "weight_kg": 250.0,
                                            "uld_tag": "AKE12345EK"}]}),
        "XFHL": ("3.00", {"prefix": 74, "serial": 12345675,
                          "houses": [{"hawb": "HAWB900111", "pieces": 1, "weight_kg": 25.0}]}),
        "XFNM": ("1.00", {"notice_type": "DIS", "prefix": 74, "serial": 12345675,
                          "reason_code": "5", "free_text": "PIECES SHORT"}),
        "XCSN": ("2.00", {"prefix": 74, "serial": 12345675, "status": "CLEARED",
                          "customs_office": "DXB"}),
        "XSDG": ("6.00", {"prefix": 74, "serial": 12345675, "un_number": "UN3480",
                          "proper_shipping_name": "LITHIUM ION BATTERIES",
                          "hazard_class": "9", "packing_group": "II", "quantity": 4,
                          "packing_instruction": "PI965"}),
    }
    for mtype, (ver, payload) in payloads.items():
        xml = xmlmsg.build(mtype, ver, payload, message_id=f"ID-{mtype}")
        assert xml.startswith("<?xml"), mtype
        assert f"<{mtype}>" in xml, mtype
        xmlmsg.validate_xsd(xml)  # must not raise
        parsed = xmlmsg.parse(xml)
        assert parsed["type"] == mtype
        assert parsed["header"]["version"] == ver


def test_version_gate():
    with pytest.raises(XMLError):
        xmlmsg.build("XFWB", "2.00", XFWB_PAYLOAD)
    with pytest.raises(XMLError):
        xmlmsg.build("XFWB", "9.99", XFWB_PAYLOAD)
    with pytest.raises(XMLError):
        xmlmsg.build("XFZB", "2.00", {"events": []})  # XFZB supports 3.00/4.00 only
    assert xmlmsg.SUPPORTED["XFWB"] == ("3.00", "4.00", "5.00")
    assert xmlmsg.SUPPORTED["XFZB"] == ("3.00", "4.00")
    assert xmlmsg.SUPPORTED["XSDG"] == ("6.00",)


def test_xxe_doctype_rejected():
    evil = ('<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM '
            '"file:///etc/passwd">>]><Cargo xmlns="http://www.iata.org/IATA/Cargo">'
            "<messageHeader><messageId>x</messageId><messageTimestamp>t</messageTimestamp>"
            "<version>4.00</version></messageHeader><XFWB><masterWaybill>&xxe;</masterWaybill>"
            "</XFWB></Cargo>")
    with pytest.raises(XMLError, match="DOCTYPE"):
        xmlmsg.parse(evil)


def test_xml_bomb_node_limit_rejected():
    # well-formed but absurdly nested/many nodes -> rejected by node count
    body = ('<?xml version="1.0"?><Cargo xmlns="http://www.iata.org/IATA/Cargo">'
            "<messageHeader><messageId>x</messageId><messageTimestamp>t</messageTimestamp>"
            "<version>4.00</version></messageHeader><XFWB><masterWaybill>")
    body += "<junk>x</junk>" * 20001
    body += "</masterWaybill></XFWB></Cargo>"
    with pytest.raises(XMLError, match="node limit"):
        xmlmsg.parse(body)


def test_size_limit_rejected():
    with pytest.raises(XMLError, match="size"):
        xmlmsg.parse("<Cargo>" + "A" * (xmlmsg.MAX_BYTES + 10) + "</Cargo>")


def test_xsd_rejects_structural_violations():
    bad = ('<?xml version="1.0"?><Cargo xmlns="http://www.iata.org/IATA/Cargo">'
           "<messageHeader><messageId>x</messageId><messageTimestamp>t</messageTimestamp>"
           "<version>4.00</version></messageHeader><XFWB><masterWaybill>"
           "<airportOfDeparture>LHE</airportOfDeparture>"  # waybillNumber missing
           "</masterWaybill></XFWB></Cargo>")
    with pytest.raises(XMLError, match="XSD validation failed"):
        xmlmsg.parse(bad)


def test_xsd_rejects_bad_awb_pattern():
    bad_payload = dict(XFWB_PAYLOAD)
    bad_payload["prefix"] = "XYZ"  # must be 3 digits
    with pytest.raises(XMLError):
        xmlmsg.build("XFWB", "4.00", bad_payload)  # builder rejects non-numeric prefix


def test_escaping_is_automatic():
    payload = dict(XFWB_PAYLOAD)
    payload["shipper_name"] = '<script>&"quotes"'
    xml = xmlmsg.build("XFWB", "4.00", payload)
    assert "<script>" not in xml.replace("&lt;script&gt;", "")  # escaped, not raw
    assert "&lt;script&gt;" in xml


def test_xfzb_300_supported():
    """Clean Prompt spec: XFZB must support BOTH 3.00 and 4.00."""
    payload = {"prefix": "074", "serial": "12345675",
               "events": [{"status": "RCS", "station": "LHE",
                           "timestamp": "2026-11-04T06:20:00+00:00"}]}
    for v in ("3.00", "4.00"):
        xml = xmlmsg.build("XFZB", v, payload)
        assert xmlmsg.parse(xml)["type"] == "XFZB"
        assert xmlmsg.parse(xml)["header"]["version"] == v
    with pytest.raises(XMLError, match="not supported"):
        xmlmsg.build("XFZB", "2.00", payload)
