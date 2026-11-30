"""AWB router — issuance (600a fields), search, edit (lock-protected), re-rate."""
from fastapi import APIRouter, Body, Depends, Header, HTTPException
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.db import get_db
from app.models import Awb, AwbIssued, AwbLine, AwbRouting, EditLock, RatingRule, Shipment, ShipmentEvent
from app.services import audit, stock
from app.services.awb_number import build_awb_no, check_digit, parse_awb_no
from app.services.fsm import fsu_message
from app.services.rating import chargeable_weight, quote, rating_up_delta

router = APIRouter(tags=["awb"])

DEFAULT_RULES = {"M": 150.0, "N": 4.0, "Q": [(45, 3.7), (100, 3.35), (300, 3.0), (500, 2.8)]}


def _load_rules(db, origin, dest):
    rows = db.query(RatingRule).filter_by(origin=origin, destination=dest).all()
    rules = {"M": None, "N": None, "Q": []}
    for r in rows:
        if r.rate_type == "M":
            rules["M"] = r.rate
        elif r.rate_type == "N":
            rules["N"] = r.rate
        elif r.rate_type == "Q":
            rules["Q"].append((r.breakpoint, r.rate))
    if rules["M"] is None:
        return DEFAULT_RULES
    return rules


def _awb_dict(a: Awb):
    return {
        "awb_no": a.awb_no, "prefix": a.prefix, "serial": a.serial, "check_digit": a.check_digit,
        "origin": a.origin, "destination": a.destination, "carrier_code": a.carrier_code,
        "shipper": {"name": a.shipper_name, "address": a.shipper_address, "account": a.shipper_account},
        "consignee": {"name": a.consignee_name, "address": a.consignee_address,
                      "country": a.consignee_country, "phone": a.consignee_phone,
                      "account": a.consignee_account},
        "agent": {"name": a.agent_name, "city": a.agent_city, "iata_code": a.agent_iata_code,
                  "account": a.agent_account},
        "requested_routing": a.requested_routing, "accounting_information": a.accounting_information,
        "currency": a.currency, "charges_code": a.charges_code, "wt_val": a.wt_val,
        "other_charges_pp": a.other_charges_pp, "other_charges_cc": a.other_charges_cc,
        "declared_value_carriage": a.declared_value_carriage,
        "declared_value_customs": a.declared_value_customs,
        "handling_information": a.handling_information, "execution_date": a.execution_date,
        "station": a.station, "status": a.status, "issued_by": a.issued_by,
        "gross_weight": a.gross_weight, "volume_cm3": a.volume_cm3,
        "chargeable_weight": a.chargeable_weight, "total_amount": a.total_amount,
        "version": a.version,
        "lines": [{"pieces": l.pieces, "weight_code": l.weight_code, "gross_weight": l.gross_weight,
                   "description": l.description, "hs_code": l.hs_code, "length_cm": l.length_cm,
                   "width_cm": l.width_cm, "height_cm": l.height_cm} for l in a.lines],
        "routing": [{"to": r.to_airport, "by": r.by_carrier, "seq": r.seq} for r in a.routing],
    }


@router.post("/awb", status_code=201)
def create_awb(payload: dict = Body(...), user=Depends(get_current_user), db: Session = Depends(get_db)):
    station = str(payload.get("station") or user.station).upper()[:3]
    if user.role != "ADMIN" and station != user.station:
        raise HTTPException(status_code=403, detail=f"User {user.username} may only issue at station {user.station}")
    origin = str(payload.get("origin") or station).upper()[:3]
    destination = str(payload.get("destination") or "").upper()[:3]
    if not destination:
        raise HTTPException(status_code=422, detail="destination required")
    lines_in = payload.get("lines") or []  # FIX A15: 422 instead of 500 on missing field
    if not lines_in:
        raise HTTPException(status_code=422, detail="lines required (at least one cargo line)")
    routing_in = payload.get("routing") or [{"to": destination, "by": "EK"}]

    # FIX A6 (CWE-362): the serial claim is a single atomic UPDATE ... RETURNING,
    # so two concurrent issuances can never read the same serial.
    claim = stock.atomic_claim_serial(db, station)
    serial = claim["serial"]
    awb_no = build_awb_no(claim["prefix"], serial)

    rules = _load_rules(db, origin, destination)
    q = quote(lines_in, rules)

    a = Awb(
        awb_no=awb_no, prefix=claim["prefix"], serial=serial, check_digit=check_digit(serial),
        origin=origin, destination=destination,
        shipper_name=str(payload.get("shipper", {}).get("name", "")),
        shipper_address=str(payload.get("shipper", {}).get("address", "")),
        shipper_account=payload.get("shipper", {}).get("account"),
        consignee_name=str(payload.get("consignee", {}).get("name", "")),
        consignee_address=str(payload.get("consignee", {}).get("address", "")),
        consignee_country=payload.get("consignee", {}).get("country"),
        consignee_phone=payload.get("consignee", {}).get("phone"),
        consignee_account=payload.get("consignee", {}).get("account"),
        agent_name=payload.get("agent", {}).get("name"),
        agent_city=payload.get("agent", {}).get("city"),
        agent_iata_code=payload.get("agent", {}).get("iata_code"),
        agent_account=payload.get("agent", {}).get("account"),
        requested_routing=payload.get("requested_routing"),
        accounting_information=payload.get("accounting_information"),
        currency=str(payload.get("currency") or "USD")[:3].upper(),
        charges_code=payload.get("charges_code"),
        wt_val=str(payload.get("wt_val") or "PP")[:2].upper(),
        other_charges_pp=payload.get("other_charges_pp"),
        other_charges_cc=payload.get("other_charges_cc"),
        declared_value_carriage=payload.get("declared_value_carriage"),
        declared_value_customs=payload.get("declared_value_customs"),
        handling_information=payload.get("handling_information"),
        execution_date=payload.get("execution_date"),
        station=station, issued_by=user.username,
        gross_weight=q["gross_weight"], volume_cm3=q["volume_cm3"],
        chargeable_weight=q["chargeable_weight"], total_amount=q["total"],
    )
    db.add(a)
    db.flush()
    for l in lines_in:
        db.add(AwbLine(awb_id=a.id, pieces=int(l["pieces"]), weight_code=str(l.get("weight_code", "K"))[:1],
                       gross_weight=float(l["gross_weight"]), description=str(l.get("description", "")),
                       hs_code=l.get("hs_code"), length_cm=l.get("length_cm"),
                       width_cm=l.get("width_cm"), height_cm=l.get("height_cm")))
    for i, r in enumerate(routing_in):
        db.add(AwbRouting(awb_id=a.id, seq=i + 1, to_airport=str(r.get("to", destination))[:3].upper(),
                          by_carrier=str(r.get("by", "EK"))[:2].upper()))
    db.add(AwbIssued(prefix=claim["prefix"], serial=serial, awb_no=awb_no, station=station,
                     stock_range_id=claim["range_id"], issued_by=user.username))
    ship = Shipment(awb_id=a.id, status="BKD", current_station=station)
    db.add(ship)
    db.flush()
    db.add(ShipmentEvent(shipment_id=ship.id, status="BKD", station=station, actor=user.username,
                         fsu_message=fsu_message(awb_no, "BKD", station, a.issued_at)))
    audit.record(db, user.username, user.role, "AWB.CREATE", "AWB", awb_no,
                 after={"awb_no": awb_no, "station": station, "total": q["total"]})
    db.commit()
    return {"awb_no": awb_no, "prefix": claim["prefix"], "serial": serial,
            "check_digit": check_digit(serial), "stock_range_id": claim["range_id"],
            "chargeable_weight": q["chargeable_weight"], "total_amount": q["total"],
            "currency": a.currency, "rate_type": q["rate_type"], "rated_weight": q["rated_weight"]}


@router.get("/awb/{awb_no}")
def get_awb(awb_no: str, user=Depends(get_current_user), db: Session = Depends(get_db)):
    a = db.query(Awb).filter_by(awb_no=awb_no).first()
    # FIX A3 (CWE-639 / BOLA): station scoping — ops/agent users may only read
    # their own station's AWBs; admin/finance see all. 404 (not 403) so the
    # existence of other stations' AWBs is not leaked either.
    if user.role not in ("ADMIN", "FINANCE") and a and a.station != user.station:
        raise HTTPException(status_code=404, detail="AWB not found")
    if not a:
        raise HTTPException(status_code=404, detail="AWB not found")
    return _awb_dict(a)


@router.get("/awb")
def list_awb(q: str = None, status: str = None, limit: int = 50, offset: int = 0,
             user=Depends(get_current_user), db: Session = Depends(get_db)):
    query = db.query(Awb)
    if user.role not in ("ADMIN", "FINANCE"):
        query = query.filter(Awb.station == user.station)
    if q:
        query = query.filter(Awb.awb_no.like(f"%{q}%"))
    if status:
        query = query.filter(Awb.status == status)
    rows = query.order_by(Awb.id.desc()).offset(offset).limit(min(limit, 200)).all()
    return [{"awb_no": a.awb_no, "origin": a.origin, "destination": a.destination,
             "status": a.status, "station": a.station, "total_amount": a.total_amount,
             "currency": a.currency, "chargeable_weight": a.chargeable_weight} for a in rows]


@router.put("/awb/{awb_no}")
def update_awb(awb_no: str, payload: dict = Body(...),
               x_edit_lock: str = Header(default=None, convert_underscores=True),
               user=Depends(get_current_user), db: Session = Depends(get_db)):
    a = db.query(Awb).filter_by(awb_no=awb_no).first()
    if not a:
        raise HTTPException(status_code=404, detail="AWB not found")
    lock = (db.query(EditLock)
            .filter_by(resource_type="AWB", resource_id=awb_no, holder=user.username,
                       lock_token=x_edit_lock or "")
            .first())
    from app.services.locks import is_expired

    if not lock or is_expired(lock):
        raise HTTPException(status_code=409, detail="LOCK_REQUIRED: acquire an edit lock first")
    before = {"handling_information": a.handling_information, "wt_val": a.wt_val,
              "declared_value_carriage": a.declared_value_carriage}
    if "handling_information" in payload:
        a.handling_information = payload["handling_information"]
    if "wt_val" in payload:
        a.wt_val = str(payload["wt_val"])[:2].upper()
    if "declared_value_carriage" in payload:
        a.declared_value_carriage = payload["declared_value_carriage"]
    a.version += 1
    after = {"handling_information": a.handling_information, "wt_val": a.wt_val,
             "declared_value_carriage": a.declared_value_carriage}
    audit.record(db, user.username, user.role, "AWB.UPDATE", "AWB", awb_no,
                 before=before, after=after)
    db.commit()
    return {"awb_no": awb_no, "version": a.version}


@router.post("/awb/{awb_no}/rerate")
def rerate_awb(awb_no: str, user=Depends(get_current_user), db: Session = Depends(get_db)):
    a = db.query(Awb).filter_by(awb_no=awb_no).first()
    if not a:
        raise HTTPException(status_code=404, detail="AWB not found")
    rules = _load_rules(db, a.origin, a.destination)
    lines = [{"pieces": l.pieces, "gross_weight": l.gross_weight, "length_cm": l.length_cm,
              "width_cm": l.width_cm, "height_cm": l.height_cm} for l in a.lines]
    q = quote(lines, rules)
    delta = rating_up_delta({"total": a.total_amount}, q)
    audit.record(db, user.username, user.role, "AWB.RERATE", "AWB", awb_no,
                 before={"total": a.total_amount}, after=q)
    db.commit()
    return {**delta, "new_quote": q}
