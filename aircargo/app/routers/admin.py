"""Admin router — user management, audit trail, help system."""
from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from app.auth import get_current_user, hash_password, require_roles
from app.db import get_db
from app.models import AuditLog, HelpContent, User
from app.services import audit

router = APIRouter(tags=["admin"])


@router.get("/admin/users")
def list_users(user=Depends(require_roles("ADMIN")), db: Session = Depends(get_db)):
    return [{"id": u.id, "username": u.username, "role": u.role, "station": u.station,
             "active": u.active} for u in db.query(User).all()]


@router.post("/admin/users", status_code=201)
def create_user(payload: dict = Body(...), user=Depends(require_roles("ADMIN")),
                db: Session = Depends(get_db)):
    uname = str(payload.get("username", "")).strip()
    if not uname or not payload.get("password"):
        raise HTTPException(status_code=422, detail="username and password required")
    if db.query(User).filter_by(username=uname).first():
        raise HTTPException(status_code=409, detail="username exists")
    u = User(username=uname, password_hash=hash_password(str(payload["password"])),
             role=str(payload.get("role", "OPS")).upper()[:16],
             station=str(payload.get("station", user.station)).upper()[:3])
    db.add(u)
    db.flush()
    audit.record(db, user.username, user.role, "ADMIN.USER.CREATE", "USER", uname,
                 after={"role": u.role, "station": u.station})
    db.commit()
    return {"id": u.id, "username": u.username, "role": u.role, "station": u.station}


@router.put("/admin/users/{user_id}")
def update_user(user_id: int, payload: dict = Body(...), user=Depends(require_roles("ADMIN")),
                db: Session = Depends(get_db)):
    u = db.query(User).get(user_id)
    if not u:
        raise HTTPException(status_code=404, detail="user not found")
    # FIX A4 (CWE-915): explicit whitelist — blind setattr allowed role/hash
    # tampering. Unknown fields are rejected outright (mass-assignment proof).
    allowed = {"role", "station", "active", "password"}
    unknown = set(payload.keys()) - allowed
    if unknown:
        raise HTTPException(status_code=422, detail=f"fields not editable: {sorted(unknown)}")
    before = {"role": u.role, "station": u.station, "active": u.active}
    if "role" in payload:
        u.role = str(payload["role"]).upper()[:16]
    if "station" in payload:
        u.station = str(payload["station"]).upper()[:3]
    if "active" in payload:
        u.active = bool(payload["active"])
    if "password" in payload:
        u.password_hash = hash_password(str(payload["password"]))
    audit.record(db, user.username, user.role, "ADMIN.USER.UPDATE", "USER", u.username,
                 before=before, after={"role": u.role, "station": u.station, "active": u.active})
    db.commit()
    return {"id": u.id, "username": u.username, "role": u.role}


@router.get("/audit")
def audit_list(limit: int = 100, user=Depends(require_roles("ADMIN")), db: Session = Depends(get_db)):
    rows = db.query(AuditLog).order_by(AuditLog.id.desc()).limit(min(limit, 500)).all()
    return [{"id": r.id, "ts": r.ts.isoformat(), "actor": r.actor, "role": r.role,
             "action": r.action, "entity_type": r.entity_type, "entity_id": r.entity_id,
             "before": r.before_json, "after": r.after_json, "ip": r.ip} for r in rows]


@router.get("/audit/verify")
def audit_verify(user=Depends(require_roles("ADMIN")), db: Session = Depends(get_db)):
    valid, count, first_bad = audit.verify(db)
    return {"valid": valid, "entries": count, "first_bad_id": first_bad}


@router.get("/help")
def help_index(user=Depends(get_current_user), db: Session = Depends(get_db)):
    return [{"screen_key": h.screen_key, "title": h.title}
            for h in db.query(HelpContent).order_by(HelpContent.id).all()]


@router.get("/help/{screen_key}")
def help_screen(screen_key: str, user=Depends(get_current_user), db: Session = Depends(get_db)):
    h = db.query(HelpContent).filter_by(screen_key=screen_key).first()
    if not h:
        raise HTTPException(status_code=404, detail="no help for this screen")
    return {"screen_key": h.screen_key, "title": h.title, "body": h.body_md, "steps": h.steps}
