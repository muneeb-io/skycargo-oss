"""Cargo-XML messaging engine (user spec point 5).

Generates the 7 core Cargo-XML messages — XFWB, XFZB, XFFM, XFHL, XFNM, XCSN,
XSDG — with version gating (XFWB 3.00/4.00/5.00, XFZB 3.00/4.00, XFFM 2.00/3.00,
XFHL 3.00, XFNM 1.00, XCSN 2.00, XSDG 6.00).

Security (pentest point 3.2):
  * outbound  — built with xml.etree (no entity handling, automatic escaping);
  * inbound   — DOCTYPE/ENTITY declarations are rejected outright, parsing is
                done with defusedxml, size and node-count limits defend against
                XML bombs (Billion Laughs), and every document is validated
                against xsd/cargo.xsd (swap-in point for official IATA XSDs).
"""
import datetime as _dt
import re
import xml.etree.ElementTree as ET

import defusedxml.ElementTree as SafeET
from lxml import etree

NS = "http://www.iata.org/IATA/Cargo"
MAX_BYTES = 1_000_000
MAX_NODES = 10_000

SUPPORTED = {
    "XFWB": ("3.00", "4.00", "5.00"),
    "XFZB": ("3.00", "4.00"),
    "XFFM": ("2.00", "3.00"),
    "XFHL": ("3.00",),
    "XFNM": ("1.00",),
    "XCSN": ("2.00",),
    "XSDG": ("6.00",),
}

_XSD_CACHE = None


class XMLError(ValueError):
    pass


# ------------------------------------------------------------------ build

def _el(parent, tag: str, text=None, **attrs):
    e = ET.SubElement(parent, tag, {k: str(v) for k, v in attrs.items()})
    if text is not None:
        e.text = str(text)
    return e


def _header(root, message_id: str, version: str):
    h = _el(root, "messageHeader")
    _el(h, "messageId", message_id)
    _el(h, "messageTimestamp", _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="seconds"))
    _el(h, "version", version)


def _waybill_number(parent, prefix, serial):
    wn = _el(parent, "waybillNumber")
    try:
        _el(wn, "prefix", f"{int(prefix):03d}")
        _el(wn, "serial", f"{int(serial):08d}")
    except (TypeError, ValueError):
        raise XMLError(f"non-numeric waybill number {prefix!r}/{serial!r}")
    return wn


def _party(parent, tag, name, city="", country=""):
    p = _el(parent, tag)
    _el(p, "companyName", name)
    if city:
        _el(p, "cityName", city)
    if country:
        _el(p, "countryCode", country)
    return p


def build(message_type: str, version: str, payload: dict, message_id: str = None) -> str:
    """Builds a Cargo-XML document; raises XMLError on unknown type/version."""
    if message_type not in SUPPORTED:
        raise XMLError(f"unknown Cargo-XML type {message_type}")
    if version not in SUPPORTED[message_type]:
        raise XMLError(f"{message_type} version {version} not supported "
                       f"(supported: {SUPPORTED[message_type]})")
    ET.register_namespace("", NS)
    root = ET.Element(f"{{{NS}}}Cargo")
    _header(root, message_id or f"ACMS-{_dt.datetime.now(_dt.timezone.utc).timestamp():.0f}", version)
    msg = _el(root, message_type)
    builder = globals()["_build_" + message_type.lower()]
    builder(msg, payload)
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            + ET.tostring(root, encoding="unicode"))


def _build_xfwb(msg, p):
    mw = _el(msg, "masterWaybill")
    _waybill_number(mw, p["prefix"], p["serial"])
    _el(mw, "airportOfDeparture", p["origin"])
    _el(mw, "airportOfDestination", p["destination"])
    _party(mw, "consignor", p["shipper_name"], p.get("shipper_city", ""), p.get("shipper_country", ""))
    _party(mw, "consignee", p["consignee_name"], p.get("consignee_city", ""), p.get("consignee_country", ""))
    if p.get("agent_name"):
        _party(mw, "freightForwarder", p["agent_name"], p.get("agent_city", ""), "")
    if p.get("handling_information"):
        _el(mw, "specialHandlingCodes", p["handling_information"])
    for line in p.get("lines", []):
        ni = _el(mw, "natureIdentificationTransportCargo")
        _el(ni, "text", line["description"])
        _el(ni, "pieceCount", line["pieces"])
        w = _el(ni, "grossWeight")
        _el(w, "value", round(float(line["gross_weight"]), 3))
        _el(w, "unit", line.get("weight_code", "K"))
    _el(mw, "totalPieceCount", p.get("pieces", sum(l["pieces"] for l in p.get("lines", []))))
    tw = _el(mw, "totalWeight")
    _el(tw, "value", round(float(p.get("weight_kg", 0)), 3))
    _el(tw, "unit", "KGM")
    if p.get("currency"):
        _el(mw, "currencyCode", p["currency"])


def _build_xfzb(msg, p):
    for ev in p["events"]:
        se = _el(msg, "statusEvent")
        _el(se, "statusCode", ev["status"])
        _waybill_number(se, p["prefix"], p["serial"])
        _el(se, "location", ev["station"])
        _el(se, "eventTime", ev["timestamp"])
        if ev.get("flight"):
            _el(se, "flightNumber", ev["flight"])


def _build_xffm(msg, p):
    fi = _el(msg, "flightInformation")
    _el(fi, "airlineCode", p["airline_code"])
    _el(fi, "flightNumber", p["flight_number"])
    _el(fi, "departureDate", p["departure_date"])
    _el(fi, "origin", p["origin"])
    _el(fi, "destination", p["destination"])
    _el(fi, "aircraftType", p.get("aircraft_type", ""))
    for c in p["consignments"]:
        ac = _el(msg, "awbConsignment")
        _waybill_number(ac, c["prefix"], c["serial"])
        _el(ac, "pieceCount", c["pieces"])
        _el(ac, "weight", round(float(c["weight_kg"]), 3))
        if c.get("uld_tag"):
            _el(ac, "uldReference", c["uld_tag"])


def _build_xfhl(msg, p):
    mwn = _el(msg, "masterWaybillNumber")
    _el(mwn, "prefix", f"{int(p['prefix']):03d}")
    _el(mwn, "serial", f"{int(p['serial']):08d}")
    hs = _el(msg, "houseWaybills")
    for h in p["houses"]:
        hw = _el(hs, "houseWaybill")
        _el(hw, "houseWaybillNumber", h["hawb"])
        _el(hw, "pieceCount", h["pieces"])
        _el(hw, "weight", round(float(h["weight_kg"]), 3))


def _build_xfnm(msg, p):
    n = _el(msg, "notice")
    _el(n, "noticeType", p["notice_type"])
    _waybill_number(n, p["prefix"], p["serial"])
    _el(n, "reasonCode", p.get("reason_code", ""))
    _el(n, "freeText", p.get("free_text", ""))


def _build_xcsn(msg, p):
    c = _el(msg, "customsStatusNotification")
    _waybill_number(c, p["prefix"], p["serial"])
    _el(c, "status", p["status"])
    _el(c, "customsOffice", p["customs_office"])


def _build_xsdg(msg, p):
    d = _el(msg, "dgDeclaration")
    _waybill_number(d, p["prefix"], p["serial"])
    _el(d, "unNumber", p["un_number"])
    _el(d, "properShippingName", p["proper_shipping_name"])
    _el(d, "hazardClass", p["hazard_class"])
    if p.get("packing_group"):
        _el(d, "packingGroup", p["packing_group"])
    _el(d, "quantity", p["quantity"])
    if p.get("packing_instruction"):
        _el(d, "packingInstruction", p["packing_instruction"])


# ----------------------------------------------------------------- parse

def validate_xsd(xml_text: str) -> bool:
    """Validates against xsd/cargo.xsd (lxml). Raises XMLError on failure."""
    global _XSD_CACHE
    import os

    xsd_path = os.path.join(os.path.dirname(__file__), "..", "..", "xsd", "cargo.xsd")
    try:
        if _XSD_CACHE is None:
            schema_doc = etree.parse(xsd_path)
            _XSD_CACHE = etree.XMLSchema(schema_doc)
        _p = etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False)
        doc = etree.fromstring(xml_text.encode(), parser=_p)
        if not _XSD_CACHE.validate(doc):
            errs = "; ".join(str(e) for e in _XSD_CACHE.error_log)
            raise XMLError(f"XSD validation failed: {errs[:300]}")
        return True
    except etree.XMLSyntaxError as e:
        raise XMLError(f"malformed XML: {e}"[:300])


def parse(xml_text: str) -> dict:
    """Security-hardened inbound parse:
    1. size limit; 2. DOCTYPE/ENTITY rejection; 3. defusedxml parse;
    4. node-count limit; 5. XSD validation."""
    if len(xml_text.encode()) > MAX_BYTES:
        raise XMLError("document exceeds size limit")
    head = xml_text[:2048].lower()
    if "<!doctype" in head or "<!entity" in head or "doctype" in head:
        raise XMLError("DOCTYPE/ENTITY declarations are not accepted (XXE defense)")
    try:
        root = SafeET.fromstring(xml_text)
    except ET.ParseError as e:
        raise XMLError(f"malformed XML: {e}")
    if len(list(root.iter())) > MAX_NODES:
        raise XMLError("document exceeds node limit (XML bomb defense)")
    validate_xsd(xml_text)
    if root.tag != f"{{{NS}}}Cargo":
        raise XMLError(f"unexpected root element {root.tag}")
    out = {"header": {}, "type": None, "version": None, "payload": {}}
    for child in root:
        tag = child.tag.split("}")[-1]
        if tag == "messageHeader":
            for c in child:
                out["header"][c.tag.split("}")[-1]] = c.text
        else:
            out["type"] = tag
            out["version"] = out["header"].get("version")
            out["payload"] = _strip(child)
    return out


def _strip(e) -> dict:
    out = {}
    for c in e:
        k = c.tag.split("}")[-1]
        v = (c.text or "").strip() if len(list(c)) == 0 else _strip(c)
        if k in out:
            if not isinstance(out[k], list):
                out[k] = [out[k]]
            out[k].append(v)
        else:
            out[k] = v
    return out
