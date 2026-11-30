#!/usr/bin/env python3
"""ACMS load simulator — 1000 concurrent users (Clean Prompt spec point 8).

Zero-dependency asyncio/httpx alternative to Locust for CI and quick verdicts.
Runs the five Clean Prompt scenarios against a live ACMS instance and prints
per-scenario latency percentiles + error rates as JSON.

Usage:
    ACMS_HOST=http://127.0.0.1:8000 \
    ACMS_USER=admin ACMS_PASSWORD=... \
    ACMS_AWB=176-3100001 \
    python3 scripts/loadtest.py --users 1000 --scenario all

Scenarios:
    s1_fwb_burst     1000 users POST /edi/send (FWB)      — CPU + outbox
    s2_fsu_same_awb  1000 users FSU on ONE AWB            — contention/dup
    s3_onr_get       1000 users ONE Record GET            — serialization+cache
    s4_login_storm   1000 failed logins                   — PBKDF2 CPU
    s5_mixed         70% read / 30% write blend           — realistic
"""
import argparse
import asyncio
import json
import os
import statistics
import sys
import time

import httpx

TOKEN = None


def _auth():
    return {"Authorization": f"Bearer {TOKEN}"} if TOKEN else {}


async def _login(client, host, user, pw):
    global TOKEN
    r = await client.post(f"{host}/auth/login",
                          json={"username": user, "password": pw})
    r.raise_for_status()
    TOKEN = r.json()["access_token"]
    return TOKEN


def _stats(name, latencies, errors, started):
    lat = sorted(latencies)
    n = len(lat)
    out = {
        "scenario": name,
        "requests": n,
        "errors": len(errors),
        "error_rate": round(len(errors) / max(1, n), 4),
        "duration_s": round(time.perf_counter() - started, 2),
        "p50_ms": round(1000 * lat[n // 2], 1) if n else None,
        "p95_ms": round(1000 * lat[int(n * 0.95)], 1) if n else None,
        "p99_ms": round(1000 * lat[min(n - 1, int(n * 0.99))], 1) if n else None,
        "max_ms": round(1000 * lat[-1], 1) if n else None,
        "rps": round(n / max(0.001, time.perf_counter() - started), 1),
    }
    if errors:
        out["error_samples"] = list(errors)[:3]
    return out


async def _fire(client, host, name, n, coro_factory, results, max_parallel=200):
    lat, errs = results
    sem = asyncio.Semaphore(max_parallel)

    async def one(i):
        nonlocal lat, errs
        async with sem:
            t0 = time.perf_counter()
            try:
                r = await coro_factory(client, host, i)
                # 4xx that is EXPECTED business rejection (409 duplicate etc.)
                # still counts as a completed request, not an infrastructure error
                if r.status_code >= 500:
                    errs.append(f"HTTP {r.status_code}")
            except Exception as e:  # noqa: BLE001
                errs.append(type(e).__name__)
            finally:
                lat.append(time.perf_counter() - t0)

    await asyncio.gather(*(one(i) for i in range(n)))


async def s1_fwb_burst(client, host, n, awb, max_parallel=200):
    lat, errs = [], []
    t0 = time.perf_counter()

    async def call(c, h, i):
        return await c.post(f"{h}/edi/send", headers=_auth(),
                            json={"awb_no": awb, "type": "FWB"})

    await _fire(client, host, "s1", n, call, (lat, errs), max_parallel)
    return _stats("s1_fwb_burst", lat, errs, t0)


async def s2_fsu_same_awb(client, host, n, awb, max_parallel=200):
    lat, errs = [], []
    t0 = time.perf_counter()

    async def call(c, h, i):
        return await c.post(f"{h}/edi/send", headers=_auth(),
                            json={"awb_no": awb, "type": "FSU", "status_code": "RCS"})

    await _fire(client, host, "s2", n, call, (lat, errs), max_parallel)
    return _stats("s2_fsu_same_awb", lat, errs, t0)


async def s3_onr_get(client, host, n, awb, max_parallel=200):
    lat, errs = [], []
    t0 = time.perf_counter()

    async def call(c, h, i):
        return await c.get(f"{h}/onerecord/awb/{awb}", headers=_auth())

    await _fire(client, host, "s3", n, call, (lat, errs), max_parallel)
    return _stats("s3_onerecord_get", lat, errs, t0)


async def s4_login_storm(client, host, n, awb, max_parallel=200):
    lat, errs = [], []
    t0 = time.perf_counter()

    async def call(c, h, i):
        return await c.post(f"{h}/auth/login",
                            json={"username": "ops.dxb", "password": f"wrong-{i}"})

    await _fire(client, host, "s4", n, call, (lat, errs), max_parallel)
    return _stats("s4_login_storm", lat, errs, t0)


async def s5_mixed(client, host, n, awb, max_parallel=200):
    lat, errs = [], []
    t0 = time.perf_counter()

    async def call(c, h, i):
        if i % 10 < 7:  # 70% read
            return await c.get(f"{h}/awb", params={"limit": 20}, headers=_auth())
        return await c.post(f"{h}/edi/send", headers=_auth(),
                            json={"awb_no": awb, "type": "FSU", "status_code": "RCS"})

    await _fire(client, host, "s5", n, call, (lat, errs), max_parallel)
    return _stats("s5_mixed_70_30", lat, errs, t0)


SCENARIOS = {"s1_fwb_burst": s1_fwb_burst, "s2_fsu_same_awb": s2_fsu_same_awb,
             "s3_onerecord_get": s3_onr_get, "s4_login_storm": s4_login_storm,
             "s5_mixed": s5_mixed}


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--users", type=int, default=int(os.environ.get("ACMS_USERS", "1000")))
    ap.add_argument("--host", default=os.environ.get("ACMS_HOST", "http://127.0.0.1:8000"))
    ap.add_argument("--user", default=os.environ.get("ACMS_USER", "admin"))
    ap.add_argument("--password", default=os.environ.get("ACMS_PASSWORD", ""))
    ap.add_argument("--awb", default=os.environ.get("ACMS_AWB", "176-3100001"))
    ap.add_argument("--scenario", default="all",
                    help="all | " + " | ".join(SCENARIOS))
    ap.add_argument("--max-parallel", type=int,
                    default=int(os.environ.get("ACMS_MAX_PARALLEL", "200")),
                    help="in-flight cap (sandbox fd limits are ~1024; "
                         "use 1000 on the production load box)")
    ap.add_argument("--out", default=None, help="write JSON results here")
    args = ap.parse_args()

    results = {"host": args.host, "users": args.users,
               "max_parallel": args.max_parallel, "scenarios": []}
    async with httpx.AsyncClient(timeout=60.0, limits=httpx.Limits(
            max_connections=args.max_parallel + 50,
            max_keepalive_connections=args.max_parallel)) as client:
        await _login(client, args.host, args.user, args.password)
        names = list(SCENARIOS) if args.scenario == "all" else [args.scenario]
        for name in names:
            fn = SCENARIOS[name]
            # fresh client per scenario avoids cross-scenario socket skew
            async with httpx.AsyncClient(timeout=60.0, limits=httpx.Limits(
                    max_connections=args.max_parallel + 50,
                    max_keepalive_connections=args.max_parallel)) as c:
                res = await fn(c, args.host, args.users, args.awb,
                               max_parallel=args.max_parallel)
            results["scenarios"].append(res)
            print(json.dumps(res), flush=True)

    if args.out:
        with open(args.out, "w") as f:
            json.dump(results, f, indent=1)
        print(f"[loadtest] results -> {args.out}")


if __name__ == "__main__":
    asyncio.run(main())
