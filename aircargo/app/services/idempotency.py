"""FIX A9 (CWE-406): idempotency for state-changing requests.
A client sends Idempotency-Key; the first response is stored and replays are
served from the store — network retries and double-clicks can no longer cause
double allocation / double issuance."""
import hashlib
import json

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import IdempotencyKey


def request_hash(payload) -> str:
    return hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()


def replay_or_begin(db: Session, key: str, endpoint: str, payload):
    """Returns (existing_row_or_None, request_hash)."""
    if not key or not str(key).strip():
        raise HTTPException(status_code=428,
                            detail="Idempotency-Key header required for this operation")
    key = str(key).strip()[:64]
    rh = request_hash(payload)
    row = db.query(IdempotencyKey).filter_by(key=key, endpoint=endpoint).first()
    if row:
        if row.request_hash != rh:
            raise HTTPException(status_code=409,
                                detail="Idempotency-Key reused with a different payload")
        return row, rh
    return None, rh


def store(db: Session, key: str, endpoint: str, rh: str, status: int, response: dict):
    db.add(IdempotencyKey(key=str(key).strip()[:64], endpoint=endpoint, request_hash=rh,
                          response_status=status, response_json=response))
    db.commit()
