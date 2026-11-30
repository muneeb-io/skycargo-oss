"""Locks router — acquire / heartbeat / release of record-level edit locks."""
from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.db import get_db
from app.models import EditLock
from app.services import locks
from app.services.locks import LockBusy

router = APIRouter(tags=["locks"])


@router.post("/locks/acquire")
def acquire(payload: dict = Body(...), user=Depends(get_current_user), db: Session = Depends(get_db)):
    ttl = int(payload.get("ttl") or 120)
    try:
        row = locks.acquire(db, str(payload.get("resource_type", "AWB")).upper()[:16],
                            payload.get("resource_id"), user.username, ttl=ttl, station=user.station)
    except LockBusy as e:
        raise HTTPException(status_code=409,
                            detail={"holder": e.holder, "expires_at": e.expires_at.isoformat()})
    return {"lock_token": row.lock_token, "holder": row.holder, "expires_at": row.expires_at.isoformat()}


@router.post("/locks/heartbeat")
def heartbeat(payload: dict = Body(...), user=Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.query(EditLock).filter_by(lock_token=payload.get("lock_token", "")).first()
    if not row:
        raise HTTPException(status_code=404, detail="lock not found")
    if row.holder != user.username:
        raise HTTPException(status_code=403, detail="not the lock holder")
    locks.acquire(db, row.resource_type, row.resource_id, user.username, ttl=int(payload.get("ttl") or 120))
    return {"renewed": True}


@router.post("/locks/release")
def release(payload: dict = Body(...), user=Depends(get_current_user), db: Session = Depends(get_db)):
    # FIX A13: token + holder both enforced server-side.
    try:
        locks.release(db, str(payload.get("resource_type", "AWB")).upper()[:16],
                      payload.get("resource_id"), token=payload.get("lock_token"),
                      holder=user.username)
    except KeyError:
        raise HTTPException(status_code=404, detail="no active lock")
    except locks.LockPermission as e:
        raise HTTPException(status_code=403, detail=str(e))
    return {"released": True}
