"""Coverage completion tests — security-adjacent modules (pii, ratelimit
factory) and the dispatch pipeline (IMP + XML send paths, auto-FSU)."""
import logging

import pytest

from app.edi import imp
from app.edi.dispatch import send_imp, send_xml, DuplicateSendError
from app.edi.pii import PIIFilter, log_event, sanitize, safe_log_exception
from app.edi.lifecycle import LifecycleError


# ------------------------------------------------------------------ pii

def test_sanitize_masks_pii_keys():
    d = {"shipper_name": "Acme Ltd", "consignee_phone": "923001234567",
         "safe": "visible"}
    out = sanitize(d)
    assert out["shipper_name"] == "***PII***"
    assert out["consignee_phone"] == "***PII***"
    assert out["safe"] == "visible"


def test_sanitize_masks_emails_and_long_digits_in_text():
    out = sanitize("contact ops@example.com or +923001234567")
    assert "ops@example.com" not in out
    assert "923001234567" not in out


def test_sanitize_recurses_lists_and_dicts():
    out = sanitize({"rows": [{"email": "a@b.com"}, 1, "x"]})
    assert out["rows"][0]["email"] == "***PII***"
    assert out["rows"][1] == 1


def test_pii_filter_masks_log_records():
    f = PIIFilter()
    # the filter masks emails and long digit runs (phones/cards) in free text;
    # PII-NAMED keys are masked by sanitize() on structured payloads
    rec = logging.LogRecord("t", logging.INFO, __file__, 1,
                            "contact %s phone %s", ("ops@corp.com", "923001234567"), None)
    assert f.filter(rec) is True
    msg = rec.getMessage()
    assert "ops@corp.com" not in msg and "923001234567" not in msg
    # structured path: sanitize() masks key-named PII
    assert sanitize({"password": "hunter2"})["password"] == "***PII***"


def test_log_event_and_safe_log_exception_do_not_raise(caplog):
    log_event("t.event", shipper_name="MASKED-PLEASE")
    class _Req:
        url = type("U", (), {"path": "/x"})()
    safe_log_exception(_Req(), RuntimeError("boom"))


# ------------------------------------------------------------- ratelimit

def test_factory_returns_redis_window_when_distributed():
    from app.ratelimit import RedisWindow, limiter

    assert isinstance(limiter(5, 60, distributed=True), RedisWindow)


def test_factory_returns_memory_window_without_redis(monkeypatch):
    from app.ratelimit import SlidingWindow, limiter

    assert isinstance(limiter(5, 60, distributed=False), SlidingWindow)


def test_redis_window_reset(monkeypatch):
    from fakeredis import FakeStrictRedis
    import app.ratelimit as rl

    monkeypatch.setattr(rl, "_redis", FakeStrictRedis(), raising=False)
    monkeypatch.setattr(rl, "_redis_tried", True, raising=False)
    w = rl.RedisWindow(limit=1, window_seconds=60, prefix="rst")
    assert w.hit("u") and not w.hit("u")
    w.reset("u")
    assert w.hit("u")


# -------------------------------------------------------------- dispatch

@pytest.fixture()
def awb_env(seeded):
    """Creates an AWB + shipment directly in the DB for dispatch tests
    (unique serial per test — the shared session-scoped DB is append-heavy)."""
    import time as _time

    from app.db import SessionLocal
    from app.models import Awb, AwbLine, Shipment

    db = SessionLocal()
    serial = 3912000 + int(_time.time_ns() % 100000)
    a = Awb(awb_no=f"176-{serial}", prefix="176", serial=serial,
            check_digit=serial % 7, origin="DXB", destination="LHE",
            carrier_code="EK", shipper_name="S", shipper_address="x",
            consignee_name="C", consignee_address="y", consignee_country="PK",
            currency="USD", wt_val="PP", station="DXB", issued_by="t",
            gross_weight=120.0, declared_value_carriage="NVD")
    a.lines = [AwbLine(pieces=2, weight_code="K", gross_weight=120.0,
                       description="DISPATCH TEST")]
    db.add(a)
    db.flush()
    db.add(Shipment(awb_id=a.id, status="BKD", current_station="DXB"))
    db.commit()
    yield db, a
    db.close()


class _U:
    username, role, station = "ops.dxb", "OPS", "DXB"


def test_send_imp_full_flow(awb_env):
    from app.models import Shipment

    db, a = awb_env
    ship = db.query(Shipment).filter_by(awb_id=a.id).first()
    out = send_imp(db, msg_type="FWB", user=_U(), awb=a, shipment=ship, version=12)
    assert out["type"] == "FWB" and out["mode"] == "TEST"
    assert "FWB/" in out["body"]
    # duplicate guard: second FWB for same AWB -> LifecycleError
    with pytest.raises(LifecycleError) as e:
        send_imp(db, msg_type="FWB", user=_U(), awb=a, shipment=ship, version=12)
    assert e.value.code == "DUPLICATE_MESSAGE"


def test_send_imp_fsu_sequence(awb_env):
    from app.models import Shipment

    db, a = awb_env
    ship = db.query(Shipment).filter_by(awb_id=a.id).first()
    out = send_imp(db, msg_type="FSU", user=_U(), awb=a, shipment=ship,
                   status_code="RCS", version=12)
    assert out["type"] == "FSU"
    # DEP directly after BKD violates the monotonic chain
    with pytest.raises(LifecycleError):
        send_imp(db, msg_type="FSU", user=_U(), awb=a, shipment=ship,
                 status_code="DEP", version=12)


def test_send_xml_xfwb_pipeline(awb_env):
    from app.models import Shipment

    db, a = awb_env
    ship = db.query(Shipment).filter_by(awb_id=a.id).first()
    payload = {"prefix": a.prefix, "serial": a.serial, "origin": a.origin,
               "destination": a.destination, "shipper_name": "S",
               "consignee_name": "C", "currency": "USD",
               "lines": [{"description": "DISPATCH TEST", "pieces": 2,
                          "gross_weight": 120.0, "weight_code": "K"}],
               "pieces": 2, "weight_kg": 120.0}
    out = send_xml(db, msg_type="XFWB", version="4.00", payload=payload,
                   user=_U(), awb=a)
    assert out["type"] == "XFWB" and out["mode"] == "TEST"
    with pytest.raises(DuplicateSendError):
        send_xml(db, msg_type="XFWB", version="4.00", payload=payload,
                 user=_U(), awb=a)


def test_unknown_message_type_rejected(awb_env):
    from app.models import Shipment

    db, a = awb_env
    ship = db.query(Shipment).filter_by(awb_id=a.id).first()
    with pytest.raises(Exception):
        send_imp(db, msg_type="XXX", user=_U(), awb=a, shipment=ship)
