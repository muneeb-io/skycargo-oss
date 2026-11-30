"""Unit tests — tamper-evident audit trail (SHA-256 hash chain)."""
import pytest
from sqlalchemy import text

from app.db import Base, _new_engine
from app.services import audit


@pytest.fixture()
def eng(tmp_path):
    from app import models  # noqa: F401  (register mappers before create_all)

    e = _new_engine(str(tmp_path / "audit.db"))
    Base.metadata.create_all(e)
    return e


def make_session(eng):
    from sqlalchemy.orm import sessionmaker

    return sessionmaker(bind=eng)()


def test_chain_records_and_verifies(eng):
    db = make_session(eng)
    audit.record(db, "admin", "ADMIN", "AWB.CREATE", "AWB", "176-31000012", after={"a": 1})
    audit.record(db, "ops.dxb", "OPS", "SHIPMENT.TRANSITION", "SHIPMENT", "1", after={"to": "RCS"})
    db.commit()
    ok, n, bad = audit.verify(db)
    assert ok is True
    assert n == 2
    assert bad is None


def test_tamper_detected(eng):
    db = make_session(eng)
    audit.record(db, "admin", "ADMIN", "A", "T", "1", after={"x": 1})
    audit.record(db, "admin", "ADMIN", "B", "T", "2", after={"y": 2})
    db.commit()
    raw = eng.raw_connection()
    cur = raw.cursor()
    cur.execute('UPDATE audit_logs SET after_json=? WHERE id=1', ('{"x":999}',))
    raw.commit()
    cur.close()
    raw.close()
    db.expire_all()
    ok, n, bad = audit.verify(db)
    assert ok is False
    assert bad == 1


def test_chain_links_prev_hash(eng):
    db = make_session(eng)
    r1 = audit.record(db, "u", "OPS", "X", "T", "1")
    r2 = audit.record(db, "u", "OPS", "Y", "T", "2")
    db.commit()
    assert r2.prev_hash == r1.hash
