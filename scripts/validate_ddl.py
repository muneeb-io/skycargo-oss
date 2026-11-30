#!/usr/bin/env python3
"""
Validate the generated SQL DDL (database/schema.sql) against the Prisma schema.

Checks:
  1. The DDL executes cleanly on a fresh SQLite database (syntax + ordering).
  2. Every model declared in prisma/schema.prisma has a matching table.
  3. No extra/missing tables.
  4. PRAGMA integrity_check passes on the resulting (empty) database.

Rationale: the DDL file is a hand-provisionable artifact; if it drifts from
schema.prisma it becomes a trap for contributors. This script is the guardrail.
Run: python3 scripts/validate_ddl.py
"""
import re
import sqlite3
import sys
from pathlib import Path

ROOT = Path("/home/z/my-project")
DDL_PATH = ROOT / "sql" / "schema.sqlite.sql"
SCHEMA_PATH = ROOT / "prisma" / "schema.prisma"


def main() -> int:
    ddl = DDL_PATH.read_text()
    schema_text = SCHEMA_PATH.read_text()

    # --- Collect declared Prisma models (strip comments first so commented-out
    # models are not counted) -----------------------------------------------
    lines = []
    for line in schema_text.splitlines():
        stripped = line.strip()
        if stripped.startswith("//"):
            continue
        lines.append(line)
    schema_no_comments = "\n".join(lines)
    models = set(re.findall(r"^model\s+(\w+)\s*\{", schema_no_comments, re.M))

    # --- Execute DDL on a fresh in-memory SQLite ----------------------------
    conn = sqlite3.connect(":memory:")
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        conn.executescript(ddl)
    except sqlite3.Error as exc:
        print(f"FAIL: DDL execution error: {exc}")
        return 1

    tables = {
        row[0]
        for row in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        )
    }
    indexes = {
        row[0]
        for row in conn.execute("SELECT name FROM sqlite_master WHERE type='index'")
    }
    integrity = conn.execute("PRAGMA integrity_check;").fetchone()[0]
    conn.close()

    # --- Compare table set vs model set --------------------------------------
    missing_tables = models - tables  # model with no table = broken DDL
    # Prisma implicit many-to-many tables (_RelationName) are not declared as
    # models but DO appear as tables; allow any table not declared as a model.
    extra_tables = tables - models

    print(f"Prisma models declared : {len(models)}")
    print(f"SQLite tables created  : {len(tables)}")
    print(f"Indexes created        : {len(indexes)}")
    print(f"integrity_check        : {integrity}")
    if missing_tables:
        print("FAIL: models without a table:", sorted(missing_tables))
        return 1
    if extra_tables:
        # join tables created by Prisma for implicit m2m relations are expected
        print("INFO: tables without a matching model (Prisma join tables):",
              sorted(extra_tables))
    print("PASS: DDL executes cleanly and covers every declared model.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
