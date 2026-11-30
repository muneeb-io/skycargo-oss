import json
import os
import sys
import tempfile

import pytest

PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, PROJECT_ROOT)

# Environment must be fixed BEFORE any test module is imported: several test
# modules import app.* at module level, and app.db binds its engine at import
# time. Setting env here guarantees the engine always points at a fresh tmp DB.
_TMP = tempfile.mkdtemp(prefix="aircargo-test-")
os.environ["AIRCARCO_DB"] = os.path.join(_TMP, "test.db")
os.environ["AIRCARGO_JWT_SECRET"] = "t" * 64
os.environ["AIRCARGO_EXPOSE_DOCS"] = "1"
os.environ["AIRCARGO_RATE_LIMIT_RPM"] = "1000000"
os.environ["AIRCARGO_LOGIN_LIMIT"] = "1000000"
os.environ["AIRCARGO_TEST_MODE"] = "true"       # fail-safe: log-only sends
os.environ["AIRCARGO_REAL_SEND"] = "false"
os.environ["AIRCARGO_DISABLE_WORKER"] = "1"     # tests drive the worker explicitly
os.environ["AIRCARGO_SEED_CREDS"] = os.path.join(_TMP, "seed_credentials.json")


@pytest.fixture(scope="session")
def app_env():
    return os.environ


@pytest.fixture(scope="session")
def seeded(app_env):
    from app.db import init_db
    from app.seed import seed_demo

    init_db()
    seed_demo()
    with open(os.environ["AIRCARGO_SEED_CREDS"]) as f:
        return json.load(f)


@pytest.fixture()
def client(seeded):
    from fastapi.testclient import TestClient

    from app.main import create_app

    app = create_app()
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def auth(client, seeded):
    """Returns helper that logs a seeded user in and returns auth headers."""

    def _auth(username="admin"):
        pw = seeded[username]
        r = client.post("/auth/login", json={"username": username, "password": pw})
        assert r.status_code == 200, r.text
        return {"Authorization": "Bearer " + r.json()["access_token"]}

    return _auth
