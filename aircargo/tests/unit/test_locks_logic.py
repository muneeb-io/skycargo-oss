"""Unit tests — record lock expiry logic (CargoSpot-style exclusive editing)."""
from datetime import datetime, timedelta, timezone

from app.services.locks import is_expired


def test_expired_lock():
    now = datetime.now(timezone.utc)
    assert is_expired({"expires_at": now - timedelta(seconds=1)}, now)


def test_live_lock():
    now = datetime.now(timezone.utc)
    assert not is_expired({"expires_at": now + timedelta(seconds=60)}, now)


def test_naive_timestamp_treated_as_utc():
    now = datetime.now(timezone.utc)
    naive = (now + timedelta(seconds=60)).replace(tzinfo=None)
    assert not is_expired({"expires_at": naive}, now)
