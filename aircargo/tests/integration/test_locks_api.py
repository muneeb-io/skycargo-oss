"""Integration tests — record locking over HTTP (exclusive editing, heartbeat, release)."""
import time


def acquire(client, headers, rtype, rid, ttl=None):
    body = {"resource_type": rtype, "resource_id": rid}
    if ttl:
        body["ttl"] = ttl
    return client.post("/locks/acquire", json=body, headers=headers)


def test_exclusive_lock_conflict(client, auth):
    a = acquire(client, auth("ops.dxb"), "AWB", "176-00000011")
    assert a.status_code == 200
    b = acquire(client, auth("ops.lhe"), "AWB", "176-00000011")
    assert b.status_code == 409
    assert b.json()["detail"]["holder"] == "ops.dxb"


def test_same_holder_renews(client, auth):
    a = acquire(client, auth("ops.dxb"), "AWB", "176-00000012")
    h = client.post("/locks/heartbeat", json={"lock_token": a.json()["lock_token"]}, headers=auth("ops.dxb"))
    assert h.status_code == 200


def test_release_then_reacquire(client, auth):
    a = acquire(client, auth("ops.dxb"), "AWB", "176-00000013")
    r = client.post("/locks/release", json={"resource_type": "AWB", "resource_id": "176-00000013",
                                            "lock_token": a.json()["lock_token"]}, headers=auth("ops.dxb"))
    assert r.status_code == 200
    b = acquire(client, auth("ops.lhe"), "AWB", "176-00000013")
    assert b.status_code == 200


def test_expired_lock_can_be_taken_over(client, auth):
    a = acquire(client, auth("ops.dxb"), "AWB", "176-00000014", ttl=1)
    assert a.status_code == 200
    time.sleep(1.3)
    b = acquire(client, auth("ops.lhe"), "AWB", "176-00000014")
    assert b.status_code == 200


def test_flight_locks_work_too(client, auth):
    fl = client.get("/flights", params={"origin": "DXB", "destination": "LHE"}, headers=auth()).json()[0]
    a = acquire(client, auth("ops.dxb"), "FLIGHT", str(fl["id"]))
    assert a.status_code == 200
    b = acquire(client, auth("ops.lhe"), "FLIGHT", str(fl["id"]))
    assert b.status_code == 409
