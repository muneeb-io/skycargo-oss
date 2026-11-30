"""SITA gateway administration — ADMIN role only (function-level authz).

The routing table and partner registry are the anti-spoofing backbone:
inbound frames are only accepted from registered partner addresses, and
outbound routing is fully database-driven. No public/unauthenticated lookup
exists — address enumeration is impossible (pentest: SITA harvesting).
"""
from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from app.auth import require_roles
from app.db import get_db
from app.edi import gateway
from app.edi.pii import sanitize
from app.models import Partner, RoutingRule, SitaConfig

router = APIRouter(prefix="/sita", tags=["sita"],
                   dependencies=[Depends(require_roles("ADMIN"))])


def _r(r: RoutingRule):
    return {"id": r.id, "message_type": r.message_type, "carrier_code": r.carrier_code,
            "station": r.station, "destination_sita": r.destination_sita,
            "transport": r.transport, "active": r.active}


@router.get("/routing")
def list_routes(db: Session = Depends(get_db)):
    return [_r(r) for r in db.query(RoutingRule).order_by(RoutingRule.message_type).all()]


@router.post("/routing", status_code=201)
def add_route(payload: dict = Body(...), db: Session = Depends(get_db)):
    mt = str(payload.get("message_type", "")).upper()
    dest = str(payload.get("destination_sita", "")).upper()
    if mt not in imp_TYPES():
        raise HTTPException(status_code=422, detail=f"unknown message type {mt}")
    if not gateway.valid_address(dest):
        raise HTTPException(status_code=422, detail="invalid SITA destination address")
    r = RoutingRule(message_type=mt,
                    carrier_code=str(payload.get("carrier_code", "")).upper()[:3],
                    station=str(payload.get("station", "")).upper()[:3],
                    destination_sita=dest,
                    transport=str(payload.get("transport", "CONSOLE")).upper())
    if r.transport not in ("CONSOLE", "SMTP", "MQ"):
        raise HTTPException(status_code=422, detail="transport must be CONSOLE|SMTP|MQ")
    db.add(r)
    from app.services import audit
    audit.record(db, "admin", "ADMIN", "SITA.ROUTE.ADD", "ROUTING", str(r.id),
                 after=sanitize({"type": mt, "dest": dest, "transport": r.transport}))
    db.commit()
    return _r(r)


def imp_TYPES():
    return set(imp.MESSAGE_TYPES) | {"XFWB", "XFZB", "XFFM", "XFHL", "XFNM", "XCSN", "XSDG"}


@router.put("/routing/{route_id}")
def update_route(route_id: int, payload: dict = Body(...), db: Session = Depends(get_db)):
    r = db.query(RoutingRule).get(route_id)
    if not r:
        raise HTTPException(status_code=404, detail="route not found")
    if "destination_sita" in payload:
        dest = str(payload["destination_sita"]).upper()
        if not gateway.valid_address(dest):
            raise HTTPException(status_code=422, detail="invalid SITA destination address")
        r.destination_sita = dest
    if "transport" in payload:
        if str(payload["transport"]).upper() not in ("CONSOLE", "SMTP", "MQ"):
            raise HTTPException(status_code=422, detail="invalid transport")
        r.transport = str(payload["transport"]).upper()
    if "active" in payload:
        r.active = bool(payload["active"])
    db.commit()
    return _r(r)


@router.delete("/routing/{route_id}")
def delete_route(route_id: int, db: Session = Depends(get_db)):
    r = db.query(RoutingRule).get(route_id)
    if not r:
        raise HTTPException(status_code=404, detail="route not found")
    db.delete(r)
    db.commit()
    return {"deleted": route_id}


@router.get("/partners")
def list_partners(db: Session = Depends(get_db)):
    return [{"id": p.id, "name": p.name, "kind": p.kind, "carrier_code": p.carrier_code,
             "sita_address": p.sita_address, "active": p.active}
            for p in db.query(Partner).all()]


@router.post("/partners", status_code=201)
def add_partner(payload: dict = Body(...), db: Session = Depends(get_db)):
    addr = str(payload.get("sita_address", "")).upper()
    if not gateway.valid_address(addr):
        raise HTTPException(status_code=422, detail="invalid SITA address")
    if db.query(Partner).filter_by(sita_address=addr).first():
        raise HTTPException(status_code=409, detail="address already registered")
    p = Partner(name=str(payload.get("name", "PARTNER"))[:120],
                kind=str(payload.get("kind", "AIRLINE")),
                carrier_code=str(payload.get("carrier_code", "")).upper()[:3],
                sita_address=addr)
    db.add(p)
    db.commit()
    return {"id": p.id, "sita_address": p.sita_address}


@router.get("/config")
def get_config(db: Session = Depends(get_db)):
    """Redacted: secret rows never leave the server (key material, passwords)."""
    return [{"key": c.key, "value": ("***" if c.secret else c.value)}
            for c in db.query(SitaConfig).all()]


@router.put("/config/{key}")
def set_config(key: str, payload: dict = Body(...), db: Session = Depends(get_db)):
    if len(key) > 48 or not key.replace("_", "").isalnum():
        raise HTTPException(status_code=422, detail="invalid config key")
    c = db.query(SitaConfig).filter_by(key=key).first()
    if c:
        c.value = str(payload.get("value", ""))
    else:
        c = SitaConfig(key=key, value=str(payload.get("value", "")),
                       secret=bool(payload.get("secret", False)))
        db.add(c)
    db.commit()
    return {"key": key, "stored": True}


@router.get("/status")
def gateway_status():
    """Non-secret operational booleans — safe to expose to admins."""
    return {"test_mode": gateway.test_mode(), "real_send_enabled": gateway.real_send_enabled(),
            "send_mode": gateway.send_mode()}


# ---------------------------------------------------------------- protocol
# Open-source operator choice (Admin → Protocol in the UI): which outbound
# cargo protocol carries partner messaging. BACKEND setting by design —
# CIMP = SITA Type B, ONE_RECORD = IATA ONE Record REST publishing,
# BOTH = cutover/dual-run. Changes are audit-logged.

@router.get("/protocol")
def get_protocol(db: Session = Depends(get_db)):
    pm = gateway.protocol_mode(db)
    return {
        "protocol_mode": pm,
        "allowed": list(gateway.PROTOCOL_MODES),
        "effect": {
            "CIMP": "Outbound FWB/FHL/FSU/FMA queued to the SITA Type B outbox. ONE Record REST API stays available for query partners.",
            "ONE_RECORD": "SITA Type B outbox bypassed; messages kept in the immutable log with transport=ONERECORD and served via the ONE Record API.",
            "BOTH": "Dual-run — SITA Type B queueing AND ONE Record publishing stay active together.",
        },
        "wants_cimp": gateway.wants_cimp(pm),
        "wants_one_record": gateway.wants_one_record(pm),
    }


@router.put("/protocol")
def set_protocol(payload: dict = Body(...), db: Session = Depends(get_db)):
    mode = str(payload.get("protocol_mode", "")).upper()
    if mode not in gateway.PROTOCOL_MODES:
        raise HTTPException(status_code=422,
                            detail=f"protocol_mode must be one of {list(gateway.PROTOCOL_MODES)}")
    before = gateway.protocol_mode(db)
    row = db.query(SitaConfig).filter_by(key="protocol_mode").first()
    if row:
        row.value = mode
    else:
        db.add(SitaConfig(key="protocol_mode", value=mode, secret=False))
    from app.services import audit
    audit.record(db, "admin", "ADMIN", "SITA.PROTOCOL_MODE", "CONFIG", "protocol_mode",
                 before={"mode": before}, after={"mode": mode})
    db.commit()
    return {"protocol_mode": mode, "previous": before}
