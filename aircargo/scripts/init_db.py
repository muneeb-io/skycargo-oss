#!/usr/bin/env python3
"""Standalone ACMS database bootstrap (works for PostgreSQL and SQLite).

Usage:
    DATABASE_URL=postgresql+psycopg2://user:pass@host:5432/acms python3 scripts/init_db.py
    # or for dev (SQLite):
    python3 scripts/init_db.py

Creates the full schema (create_all) and the append-only immutability
triggers. Safe to re-run (idempotent).
"""
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.db import database_url, init_db  # noqa: E402


def main():
    url = database_url()
    print(f"[init_db] target: {'PostgreSQL' if url.startswith('postgresql') else 'SQLite'}")
    init_db()
    print("[init_db] schema + append-only triggers created/verified")


if __name__ == "__main__":
    main()
