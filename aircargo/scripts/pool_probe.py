"""Empirical probe: how many concurrent DB checkouts happen under load?

Hits /edi/send with N parallel requests and samples the engine pool status.
Run with the app in-process (TestClient-free, real uvicorn semantics via
httpx ASGI transport is NOT identical for threadpools — use live server).
"""
import asyncio
import os
import sys
import time

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
os.environ.setdefault("AIRCARCO_DB", "/tmp/probe/probe.db")
os.makedirs("/tmp/probe", exist_ok=True)
os.environ.setdefault("AIRCARGO_JWT_SECRET", "p" * 64)
os.environ.setdefault("AIRCARGO_RATE_LIMIT_RPM", "1000000")
os.environ.setdefault("AIRCARGO_LOGIN_LIMIT", "1000000")
os.environ.setdefault("AIRCARGO_DISABLE_WORKER", "1")

import httpx  # noqa: E402
import uvicorn  # noqa: E402

from app.db import engine  # noqa: E402
from app.main import app  # noqa: E402
from app import seed  # noqa: E402
from app.db import init_db  # noqa: E402

init_db()
seed.seed_demo()


@app.middleware("http")
async def _pool_probe(request, call_next):
    from fastapi.responses import JSONResponse

    if request.url.path == "/probe/pool":
        checked = engine.pool.checkedout()
        return JSONResponse({"checkedout": checked,
                             "size": getattr(engine.pool, "size", lambda: "?")()})
    return await call_next(request)


async def main(n=200):
    pw = None
    import json as _json

    with open(os.environ.get("AIRCARGO_SEED_CREDS",
                             "/tmp/loadtest/creds.json")) as f:
        pw = _json.load(f)["admin"]
    from httpx import ASGITransport
    async with httpx.AsyncClient(timeout=90, transport=ASGITransport(app=app), base_url='http://t') as c:
        r = await c.post("http://t/auth/login",
                         json={"username": "admin", "password": pw})
        tok = r.json()["access_token"]
        h = {"Authorization": f"Bearer {tok}"}
        awb = (await c.get("http://t/awb?limit=1", headers=h)).json()
        if not awb:
            r = await c.post("http://t/awb", headers=h, json={
                "origin": "DXB", "destination": "LHE",
                "shipper": {"name": "Probe", "address": "DXB"},
                "consignee": {"name": "Probe2", "address": "LHE", "country": "PK"},
                "currency": "USD", "wt_val": "PP", "station": "DXB",
                "lines": [{"pieces": 1, "weight_code": "K", "gross_weight": 10.0,
                           "description": "PROBE"}]})
            awb_no = r.json()["awb_no"]
        else:
            awb_no = awb[0]["awb_no"]

        peak = 0
        stop = False

        async def sampler():
            nonlocal peak
            while not stop:
                peak = max(peak, engine.pool.checkedout())
                await asyncio.sleep(0.02)

        async def one(i):
            try:
                r = await c.post("http://t/edi/send", headers=h,
                                 json={"awb_no": awb_no, "type": "FWB"})
                return r.status_code
            except Exception as e:
                return type(e).__name__

        st = time.perf_counter()
        s = asyncio.create_task(sampler())
        codes = await asyncio.gather(*(one(i) for i in range(n)))
        stop = True
        await s
        dur = time.perf_counter() - st
        from collections import Counter

        print(f"n={n} dur={dur:.1f}s peak_checkedout={peak}")
        print(Counter(codes))


if __name__ == "__main__":
    asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 200))
