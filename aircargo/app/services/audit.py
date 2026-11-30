"""Tamper-evident audit trail: every mutation is chained with SHA-256 over
(prev_hash + canonical payload), so any historical edit is detectable."""
import hashlib
import json
import threading
from datetime import datetime, timezone

_lock = threading.Lock()
GENESIS = "0" * 64


def _canonical(actor, role, action, entity_type, entity_id, before, after, ts) -> str:
    # Normalize to naive-UTC so the hash computed at write time (tz-aware)
    # matches the hash recomputed at verify time (SQLite returns naive).
    if getattr(ts, "tzinfo", None) is not None:
        ts = ts.astimezone(timezone.utc).replace(tzinfo=None)
    payload = {
        "ts": ts.isoformat(),
        "actor": actor,
        "role": role,
        "action": action,
        "entity_type": entity_type,
        "entity_id": str(entity_id),
        "before": before,
        "after": after,
    }
    return json.dumps(payload, sort_keys=True, default=str)


def record(db, actor, role, action, entity_type, entity_id, before=None, after=None, ip=None):
    from app.models import AuditLog

    with _lock:
        prev = db.query(AuditLog).order_by(AuditLog.id.desc()).first()
        prev_hash = prev.hash if prev else GENESIS
        ts = datetime.now(timezone.utc)
        body = _canonical(actor, role, action, entity_type, entity_id, before, after, ts)
        h = hashlib.sha256((prev_hash + body).encode()).hexdigest()
        row = AuditLog(
            ts=ts, actor=actor, role=role, action=action,
            entity_type=entity_type, entity_id=str(entity_id),
            before_json=json.dumps(before, default=str) if before is not None else None,
            after_json=json.dumps(after, default=str) if after is not None else None,
            ip=ip, prev_hash=prev_hash, hash=h,
        )
        db.add(row)
        db.flush()
        return row


def verify(db):
    """Returns (valid, count, first_bad_id_or_None)."""
    from app.models import AuditLog

    prev_hash = GENESIS
    count = 0
    for row in db.query(AuditLog).order_by(AuditLog.id).all():
        body = _canonical(row.actor, row.role, row.action, row.entity_type, row.entity_id,
                          json.loads(row.before_json) if row.before_json else None,
                          json.loads(row.after_json) if row.after_json else None, row.ts)
        expect = hashlib.sha256((prev_hash + body).encode()).hexdigest()
        if row.prev_hash != prev_hash or row.hash != expect:
            return False, count, row.id
        prev_hash = row.hash
        count += 1
    return True, count, None
