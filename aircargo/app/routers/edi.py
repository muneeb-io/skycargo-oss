"""EDI router — manual/auto message triggers, inbound bridge, message log.

All sends flow through app.edi.dispatch (lifecycle gate -> duplicate guard ->
build+validate -> immutable log -> SITA outbox). Inbound endpoints are the
API bridge for the MQ listener; every inbound frame is revalidated.
"""
from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from app.auth import get_current_user, require_roles
from app.db import get_db
from app.edi import imp, xmlmsg
from app.edi import dispatch as edi_dispatch
from app.edi.gateway import GatewayError, receive
from app.edi.lifecycle import LifecycleError
from app.models import Awb, Flight, MessageLog, Shipment

router = APIRouter(tags=["edi"])


def _load_awb(db, awb_no):
    a = db.query(Awb).filter_by(awb_no=awb_no).first()
    if not a:
        raise HTTPException(status_code=404, detail="AWB not found")
    return a


def _load_shipment(db, awb_id):
    s = db.query(Shipment).filter_by(awb_id=awb_id).first()
    if not s:
        raise HTTPException(status_code=404, detail="shipment not found")
    return s


@router.post("/edi/send")
def send_message(payload: dict = Body(...), user=Depends(get_current_user),
                 db: Session = Depends(get_db)):
    """Manual trigger: emit one Cargo-IMP message for an AWB at its current
    lifecycle stage. Stage-skipping / duplicates are rejected (409)."""
    awb = _load_awb(db, str(payload.get("awb_no", "")))
    ship = _load_shipment(db, awb.id)
    msg_type = str(payload.get("type", "")).upper()
    version = int(payload.get("version", 12))
    flight = None
    if payload.get("flight_id"):
        flight = db.query(Flight).get(int(payload["flight_id"]))
    try:
        return edi_dispatch.send_imp(
            db, msg_type=msg_type, user=user, awb=awb, flight=flight, shipment=ship,
            status_code=(payload.get("status_code") or "").upper() or None,
            version=version,
            houses=payload.get("houses"),
            consignments=payload.get("consignments"),
            text=str(payload.get("text", "")),
            reason_code=str(payload.get("reason_code", "")),
            instructions=str(payload.get("instructions", "")),
            originator=str(payload.get("originator", "")))
    except LifecycleError as e:
        raise HTTPException(status_code=409, detail=f"{e.code}: {e.detail}")
    except (imp.IMPError, GatewayError) as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.post("/edi/send-xml")
def send_xml_message(payload: dict = Body(...), user=Depends(get_current_user),
                     db: Session = Depends(get_db)):
    """Emit one Cargo-XML message (XFWB/XFZB/XFFM/XFHL/XFNM/XCSN/XSDG)."""
    msg_type = str(payload.get("type", "")).upper()
    version = str(payload.get("version", "4.00"))
    body = payload.get("payload") or {}
    awb = flight = None
    if payload.get("awb_no"):
        awb = _load_awb(db, str(payload["awb_no"]))
        if not body.get("prefix"):
            body.setdefault("prefix", awb.prefix)
            body.setdefault("serial", awb.serial)
            body.setdefault("origin", awb.origin)
            body.setdefault("destination", awb.destination)
            body.setdefault("shipper_name", awb.shipper_name)
            body.setdefault("consignee_name", awb.consignee_name)
            body.setdefault("currency", awb.currency)
            body.setdefault("handling_information", awb.handling_information or "")
            if awb.lines and not body.get("lines"):
                body["lines"] = [{"description": l.description, "pieces": l.pieces,
                                  "gross_weight": l.gross_weight,
                                  "weight_code": l.weight_code} for l in awb.lines]
    if payload.get("flight_id"):
        flight = db.query(Flight).get(int(payload["flight_id"]))
    try:
        return edi_dispatch.send_xml(db, msg_type=msg_type, version=version,
                                     payload=body, user=user, awb=awb, flight=flight)
    except xmlmsg.XMLError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.get("/edi/xfwb/{awb_no}")
def build_xfwb(awb_no: str, version: str = "4.00", user=Depends(get_current_user),
               db: Session = Depends(get_db)):
    """Generates (without sending) the XFWB document for an AWB —
    plus its ONE Record JSON-LD equivalent in the same response."""
    awb = _load_awb(db, awb_no)
    payload = {"prefix": awb.prefix, "serial": awb.serial,
               "origin": awb.origin, "destination": awb.destination,
               "shipper_name": awb.shipper_name, "shipper_city": "-", "shipper_country": "",
               "consignee_name": awb.consignee_name, "consignee_city": "-",
               "consignee_country": awb.consignee_country or "",
               "agent_name": awb.agent_name, "agent_city": awb.agent_city,
               "handling_information": awb.handling_information or "",
               "currency": awb.currency,
               "lines": [{"description": l.description, "pieces": l.pieces,
                          "gross_weight": l.gross_weight, "weight_code": "K"}
                         for l in awb.lines],
               "pieces": sum(l.pieces for l in awb.lines),
               "weight_kg": sum(l.gross_weight for l in awb.lines)}
    try:
        xml_text = xmlmsg.build("XFWB", version, payload)
    except xmlmsg.XMLError as e:
        raise HTTPException(status_code=422, detail=str(e))
    from app.edi import mapping
    from app.services.onerecord import serialize
    graph = mapping.xfwb_to_onr(xmlmsg.parse(xml_text)["payload"])
    return {"xml": xml_text, "onerecord": serialize(graph, "flattened")}


@router.post("/edi/inbound")
def inbound(payload: dict = Body(...), user=Depends(get_current_user),
            db: Session = Depends(get_db)):
    """API bridge for inbound Type B frames (the MQ listener posts here).
    Origin spoofing, replays and malformed structures are rejected."""
    raw = str(payload.get("raw", ""))[:20000]
    if not raw:
        raise HTTPException(status_code=422, detail="raw message required")
    result = receive(db, raw, via="API")
    status = {"REJECTED": 422, "DUPLICATE": 200, "ACCEPTED": 200}.get(result["state"], 200)
    return result


@router.post("/edi/inbound-xml")
def inbound_xml(payload: dict = Body(...), user=Depends(get_current_user),
                db: Session = Depends(get_db)):
    """Inbound Cargo-XML bridge: XXE/bomb-hardened parse + XSD validation."""
    from app.edi.gateway import content_hash

    raw = str(payload.get("raw", ""))[:100000]
    try:
        parsed = xmlmsg.parse(raw)  # raises XMLError on XXE/bomb/schema faults
    except xmlmsg.XMLError as e:
        raise HTTPException(status_code=422, detail=str(e))
    ch = content_hash(raw)
    if db.query(MessageLog).filter_by(direction="IN", content_hash=ch).first():
        return {"state": "DUPLICATE"}
    row = MessageLog(direction="IN", message_type=parsed["type"],
                     version=int(str(parsed.get("version", "0")).split(".")[0]),
                     standard="XML", raw_text=raw[:20000], content_hash=ch,
                     state="ACCEPTED", validation={"xsd": "valid"})
    db.add(row)
    db.commit()
    return {"state": "ACCEPTED", "message_id": row.id, "type": parsed["type"],
            "header": parsed["header"]}


@router.get("/edi/messages")
def list_messages(awb_no: str = None, direction: str = None,
                  user=Depends(get_current_user), db: Session = Depends(get_db)):
    q = db.query(MessageLog).order_by(MessageLog.id.desc())
    if awb_no:
        a = _load_awb(db, awb_no)
        q = q.filter(MessageLog.awb_id == a.id)
    if direction in ("IN", "OUT"):
        q = q.filter(MessageLog.direction == direction)
    return [{"id": m.id, "direction": m.direction, "type": m.message_type,
             "version": m.version, "standard": m.standard, "stage": m.stage,
             "status_code": m.status_code, "mode": m.mode, "state": m.state,
             "origin": m.origin_sita, "destination": m.destination_sita,
             "transport": m.transport, "at": m.created_at.isoformat()}
            for m in q.limit(100).all()]


@router.get("/edi/messages/{message_id}")
def get_message(message_id: int, user=Depends(get_current_user),
                db: Session = Depends(get_db)):
    m = db.query(MessageLog).get(message_id)
    if not m:
        raise HTTPException(status_code=404, detail="message not found")
    return {"id": m.id, "direction": m.direction, "type": m.message_type,
            "version": m.version, "standard": m.standard, "stage": m.stage,
            "status_code": m.status_code, "mode": m.mode, "state": m.state,
            "origin": m.origin_sita, "destination": m.destination_sita,
            "transport": m.transport, "raw": m.raw_text,
            "at": m.created_at.isoformat()}


@router.post("/edi/worker/run")
def run_worker_once(user=Depends(require_roles("ADMIN")), db: Session = Depends(get_db)):
    """Outbox worker pass on demand (tests/ops). In production the background
    worker runs continuously; this endpoint cannot bypass the test-mode
    fail-safe — it uses the exact same transport_for() gate."""
    from app.edi.gateway import process_due

    return process_due(db)
