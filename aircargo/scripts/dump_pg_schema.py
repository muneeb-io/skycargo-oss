"""Generates migrations/001_initial.sql — the full PostgreSQL DDL for ACMS.

Compiled directly from app.models metadata (zero drift with the ORM) plus the
append-only immutability triggers. Re-run any time models change:

    python3 scripts/dump_pg_schema.py
"""
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from sqlalchemy import create_mock_engine  # noqa: E402
from app.db import IMMUTABLE_TABLES  # noqa: E402
from app import models  # noqa: E402,F401

OUT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "migrations", "001_initial.sql"))

buf = []


def _dump(sql, *args, **kwargs):
    stmt = str(sql.compile(dialect=engine.dialect)).strip().rstrip(";")
    if stmt:
        buf.append(stmt + ";")


engine = create_mock_engine("postgresql+psycopg2://", _dump)

header = """-- ============================================================
-- ACMS — Air Cargo Management System (backend-only)
-- Migration 001: initial schema (PostgreSQL 13+)
-- Generated from SQLAlchemy models — do not edit by hand;
-- regenerate with scripts/dump_pg_schema.py
--
-- Apply:  psql "postgresql://user:pass@host:5432/acms" -f migrations/001_initial.sql
-- ============================================================

BEGIN;
"""

footer_tpl = """
-- ------------------------------------------------------------
-- Append-only enforcement: audit trail + EDI message log.
-- UPDATE/DELETE are blocked at the engine level so even direct
-- DB access cannot rewrite history (forensics guarantee).
-- ------------------------------------------------------------
{triggers}

COMMIT;
"""

trigger_sql = """
CREATE OR REPLACE FUNCTION {t}_block_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '{t} is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS {t}_no_update ON {t};
CREATE TRIGGER {t}_no_update BEFORE UPDATE OR DELETE ON {t}
    FOR EACH ROW EXECUTE FUNCTION {t}_block_mutation();
"""

# create_all in metadata order (dependencies first)
models.Base.metadata.create_all(engine)
body = "\n\n".join(buf)

triggers = "\n".join(trigger_sql.format(t=t) for t in IMMUTABLE_TABLES)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, "w") as f:
    f.write(header + body + "\n" + footer_tpl.format(triggers=triggers))
print("wrote", OUT, f"({len(body.splitlines())} DDL lines)")
