"""Auth router — login issues JWT.
FIX A7 (CWE-307): brute-force protection in two layers —
  1) per (username, ip) sliding-window limiter (fast, in-memory),
  2) persistent per-user lockout in the DB after 5 failures (15 min)."""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Body, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.auth import create_token, jwt_secret, verify_password
from app.db import get_db
from app.models import User
from app.ratelimit import LOGIN_LIMITER
from app.services import audit

router = APIRouter(tags=["auth"])


@router.post("/auth/login")
def login(payload: dict = Body(...), request: Request = None, db: Session = Depends(get_db)):
    username = str(payload.get("username") or "").strip()
    password = str(payload.get("password") or "")
    ip = request.client.host if request and request.client else "unknown"
    if not LOGIN_LIMITER.hit(f"{username}|{ip}"):
        raise HTTPException(status_code=429, detail="Too many login attempts, retry later")
    user = db.query(User).filter_by(username=username).first()
    now = datetime.now(timezone.utc)
    if user and user.locked_until:
        locked_until = user.locked_until if user.locked_until.tzinfo else user.locked_until.replace(tzinfo=timezone.utc)
        if locked_until > now:
            raise HTTPException(status_code=423, detail="Account temporarily locked (too many failed logins)")
        user.locked_until = None
        user.failed_logins = 0
    if not user or not user.active or not verify_password(password, user.password_hash):
        if user:
            user.failed_logins = (user.failed_logins or 0) + 1
            if user.failed_logins >= 5:
                user.locked_until = now + timedelta(minutes=15)
                user.failed_logins = 0
            db.commit()
        raise HTTPException(status_code=401, detail="Invalid credentials")
    user.failed_logins = 0
    db.commit()
    token = create_token({"sub": user.username, "role": user.role, "station": user.station},
                         secret=jwt_secret())
    audit.record(db, user.username, user.role, "AUTH.LOGIN", "USER", user.username, ip=ip)
    db.commit()
    return {"access_token": token, "token_type": "bearer", "role": user.role, "station": user.station}
