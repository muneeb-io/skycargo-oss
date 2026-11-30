"""Filings router — PLACI/ACI submissions and regime responses."""
from datetime import datetime, timezone

from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.db import get_db
from app.models import Awb, SecurityFiling
from app.services import audit, filings as filings_svc

router = APIRouter(tags=["filings"])


@router.post("/filings", status_code=201)
def submit(payload: dict = Body(...), user=Depends(get_current_user), db: Session = Depends(get_db)):
    regime = str(payload.get("regime", "")).upper()
    try:
        missing = filings_svc.validate_elements(regime, payload.get("elements"))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    if missing:
        raise HTTPException(status_code=422, detail={"missing": missing})
    a = db.query(Awb).filter_by(awb_no=payload.get("awb_no", "")).first()
    if not a:
        raise HTTPException(status_code=404, detail="AWB not found")
    f = SecurityFiling(awb_id=a.id, regime=regime, status="SUBMITTED",
                       elements=payload.get("elements"), submitted_at=datetime.now(timezone.utc))
    db.add(f)
    db.flush()
    audit.record(db, user.username, user.role, "FILING.SUBMIT", "SECURITY_FILING", str(f.id),
                 after={"awb_no": a.awb_no, "regime": regime})
    db.commit()
    return {"id": f.id, "regime": regime, "status": f.status}


@router.post("/filings/{filing_id}/response")
def respond(filing_id: int, payload: dict = Body(...), user=Depends(get_current_user),
            db: Session = Depends(get_db)):
    f = db.query(SecurityFiling).get(filing_id)
    if not f:
        raise HTTPException(status_code=404, detail="filing not found")
    status = str(payload.get("status", "")).upper()[:16]
    if status not in {"CLEARED", "QUERY", "HOLD", "SUBMITTED"}:
        raise HTTPException(status_code=422, detail="status must be CLEARED|QUERY|HOLD|SUBMITTED")
    f.status = status
    f.mrn = payload.get("mrn")
    f.ucr = payload.get("ucr")
    f.control_no = payload.get("control_no")
    f.response = payload
    if status == "CLEARED":
        f.cleared_at = datetime.now(timezone.utc)
    audit.record(db, user.username, user.role, "FILING.RESPONSE", "SECURITY_FILING", str(f.id),
                 after={"status": status, "regime": f.regime})
    db.commit()
    return {"id": f.id, "regime": f.regime, "status": f.status, "mrn": f.mrn, "ucr": f.ucr}


@router.get("/filings")
def list_filings(awb_no: str = None, user=Depends(get_current_user), db: Session = Depends(get_db)):
    q = db.query(SecurityFiling).order_by(SecurityFiling.id.desc())
    if awb_no:
        a = db.query(Awb).filter_by(awb_no=awb_no).first()
        if not a:
            return []
        q = q.filter_by(awb_id=a.id)
    return [{"id": f.id, "regime": f.regime, "status": f.status, "mrn": f.mrn, "ucr": f.ucr}
            for f in q.limit(100)]
