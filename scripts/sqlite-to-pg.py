#!/usr/bin/env python3
"""
Translate the Prisma-generated SQLite DDL (sql/schema.sqlite.sql) into a
PostgreSQL DDL (sql/schema.postgres.sql).

Why hand-translate instead of `prisma migrate diff`: the Postgres dialect
needs a live shadow database, which this sandbox does not have. The schema
uses only TEXT / DATETIME / BOOLEAN / INTEGER / REAL (no enums, no Decimal,
no BigInt), so a mechanical type mapping is lossless:

  SQLite              PostgreSQL
  ------              ----------
  TEXT             -> TEXT
  DATETIME         -> TIMESTAMPTZ(3)   (Prisma's DateTime default precision)
  BOOLEAN          -> BOOLEAN
  INTEGER          -> INTEGER
  REAL             -> DOUBLE PRECISION (Prisma's Float mapping)
  DEFAULT false    -> DEFAULT false
  DEFAULT CURRENT_TIMESTAMP -> DEFAULT CURRENT_TIMESTAMP (valid in PG too)

Everything else (identifiers, quoting, PK/FK/UNIQUE clauses, CREATE INDEX
statements) is already portable SQL.
"""
import re
import sys

SRC = 'sql/schema.sqlite.sql'
DST = 'sql/schema.postgres.sql'

TYPE_MAP = {
    'TEXT': 'TEXT',
    'DATETIME': 'TIMESTAMPTZ(3)',
    'BOOLEAN': 'BOOLEAN',
    'INTEGER': 'INTEGER',
    'REAL': 'DOUBLE PRECISION',
}

def translate(sql: str) -> str:
    out_lines = []
    for line in sql.splitlines():
        # column-level type: only inside CREATE TABLE bodies ("name" TYPE ...)
        m = re.match(r'^(\s+"?\w+"?\s+)(TEXT|DATETIME|BOOLEAN|INTEGER|REAL)\b(.*)$', line)
        if m and not line.lstrip().startswith(('CREATE', '--')):
            head, typ, tail = m.groups()
            pg_type = TYPE_MAP[typ]
            # Prisma PG style: NOT NULL DEFAULT ... stays identical
            out_lines.append(f'{head}{pg_type}{tail}')
        else:
            out_lines.append(line)
    return '\n'.join(out_lines) + '\n'

def main() -> None:
    with open(SRC) as f:
        sqlite_sql = f.read()
    pg_sql = translate(sqlite_sql)
    header = """-- ============================================================
-- SkyCargo OSS — PostgreSQL schema (production dialect)
-- Standalone DDL — bootstraps a full ACMS database WITHOUT Prisma.
--
-- Generated from prisma/schema.prisma (SQLite source DDL via
-- `prisma migrate diff`, translated to PostgreSQL by scripts/sqlite-to-pg.py).
-- Type mapping: TEXT→TEXT · DATETIME→TIMESTAMPTZ(3) · REAL→DOUBLE PRECISION.
-- The schema has no enums / Decimal / BigInt fields, so the mapping is lossless.
--
-- Usage:
--   createdb aircargo && psql -d aircargo -f sql/schema.postgres.sql
-- (For the managed Prisma workflow use `bun run db:push` instead —
--  both paths produce the same structures.)
-- ============================================================

"""
    with open(DST, 'w') as f:
        f.write(header + pg_sql)
    print(f'wrote {DST}: {len(pg_sql.splitlines())} lines')

if __name__ == '__main__':
    main()
