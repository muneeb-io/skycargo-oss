"""Billing router — CASS generation/files, ICH statements, invoices."""
from fastapi import APIRouter, Body, Depends, HTTPException
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from app.auth import get_current_user, require_roles
from app.db import get_db
from app.models import Awb, CassAgent, CassInvoice, IchStatement, Invoice
from app.services import audit, billing

router = APIRouter(tags=["billing"])

ICH_PARTNERS = [
    {"carrier": "020", "owed_to_us": 5200.0, "we_owe": 3180.5},
    {"carrier": "618", "owed_to_us": 0.0, "we_owe": 8104.25},
    {"carrier": "160", "owed_to_us": 2755.75, "we_owe": 2755.75},
]


def _awbs_in_period(db, period, station=None):
    q = db.query(Awb).filter(Awb.issued_at.like(f"{period}%"))
    if station:
        q = q.filter(Awb.station == station)
    return q.all()


@router.post("/billing/cass/generate")
def cass_generate(payload: dict = Body(...), user=Depends(require_roles("ADMIN", "FINANCE")),
                  db: Session = Depends(get_db)):
    period = str(payload.get("period", "")).strip()[:7]
    if not period:
        raise HTTPException(status_code=422, detail="period required (YYYY-MM)")
    agents = db.query(CassAgent).all()
    created = []
    for ag in agents:
        awbs = _awbs_in_period(db, period, station=ag.station)
        if not awbs:
            continue
        inv = CassInvoice(agent_id=ag.id, period=period, awb_count=len(awbs),
                          weight_total=round(sum(a.gross_weight for a in awbs), 1),
                          amount_total=round(sum(a.total_amount for a in awbs), 2))
        db.add(inv)
        for a in awbs:
            db.add(Invoice(kind="CASS", customer=ag.name, awb_no=a.awb_no,
                           amount=a.total_amount, currency=a.currency, period=period))
        created.append(ag.id)
    audit.record(db, user.username, user.role, "BILLING.CASS.GENERATE", "PERIOD", period,
                 after={"agents": len(created)})
    db.commit()
    return {"period": period, "agents": len(created), "first_agent_id": created[0] if created else None}


@router.get("/billing/cass/{agent_id}/file", response_class=PlainTextResponse)
def cass_file(agent_id: int, period: str = None, user=Depends(get_current_user),
              db: Session = Depends(get_db)):
    ag = db.query(CassAgent).get(agent_id)
    if not ag:
        raise HTTPException(status_code=404, detail="agent not found")
    period = period or "2026-11"
    awbs = _awbs_in_period(db, period, station=ag.station)
    rows = [{"awb_no": a.awb_no, "weight": a.gross_weight, "amount": a.total_amount,
             "charges": a.wt_val} for a in awbs]
    return PlainTextResponse(billing.cass_file_text(ag.cass_code, ag.name, period, rows))


@router.post("/billing/ich/generate")
def ich_generate(payload: dict = Body(...), user=Depends(require_roles("ADMIN", "FINANCE")),
                 db: Session = Depends(get_db)):
    period = str(payload.get("period", "")).strip()[:7] or "2026-11"
    lines = billing.ich_netting(ICH_PARTNERS)
    st = IchStatement(period=period, currency="USD", lines=lines,
                      net_total=round(sum(l["net"] for l in lines), 2))
    db.add(st)
    audit.record(db, user.username, user.role, "BILLING.ICH.GENERATE", "PERIOD", period,
                 after={"net_total": st.net_total})
    db.commit()
    return {"id": st.id, "period": period, "lines": lines, "net_total": st.net_total}


@router.get("/billing/invoices")
def invoices(kind: str = None, user=Depends(get_current_user), db: Session = Depends(get_db)):
    q = db.query(Invoice).order_by(Invoice.id.desc())
    if kind:
        q = q.filter_by(kind=kind.upper()[:8])
    return [{"id": i.id, "kind": i.kind, "customer": i.customer, "awb_no": i.awb_no,
             "amount": i.amount, "currency": i.currency, "period": i.period} for i in q.limit(200)]


@router.get("/billing/cass")
def cass_agents(user=Depends(get_current_user), db: Session = Depends(get_db)):
    return [{"id": a.id, "name": a.name, "cass_code": a.cass_code, "station": a.station}
            for a in db.query(CassAgent).all()]
