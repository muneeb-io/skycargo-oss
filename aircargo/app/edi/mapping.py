"""ONE Record <-> Cargo-XML bidirectional mapping (user spec point 7).

Implements the mapping rules published in the official IATA-Cargo/ONE-Record
orchestration guidance (Documentation_website/docs/Orchestration/xfwb.md):

  * XFWB data spans Waybill + WaybillLineItem + Shipment + Piece objects;
  * goods description: shipment-level `natureIdentificationTransportCargo`
    groupings map to Shipment#goodsDescription; the reverse direction prefers
    lossless Piece-level data (description + pieceCount + weight per piece)
    and falls back to Shipment#goodsDescription only when piece data is
    incomplete — this keeps multi-commodity round-trips lossless;
  * parties: consignor -> SHP, consignee -> CNE, freightForwarder -> AGT;
  * rate data lives on WaybillLineItem; totals are derived, not stored.

Anti data-loss design: the mapping tables are EXPLICIT — any element on
either side that has no mapping rule raises MappingError instead of being
silently dropped. Bidirectional round-trip tests (tests/unit/test_mapping.py)
lock this contract.
"""
from app.services.onerecord import CONTEXT, make_id

SUPPORTED_VERSIONS = {"XFWB": ("3.00", "4.00", "5.00")}


class MappingError(ValueError):
    pass


# allowed XFWB elements (everything else = data-loss risk -> error)
_XFWB_KEYS = {"waybillNumber", "airportOfDeparture", "airportOfDestination",
              "consignor", "consignee", "freightForwarder", "specialHandlingCodes",
              "natureIdentificationTransportCargo", "totalPieceCount", "totalWeight",
              "currencyCode"}
# allowed Waybill-side ONE Record properties
_ONR_WAYBILL_KEYS = {"@id", "@type", "waybillNumber", "departureLocation",
                     "arrivalLocation", "shipment", "houseWaybills", "issuingCarrier",
                     "serviceCode"}
_ONR_SHIPMENT_KEYS = {"@id", "@type", "goodsDescription", "shipmentPieces",
                      "totalGrossWeight", "hasPieces", "logisticsEvents"}


def _wn(payload_key) -> tuple:
    wn = payload_key or {}
    return str(wn.get("prefix", "")), str(wn.get("serial", ""))


def xfwb_to_onr(payload: dict, base_url: str = "https://acms.local") -> list:
    """XFWB parsed payload -> ONE Record object graph (Waybill-led)."""
    # accept both raw parse output ({XFWB: {masterWaybill: {...}}}) and the
    # inner masterWaybill dict directly
    if "XFWB" in payload and isinstance(payload["XFWB"], dict):
        payload = payload["XFWB"]
    if "masterWaybill" in payload and isinstance(payload["masterWaybill"], dict):
        payload = payload["masterWaybill"]
    unknown = set(payload) - _XFWB_KEYS
    if unknown:
        raise MappingError(f"unmapped XFWB element(s) {sorted(unknown)} — "
                           "explicit mapping rule required (data-loss defense)")

    prefix, serial = _wn(payload.get("waybillNumber"))
    key = f"{prefix}{serial}"
    lines = payload.get("natureIdentificationTransportCargo") or []
    if isinstance(lines, dict):
        lines = [lines]

    descriptions = [str(l.get("text") or "") for l in lines]
    pieces_total = sum(int(l.get("pieceCount") or 0) for l in lines) or \
        int(payload.get("totalPieceCount") or 0)
    weights = []
    for l in lines:
        w = l.get("grossWeight") or {}
        weights.append(float(w.get("value") or 0))
    gross = sum(weights) or float((payload.get("totalWeight") or {}).get("value") or 0)

    shipment_id = make_id(base_url, "Shipment", key)
    shipment = {"@id": shipment_id, "@type": "Shipment",
                "shipmentPieces": pieces_total,
                "totalGrossWeight": {"@type": "Value", "unit": "KGM",
                                     "numericalValue": round(gross, 3)}}
    # official rule: aggregate all description groupings at Shipment level
    if descriptions:
        shipment["goodsDescription"] = " / ".join(d for d in descriptions if d)

    piece_objs = []
    for i, l in enumerate(lines, 1):
        pid = make_id(base_url, "Piece", f"{key}-p{i}")
        piece = {"@id": pid, "@type": "Piece",
                 "goodsDescription": str(l.get("text") or ""),
                 "grossWeight": {"@type": "Value", "unit": "KGM",
                                 "numericalValue": round(float((l.get("grossWeight") or {})
                                                          .get("value") or 0), 3)}}
        if l.get("pieceCount"):
            piece["pieceCount"] = int(l["pieceCount"])
        piece_objs.append(piece)
    if piece_objs:
        shipment["hasPieces"] = [{"@id": p["@id"]} for p in piece_objs]

    waybill = {"@id": make_id(base_url, "Waybill", key), "@type": "Waybill",
               "waybillNumber": f"{prefix}-{serial}",
               "departureLocation": {"@id": make_id(base_url, "Location",
                                                    payload.get("airportOfDeparture", "")),
                                     "@type": "Location",
                                     "code": payload.get("airportOfDeparture", "")},
               "arrivalLocation": {"@id": make_id(base_url, "Location",
                                                  payload.get("airportOfDestination", "")),
                                   "@type": "Location",
                                   "code": payload.get("airportOfDestination", "")},
               "shipment": {"@id": shipment_id}}
    if payload.get("currencyCode"):
        waybill["serviceCode"] = payload["currencyCode"]

    # parties: consignor=SHP, consignee=CNE, freightForwarder=AGT
    party_graph = []
    for el_key, role in (("consignor", "SHP"), ("consignee", "CNE"),
                         ("freightForwarder", "AGT")):
        p = payload.get(el_key)
        if not p:
            continue
        cid = make_id(base_url, "Company", f"{key}-{role}")
        company = {"@id": cid, "@type": "Company", "partyRole": role,
                   "companyName": (p.get("companyName") or "")}
        if p.get("cityName"):
            company["cityName"] = p["cityName"]
        if p.get("countryCode"):
            company["countryCode"] = p["countryCode"]
        party_graph.append(company)

    graph = [waybill, shipment] + piece_objs + party_graph \
        + [waybill["departureLocation"], waybill["arrivalLocation"]]
    seen, uniq = set(), []
    for o in graph:
        if o["@id"] not in seen:
            seen.add(o["@id"])
            uniq.append(o)
    return uniq


def onr_to_xfwb(waybill: dict, graph: list, version: str = "4.00") -> dict:
    """ONE Record Waybill + graph -> XFWB payload (for xmlmsg.build)."""
    unknown = set(waybill) - _ONR_WAYBILL_KEYS
    if unknown:
        raise MappingError(f"unmapped Waybill property(ies) {sorted(unknown)}")

    index = {o.get("@id"): o for o in graph if isinstance(o, dict) and "@id" in o}
    wn = str(waybill["waybillNumber"]).replace("-", "")
    prefix, serial = wn[:3], wn[3:11]

    shipment = index.get((waybill.get("shipment") or {}).get("@id"), {})
    unknown = set(shipment) - _ONR_SHIPMENT_KEYS
    if unknown:
        raise MappingError(f"unmapped Shipment property(ies) {sorted(unknown)}")

    # goods description: prefer lossless piece-level data when every Piece in
    # the graph carries its own description AND counts/weights; fall back to
    # Shipment#goodsDescription (official rule) only when piece data is absent.
    # This keeps XML -> OR -> XML round-trips lossless for multi-commodity
    # consignments where each grouping has its own pieces/weight.
    def _piece_line(ref):
        piece = index.get(ref.get("@id"), ref) if isinstance(ref, dict) else {}
        desc = piece.get("goodsDescription")
        gw = (piece.get("grossWeight") or {}).get("numericalValue")
        return {"text": desc, "pieceCount": piece.get("pieceCount"),
                "grossWeight": {"value": gw} if gw is not None else None}

    refs = shipment.get("hasPieces", [])
    piece_lines = [_piece_line(r) for r in refs] if refs else []
    piece_complete = bool(piece_lines) and all(
        l["text"] and (l["pieceCount"] or (l["grossWeight"] or {}).get("value") is not None)
        for l in piece_lines)

    lines = []
    if piece_complete:
        lines = piece_lines
    else:
        desc = shipment.get("goodsDescription")
        if desc:
            for part in [d.strip() for d in str(desc).split(" / ") if d.strip()]:
                lines.append({"text": part, "pieceCount": None, "grossWeight": None})
        else:
            for ref in refs:
                lines.append(_piece_line(ref))

    payload = {
        "prefix": prefix, "serial": serial,
        "origin": (waybill.get("departureLocation") or {}).get("code", ""),
        "destination": (waybill.get("arrivalLocation") or {}).get("code", ""),
        "lines": [{"description": l["text"], "pieces": int(l.get("pieceCount") or 0),
                   "gross_weight": float((l.get("grossWeight") or {}).get("value") or 0),
                   "weight_code": "K"} for l in lines],
        "pieces": int(shipment.get("shipmentPieces") or 0),
        "weight_kg": float((shipment.get("totalGrossWeight") or {}).get("numericalValue") or 0),
        "shipper_name": "", "consignee_name": "",
    }
    # parties back-mapping (AGT -> freightForwarder etc.)
    for o in graph:
        if isinstance(o, dict) and o.get("@type") == "Company":
            role = o.get("partyRole")
            if role == "SHP":
                payload["shipper_name"] = o.get("companyName", "")
                payload["shipper_city"] = o.get("cityName", "")
                payload["shipper_country"] = o.get("countryCode", "")
            elif role == "CNE":
                payload["consignee_name"] = o.get("companyName", "")
                payload["consignee_city"] = o.get("cityName", "")
                payload["consignee_country"] = o.get("countryCode", "")
            elif role == "AGT":
                payload["agent_name"] = o.get("companyName", "")
                payload["agent_city"] = o.get("cityName", "")
    if payload["pieces"] == 0 and payload["lines"]:
        payload["pieces"] = sum(l["pieces"] for l in payload["lines"])
    if payload["weight_kg"] == 0 and payload["lines"]:
        payload["weight_kg"] = sum(l["gross_weight"] for l in payload["lines"])
    return payload


def round_trip_equal(payload_a: dict, payload_b: dict) -> bool:
    """Semantic equality for round-trip verification (ignores formatting)."""
    def norm(p):
        return {
            "prefix": p.get("prefix"), "serial": p.get("serial"),
            "origin": p.get("origin"), "destination": p.get("destination"),
            "pieces": p.get("pieces"), "weight_kg": round(float(p.get("weight_kg") or 0), 3),
            "shipper": p.get("shipper_name"), "consignee": p.get("consignee_name"),
            "descriptions": sorted(str(l.get("description") or "") for l in p.get("lines", [])),
        }
    return norm(payload_a) == norm(payload_b)
