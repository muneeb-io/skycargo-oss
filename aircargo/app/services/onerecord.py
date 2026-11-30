"""ONE Record JSON-LD engine (user spec points 2 & 7).

Aligned with the official IATA-Cargo/ONE-Record ontology
(https://onerecord.iata.org/ns/cargo). Every object carries mandatory
@context / @id / @type, with @id as an HTTPS IRI.

Strict validation for anything accepted from the outside:
  * @id must be a valid HTTPS IRI; duplicate @id in one document rejected;
  * @type must be a known logistics object class;
  * prototype-pollution keys (__proto__ / constructor / prototype / ...)
    rejected; depth and node-count limits enforced;
  * three document forms: compacted (default), flattened (@graph), expanded
    (property names as full IRIs — no @context).
"""
import re
from urllib.parse import urlparse

CONTEXT = "https://onerecord.iata.org/ns/cargo"
CONTEXT_HASH = CONTEXT + "#"
CODE_LISTS = "https://onerecord.iata.org/ns/code-lists"
UNCEFACT = "https://vocabulary.uncefact.org/UnitMeasureCode#"

KNOWN_TYPES = {"Waybill", "WaybillLineItem", "LineItemPackage", "Shipment", "Piece",
               "Item", "Product", "ULD", "Booking", "LogisticsEvent", "StatusUpdateEvent",
               "TransportMovement", "Company", "Person", "Address", "Location", "Value",
               "Dimensions", "SecurityDeclaration", "CustomsInformation", "OtherCharge"}

PROP_RE = re.compile(r"^[a-zA-Z][A-Za-z0-9_]{0,63}$")
IRI_RE = re.compile(r"^https://[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]+$")
FORBIDDEN_KEYS = {"__proto__", "constructor", "prototype", "__class__",
                  "__reduce__", "__init__", "__dict__", "__globals__"}
MAX_DEPTH = 12
MAX_NODES = 5000


class OneRecordError(ValueError):
    pass


def valid_iri(id_str) -> bool:
    """HTTPS-only IRI validation (no spaces/control chars, no javascript:)."""
    if not isinstance(id_str, str) or not IRI_RE.match(id_str):
        return False
    try:
        u = urlparse(id_str)
        return u.scheme == "https" and bool(u.netloc)
    except ValueError:
        return False


def make_id(base_url: str, otype: str, key) -> str:
    """Canonical object IRI: <base>/onr/<Type>/<key>"""
    base = base_url.rstrip("/")
    return f"{base}/onr/{otype}/{key}"


def validate_document(doc, _depth=0, _seen=None):
    """Recursively validates an inbound JSON-LD document."""
    if _depth > MAX_DEPTH:
        raise OneRecordError(f"document exceeds depth limit {MAX_DEPTH}")
    if _seen is None:
        _seen = set()
    if isinstance(doc, dict):
        if len(_seen) > MAX_NODES:
            raise OneRecordError(f"document exceeds node limit {MAX_NODES}")
        for k, v in doc.items():
            if str(k) in FORBIDDEN_KEYS:
                raise OneRecordError(f"forbidden key {k!r} (prototype-pollution defense)")
            if k == "@id":
                if not valid_iri(v):
                    raise OneRecordError(f"invalid @id IRI: {str(v)[:60]!r}")
                if v in _seen:
                    raise OneRecordError(f"duplicate @id in document: {v}")
                _seen.add(v)
            elif k == "@type":
                t = v.split("#")[-1].split("/")[-1] if isinstance(v, str) else v
                if t not in KNOWN_TYPES:
                    raise OneRecordError(f"unknown @type: {v!r}")
            elif k == "@context":
                if not (isinstance(v, str) and v.startswith("https://")) \
                        and not isinstance(v, dict) and not isinstance(v, list):
                    raise OneRecordError("@context must be an IRI or mapping")
                continue
            elif k.startswith("@"):
                raise OneRecordError(f"unsupported keyword {k!r}")
            elif not PROP_RE.match(str(k)):
                raise OneRecordError(f"illegal property name {k!r}")
            validate_document(v, _depth + 1, _seen)
    elif isinstance(doc, list):
        if len(_seen) > MAX_NODES:
            raise OneRecordError(f"document exceeds node limit {MAX_NODES}")
        for v in doc:
            validate_document(v, _depth + 1, _seen)
    return True


# ------------------------------------------------------------- object build

def uld_object(uld, base_url: str) -> dict:
    """Builds the ONE Record ULD object from the ORM row (spec point 2:
    Shipment/Waybill/Piece/ULD are the four mandatory logistics objects)."""
    return {
        "@id": make_id(base_url, "ULD", uld.tag),
        "@type": "ULD",
        "ULDType": {"@type": "DynamicClassification",
                    "code": uld.uld_type or "AKE"},
        "ownerCarrier": {"@type": "Company", "airlineCode": uld.owner_carrier or ""},
        "tareWeight": _value(uld.tare_weight),
        "currentStation": {"@id": make_id(base_url, "Location", uld.station),
                           "@type": "Location", "code": uld.station},
    }


def _value(amount, unit="KGM"):
    return {"@type": "Value", "unit": unit, "numericalValue": round(float(amount or 0), 3)}


def _piece(line, base_url, awb_key, idx):
    dims = None
    if line.get("length_cm") and line.get("width_cm") and line.get("height_cm"):
        dims = {"@type": "Dimensions",
                "length": _value(line["length_cm"], "CMT"),
                "width": _value(line["width_cm"], "CMT"),
                "height": _value(line["height_cm"], "CMT")}
    piece = {
        "@id": make_id(base_url, "Piece", f"{awb_key}-p{idx}"),
        "@type": "Piece",
        "pieceCount": int(line["pieces"]),
        "goodsDescription": line.get("description") or "",
        "grossWeight": _value(line["gross_weight"]),
    }
    if dims:
        piece["dimensions"] = dims
    if line.get("hs_code"):
        piece["contentProducts"] = [{
            "@id": make_id(base_url, "Product", f"{awb_key}-hs{idx}"),
            "@type": "Product", "hsCode": str(line["hs_code"])}]
    return piece


def waybill_objects(awb: dict, lines: list, events: list, base_url: str) -> list:
    """Builds the object graph for one AWB: Waybill + Shipment + Pieces +
    StatusUpdateEvents (per official XFSU mapping — shipment-level events)."""
    key = awb["awb_no"]
    awb_id = make_id(base_url, "Waybill", key)
    shipment_id = make_id(base_url, "Shipment", key)
    pieces = [_piece(l, base_url, key, i + 1) for i, l in enumerate(lines)]
    total_pieces = sum(int(l["pieces"]) for l in lines)
    gross = awb.get("gross_weight") or sum(float(l["gross_weight"]) for l in lines)

    shipment = {
        "@id": shipment_id, "@type": "Shipment",
        "shipmentPieces": total_pieces,
        "totalGrossWeight": _value(gross),
        "hasPieces": [{"@id": p["@id"]} for p in pieces],
    }
    if lines and len({l.get("description") for l in lines}) == 1:
        # single commodity across the consignment -> shipment-level description
        # (official mapping: Shipment#goodsDescription only when common to all)
        shipment["goodsDescription"] = lines[0].get("description") or ""

    ev_objs = []
    for e in events:
        eid = make_id(base_url, "StatusUpdateEvent", f"{key}-{e['status']}-{e.get('seq', 0)}")
        ev = {"@id": eid, "@type": "StatusUpdateEvent",
              "eventCode": e["status"],
              "eventDate": e.get("created_at") or e.get("timestamp"),
              "eventLocation": {"@id": make_id(base_url, "Location", e["station"]),
                                "@type": "Location", "code": e["station"]}}
        if e.get("actor"):
            ev["recordingActor"] = {"@type": "Person", "displayName": e["actor"]}
        ev_objs.append(ev)
    shipment["logisticsEvents"] = [{"@id": e["@id"]} for e in ev_objs]

    waybill = {
        "@id": awb_id, "@type": "Waybill",
        "waybillNumber": key,
        "departureLocation": {"@id": make_id(base_url, "Location", awb["origin"]),
                              "@type": "Location", "code": awb["origin"]},
        "arrivalLocation": {"@id": make_id(base_url, "Location", awb["destination"]),
                            "@type": "Location", "code": awb["destination"]},
        "shipment": {"@id": shipment_id},
        "houseWaybills": [],
    }
    if awb.get("carrier_code"):
        waybill["issuingCarrier"] = {"@type": "Company",
                                     "airlineCode": awb["carrier_code"]}
    if awb.get("charges_code") or awb.get("wt_val"):
        waybill["serviceCode"] = awb.get("charges_code") or awb.get("wt_val")

    objs = [waybill, shipment] + pieces + ev_objs \
        + [waybill["departureLocation"], waybill["arrivalLocation"]]
    seen, graph = set(), []
    for o in objs:
        if o["@id"] not in seen:
            seen.add(o["@id"])
            graph.append(o)
    return graph


# ------------------------------------------------------------- serialization

def _collect_graph(node, graph, seen):
    if isinstance(node, dict):
        if "@id" in node and "@type" in node:
            if node["@id"] in seen:
                return
            seen.add(node["@id"])
            graph.append(node)
        for v in node.values():
            _collect_graph(v, graph, seen)
    elif isinstance(node, list):
        for v in node:
            _collect_graph(v, graph, seen)


def _compact_ref(v):
    """Keeps @id refs but lets the tree stay self-contained."""
    return v


def serialize(graph: list, form: str = "compacted") -> dict:
    """Serializes the object graph: compacted | flattened | expanded."""
    if form not in ("compacted", "flattened", "expanded"):
        raise OneRecordError(f"unknown form {form!r}")
    main = graph[0]
    if form == "flattened":
        return {"@context": CONTEXT, "@graph": graph}
    if form == "expanded":
        return _expand(main)
    return {"@context": CONTEXT, **_inline(main, {o["@id"]: o for o in graph})}


def _inline(node, index):
    if isinstance(node, dict):
        out = {}
        for k, v in node.items():
            if k == "@id":
                out[k] = v
            elif isinstance(v, dict) and "@id" in v and v["@id"] in index:
                ref = index[v["@id"]]
                if "@type" in ref and ref is not node:
                    out[k] = _inline(ref, index) if v is ref else ref
                else:
                    out[k] = ref
            else:
                out[k] = _inline(v, index)
        return out
    if isinstance(node, list):
        return [_inline(v, index) for v in node]
    return node


def _expand(node):
    if isinstance(node, dict):
        out = {}
        for k, v in node.items():
            if k == "@context":
                continue
            if k == "@type" and isinstance(v, str) and not v.startswith("http"):
                out[k] = CONTEXT_HASH + v
            elif k.startswith("@"):
                out[k] = v
            else:
                out[CONTEXT_HASH + k] = _expand(v)
        return out
    if isinstance(node, list):
        return [_expand(v) for v in node]
    return node
