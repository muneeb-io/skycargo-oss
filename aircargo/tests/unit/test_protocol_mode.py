"""Protocol mode (Admin → Protocol) — the open-source operator choice.

USER FINDING (this round): "ONE Record ek backend setting hai — admin ke
andar C-IMP vs ONE Record ka option do, open source hai to operator ki
marzi". These tests lock the FastAPI side of that contract:

  * /sita/protocol GET/PUT — ADMIN-gated, validated, audit-logged
  * ONE_RECORD mode bypasses the SITA outbox (transport=ONERECORD,
    sita_suppressed=true) while the immutable MessageLog keeps the full
    audit trail and the duplicate guard stays intact
  * CIMP (default) and BOTH keep queueing to the outbox — legacy Type B
    behaviour is untouched after upgrade
"""
import pytest

from app.edi import gateway
from app.edi.dispatch import send_imp


class _U:
    username, role, station = "ops.dxb", "OPS", "DXB"


@pytest.fixture()
def awb_env(seeded):
    """AWB + shipment directly in the DB (unique serial per test)."""
    import time as _time

    from app.db import SessionLocal
    from app.models import Awb, AwbLine, Shipment

    db = SessionLocal()
    serial = 3931000 + int(_time.time_ns() % 100000)
    a = Awb(awb_no=f"176-{serial}", prefix="176", serial=serial,
            check_digit=serial % 7, origin="DXB", destination="LHE",
            carrier_code="EK", shipper_name="S", shipper_address="x",
            consignee_name="C", consignee_address="y", consignee_country="PK",
            currency="USD", wt_val="PP", station="DXB", issued_by="t",
            gross_weight=120.0, declared_value_carriage="NVD")
    a.lines = [AwbLine(pieces=2, weight_code="K", gross_weight=120.0,
                       description="PROTOCOL TEST")]
    db.add(a)
    db.flush()
    db.add(Shipment(awb_id=a.id, status="BKD", current_station="DXB"))
    db.commit()
    yield db, a
    db.close()


def _set_mode(db, mode):
    from app.models import SitaConfig
    row = db.query(SitaConfig).filter_by(key="protocol_mode").first()
    if row:
        row.value = mode
    else:
        db.add(SitaConfig(key="protocol_mode", value=mode, secret=False))
    db.commit()


def _outbox_count(db) -> int:
    from app.models import OutboxMessage
    return db.query(OutboxMessage).count()


# ------------------------------------------------------------- API surface

def test_protocol_api_requires_admin(client, auth):
    r = client.get("/sita/protocol", headers=auth("ops.dxb"))
    assert r.status_code == 403
    r = client.put("/sita/protocol", json={"protocol_mode": "BOTH"}, headers=auth("ops.dxb"))
    assert r.status_code == 403


def test_protocol_default_cimp_and_validation(client, auth):
    r = client.get("/sita/protocol", headers=auth("admin"))
    assert r.status_code == 200
    body = r.json()
    assert body["protocol_mode"] == "CIMP"
    assert set(body["allowed"]) == {"CIMP", "ONE_RECORD", "BOTH"}

    r = client.put("/sita/protocol", json={"protocol_mode": "SMTP"}, headers=auth("admin"))
    assert r.status_code == 422


def test_protocol_put_audit_logged(client, auth):
    hdr = auth("admin")
    r = client.put("/sita/protocol", json={"protocol_mode": "BOTH"}, headers=hdr)
    assert r.status_code == 200 and r.json()["protocol_mode"] == "BOTH"
    # restore default for other tests + verify audit row exists
    from app.db import SessionLocal
    from app.models import AuditLog
    db = SessionLocal()
    row = (db.query(AuditLog).filter_by(action="SITA.PROTOCOL_MODE")
           .order_by(AuditLog.id.desc()).first())
    assert row is not None and "BOTH" in (row.after_json or "")
    _set_mode(db, "CIMP")
    db.close()


# ------------------------------------------------------- dispatch behaviour

def test_one_record_mode_suppresses_sita_outbox(awb_env):
    from app.models import MessageLog, Shipment

    db, a = awb_env
    _set_mode(db, "ONE_RECORD")
    before = _outbox_count(db)
    ship = db.query(Shipment).filter_by(awb_id=a.id).first()
    out = send_imp(db, msg_type="FWB", user=_U(), awb=a, shipment=ship, version=12)
    assert out["sita_suppressed"] is True
    assert out["protocol_mode"] == "ONE_RECORD"
    # immutable log row kept — full audit, duplicate guard intact
    row = db.get(MessageLog, out["message_id"])
    assert row.transport == "ONERECORD"
    assert row.validation.get("sita_suppressed") == "protocol_mode=ONE_RECORD"
    # outbox NOT touched
    assert _outbox_count(db) == before
    _set_mode(db, "CIMP")


def test_cimp_and_both_keep_queueing(awb_env):
    from app.models import Shipment

    db, a = awb_env
    ship = db.query(Shipment).filter_by(awb_id=a.id).first()
    # RCS then MAN — shipment.status must advance for the FSU monotonic guard
    plan = (("CIMP", "RCS", None), ("BOTH", "MAN", "RCS"))
    for mode, status, ship_before in plan:
        _set_mode(db, mode)
        if ship_before:
            ship.status = ship_before
            db.commit()
        before = _outbox_count(db)
        out = send_imp(db, msg_type="FSU", user=_U(), awb=a, flight=None,
                       shipment=ship, status_code=status, version=12)
        assert out["sita_suppressed"] is False
        assert out["protocol_mode"] == mode
        assert _outbox_count(db) == before + 1
    _set_mode(db, "CIMP")


def test_duplicate_guard_still_applies_when_suppressed(awb_env):
    from app.edi.lifecycle import LifecycleError
    from app.models import Shipment

    db, a = awb_env
    _set_mode(db, "ONE_RECORD")
    ship = db.query(Shipment).filter_by(awb_id=a.id).first()
    send_imp(db, msg_type="FWB", user=_U(), awb=a, shipment=ship, version=12)
    # the suppressed row is state=ACCEPTED, so the pre-insert duplicate guard
    # fires exactly as it would for a Type B send (same 409 at the API layer)
    with pytest.raises(LifecycleError) as e:
        send_imp(db, msg_type="FWB", user=_U(), awb=a, shipment=ship, version=12)
    assert e.value.code == "DUPLICATE_MESSAGE"
    _set_mode(db, "CIMP")
