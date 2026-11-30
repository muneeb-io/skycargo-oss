# ACMS — Air Cargo Management System (Backend-Only)

Production-grade, **API-only** air cargo management backend for low-cost and
small carriers: IATA ONE Record (JSON-LD), Cargo-IMP + Cargo-XML EDI engine,
SITA Type B gateway connector, lifecycle state machine, immutable audit, and
OWASP API Top 10 hardening.

> **Backend-only guarantee** — there is no HTML/CSS/JS, no React/Vue/Angular,
> no static file serving, no CORS middleware and no templates in this
> codebase. The service exposes pure JSON APIs and an EDI messaging engine
> only. Print/document UI was removed by design; document artifacts are
> produced server-side (`/edi/xfwb/{awb}` returns the XML + JSON-LD pair).

---

## 1. Feature map (Clean Prompt coverage)

| # | Requirement | Where | Tests |
|---|-------------|-------|-------|
| 1 | ONE Record JSON-LD (Waybill/Shipment/Piece/ULD CRUD, `@id/@type/@context`, IRI validation, dup-ID + prototype-pollution + depth/node limits, 3 document forms) | `app/services/onerecord.py`, `app/routers/onerecord.py` | `tests/unit/test_onerecord.py`, `tests/integration/test_onerecord_api.py` |
| 2 | SITA Type B connector (address resolve, type+carrier+station routing, persistent outbox, once-and-only-once, idempotency, exponential backoff, quarantine, test-mode fail-safe) | `app/edi/gateway.py` | `tests/unit/test_lifecycle_gateway.py` |
| 3 | Cargo-IMP v1–15 (FWB, FHL, FFM, FSU [RCS/DEP/ARR/DLV/…], FAD, FBL, FMA, FNA) with segment-level mandatory/order/length validation + charset whitelist | `app/edi/imp.py` | `tests/unit/test_imp.py` |
| 4 | Cargo-XML (XFWB 3.00/4.00/5.00, XFZB 3.00/4.00, XFFM 2.00/3.00, XFHL 3.00, XFNM 1.00, XCSN 2.00, XSDG 6.00) with XSD validation + XXE/XML-bomb defense | `app/edi/xmlmsg.py`, `xsd/` | `tests/unit/test_xml.py` |
| 5 | Lifecycle state machine (Booking→Consolidation→Manifest→Transit→Delivery, Exception side-state; stage-skip reject; duplicate detection per AWB+type+stage) | `app/edi/lifecycle.py`, `app/services/fsm.py`, `app/edi/dispatch.py` | `tests/unit/test_lifecycle_gateway.py`, `tests/unit/test_fsm.py` |
| 6 | ONE Record ↔ Cargo-XML bidirectional mapping (round-trip lossless, explicit mapping tables — unmapped element ⇒ error, never silent data loss) | `app/edi/mapping.py` | `tests/unit/test_mapping.py` |
| 7 | PostgreSQL (production) + SQLite (dev); schema via SQLAlchemy + `migrations/001_initial.sql`; MessageLog + audit append-only via DB triggers on both dialects | `app/db.py`, `app/models.py`, `migrations/` | `tests/unit/test_postgres.py`, `tests/unit/test_audit.py` |
| 8 | OWASP API Top 10 (BOLA ownership checks, JWT RS256/strong-HS256 with algorithm pinning, Redis distributed rate limiting, strict input validation, generic errors, append-only audit) | `app/auth.py`, `app/ratelimit.py`, `app/main.py`, `app/edi/pii.py` | `tests/unit/test_jwt_rs256.py`, `tests/security/`, `tests/regression/test_security_fixes.py` |
| 9 | Performance for 1000 concurrent users (async outbox queue, tuned connection pools, Redis + single-flight cache on ONE Record GET, stateless multi-worker design) | `app/edi/gateway.py` (worker), `app/cache.py`, `app/db.py` | `reports/load_results.json`, `scripts/loadtest.py` |

## 2. Quick start (dev)

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt

# boot (dev): SQLite + HS256 + test-mode SITA (nothing leaves the box)
./run.sh                        # listens on :8180
```

First boot seeds users/stock/flights/routing and writes random credentials to
`data/seed_credentials.json` (mode 0600). Log in:

```bash
PW=$(python3 -c "import json;print(json.load(open('data/seed_credentials.json'))['admin'])")
curl -s localhost:8180/auth/login -H 'Content-Type: application/json' \
     -d "{\"username\":\"admin\",\"password\":\"$PW\"}"
```

### Send your first message end-to-end

```bash
TOKEN=...   # from /auth/login
AWB=$(curl -s localhost:8180/awb -H "Authorization: Bearer $TOKEN" | python3 -c "import sys,json;print(json.load(sys.stdin)[0]['awb_no'])")

# 1) Cargo-IMP FWB — build, validate, log, queue to SITA outbox (test mode)
curl -s localhost:8180/edi/send -H "Authorization: Bearer $TOKEN" \
     -H 'Content-Type: application/json' -d "{\"awb_no\":\"$AWB\",\"type\":\"FWB\"}"

# 2) FSU status transition (RCS → DEP → …) — sequence is enforced
curl -s localhost:8180/edi/send -H "Authorization: Bearer $TOKEN" \
     -H 'Content-Type: application/json' \
     -d "{\"awb_no\":\"$AWB\",\"type\":\"FSU\",\"status_code\":\"RCS\"}"

# 3) Cargo-XML XFWB 4.00 + ONE Record JSON-LD twin in one response
curl -s "localhost:8180/edi/xfwb/$AWB?version=4.00" -H "Authorization: Bearer $TOKEN"
```

## 3. API surface (v1)

```
POST /auth/login                    # {username, password} → {access_token}
GET  /healthz                       # liveness (no auth, no info leak)

# ONE Record (JSON-LD; ?form=compacted|flattened|expanded)
GET  /onerecord/awb/{awb_no}        # full graph, cached + single-flight
GET  /onr/{Waybill|Shipment|Piece|ULD}/{key}
POST /onr/{otype}                   # ingest external object (strict validation)
PATCH /onr/{otype}/{key}

# EDI dispatch (both standards, versioned)
POST /edi/send                      # Cargo-IMP {awb_no, type, version, status_code…}
POST /edi/send-xml                  # Cargo-XML {type, version, payload}
GET  /edi/xfwb/{awb_no}?version=    # XFWB + ONE Record twin (no send)
POST /edi/inbound                   # inbound Type B bridge (anti-spoof + replay dedupe)
POST /edi/inbound-xml               # inbound Cargo-XML (XXE/bomb-hardened)
GET  /edi/messages                  # immutable message log
POST /edi/worker/run                # admin-only outbox pass

# SITA administration — ADMIN role only
GET/POST/PUT/DELETE /sita/routing   # type+carrier+station → destination address
GET/POST /sita/partners             # anti-spoofing allowlist
GET/PUT /sita/config                # secrets redacted
GET  /sita/status                   # test_mode / real_send booleans

# Operations (AWB per Resolution 600a, stock, flights, ULD, filings, billing…)
POST /awb | GET /awb | GET/PUT /awb/{awb_no}
GET  /stock/ranges | POST /stock/allocate
POST /flights | POST /flights/{id}/book | POST /uld | POST /uld/{tag}/assign
GET  /shipments | POST /shipments/{awb}/status
GET  /audit | GET /audit/verify     # hash-chain verification
```

Full machine-readable schema: `/openapi.json` (only when
`AIRCARGO_EXPOSE_DOCS=1` — keep off in production).

## 4. Test-mode fail-safe (read this twice)

| `AIRCARGO_TEST_MODE` | `AIRCARGO_REAL_SEND` | behaviour |
|---|---|---|
| true (default) | any | **TEST** — messages validated + logged, transport forced to CONSOLE/spool. Nothing ever reaches SITA. |
| false | false | **TEST** — double-lock: production send still refused. |
| false | true | **LIVE** — routing table's transport (SMTP/MQ) is used. |

* Both flags are **environment-only** — no API can flip them (pentest: test-mode bypass).
* Any new message type/transport inherits the gate: `transport_for()` is the single send path.
* `GET /sita/status` (admin) shows the current mode at a glance.

## 5. Cargo-IMP / Cargo-XML version matrix

* **Cargo-IMP**: versions 1–15 accepted on inbound; outbound default 12; the
  canonical segment layouts (documented in `app/edi/imp.py`) are identical
  across this range — per-version deltas of the licensed IATA manual are a
  documented swap-in point.
* **Cargo-XML**: `SUPPORTED` map in `app/edi/xmlmsg.py` is the single
  source of truth. `xsd/cargo.xsd` is the reference schema for structure
  validation — swap in the official IATA XSDs per message/version in
  production (path is local, no code change).

## 6. Adding a new message type (modularity contract)

1. `app/edi/imp.py` — add builder + `SEGMENTS` definition (mandatory fields,
   order, lengths come for free from the segment framework).
2. `app/edi/lifecycle.py` — add to `ALLOWED_MESSAGES` per stage.
3. `app/routers/sita.py::imp_TYPES()` — register for routing admin.
4. Seed a catch-all routing rule; tests: mirror `tests/unit/test_imp.py`.

Cargo-XML equivalent: builder `_build_<type>` + entry in `SUPPORTED` + XSD.

## 7. Repository layout

```
app/
  main.py            FastAPI factory, security headers, rate limit, error hygiene
  auth.py            PBKDF2 hashing, JWT (RS256|HS256, algorithm-pinned), RBAC deps
  ratelimit.py       SlidingWindow (in-proc) + RedisWindow (distributed)
  cache.py           Redis/in-memory cache with single-flight read-through
  db.py              PG/SQLite engines, pool tuning, append-only triggers
  models.py          28 tables: AWB/600a, stock, flights, ULD, filings, audit…
  edi/
    imp.py           Cargo-IMP engine (segment framework + 8 message builders)
    xmlmsg.py        Cargo-XML engine (7 messages, XSD gate, XXE/bomb defense)
    gateway.py       SITA connector: routing, transports, outbox, inbound gate
    dispatch.py      single send pipeline: gate → dedupe → build → log → queue
    lifecycle.py     stage machine + duplicate guard
    mapping.py       ONE Record ↔ Cargo-XML (explicit, lossless)
    pii.py           PII-sanitized structured logging
  routers/           auth, awb, stock, flights, shipments, edi, sita, onerecord,
                     filings, billing, reports, admin, locks, ssim
migrations/001_initial.sql   full PostgreSQL DDL + immutability triggers
schemas_xsd → xsd/           reference XSDs (swap official IATA schemas here)
scripts/                     init_db, generate_keys, loadtest, locustfile, run_loadtest
tests/                       unit / integration / security / regression (pytest)
```

## 8. Deployment

See **[DEPLOYMENT.md](DEPLOYMENT.md)** — server provisioning, PostgreSQL,
systemd, nginx + mTLS for ONE Record, SITA gateway connectivity (SMTP / MQ),
and the TEST→LIVE go-live checklist. `VALIDATION_REPORT.md` carries the full
validation evidence (tests, pentest checklist, load simulation).
