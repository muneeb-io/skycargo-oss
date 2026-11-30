"""Regression suite — one test per pentest finding (A1..A15).
These tests encode the FIXES; if any fails, the vulnerability has regressed."""
import threading

import pytest


# ---------- A1: SQL injection ----------
def test_a1_sqli_sort_whitelisted(client, auth):
    r = client.get("/reports/bookings", params={"sort": "(SELECT CASE WHEN (1=1) THEN id ELSE awb_no END)"},
                   headers=auth())
    assert r.status_code == 200  # sanitized, not executed


def test_a1_sqli_station_boolean(client, auth):
    r = client.get("/reports/bookings", params={"station": "DXB' OR '1'='1"}, headers=auth())
    assert r.status_code == 200
    for row in r.json()["rows"]:
        assert row["station"] == "DXB"  # injection did not widen the result set


def test_a1_sqli_union_blocked(client, auth):
    r = client.get("/reports/bookings",
                   params={"station": "X' UNION SELECT sql,'','','','',0,0,0,'$' FROM sqlite_master--"},
                   headers=auth())
    assert r.status_code == 200
    assert "users" not in r.text or "CREATE TABLE" not in r.text


# ---------- A2: stored XSS ----------
def test_a2_xss_payload_stored_as_data_not_html(client, auth):
    body = {"origin": "DXB", "destination": "LHE", "station": "DXB",
            "shipper": {"name": "<script>alert('xss')</script>", "address": "x"},
            "consignee": {"name": "y", "address": "z", "country": "PK"}, "currency": "USD", "wt_val": "PP",
            "lines": [{"pieces": 1, "weight_code": "K", "gross_weight": 10, "description": "T"}],
            "routing": [{"to": "LHE", "by": "EK"}]}
    no = client.post("/awb", json=body, headers=auth()).json()["awb_no"]
    # backend-only: the old HTML print renderer is REMOVED — no HTML endpoint exists
    r = client.get(f"/print/awb/{no}", headers=auth())
    assert r.status_code == 404
    # the payload comes back as JSON data (application/json), never executable HTML
    got = client.get(f"/awb/{no}", headers=auth())
    assert "application/json" in got.headers["content-type"]
    assert got.json()["shipper"]["name"] == "<script>alert('xss')</script>"  # stored verbatim as data


def test_a2_no_html_or_static_endpoints(client, auth):
    # frontend removal guarantee: every legacy UI surface is gone
    for path in ("/", "/static/index.html", "/static/app.js", "/print/awb/X"):
        r = client.get(path, headers=auth())
        assert r.status_code == 404, path
        assert "text/html" not in r.headers.get("content-type", "")


# ---------- A3: IDOR ----------
def test_a3_idor_cross_station_blocked(client, auth):
    body = {"origin": "DXB", "destination": "LHE", "station": "DXB",
            "shipper": {"name": "S", "address": "x"},
            "consignee": {"name": "C", "address": "y", "country": "PK"}, "currency": "USD", "wt_val": "PP",
            "lines": [{"pieces": 1, "weight_code": "K", "gross_weight": 10, "description": "T"}],
            "routing": [{"to": "LHE", "by": "EK"}]}
    no = client.post("/awb", json=body, headers=auth()).json()["awb_no"]
    r = client.get(f"/awb/{no}", headers=auth("ops.lhe"))
    assert r.status_code == 404


# ---------- A4: mass assignment ----------
def test_a4_mass_assignment_rejected(client, auth):
    users = client.get("/admin/users", headers=auth()).json()
    victim = next(u for u in users if u["username"] == "agent.cass")
    r = client.put(f"/admin/users/{victim['id']}", json={"role": "ADMIN", "password_hash": "x"},
                   headers=auth("agent.cass"))
    assert r.status_code in (401, 403, 422)
    after = next(u for u in client.get("/admin/users", headers=auth()).json()
                 if u["username"] == "agent.cass")
    assert after["role"] == "AGENT"


# ---------- A5: JWT forgery ----------
def test_a5_weak_secret_forgery_fails(client):
    import jwt as pyjwt
    from datetime import datetime, timedelta, timezone

    import app.auth as auth_mod
    tok = None
    r = client.post("/auth/login", json={"username": "admin", "password": "definitely-wrong"})
    assert r.status_code == 401
    # real token, then tamper role via a different-secret signature
    secret = auth_mod.jwt_secret()
    assert len(secret) >= 32
    forged = pyjwt.encode({"sub": "admin", "role": "ADMIN", "station": "DXB",
                           "iat": datetime.now(timezone.utc),
                           "exp": datetime.now(timezone.utc) + timedelta(hours=1)},
                          "EK-champion-supersecret-2026", algorithm="HS256")
    r = client.get("/audit", headers={"Authorization": f"Bearer {forged}"})
    assert r.status_code == 401


def test_a5_missing_secret_refuses_boot(monkeypatch):
    import importlib

    import app.auth as auth_mod

    monkeypatch.delenv("AIRCARGO_JWT_SECRET", raising=False)
    with pytest.raises(RuntimeError):
        auth_mod.jwt_secret()


# ---------- A6: stock race ----------
def test_a6_atomic_claim_no_duplicates(app_env):
    from sqlalchemy.orm import sessionmaker

    from app.db import engine
    from app.services import stock

    Maker = sessionmaker(bind=engine)
    results, errors = [], []

    def worker():
        db = Maker()
        try:
            results.append(stock.atomic_claim_serial(db, "LHE")["serial"])
            db.commit()
        except Exception as e:
            errors.append(str(e))
            db.rollback()
        finally:
            db.close()

    threads = [threading.Thread(target=worker) for _ in range(24)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert not errors, errors[:3]
    assert len(results) == len(set(results))  # no duplicate serials under 24 threads


# ---------- A7: brute-force lockout ----------
def test_a7_lockout_after_5_failures(client, seeded):
    u = "finance"
    pw = seeded[u]
    for i in range(5):
        client.post("/auth/login", json={"username": u, "password": f"bad-{i}"})
    r = client.post("/auth/login", json={"username": u, "password": pw})
    assert r.status_code == 423  # locked even with the CORRECT password


# ---------- A8: path traversal ----------
def test_a8_traversal_blocked(client, auth):
    r = client.get("/reports/export", params={"file": "../../app/main.py"}, headers=auth())
    assert r.status_code == 400
    r2 = client.get("/reports/export", params={"file": "..%2F..%2Fapp%2Fmain.py"}, headers=auth())
    assert r2.status_code == 400


# ---------- A9: replay / idempotency ----------
def test_a9_allocate_requires_idempotency_key(client, auth):
    r = client.post("/stock/allocate", json={"range_id": 1, "station": "KHI"}, headers=auth())
    assert r.status_code == 428


def test_a9_allocate_replay_returns_same(client, auth):
    k = "regression-key-1"
    r1 = client.post("/stock/allocate", json={"range_id": 2, "station": "SIN"}, headers={**auth(), "Idempotency-Key": k})
    r2 = client.post("/stock/allocate", json={"range_id": 2, "station": "SIN"}, headers={**auth(), "Idempotency-Key": k})
    assert r1.status_code == 200 and r2.status_code == 200
    assert r2.headers.get("Idempotent-Replay") == "true"
    assert r2.json()["station"] == "SIN"
    assert r2.json()["id"] == r1.json()["id"]


def test_a9_key_reuse_with_other_payload_conflict(client, auth):
    k = "regression-key-2"
    client.post("/stock/allocate", json={"range_id": 3, "station": "BOM"}, headers={**auth(), "Idempotency-Key": k})
    r = client.post("/stock/allocate", json={"range_id": 3, "station": "FRA"}, headers={**auth(), "Idempotency-Key": k})
    assert r.status_code == 409


# ---------- A10: docs exposure ----------
def test_a10_docs_disabled_by_default(app_env, monkeypatch):
    import os

    from app.main import create_app

    monkeypatch.setenv("AIRCARGO_EXPOSE_DOCS", "0")
    app = create_app()
    assert app.docs_url is None and app.openapi_url is None


# ---------- A11: rate limiting ----------
def test_a11_global_rate_limit(app_env, monkeypatch):
    import os

    from fastapi.testclient import TestClient

    from app.main import create_app

    monkeypatch.setenv("AIRCARGO_RATE_LIMIT_RPM", "10")
    app = create_app()
    with TestClient(app) as c:
        codes = [c.get("/healthz").status_code for _ in range(30)]
    assert 429 in codes


# ---------- A12: audit tamper-evidence (control) ----------
def test_a12_audit_chain_detects_tamper(app_env):
    from sqlalchemy import text as sqltext
    from sqlalchemy.exc import SQLAlchemyError  # wraps sqlite3.IntegrityError

    from app.db import SessionLocal
    from app.services import audit

    with SessionLocal() as db:
        ok, n, _ = audit.verify(db)
        assert ok is True and n > 0
        # tamper through raw SQL exactly like an attacker with DB access would —
        # the append-only trigger now BLOCKS both UPDATE and DELETE at engine level
        for stmt in ("UPDATE audit_logs SET action='FORGED' WHERE id=(SELECT MIN(id) FROM audit_logs)",
                     "DELETE FROM audit_logs WHERE id=(SELECT MIN(id) FROM audit_logs)"):
            blocked = False
            try:
                db.execute(sqltext(stmt))
                db.commit()
            except SQLAlchemyError:
                blocked = True
                db.rollback()
            assert blocked, f"must be blocked by append-only trigger: {stmt[:30]}"
        ok2, _, bad = audit.verify(db)
        assert ok2 is True  # chain intact — nothing could be modified


# ---------- A13: lock release IDOR ----------
def test_a13_release_requires_token_and_holder(client, auth):
    lk = client.post("/locks/acquire", json={"resource_type": "AWB", "resource_id": "REG-LOCK-1"},
                     headers=auth("ops.dxb")).json()
    r = client.post("/locks/release", json={"resource_type": "AWB", "resource_id": "REG-LOCK-1"},
                    headers=auth("ops.lhe"))  # no token
    assert r.status_code == 403
    r2 = client.post("/locks/release", json={"resource_type": "AWB", "resource_id": "REG-LOCK-1",
                                             "lock_token": lk["lock_token"]}, headers=auth("ops.lhe"))
    assert r2.status_code == 403  # right token, wrong holder
    r3 = client.post("/locks/release", json={"resource_type": "AWB", "resource_id": "REG-LOCK-1",
                                             "lock_token": lk["lock_token"]}, headers=auth("ops.dxb"))
    assert r3.status_code == 200


# ---------- A14: credentials not in source ----------
def test_a14_no_password_literals_in_source():
    import re

    src = open("app/seed.py").read()
    assert not re.search(r"Ops@12345|Admin@12345|Agent@12345|Finance@12345", src)
    assert "token_urlsafe" in src  # credentials generated at runtime


# ---------- A15: robustness ----------
def test_a15_missing_lines_422_not_500(client, auth):
    body = {"origin": "DXB", "destination": "LHE", "station": "DXB",
            "shipper": {"name": "S", "address": "x"},
            "consignee": {"name": "C", "address": "y"}, "currency": "USD"}
    r = client.post("/awb", json=body, headers=auth())
    assert r.status_code == 422


def test_a15_missing_destination_422(client, auth):
    body = {"station": "DXB", "shipper": {"name": "S", "address": "x"},
            "consignee": {"name": "C", "address": "y"}, "currency": "USD",
            "lines": [{"pieces": 1, "weight_code": "K", "gross_weight": 5, "description": "T"}]}
    r = client.post("/awb", json=body, headers=auth())
    assert r.status_code == 422


def test_a15_security_headers_present(client, auth):
    r = client.get("/healthz")
    assert r.headers.get("X-Content-Type-Options") == "nosniff"
    assert "frame-ancestors 'none'" in (r.headers.get("Content-Security-Policy") or "")
    assert r.headers.get("X-Frame-Options") == "DENY"
