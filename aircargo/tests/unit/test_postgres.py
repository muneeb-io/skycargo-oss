"""Unit tests — PostgreSQL production readiness (spec point 7).

The sandbox has no live PostgreSQL server, so these tests lock the two things
that CAN be verified statically:
  1. every ORM model compiles cleanly against the PostgreSQL dialect
     (catches SQLite-only column types / dialect mismatches);
  2. migrations/001_initial.sql covers every model table and both
     append-only immutability triggers.
"""
import os

from sqlalchemy import create_mock_engine
from sqlalchemy.dialects import postgresql

from app.db import IMMUTABLE_TABLES
from app import models  # noqa: F401


def _compile_pg_ddl():
    stmts = []

    def _dump(sql, *args, **kwargs):
        s = str(sql.compile(dialect=postgresql.dialect())).strip()
        if s:
            stmts.append(s)

    eng = create_mock_engine("postgresql+psycopg2://", _dump)
    models.Base.metadata.create_all(eng)
    return "\n".join(stmts)


def test_all_models_compile_against_postgres_dialect():
    ddl = _compile_pg_ddl()
    for table in models.Base.metadata.sorted_tables:
        assert f'CREATE TABLE {table.name}' in ddl, f"table {table.name} missing from PG DDL"


def test_migration_file_covers_all_tables_and_triggers():
    path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..",
                                        "migrations", "001_initial.sql"))
    with open(path) as f:
        sql = f.read()
    for table in models.Base.metadata.sorted_tables:
        assert f"CREATE TABLE {table.name}" in sql, f"{table.name} missing from migration"
    for t in IMMUTABLE_TABLES:
        assert f"CREATE TRIGGER {t}_no_update BEFORE UPDATE OR DELETE ON {t}" in sql
        assert f"RAISE EXCEPTION '{t} is append-only'" in sql
    assert sql.strip().startswith("--") and "BEGIN;" in sql and "COMMIT;" in sql


def test_database_url_ignores_foreign_schemes():
    """A DATABASE_URL from an unrelated service (e.g. file:...) must never be
    used as the ACMS database — SQLite fallback applies instead."""
    import app.db as db

    assert db._is_pg("postgresql+psycopg2://u:p@h:5432/acms")
    assert not db._is_pg("file:/tmp/x.db")
    assert not db._is_pg("sqlite:////tmp/x.db")
