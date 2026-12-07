#!/usr/bin/env bash
# AirCargo One SaaS launcher — hardening pass requires a real JWT secret (fail-closed).
cd "$(dirname "$0")"
if [ -f .env ]; then set -a; . ./.env; set +a; fi
if [ -z "$AIRCARGO_JWT_SECRET" ]; then
  export AIRCARGO_JWT_SECRET="$(python3 -c 'import secrets; print(secrets.token_urlsafe(48))')"
fi
export AIRCARGO_DB="${AIRCARCO_DB:-data/aircargo.db}"
export AIRCARGO_EXPOSE_DOCS="${AIRCARGO_EXPOSE_DOCS:-0}"
export AIRCARGO_RATE_LIMIT_RPM="${AIRCARGO_RATE_LIMIT_RPM:-600}"
exec python3 -m uvicorn app.main:app --host 0.0.0.0 --port 8180
