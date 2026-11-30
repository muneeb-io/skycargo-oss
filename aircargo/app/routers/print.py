"""Print router — printable A4 documents: AWB 600a, manifest, NOTOC, CASS invoice."""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.db import get_db
from app.models import Awb, CassAgent, Flight, NotocEntry
from app.services.printing import awb_html, cass_invoice_html, manifest_html, notoc_html

router = APIRouter(tags=["print"])


@router.get("/print/awb/{awb_no}", response_class=HTMLResponse)
def print_awb(awb_no: str, user=Depends(get_current_user), db: Session = Depends(get_db)):
    a = db.query(Awb).filter_by(awb_no=awb_no).first()
    if not a:
        raise HTTPException(status_code=404, detail="AWB not found")
    lines = [{"pieces": l.pieces, "weight_code": l.weight_code, "gross_weight": l.gross_weight,
              "description": l.description, "hs_code": l.hs_code} for l in a.lines]
    routing = [{"seq": r.seq, "to_airport": r.to_airport, "by_carrier": r.by_carrier}
               for r in a.routing]
    d = {"awb_no": a.awb_no, "prefix": a.prefix, "origin": a.origin, "destination": a.destination,
         "carrier_code": a.carrier_code, "shipper_name": a.shipper_name, "shipper_address": a.shipper_address,
         "consignee_name": a.consignee_name, "consignee_address": a.consignee_address,
         "consignee_country": a.consignee_country, "consignee_phone": a.consignee_phone,
         "agent_name": a.agent_name, "agent_city": a.agent_city, "agent_iata_code": a.agent_iata_code,
         "agent_account": a.agent_account, "requested_routing": a.requested_routing,
         "accounting_information": a.accounting_information, "currency": a.currency,
         "charges_code": a.charges_code, "wt_val": a.wt_val, "other_charges_pp": a.other_charges_pp,
         "other_charges_cc": a.other_charges_cc, "declared_value_carriage": a.declared_value_carriage,
         "declared_value_customs": a.declared_value_customs, "handling_information": a.handling_information,
         "execution_date": a.execution_date, "status": a.status, "issued_by": a.issued_by,
         "station": a.station, "total_amount": a.total_amount}
    return HTMLResponse(awb_html(d, lines, routing))


@router.get("/print/manifest/{flight_id}", response_class=HTMLResponse)
def print_manifest(flight_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    f = db.query(Flight).get(flight_id)
    if not f:
        raise HTTPException(status_code=404, detail="flight not found")
    from app.models import FlightBooking

    rows = []
    for b in db.query(FlightBooking).filter_by(flight_id=f.id).all():
        a = db.query(Awb).get(b.awb_id)
        rows.append({"awb_no": a.awb_no, "origin": a.origin, "destination": a.destination,
                     "pieces": b.pieces, "weight": b.weight,
                     "description": a.lines[0].description if a.lines else ""})
    label = f"{f.flight_no}/{f.std:%d%b}".upper()
    return HTMLResponse(manifest_html(label, f.origin, f.destination, rows))


@router.get("/print/notoc/{flight_id}", response_class=HTMLResponse)
def print_notoc(flight_id: int, user=Depends(get_current_user), db: Session = Depends(get_db)):
    f = db.query(Flight).get(flight_id)
    if not f:
        raise HTTPException(status_code=404, detail="flight not found")
    entries = [{"uld_tag": e.uld_tag, "un_no": e.un_no, "proper_shipping_name": e.proper_shipping_name,
                "hazard_class": e.hazard_class, "packaging_group": e.packaging_group,
                "quantity": e.quantity, "packing_instruction": e.packing_instruction, "attn": e.attn}
               for e in db.query(NotocEntry).filter_by(flight_id=f.id).all()]
    label = f"{f.flight_no}/{f.std:%d%b}".upper()
    return HTMLResponse(notoc_html(label, f.origin, f.destination, entries))


@router.get("/print/cass/{agent_id}", response_class=HTMLResponse)
def print_cass(agent_id: int, period: str = "2026-11", user=Depends(get_current_user),
               db: Session = Depends(get_db)):
    ag = db.query(CassAgent).get(agent_id)
    if not ag:
        raise HTTPException(status_code=404, detail="agent not found")
    awbs = db.query(Awb).filter(Awb.station == ag.station, Awb.issued_at.like(f"{period}%")).all()
    rows = [{"awb_no": a.awb_no, "weight": a.gross_weight, "amount": a.total_amount,
             "charges": a.wt_val} for a in awbs]
    return HTMLResponse(cass_invoice_html(ag.name, ag.cass_code, period, rows))
