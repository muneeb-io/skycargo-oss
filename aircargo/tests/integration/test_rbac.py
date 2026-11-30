"""Integration tests — RBAC and authentication behavior."""


def test_missing_token_401(client):
    assert client.get("/awb").status_code == 401
    assert client.get("/audit").status_code == 401


def test_garbage_token_401(client):
    r = client.get("/awb", headers={"Authorization": "Bearer not.a.jwt"})
    assert r.status_code == 401


def test_wrong_password_401(client, seeded):
    r = client.post("/auth/login", json={"username": "admin", "password": "nope"})
    assert r.status_code == 401


def test_unknown_user_401(client):
    r = client.post("/auth/login", json={"username": "ghost", "password": "x"})
    assert r.status_code == 401


def test_agent_cannot_create_stock_range(client, auth):
    r = client.post("/stock/ranges", json={"prefix": "176", "start_serial": 3900001,
                                           "end_serial": 3900100, "station": "DXB"}, headers=auth("agent.cass"))
    assert r.status_code == 403


def test_ops_cannot_read_audit(client, auth):
    r = client.get("/audit", headers=auth("ops.dxb"))
    assert r.status_code == 403


def test_finance_cannot_manage_users(client, auth):
    r = client.get("/admin/users", headers=auth("finance"))
    assert r.status_code == 403


def test_admin_can_manage_users(client, auth):
    r = client.get("/admin/users", headers=auth())
    assert r.status_code == 200


def test_ops_cannot_issue_awb_for_other_station(client, auth):
    r = client.post("/awb", json={
        "origin": "LHE", "destination": "DXB", "station": "DXB",
        "shipper": {"name": "X", "address": "Y"},
        "consignee": {"name": "A", "address": "B", "country": "AE"},
        "currency": "USD", "wt_val": "PP",
        "lines": [{"pieces": 1, "weight_code": "K", "gross_weight": 10, "description": "TEST"}],
        "routing": [{"to": "DXB", "by": "EK"}],
    }, headers=auth("ops.lhe"))
    assert r.status_code == 403


def test_login_returns_role_and_station(client, seeded):
    r = client.post("/auth/login", json={"username": "ops.lhe", "password": seeded["ops.lhe"]})
    assert r.status_code == 200
    assert r.json()["role"] == "OPS" and r.json()["station"] == "LHE"
