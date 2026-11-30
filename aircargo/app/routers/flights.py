"""Flights router — schedule, booking with capacity check, manifest data, ULD/NOTOC."""
from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy import Numeric, cast as sqla_cast
from sqlalchemy.orm import Session

from app.auth import get_current_user, require_roles
from app.db import get_db
from app.models import Awb, Flight, FlightBooking, NotocEntry, Shipment, Uld
from app.services import audit

router = APIRouter(tags=["flights"])


def _f(f: Flight):
    return {"id": f.id, "flight_no": f.flight_no, "origin": f.origin, "destination": f.destination,
            "std": f.std.isoformat(), "sta": f.sta.isoformat(), "aircraft_type": f.aircraft_type,
            "capacity_kg": f.capacity_kg, "status": f.status}


@router.get("/flights")
def list_flights(origin: str = None, destination: str = None, user=Depends(get_current_user),
                 db: Session = Depends(get_db)):
    q = db.query(Flight).order_by(Flight.std)
    if origin:
        q = q.filter(Flight.origin == origin.upper()[:3])
    if destination:
        q = q.filter(Flight.destination == destination.upper()[:3])
    return [_f(f) for f in q.all()]


@router.post("/flights", status_code=201)
def create_flight(payload: dict = Body(...), user=Depends(require_roles("ADMIN")),
                  db: Session = Depends(get_db)):
    from datetime import datetime

    f = Flight(flight_no=str(payload["flight_no"])[:10], origin=str(payload["origin"]).upper()[:3],
               destination=str(payload["destination"]).upper()[:3],
               std=datetime.fromisoformat(payload["std"]), sta=datetime.fromisoformat(payload["sta"]),
               aircraft_type=payload.get("aircraft_type"),
               capacity_kg=float(payload.get("capacity_kg", 150000)),
               capacity_vol=float(payload.get("capacity_vol", 900000000)))
    db.add(f)
    audit.record(db, user.username, user.role, "FLIGHT.CREATE", "FLIGHT", f.flight_no, after=payload)
    db.commit()
    return _f(f)


@router.post("/flights/{flight_id}/book")
def book(flight_id: int, payload: dict = Body(...), user=Depends(get_current_user),
         db: Session = Depends(get_db)):
    f = db.query(Flight).get(flight_id)
    if not f:
        raise HTTPException(status_code=404, detail="flight not found")
    a = db.query(Awb).filter_by(awb_no=payload.get("awb_no", "")).first()
    if not a:
        raise HTTPException(status_code=404, detail="AWB not found")
    if db.query(FlightBooking).filter_by(awb_id=a.id).first():
        raise HTTPException(status_code=409, detail="AWB already booked")
    booked_kg = db.query(FlightBooking).filter_by(flight_id=f.id).all()
    used = sum(b.weight for b in booked_kg)
    if used + a.chargeable_weight > f.capacity_kg:
        raise HTTPException(status_code=409, detail="CAPACITY_EXCEEDED")
    b = FlightBooking(flight_id=f.id, awb_id=a.id, pieces=sum(l.pieces for l in a.lines),
                      weight=a.chargeable_weight, volume=a.volume_cm3)
    db.add(b)
    db.flush()
    # AUTO TRIGGER: emit the FBL booking request through the EDI pipeline
    from app.edi.dispatch import send_imp

    try:
        ship = db.query(Shipment).filter_by(awb_id=a.id).first()
        edi = send_imp(db, msg_type="FBL", user=user, awb=a, flight=f, shipment=ship)
    except Exception as e:
        edi = {"auto_fbl": "deferred", "reason": str(e)[:100]}
    audit.record(db, user.username, user.role, "FLIGHT.BOOK", "FLIGHT", str(f.id),
                 after={"awb_no": a.awb_no, "weight": a.chargeable_weight,
                        "fbl_message_id": edi.get("message_id")})
    db.commit()
    return {"flight": f.flight_no, "awb_no": a.awb_no, "booked_kg": used + a.chargeable_weight,
            "edi": {k: edi[k] for k in ("message_id", "mode") if k in edi}}


@router.get("/flights/{flight_id}/manifest")
def manifest(flight_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    f = db.query(Flight).get(flight_id)
    if not f:
        raise HTTPException(status_code=404, detail="flight not found")
    rows = []
    for b in db.query(FlightBooking).filter_by(flight_id=f.id).all():
        a = db.query(Awb).get(b.awb_id)
        rows.append({"awb_no": a.awb_no, "origin": a.origin, "destination": a.destination,
                     "pieces": b.pieces, "weight": b.weight,
                     "description": a.lines[0].description if a.lines else ""})
    return {"flight": _f(f), "rows": rows, "total_pieces": sum(r["pieces"] for r in rows),
            "total_weight": round(sum(r["weight"] for r in rows), 1)}


@router.post("/uld", status_code=201)
def create_uld(payload: dict = Body(...), user=Depends(get_current_user), db: Session = Depends(get_db)):
    u = Uld(tag=str(payload["tag"])[:16], uld_type=str(payload.get("uld_type", "AKE"))[:4],
            owner_carrier=str(payload.get("owner_carrier", "EK"))[:2],
            tare_weight=float(payload.get("tare_weight", 0)),
            station=str(payload.get("station", user.station)).upper()[:3])
    db.add(u)
    audit.record(db, user.username, user.role, "ULD.CREATE", "ULD", u.tag)
    db.commit()
    return {"tag": u.tag, "station": u.station}


@router.post("/uld/{tag}/assign")
def assign_uld(tag: str, payload: dict = Body(...), user=Depends(get_current_user),
               db: Session = Depends(get_db)):
    u = db.query(Uld).filter_by(tag=tag).first()
    if not u:
        raise HTTPException(status_code=404, detail="ULD not found")
    u.flight_id = int(payload["flight_id"])
    audit.record(db, user.username, user.role, "ULD.ASSIGN", "ULD", tag,
                 after={"flight_id": u.flight_id})
    db.commit()
    return {"tag": tag, "flight_id": u.flight_id}


@router.post("/notoc", status_code=201)
def add_notoc(payload: dict = Body(...), user=Depends(get_current_user), db: Session = Depends(get_db)):
    n = NotocEntry(flight_id=int(payload["flight_id"]), uld_tag=str(payload["uld_tag"])[:16],
                   un_no=str(payload["un_no"])[:8], proper_shipping_name=str(payload["proper_shipping_name"])[:160],
                   hazard_class=str(payload["hazard_class"])[:8],
                   packaging_group=payload.get("packaging_group"), quantity=int(payload["quantity"]),
                   packing_instruction=payload.get("packing_instruction"), attn=payload.get("attn"))
    db.add(n)
    audit.record(db, user.username, user.role, "NOTOC.ADD", "FLIGHT", str(n.flight_id),
                 after={"un_no": n.un_no, "class": n.hazard_class})
    db.commit()
    return {"id": n.id}


@router.get("/notoc/{flight_id}")
def get_notoc(flight_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    rows = (db.query(NotocEntry).filter_by(flight_id=flight_id)
            .order_by(sqla_cast(NotocEntry.hazard_class, Numeric)).all())
    return [{"uld_tag": r.uld_tag, "un_no": r.un_no, "proper_shipping_name": r.proper_shipping_name,
             "hazard_class": r.hazard_class, "packaging_group": r.packaging_group,
             "quantity": r.quantity, "packing_instruction": r.packing_instruction, "attn": r.attn}
            for r in rows]
