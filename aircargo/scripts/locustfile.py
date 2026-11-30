"""Locust load-test file — 1000 concurrent users (spec point 8).

Run on the production-like server:
    locust -f scripts/locustfile.py --host http://127.0.0.1:8000 \
           --users 1000 --spawn-rate 50 --run-time 5m

Scenarios (Clean Prompt table):
  * FWB burst       — POST /edi/send (CPU-bound IMP build + validation)
  * FSU same AWB    — duplicate/contention behavior on one shipment
  * ONE Record GET  — JSON-LD serialization hot path (cache exercised)
  * Login storm     — PBKDF2(240k) CPU cost per attempt
  * Mixed 70/30     — realistic read/write blend

Environment:
    ACMS_HOST      base URL            (default http://127.0.0.1:8000)
    ACMS_USER      username            (default admin)
    ACMS_PASSWORD  password            (required — seed credentials file)
"""
import json
import os
import random

from locust import HttpUser, between, events, task


@events.init.add_listener
def _login_once(environment, **kwargs):
    """Fetches a token at startup; HttpUser tasks reuse it (authn is not the
    scenario under load except the dedicated login task)."""
    host = os.environ.get("ACMS_HOST", "http://127.0.0.1:8000")
    user = os.environ.get("ACMS_USER", "admin")
    pw = os.environ.get("ACMS_PASSWORD", "")
    try:
        import requests

        r = requests.post(f"{host}/auth/login", json={"username": user, "password": pw},
                          timeout=10)
        os.environ["ACMS_TOKEN"] = r.json()["access_token"]
    except Exception as e:  # noqa: BLE001
        print(f"[locust] bootstrap login failed: {e}")


class CargoUser(HttpUser):
    wait_time = between(0.2, 1.0)

    def on_start(self):
        self.token = os.environ.get("ACMS_TOKEN", "")
        self.headers = {"Authorization": f"Bearer {self.token}"}
        self.my_awbs = []

    @task(2)
    def fwb_send(self):
        """S1: FWB generate + send (impacts: IMP build CPU, outbox enqueue)."""
        self.client.post("/edi/send", json={"awb_no": self._pick_awb(), "type": "FWB"},
                         headers=self.headers,
                         name="S1: FWB send")

    @task(1)
    def fsu_same_awb(self):
        """S2: all users hammer FSU on the SAME AWB (write contention)."""
        hot = os.environ.get("ACMS_HOT_AWB", "")
        if hot:
            self.client.post("/edi/send",
                             json={"awb_no": hot, "type": "FSU", "status_code": "RCS"},
                             headers=self.headers, name="S2: FSU same AWB")

    @task(5)
    def onerecord_get(self):
        """S3: JSON-LD read path (cache hot)."""
        self.client.get(f"/onerecord/awb/{self._pick_awb()}", headers=self.headers,
                        name="S3: ONE Record GET")

    @task(1)
    def login(self):
        """S4: PBKDF2-heavy login attempt (wrong password = worst case)."""
        self.client.post("/auth/login",
                         json={"username": "ops.dxb", "password": "definitely-wrong"},
                         headers=None, name="S4: login (fail path)")

    @task(7)
    def mixed(self):
        """S5: 70% read / 30% write blend."""
        if random.random() < 0.7:
            self.client.get("/awb", params={"limit": 20}, headers=self.headers,
                            name="S5: read (AWB list)")
        else:
            self.client.post("/edi/send", json={"awb_no": self._pick_awb(), "type": "FSU",
                                                "status_code": "RCS"},
                             headers=self.headers, name="S5: write (FSU)")

    def _pick_awb(self):
        if self.my_awbs:
            return random.choice(self.my_awbs)
        r = self.client.get("/awb", params={"limit": 5}, headers=self.headers,
                            name="setup: list AWBs")
        if r.status_code == 200:
            rows = r.json() if isinstance(r.json(), list) else r.json().get("rows", [])
            self.my_awbs = [row["awb_no"] for row in rows if isinstance(row, dict)] or ["176-3100001"]
        return self.my_awbs[0] if self.my_awbs else "176-3100001"
