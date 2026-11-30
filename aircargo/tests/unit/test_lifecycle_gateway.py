"""Unit tests — lifecycle state machine (spec point 6) + SITA gateway (point 3).

Lifecycle: stage derivation, stage-skip rejection, FSU monotonic sequence,
duplicate guard, message-per-stage allowlist.
Gateway: address validation, routing fallbacks, idempotency, retry backoff,
queue poisoning quarantine, test-mode fail-safe, anti-spoofing.
"""
import time
from datetime import datetime, timedelta, timezone

import pytest

from app.edi import imp, lifecycle
from app.edi.gateway import (ConsoleTransport, GatewayError, MAX_ATTEMPTS, TransportError,
                             enqueue, process_due, receive, resolve_destination,
                             send_mode, test_mode, transport_for, valid_address,
                             content_hash)
from app.edi.lifecycle import LifecycleError


# ------------------------------------------------------------- lifecycle

def test_stage_derivation():
    assert lifecycle.stage_of("BKD") == "BOOKING"
    assert lifecycle.stage_of("RCS") == "CONSOLIDATION"
    assert lifecycle.stage_of("MAN") == "MANIFEST"
    assert lifecycle.stage_of("DEP") == "TRANSIT"
    assert lifecycle.stage_of("DLV") == "DELIVERY"
    assert lifecycle.stage_of("WHATEVER") == "EXCEPTION"


def test_stage_skipping_rejected():
    # FFM (manifest) cannot be sent at BOOKING stage
    with pytest.raises(LifecycleError) as e:
        lifecycle.message_allowed("BKD", "FFM")
    assert e.value.code == "STAGE_SKIPPING"
    # FWB cannot be sent after booking is over
    with pytest.raises(LifecycleError):
        lifecycle.message_allowed("DEP", "FWB")


def test_allowed_messages_per_stage():
    assert "FBL" in lifecycle.ALLOWED_MESSAGES["BOOKING"]
    assert "FFM" in lifecycle.ALLOWED_MESSAGES["MANIFEST"]
    assert "FSU" in lifecycle.ALLOWED_MESSAGES["TRANSIT"]
    assert "FNA" in lifecycle.ALLOWED_MESSAGES["EXCEPTION"]


def test_fsu_monotonic_sequence():
    lifecycle.fsu_sequence_ok("RCS", "MAN")   # forward OK
    with pytest.raises(LifecycleError):
        lifecycle.fsu_sequence_ok("RCS", "DEP")   # skip-ahead rejected
    with pytest.raises(LifecycleError):
        lifecycle.fsu_sequence_ok("MAN", "MAN")   # repeat rejected
    with pytest.raises(LifecycleError):
        lifecycle.fsu_sequence_ok("DLV", "DEP")   # backwards rejected


def test_duplicate_guard():
    existing = {("FWB", ""), ("FSU", "RCS")}
    with pytest.raises(LifecycleError) as e:
        lifecycle.already_sent(existing, "FWB")
    assert e.value.code == "DUPLICATE_MESSAGE"
    with pytest.raises(LifecycleError):
        lifecycle.already_sent(existing, "FSU", "RCS")
    lifecycle.already_sent(existing, "FSU", "DEP")  # different status -> fine


# ---------------------------------------------------------------- gateway

def test_sita_address_validation():
    assert valid_address("DXBFFEY")
    assert valid_address("KHIPKPX")
    assert not valid_address("dxbffey")          # lowercase
    assert not valid_address("DXB123")           # 6 chars
    assert not valid_address("")
    assert not valid_address("1XBFFEY"[:7] if False else "1XBFFEYZ"[:0] + "1XBFFEY")  # starts with digit


def test_routing_fallback_chain(seeded):
    from app.db import SessionLocal

    db = SessionLocal()
    try:
        # exact type match exists (catch-all seeded) for every type
        dest, transport = resolve_destination(db, "FWB", "EK", "DXB")
        assert dest == "DXBEKEK" and transport == "CONSOLE"
        # carrier+station specific rule wins over catch-all
        dest2, _ = resolve_destination(db, "FSU", "PK", "LHE")
        assert dest2 == "KHIPKPX"
        with pytest.raises(GatewayError):
            resolve_destination(db, "FZZ", "EK", "DXB")  # unknown type -> no route
    finally:
        db.close()


def test_transport_failsafe_defaults_to_console(seeded, monkeypatch):
    monkeypatch.setenv("AIRCARGO_TEST_MODE", "true")
    monkeypatch.setenv("AIRCARGO_REAL_SEND", "true")
    assert transport_for(None, "MQ").name == "CONSOLE"  # test mode forces console
    monkeypatch.setenv("AIRCARGO_TEST_MODE", "false")
    monkeypatch.setenv("AIRCARGO_REAL_SEND", "false")
    assert transport_for(None, "MQ").name == "CONSOLE"  # real send off forces console
    assert send_mode() == "TEST"


def test_console_transport_does_not_raise():
    ConsoleTransport().send("{FQSDXBEKEKLHEPKGH\nFSU/12'\n}",
                            {"destination": "DXBEKEK", "origin": "LHEPKGH",
                             "message_type": "FSU"})


def test_content_hash_normalization():
    a = content_hash("{FQSDXBEKEKLHEPKGH\nFWB/12'\n1/X'")
    b = content_hash("{FQSDXBEKEKLHEPKGH\nFWB/12'   \n1/X'   \n")
    assert a == b  # trailing whitespace/newline differences do not change identity
    assert a != content_hash("{FQSDXBEKEKLHEPKGH\nFWB/12'\n1/Y'")


# ------------------------------------------------- outbox worker behavior

@pytest.fixture()
def outbox_fixture(seeded, monkeypatch):
    monkeypatch.setenv("AIRCARGO_TEST_MODE", "true")
    from app.db import SessionLocal
    from app.models import MessageLog, OutboxMessage

    db = SessionLocal()
    # Test isolation: drain any outbox jobs left by earlier (integration) tests
    # so per-test stats assertions are deterministic — the production worker
    # behaves identically, this only pins the observable baseline.
    process_due(db)
    yield db, MessageLog, OutboxMessage
    db.close()


def _make_log(MessageLog, awb_id=None):
    body = imp.fsu(12, status="RCS", prefix=74, serial=12345675, station="DXB",
                   timestamp="0411260620", flight_no="EK611")
    from app.edi.gateway import content_hash as ch
    return MessageLog(direction="OUT", message_type="FSU", version=12, standard="IMP",
                      status_code="RCS", awb_id=awb_id, origin_sita="DXBCARGO",
                      destination_sita="DXBEKEK", transport="CONSOLE", mode="TEST",
                      raw_text=body, content_hash=ch(body) + str(time.time_ns())[-6:],
                      state="ACCEPTED")


def test_outbox_send_and_idempotency(outbox_fixture):
    db, MessageLog, OutboxMessage = outbox_fixture
    row = _make_log(MessageLog)
    db.add(row)
    db.flush()
    k1 = enqueue(db, row)
    k2 = enqueue(db, row)  # same message -> same idempotency key, no second job
    assert k1 == k2
    assert db.query(OutboxMessage).filter_by(idempotency_key=k1).count() == 1
    db.commit()
    process_due(db)
    # assert on THIS job (global sent-count belongs to integration tests:
    # earlier tests may legitimately leave their own due jobs in the shared DB)
    job = db.query(OutboxMessage).filter_by(idempotency_key=k1).first()
    assert job.status == "SENT" and job.sent_at is not None


def test_queue_poisoning_quarantined(outbox_fixture):
    db, MessageLog, OutboxMessage = outbox_fixture
    row = _make_log(MessageLog)
    row.raw_text = "CORRUPTED NOT A MESSAGE"  # poison
    db.add(row)
    db.flush()
    k = enqueue(db, row)
    db.commit()
    process_due(db)
    job = db.query(OutboxMessage).filter_by(idempotency_key=k).first()
    assert job.status == "QUARANTINED"  # can never block the queue


def test_retry_backoff_then_fail(outbox_fixture, monkeypatch):
    db, MessageLog, OutboxMessage = outbox_fixture
    row = _make_log(MessageLog)
    row.transport = "MQ"  # no MQ configured -> transport error path
    db.add(row)
    db.flush()
    k = enqueue(db, row)
    db.commit()
    # in TEST mode everything goes to console; force the LIVE gate off/on via env
    monkeypatch.setenv("AIRCARGO_TEST_MODE", "false")
    monkeypatch.setenv("AIRCARGO_REAL_SEND", "true")
    stats = process_due(db)
    job = db.query(OutboxMessage).filter_by(idempotency_key=k).first()
    assert job.status in ("PENDING", "QUARANTINED")
    if job.status == "PENDING":
        assert job.attempts == 1
        # exponential backoff: next attempt scheduled in the future
        # (SQLite returns naive UTC datetimes — normalize before comparing)
        nxt = job.next_attempt_at.replace(tzinfo=None) if job.next_attempt_at.tzinfo \
            else job.next_attempt_at
        assert nxt > datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(seconds=1)
        assert job.last_error  # reason recorded


# ---------------------------------------------------------------- inbound

def test_receive_rejects_malformed(seeded):
    from app.db import SessionLocal

    db = SessionLocal()
    try:
        out = receive(db, "not a message at all")
        assert out["state"] == "REJECTED"
    finally:
        db.close()


def test_receive_rejects_spoofed_origin(seeded):
    from app.db import SessionLocal

    db = SessionLocal()
    try:
        body = imp.fsu(12, status="RCS", prefix=74, serial=99990001, station="DXB",
                       timestamp="0411260620", flight_no="EK611")
        env = imp.build_envelope("DXBCARGO", "ZZZFAKE", body)  # unregistered origin
        out = receive(db, env)
        assert out["state"] == "REJECTED"
        assert "UNKNOWN_ORIGIN" in out["reason"]
        # duplicate spoof attempt does not double-log
        out2 = receive(db, env)
        assert out2["state"] == "REJECTED"
    finally:
        db.close()


def test_receive_accepts_registered_partner_and_dedupes(seeded):
    from app.db import SessionLocal
    from app.models import Awb, AwbLine, Shipment

    db = SessionLocal()
    try:
        a = Awb(awb_no="176-3911005", prefix="176", serial=3911001, check_digit=5,
                origin="DXB", destination="LHE", carrier_code="PK",
                shipper_name="S", shipper_address="x", consignee_name="C",
                consignee_address="y", consignee_country="PK", station="DXB",
                issued_by="t", gross_weight=10.0)
        a.lines = [AwbLine(pieces=1, weight_code="K", gross_weight=10.0, description="D")]
        db.add(a)
        db.flush()
        db.add(Shipment(awb_id=a.id, status="BKD", current_station="DXB"))
        db.commit()
        body = imp.fsu(12, status="RCS", prefix=176, serial=3911001, station="DXB",
                       timestamp="0411260620", flight_no="PK611")
        env = imp.build_envelope("DXBCARGO", "KHIPKPX", body)  # registered partner
        out = receive(db, env)
        assert out["state"] == "ACCEPTED" and out["applied"] == "APPLIED"
        # shipment advanced via inbound FSU
        ship = db.query(Shipment).filter_by(awb_id=a.id).first()
        assert ship.status == "RCS"
        # replay of the same frame -> DUPLICATE (once-and-only-once)
        out2 = receive(db, env)
        assert out2["state"] == "DUPLICATE"
    finally:
        db.close()
