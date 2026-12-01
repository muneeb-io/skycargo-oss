# ACMS Deployment Guide — Server + SITA Gateway Connection

Yeh guide step-by-step hai: ek fresh Linux server par ACMS backend deploy
karna, PostgreSQL setup, TLS/mTLS, aur SITA Type B gateway se connect karna.
Jab production pe jana ho to isi file ko top-to-bottom follow karein.

> Conventions: commands are Ubuntu 22.04/24.04 oriented. Replace
> `acms.example.com`, `acms_user`, passwords, and SITA addresses with your own.

---

## 0. Prerequisites checklist

| Item | Requirement |
|---|---|
| Server | 2+ vCPU, 4 GB RAM (API), separate DB host optional |
| OS | Ubuntu 22.04/24.04 (any systemd Linux) |
| Python | 3.11 or 3.12 |
| Database | PostgreSQL 13+ (production-required) |
| Redis | 6+ (distributed rate-limit + shared cache; required for multi-instance) |
| Network | Outbound to SITA relay/MQ endpoint; inbound 443 from your users/partners |
| SITA account | Type B messaging account (SITA Application Form) — gives you your origin address (e.g. `KHIACPA`) and relay credentials |

---

## 1. Server provisioning

```bash
# 1.1 base packages
sudo apt update && sudo apt install -y python3.12 python3.12-venv python3-pip \
    postgresql redis-server nginx git

# 1.2 service user (no login shell)
sudo useradd -r -m -d /opt/acms -s /usr/sbin/nologin acms

# 1.3 code
sudo -u acms git clone <your-repo-url> /opt/acms/app
cd /opt/acms/app
sudo -u acms python3.12 -m venv .venv
sudo -u acms .venv/bin/pip install -r requirements.txt
```

## 2. PostgreSQL

```bash
sudo -u postgres psql << 'SQL'
CREATE USER acms_user WITH PASSWORD 'STRONG-DB-PASSWORD';
CREATE DATABASE acms OWNER acms_user;
\c acms
-- append-only enforcement is also applied by migrations (step 2.2)
SQL

# 2.1 (recommended) restrict pg_hba for the app user
# host  acms  acms_user  127.0.0.1/32  scram-sha-256
```

### 2.2 Apply the schema

```bash
cd /opt/acms/app
DATABASE_URL="postgresql+psycopg2://acms_user:STRONG-DB-PASSWORD@127.0.0.1:5432/acms" \
  psql "postgresql://acms_user:STRONG-DB-PASSWORD@127.0.0.1:5432/acms" \
  -f migrations/001_initial.sql
```

`001_initial.sql` creates all 28 tables + indexes **and the append-only
triggers** on `audit_logs` / `message_log` — after this, even a compromised
DB account cannot UPDATE/DELETE audit history (`RAISE EXCEPTION` blocks it).

Alternative: let the app create the schema itself (idempotent):

```bash
sudo -u acms env DATABASE_URL=postgresql+psycopg2://acms_user:STRONG-DB-PASSWORD@127.0.0.1:5432/acms \
  .venv/bin/python scripts/init_db.py
```

## 3. JWT keys (RS256 — production requirement)

```bash
sudo -u acms mkdir -p /opt/acms/app/keys
sudo -u acms .venv/bin/python scripts/generate_keys.py /opt/acms/app/keys
# → keys/jwt_private.pem (0600) + keys/jwt_public.pem
```

* Sirf token-ISSUING instance ko private key chahiye. Read-only API replicas
  sirf public key rakh sakti hain.
* Keys ko secret manager (Vault/SSM) mein backup karein; repo mein kabhi nahi.

## 4. Environment file

```bash
sudo -u acms cp .env.example /opt/acms/app/.env
sudo -u acms nano /opt/acms/app/.env
```

Minimum production values:

```ini
DATABASE_URL=postgresql+psycopg2://acms_user:STRONG-DB-PASSWORD@127.0.0.1:5432/acms
AIRCARGO_JWT_ALG=RS256
AIRCARGO_JWT_PRIVATE_KEY_PATH=keys/jwt_private.pem
AIRCARGO_JWT_PUBLIC_KEY_PATH=keys/jwt_public.pem
AIRCARGO_EXPOSE_DOCS=0
AIRCARGO_RATE_LIMIT_RPM=600
AIRCARGO_LOGIN_LIMIT=5
AIRCARGO_REDIS_URL=redis://127.0.0.1:6379/0
AIRCARGO_TEST_MODE=true          # go-live checklist (§7) tak true hi rahega
AIRCARGO_REAL_SEND=false
AIRCARGO_ORIGIN_ADDRESS=KHIACPA  # apna SITA address
```

## 5. systemd service (multi-worker, stateless)

`/etc/systemd/system/acms.service`:

```ini
[Unit]
Description=ACMS backend API
After=network-online.target postgresql.service redis-server.service
Wants=network-online.target

[Service]
User=acms
WorkingDirectory=/opt/acms/app
EnvironmentFile=/opt/acms/app/.env
ExecStart=/opt/acms/app/.venv/bin/uvicorn app.main:app \
    --host 127.0.0.1 --port 8180 --workers 4 \
    --proxy-headers --forwarded-allow-ips="127.0.0.1"
Restart=always
RestartSec=3
# hardening
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/opt/acms/app/data /opt/acms/app/keys
CapabilityBoundingSet=
LimitNOFILE=8192

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now acms
curl -s localhost:8180/healthz     # → {"status":"ok"}
```

> **Horizontal scaling**: har instance stateless hai (JWT + DB + Redis).
> Doosre servers par wahi `.env` (private key optional) + `AIRCARGO_DISABLE_WORKER=1`
> set karein — outbox worker sirf EK instance par chalna chahiye.

## 6. nginx — TLS + ONE Record mTLS

### 6.1 Basic TLS reverse proxy

```nginx
server {
    listen 443 ssl http2;
    server_name acms.example.com;

    ssl_certificate     /etc/letsencrypt/live/acms.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/acms.example.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;

    # API endpoints
    location / {
        proxy_pass http://127.0.0.1:8180;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 60s;
    }
}
server { listen 80; server_name acms.example.com; return 301 https://$host$request_uri; }
```

### 6.2 Mutual TLS for the ONE Record endpoints (IATA security baseline)

ONE Record ka transport-level security = **mutual TLS** (client certificates)
+ OAuth2 bearer tokens (application level, already built-in). Partner ke
CA-signed client certificate ko trust store mein daalein aur sirf
`/onerecord` paths par certificate maangein:

```nginx
# main server block ke andar:
    ssl_client_certificate /etc/nginx/client_cas/partner_ca.pem;   # partner CA
    ssl_verify_client optional;                                     # optional here

    location /onr/ {
        ssl_verify_client on;                    # mTLS MANDATORY
        if ($ssl_client_verify != SUCCESS) { return 403; }
        proxy_pass http://127.0.0.1:8180;
        proxy_set_header X-Client-DN $ssl_client_s_dn;   # audit trail ke liye
        proxy_set_header Host $host;
    }
    location /onerecord/ {
        ssl_verify_client on;
        if ($ssl_client_verify != SUCCESS) { return 403; }
        proxy_pass http://127.0.0.1:8180;
    }
```

Application layer already enforces OAuth2 bearer JWTs on every ONE Record
route — mTLS is the additional network-level guarantee IATA API-Security
specifies (client impersonation impossible without the certificate key).

## 7. SITA Type B gateway connection

ACMS do production transports support karta hai. Jo bhi aapke SITA contract
mein hai, woh choose karein:

### 7.1 Option A — SITA Type B over SMTP (fastest go-live)

Zyada tar SITA contracts mail-relay access dete hain (Type B over internet/
SITA network via SMTP). Setup:

1. SITA se relay host/credentials milein ge (e.g. `typeb-relay.sita.aero:587`,
   username = aapka Type B account).
2. `.env` mein:
   ```ini
   AIRCARGO_TEST_MODE=false
   AIRCARGO_REAL_SEND=true
   AIRCARGO_SMTP_HOST=typeb-relay.sita.aero
   AIRCARGO_SMTP_PORT=587
   AIRCARGO_SMTP_USER=YOUR_TYPEB_ACCOUNT
   AIRCARGO_SMTP_PASSWORD=...
   AIRCARGO_ORIGIN_ADDRESS=KHIACPA
   ```
3. Routing table set karein (admin token se):
   ```bash
   curl -X POST https://acms.example.com/sita/routing \
        -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
        -d '{"message_type":"FWB","carrier_code":"SQX","station":"","destination_sita":"LHESQXX","transport":"SMTP"}'
   # har message type ke liye repeat karein (ya catch-all: carrier_code/station empty)
   ```
4. Partners register karein (anti-spoofing allowlist — inbound sirf inhi
   addresses se accept hoga):
   ```bash
   curl -X POST https://acms.example.com/sita/partners \
        -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
        -d '{"name":"SQX Cargo Control","kind":"AIRLINE","carrier_code":"SQX","sita_address":"LHESQXX"}'
   ```

### 7.2 Option B — MQSeries over TCP/IP (once-and-only-once, enterprise)

IBM MQ client (`pymqi`) ke sath SITA MQ endpoint. `app/edi/gateway.py` ka
`MQTCPTransport` swap-in point hai — production install:

```bash
sudo -u acms .venv/bin/pip install pymqi   # IBM MQ client libs required
```

`.env`:
```ini
AIRCARGO_TEST_MODE=false
AIRCARGO_REAL_SEND=true
AIRCARGO_MQ_HOST=sita-mq.sita.aero
AIRCARGO_MQ_PORT=1414
AIRCARGO_MQ_QUEUE_MANAGER=QM_SITA
AIRCARGO_MQ_CHANNEL=YOUR.SVRCONN
```

Routing rules mein `transport":"MQ"` use karein. Once-and-only-once
semantics ACMS side se guaranteed hain: persistent outbox (`outbox_messages`,
status `PENDING→SENT`) + idempotency keys + ACK-wait — crash ke baad bhi
message dobara nahi jayega aur kahin gumega nahi.

> Note: ACMS ka default MQ transport ek framed-socket client hai jo IBM MQ ke
> saath chalne ke liye `pymqi` adapter expect karta hai — SITA onboarding ke
> waqt SITA connectivity team se MQ channel/queue details lein aur
> `MQTCPTransport.send()` mein apna queue name wire karein (code comment
> marked "Production swap-in point").

### 7.3 Inbound messages (SITA → ACMS)

Inbound ke liye SITA-side delivery ACMS API par push hoti hai:

```bash
# SITA relay/MQ listener ko ye endpoint configure karein (server-to-server):
POST https://acms.example.com/edi/inbound
Authorization: Bearer <service-account-token>
{"raw": "{FQSKHIACPALHEPKGH\nFSU/12'\n7/RCS/07412345675/LHE/0411260620/SQX310'\n}"}
```

Har inbound frame par automatically:
1. **Envelope + structure revalidation** (malformed → REJECTED, queue kabhi
   poison nahi hota),
2. **Anti-spoofing** (origin `partners` table mein registered + active hona
   chahiye — warna `UNKNOWN_ORIGIN` + audit `SITA.SPOOF_BLOCKED`),
3. **Replay dedupe** (same frame dobara → `DUPLICATE`, once-and-only-once),
4. **FSU application** (status machine enforce → shipment advance + audit).

### 7.4 Network lockdown for SITA

* Outbound: sirf SITA relay/MQ host + port allow karein (firewall egress rule).
* Inbound: `/edi/inbound` endpoints sirf SITA-side listener IP ko expose
  karein (nginx `allow <sita-listener-ip>; deny all;`).
* SITA address enumeration impossible hai — address lookup koi public
  endpoint nahi hai (sirf admin, audit-logged).

## 8. TEST → LIVE go-live checklist

1. [ ] `GET /sita/status` → `test_mode: true` (baseline verified)
2. [ ] Smoke test test-mode mein: FWB/FSU send → `GET /edi/messages` → rows
       with `mode=TEST`, transport CONSOLE
3. [ ] Routing table configured (har message type ke liye destination)
4. [ ] Partners registered (SITA addresses of every counterparty)
5. [ ] PostgreSQL + Redis live; `AIRCARGO_DB_POOL_SIZE` tuned (default 50)
6. [ ] RS256 keys installed; `AIRCARGO_JWT_ALG=RS256`
7. [ ] nginx TLS + (ONE Record) mTLS live
8. [ ] **Ab hi** `.env` mein `AIRCARGO_TEST_MODE=false` +
       `AIRCARGO_REAL_SEND=true` set karein aur `systemctl restart acms`
9. [ ] Pehla LIVE message partner ke test SITA address par bhejein; delivery
       confirmation `GET /edi/messages` (mode=LIVE) + partner ack se lein
10. [ ] Monitoring: `/healthz` polling + `audit_logs` verify chain daily +
       outbox `status != SENT` alert

## 9. Operations & maintenance

```bash
# logs (PII-sanitized)
journalctl -u acms -f

# outbox health (admin)
curl -H "Authorization: Bearer $TOKEN" https://acms.example.com/edi/messages?direction=OUT

# audit chain verification (tamper check)
curl -H "Authorization: Bearer $TOKEN" https://acms.example.com/audit/verify

# DB backup (append-only tables included)
sudo -u postgres pg_dump acms | gzip > /backup/acms-$(date +%F).sql.gz
```

**Alerts worth wiring:** outbox QUARANTINED count > 0 (poison messages),
`/healthz` failing, audit verify `ok=false`, login lockout spike,
`message_log` LIVE rows to unregistered destinations (should be impossible).

## 10. Rollback / recovery

* App: `systemctl stop acms` → previous release directory → start. DB schema
  additive hai (no destructive migrations).
* SITA incident: `AIRCARGO_TEST_MODE=true` restart = instant "kill-switch";
  outbox mein pending messages TEST mode mein queue rahenge, kuch bhi bahar
  nahi jayega.
* Compromise: rotate JWT keys (RS256 re-generate + restart), DB credentials,
  and verify audit chain for the tamper window.
