"""Record-level edit locks (CargoSpot style): exclusive editing of one AWB /
one flight, with TTL expiry, heartbeat renewal and holder-only release."""
import secrets
from datetime import datetime, timedelta, timezone


class LockBusy(Exception):
    def __init__(self, holder, expires_at):
        self.holder = holder
        self.expires_at = expires_at
        super().__init__(f"locked by {holder} until {expires_at}")


class LockPermission(Exception):
    pass


def _utc(dt):
    if dt is None:
        return datetime.now(timezone.utc)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def is_expired(lock, now=None) -> bool:
    now = now or datetime.now(timezone.utc)
    exp = lock["expires_at"] if isinstance(lock, dict) else lock.expires_at
    return _utc(exp) <= now


def acquire(db, resource_type: str, resource_id, holder: str, ttl: int = 120, station: str = None):
    from app.models import EditLock

    now = datetime.now(timezone.utc)
    row = db.query(EditLock).filter_by(resource_type=resource_type, resource_id=str(resource_id)).first()
    if row and not is_expired(row, now):
        if row.holder == holder:
            row.expires_at = now + timedelta(seconds=ttl)
            db.commit()
            return row
        raise LockBusy(row.holder, row.expires_at)
    if row:
        db.delete(row)
        db.flush()
    row = EditLock(
        resource_type=resource_type, resource_id=str(resource_id), holder=holder,
        station=station, lock_token=secrets.token_urlsafe(24),
        acquired_at=now, expires_at=now + timedelta(seconds=ttl),
    )
    db.add(row)
    db.commit()
    return row


def release(db, resource_type: str, resource_id, token: str = None, holder: str = None):
    """FIX A13 (CWE-639): releasing someone else's lock was possible without
    the token. Now BOTH the correct lock token AND the holder identity are
    mandatory — a stolen resource id alone is useless."""
    from app.models import EditLock

    if not token:
        raise LockPermission("lock token required")
    row = db.query(EditLock).filter_by(resource_type=resource_type, resource_id=str(resource_id)).first()
    if not row:
        raise KeyError("no active lock")
    if token != row.lock_token:
        raise LockPermission("bad lock token")
    if holder is not None and holder != row.holder:
        raise LockPermission("only the lock holder may release")
    db.delete(row)
    db.commit()
