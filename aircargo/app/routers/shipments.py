"""Shipments router — FSM transitions with automatic FSU emission + PLACI departure gate.

Every successful transition now flows through the EDI pipeline: the FSU message
is built, validated, logged (immutable) and queued on the SITA outbox
(auto trigger per user spec point 6). Manual triggering stays available via
/edi/send."""
from fastapi import APIRouter, Body, Depends, HTTPException
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.db import get_db
from app.models import Awb, Flight, FlightBooking, SecurityFiling, Shipment, ShipmentEvent, OneRecordObject
from app.services import audit, filings as filings_svc
from app.services.fsm import can_transition, fsu_message
from app.services.onerecord import waybill_objects

router = APIRouter(tags=["shipments"])


def _load(db, awb_no):
    a = db.query(Awb).filter_by(awb_no=awb_no).first()
    if not a:
        raise HTTPException(status_code=404, detail="AWB not found")
    ship = db.query(Shipment).filter_by(awb_id=a.id).first()
    if not ship:
        raise HTTPException(status_code=404, detail="shipment not found")
    return a, ship


@router.post("/shipments/{awb_no}/transition")
def transition(awb_no: str, payload: dict = Body(...), user=Depends(get_current_user),
               db: Session = Depends(get_db)):
    a, ship = _load(db, awb_no)
    nxt = str(payload.get("to", "")).upper()[:4]
    station = str(payload.get("station") or user.station).upper()[:3]
    if not can_transition(ship.status, nxt):
        raise HTTPException(status_code=409, detail=f"Invalid transition {ship.status} -> {nxt}")
    if nxt == "DEP":
        if not db.query(FlightBooking).filter_by(awb_id=a.id).first():
            raise HTTPException(status_code=409, detail="DEP blocked: AWB not booked on a flight")
        for regime in filings_svc.required_regimes_for_destination(a.destination):
            cleared = (db.query(SecurityFiling)
                       .filter_by(awb_id=a.id, regime=regime, status="CLEARED").first())
            if not cleared:
                raise HTTPException(status_code=409,
                                    detail=f"SECURITY_FILING_REQUIRED: {regime} must be CLEARED before DEP")
    pod_name = payload.get("pod_name")
    if nxt == "DLV" and not pod_name:
        raise HTTPException(status_code=422, detail="DLV requires pod_name (proof of delivery signature)")
    when = payload.get("_now") or None
    from datetime import datetime, timezone

    ts = datetime.now(timezone.utc)
    ship.current_station = station
    ship.last_event_at = ts
    if nxt == "DLV":
        ship.pod_name = pod_name
        ship.pod_at = ts
    ev = ShipmentEvent(shipment_id=ship.id, status=nxt, station=station, actor=user.username,
                       fsu_message=fsu_message(a.awb_no, nxt, station, ts))
    db.add(ev)
    db.flush()
    if nxt == "DLV":
        lines = [{"pieces": l.pieces, "gross_weight": l.gross_weight, "description": l.description}
                 for l in a.lines]
        events = [{"status": e.status, "station": e.station, "created_at": e.created_at.isoformat(),
                   "actor": e.actor} for e in db.query(ShipmentEvent).filter_by(shipment_id=ship.id).all()]
        doc = {"@context": "https://onerecord.iata.org/ns/cargo",
               "@graph": waybill_objects(
                   {"awb_no": a.awb_no, "origin": a.origin, "destination": a.destination,
                    "gross_weight": a.gross_weight, "carrier_code": a.carrier_code,
                    "charges_code": a.charges_code, "wt_val": a.wt_val}, lines, events,
                   "https://acms.internal")}
        db.add(OneRecordObject(awb_id=a.id, otype="Shipment", jsonld=doc))
    # AUTO TRIGGER: emit the FSU for this transition through the EDI pipeline
    # (duplicate guard inside dispatch makes this idempotent)
    booking = db.query(FlightBooking).filter_by(awb_id=a.id).first()
    flight = db.query(Flight).get(booking.flight_id) if booking else None
    ship.status = nxt  # set before dispatch so the stage gate sees the new status
    from app.edi.dispatch import auto_fsu_for_transition
    edi = auto_fsu_for_transition(db, a, ship, flight, user, station)
    audit.record(db, user.username, user.role, "SHIPMENT.TRANSITION", "SHIPMENT", a.awb_no,
                 before={"status": a.status}, after={"status": nxt, "station": station,
                                                     "fsu_message_id": edi.get("message_id")})
    db.commit()
    return {"awb_no": a.awb_no, "status": nxt, "station": station, "fsu": ev.fsu_message,
            "edi": {k: edi[k] for k in ("message_id", "mode", "destination") if k in edi}}


@router.get("/shipments/{awb_no}")
def get_shipment(awb_no: str, user=Depends(get_current_user), db: Session = Depends(get_db)):
    a, ship = _load(db, awb_no)
    events = (db.query(ShipmentEvent).filter_by(shipment_id=ship.id)
              .order_by(ShipmentEvent.id).all())
    return {"awb_no": a.awb_no, "status": ship.status, "current_station": ship.current_station,
            "pod_name": ship.pod_name,
            "events": [{"status": e.status, "station": e.station, "actor": e.actor,
                        "fsu": e.fsu_message, "at": e.created_at.isoformat()} for e in events]}


@router.get("/shipments/{awb_no}/fsu", response_class=PlainTextResponse)
def get_fsu(awb_no: str, user=Depends(get_current_user), db: Session = Depends(get_db)):
    a, ship = _load(db, awb_no)
    events = (db.query(ShipmentEvent).filter_by(shipment_id=ship.id)
              .order_by(ShipmentEvent.id).all())
    return PlainTextResponse("\n".join(e.fsu_message for e in events if e.fsu_message))
