#!/bin/bash
# ACMS load-test runner — fully self-contained & idempotent:
#   1. kills any stray uvicorn, waits for the port to free
#   2. boots the API on a FRESH database (re-seeded)
#   3. creates the target AWB, runs all 5 Clean Prompt scenarios
#   4. writes per-scenario JSON + combined reports/load_results.json
set -u
cd /home/z/my-project/aircargo

PORT=8765
pkill -f "uvicorn app.main" 2>/dev/null
sleep 2

export AIRCARCO_DB=/tmp/loadtest/acms.db
export AIRCARGO_JWT_SECRET=$(python3 -c "import secrets;print(secrets.token_urlsafe(48))")
export AIRCARGO_SEED_CREDS=/tmp/loadtest/creds.json
export AIRCARGO_TEST_MODE=true AIRCARGO_REAL_SEND=false
export AIRCARGO_DISABLE_WORKER=0
export AIRCARGO_RATE_LIMIT_RPM=1000000 AIRCARGO_LOGIN_LIMIT=1000000
export AIRCARGO_ONR_CACHE_TTL=15

rm -f /tmp/loadtest/acms.db* /tmp/loadtest/res_*.json /tmp/loadtest/server.log /tmp/loadtest/creds.json

# seed FIRST (single process, no multi-worker seeding race)
python3 scripts/init_db.py > /dev/null
python3 -c "from app.db import init_db; from app.seed import seed_demo; init_db(); seed_demo()" > /dev/null

WORKERS=${ACMS_WORKERS:-4}
python3 -m uvicorn app.main:app --host 127.0.0.1 --port $PORT --workers $WORKERS \
  --log-level warning > /tmp/loadtest/server.log 2>&1 &
SPID=$!

# wait for health (max 20s)
for i in $(seq 1 20); do
  curl -s -m 2 "http://127.0.0.1:$PORT/healthz" | grep -q ok && break
  sleep 1
done
curl -s -m 2 "http://127.0.0.1:$PORT/healthz" | grep -q ok || { echo "SERVER FAILED TO BOOT"; tail -5 /tmp/loadtest/server.log; exit 1; }

PW=$(python3 -c "import json;print(json.load(open('/tmp/loadtest/creds.json'))['admin'])")
TOKEN=$(curl -s -m 10 -X POST "http://127.0.0.1:$PORT/auth/login" \
  -H 'Content-Type: application/json' \
  -d "{\"username\":\"admin\",\"password\":\"$PW\"}" \
  | python3 -c "import sys,json;print(json.load(sys.stdin)['access_token'])")
[ -n "$TOKEN" ] || { echo "BOOTSTRAP LOGIN FAILED"; exit 1; }

AWB=$(curl -s -m 10 -H "Authorization: Bearer $TOKEN" "http://127.0.0.1:$PORT/awb?limit=1" \
  | python3 -c "import sys,json;d=json.load(sys.stdin);print(d[0]['awb_no'] if d else '')")
if [ -z "$AWB" ]; then
  AWB=$(curl -s -m 10 -X POST "http://127.0.0.1:$PORT/awb" -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' -d '{
      "origin":"DXB","destination":"LHE",
      "shipper":{"name":"Load Test Traders","address":"Dubai"},
      "consignee":{"name":"Lahore Imports","address":"Lahore","country":"PK"},
      "currency":"USD","wt_val":"PP","station":"DXB",
      "lines":[{"pieces":2,"weight_code":"K","gross_weight":100.0,"description":"LOAD TEST"}]
    }' | python3 -c "import sys,json;print(json.load(sys.stdin)['awb_no'])")
fi
[ -n "$AWB" ] || { echo "AWB CREATION FAILED"; exit 1; }
echo "target AWB: $AWB"

run() { # label users scenario max_parallel
  echo "=== $1 (users=$2) ==="
  ACMS_AWB="$AWB" python3 scripts/loadtest.py --users "$2" \
    --host "http://127.0.0.1:$PORT" --user admin --password "$PW" \
    --awb "$AWB" --scenario "$3" --max-parallel "${4:-200}" \
    --out "/tmp/loadtest/res_$1.json" 2>&1 | grep -E "^\[loadtest\]|\{\"" | tail -1
}

run s3_onr_get  1000 s3_onerecord_get 200
run s1_fwb      500  s1_fwb_burst      200
run s2_fsu_hot  500  s2_fsu_same_awb   200
run s4_login    300  s4_login_storm    100
run s5_mixed    800  s5_mixed          200

kill $SPID 2>/dev/null
# aggregate
python3 - << 'EOF'
import json, glob
rows = []
for f in sorted(glob.glob('/tmp/loadtest/res_*.json')):
    rows.extend(json.load(open(f))['scenarios'])
print(f"{'scenario':<20}{'reqs':>6}{'errs':>6}{'err%':>7}{'p50ms':>9}{'p95ms':>9}{'p99ms':>9}{'rps':>8}{'dur_s':>8}")
for s in rows:
    print(f"{s['scenario']:<20}{s['requests']:>6}{s['errors']:>6}{round(s['error_rate']*100,1):>7}{s['p50_ms']:>9}{s['p95_ms']:>9}{s['p99_ms']:>9}{s['rps']:>8}{s['duration_s']:>8}")
    if s.get('error_samples'):
        print('   samples:', s['error_samples'][:3])
json.dump({'note': 'sandbox run: SQLite WAL + single uvicorn worker; production = PostgreSQL with pool 50/50',
           'scenarios': rows}, open('reports/load_results.json', 'w'), indent=1)
print('saved -> reports/load_results.json')
EOF
echo "=== done ==="
