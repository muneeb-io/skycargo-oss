#!/bin/sh
# ============================================================
# AUTH TEST SUITE · login page / password policy / rate limiting
# Runs against a PRODUCTION-mode standalone server (DEMO_AUTH unset)
# so the demo-header bypass is OFF — exactly what a real deployment
# gets. Verifies (user spec G-8/G-9):
#   1. login page backend: admin/admin · gha/gha · agent/agent
#   2. passwords stored scrypt-hashed (DB proof)
#   3. Bearer token RBAC (admin ok · gha 403 on admin screen)
#   4. production rejects spoofed x-user-role demo headers
#   5. rate limiting: admin locks after 3 wrong attempts (stricter)
#   6. password policy: max-16 default enforced; admin can retune (PUT)
#   7. self-service change-password (verify current + policy + rotate)
# ============================================================
set -u
BASE="http://127.0.0.1:3100"
PASS=0; FAIL=0

check() { # name expected actual
  if [ "$2" = "$3" ]; then PASS=$((PASS+1)); echo "PASS · $1 ($3)"
  else FAIL=$((FAIL+1)); echo "FAIL · $1 (expected $2, got $3)"; fi
}

jqget() { python3 -c "import sys,json;d=json.load(sys.stdin);print(d$1)" 2>/dev/null; }

echo "== 1. core logins =="
R=$(curl -s -o /tmp/t1.json -w '%{http_code}' -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"admin"}')
check "login admin/admin" 200 "$R"
ADMIN_TOKEN=$(jqget "['token']" < /tmp/t1.json)

R=$(curl -s -o /tmp/t2.json -w '%{http_code}' -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"gha","password":"gha"}')
check "login gha/gha" 200 "$R"
GHA_TOKEN=$(jqget "['token']" < /tmp/t2.json)

R=$(curl -s -o /tmp/t3.json -w '%{http_code}' -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"agent","password":"agent"}')
check "login agent/agent" 200 "$R"
AGENT_TOKEN=$(jqget "['token']" < /tmp/t3.json)

R=$(curl -s -o /dev/null -w '%{http_code}' -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"WRONG"}')
check "wrong password -> 401" 401 "$R"

R=$(curl -s -o /dev/null -w '%{http_code}' -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"ghost-user","password":"whatever1"}')
check "unknown user -> 401 (same message)" 401 "$R"

echo "== 2. hashed storage proof (no plaintext in DB) =="
H=$(python3 -c "import sqlite3;c=sqlite3.connect('db/custom.db');print(c.execute(\"SELECT substr(passwordHash,1,7) FROM User WHERE username='admin'\").fetchone()[0])" 2>/dev/null)
check "admin hash is scrypt" "scrypt\$" "$H"
PLAIN=$(python3 -c "import sqlite3;c=sqlite3.connect('db/custom.db');print(c.execute(\"SELECT COUNT(*) FROM User WHERE instr(passwordHash,'admin')>0 AND passwordHash NOT LIKE 'scrypt%'\").fetchone()[0])" 2>/dev/null)
check "no plaintext credential in DB" 0 "$PLAIN"

echo "== 3. RBAC via Bearer token =="
R=$(curl -s -o /dev/null -w '%{http_code}' $BASE/api/users -H "Authorization: Bearer $ADMIN_TOKEN")
check "admin token -> /api/users 200" 200 "$R"
R=$(curl -s -o /dev/null -w '%{http_code}' $BASE/api/users -H "Authorization: Bearer $GHA_TOKEN")
check "gha token -> /api/users 403 (RBAC)" 403 "$R"
R=$(curl -s -o /dev/null -w '%{http_code}' $BASE/api/users)
check "no token -> 401" 401 "$R"
R=$(curl -s -o /dev/null -w '%{http_code}' $BASE/api/users -H 'x-user-role: ADMIN' -H 'x-username: hacker')
check "spoofed demo header rejected in production" 401 "$R"

echo "== 4. policy API =="
R=$(curl -s -o /tmp/t4.json -w '%{http_code}' $BASE/api/auth/policy)
check "GET policy public" 200 "$R"
MAXLEN=$(jqget "['policy']['maxLength']" < /tmp/t4.json)
check "default maxLength=16 (user spec)" 16 "$MAXLEN"
R=$(curl -s -o /dev/null -w '%{http_code}' -X PUT $BASE/api/auth/policy -H "Authorization: Bearer $GHA_TOKEN" -H 'Content-Type: application/json' -d '{"minLength":8,"maxLength":16,"requireLetter":true,"requireDigit":true,"requireSpecial":false,"expiryDays":90,"lockoutAttempts":8,"lockoutMinutes":10,"adminLockoutAttempts":3,"adminLockoutMinutes":15}')
check "gha cannot PUT policy (403)" 403 "$R"
R=$(curl -s -o /dev/null -w '%{http_code}' -X PUT $BASE/api/auth/policy -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' -d '{"minLength":8,"maxLength":10,"requireLetter":true,"requireDigit":true,"requireSpecial":false,"expiryDays":90,"lockoutAttempts":8,"lockoutMinutes":10,"adminLockoutAttempts":3,"adminLockoutMinutes":15}')
check "admin PUT policy (maxLength 10)" 200 "$R"
# 17-char password must now be rejected by change-password even before max 16
R=$(curl -s -o /dev/null -w '%{http_code}' -X POST $BASE/api/auth/change-password -H "Authorization: Bearer $GHA_TOKEN" -H 'Content-Type: application/json' -d '{"currentPassword":"gha","newPassword":"GhaOps2026Xyz12","retype":"GhaOps2026Xyz12"}')
check "change-password 17 chars > policy max -> 422" 422 "$R"
R=$(curl -s -o /dev/null -w '%{http_code}' -X PUT $BASE/api/auth/policy -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' -d '{"minLength":8,"maxLength":16,"requireLetter":true,"requireDigit":true,"requireSpecial":false,"expiryDays":90,"lockoutAttempts":8,"lockoutMinutes":10,"adminLockoutAttempts":3,"adminLockoutMinutes":15}')
check "admin restores default policy (max 16)" 200 "$R"

echo "== 5. self-service change-password (ops.lhe · demo123 -> OpsDemo123) =="
OPS_TOKEN=$(curl -s -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"ops.lhe","password":"demo123"}' | jqget "['token']")
R=$(curl -s -o /dev/null -w '%{http_code}' -X POST $BASE/api/auth/change-password -H "Authorization: Bearer $OPS_TOKEN" -H 'Content-Type: application/json' -d '{"currentPassword":"WRONG","newPassword":"OpsDemo123","retype":"OpsDemo123"}')
check "wrong current password -> 401" 401 "$R"
R=$(curl -s -o /dev/null -w '%{http_code}' -X POST $BASE/api/auth/change-password -H "Authorization: Bearer $OPS_TOKEN" -H 'Content-Type: application/json' -d '{"currentPassword":"demo123","newPassword":"OpsDemo123","retype":"OpsDemo123"}')
check "change-password ok (10 chars)" 200 "$R"
R=$(curl -s -o /dev/null -w '%{http_code}' -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"ops.lhe","password":"demo123"}')
check "old password no longer works" 401 "$R"
R=$(curl -s -o /dev/null -w '%{http_code}' -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"ops.lhe","password":"OpsDemo123"}')
check "new password signs in" 200 "$R"

echo "== 6. admin rate limiting (3 wrong -> 423 lock) =="
curl -s -o /dev/null -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"bad-pass-1"}'
curl -s -o /dev/null -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"bad-pass-2"}'
R=$(curl -s -o /dev/null -w '%{http_code}' -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"bad-pass-3"}')
check "3rd wrong attempt locks admin (423)" 423 "$R"
R=$(curl -s -o /dev/null -w '%{http_code}' -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"admin"}')
check "correct password still blocked while locked (423)" 423 "$R"

echo "== 7. login page + shell reachable =="
R=$(curl -s -o /dev/null -w '%{http_code}' $BASE/login)
check "GET /login 200" 200 "$R"
R=$(curl -s $BASE/login | rg -c "operator sign-in")
check "login page renders sign-in UI" 1 "$R"

echo "== 8. audit trail =="
N=$(python3 -c "import sqlite3;c=sqlite3.connect('db/custom.db');print(c.execute(\"SELECT COUNT(*) FROM AuditLog WHERE action IN ('LOGIN.OK','LOGIN.LOCKED','PASSWORD.SELF_CHANGE','SETTINGS.PASSWORD_POLICY')\").fetchone()[0])" 2>/dev/null)
if [ "${N:-0}" -ge 4 ]; then check "audit rows exist (LOGIN/LOCKED/PASSWORD/POLICY)" yes yes; else check "audit rows exist" ">=4" "$N"; fi

echo "==================================="
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" = "0" ]
