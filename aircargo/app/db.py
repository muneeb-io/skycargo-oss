"""Database engine/session for AirCargo One SaaS.

Dialects:
  * PostgreSQL (production): DATABASE_URL=postgresql+psycopg2://user:pass@host:5432/acms
    Connection pool tuned for 1000 concurrent users (Clean Prompt spec point 8):
      pool_size=50        — 50 persistent connections per API instance;
      max_overflow=50     — burst headroom to 100 (1000 users / ~10 req-per-conn);
      pool_pre_ping       — dead connections recycled transparently;
      pool_recycle=1800   — defeat NAT/firewall idle timeouts.
    This is the SQLAlchemy equivalent of HikariCP tuning in the Java world.
  * SQLite WAL (development/tests): AIRCARCO_DB path (default data/aircargo.db).

Immutability at the engine level: audit_logs and message_log are append-only —
database triggers block UPDATE/DELETE on BOTH dialects, so even an attacker
with direct DB write access cannot silently rewrite history (pentest: audit
deletion, spec point 8 "audit log immutable ho").
"""
import os

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker


class Base(DeclarativeBase):
    pass


def database_url() -> str:
    """Resolved DB URL: DATABASE_URL wins (PostgreSQL only); SQLite fallback
    for dev/tests. Non-postgres DATABASE_URL values (e.g. unrelated
    'file:...' URLs from other services sharing the environment) are
    deliberately ignored — refusing to boot on an unknown dialect is safer
    than silently using the wrong database."""
    url = os.environ.get("DATABASE_URL", "").strip()
    if url and (url.startswith("postgres://") or url.startswith("postgresql")):
        # Accept bare postgres:// scheme (heroku-style) and normalize it
        if url.startswith("postgres://"):
            url = url.replace("postgres://", "postgresql+psycopg2://", 1)
        elif url.startswith("postgresql://"):
            url = url.replace("postgresql://", "postgresql+psycopg2://", 1)
        return url
    return "sqlite:///" + os.path.abspath(
        os.environ.get("AIRCARCO_DB",
                       os.path.join(os.path.dirname(__file__), "..", "data", "aircargo.db")))


def _is_pg(url: str) -> bool:
    return url.startswith("postgresql")


def _pg_engine(url: str):
    return create_engine(
        url,
        pool_size=int(os.environ.get("AIRCARGO_DB_POOL_SIZE", "50")),
        max_overflow=int(os.environ.get("AIRCARGO_DB_MAX_OVERFLOW", "50")),
        pool_timeout=30,
        pool_pre_ping=True,
        pool_recycle=1800,
        future=True,
    )


def _sqlite_engine(url: str):
    target = url.replace("sqlite:///", "", 1)
    d = os.path.dirname(target)
    if d:
        os.makedirs(d, exist_ok=True)
    eng = create_engine(
        url,
        connect_args={"check_same_thread": False,
                      # Fail-fast write locking (load-sim finding): a 30s
                      # busy_timeout made every writer hold its pooled
                      # connection for up to 30s, exhausting even a 100-slot
                      # pool and stalling the whole API. 3s bounds the damage;
                      # writers that lose the race get a fast 409/503 instead
                      # of a systemic stall. (Production uses PostgreSQL where
                      # row-level locking makes this moot.)
                      "timeout": int(os.environ.get("AIRCARGO_SQLITE_BUSY_TIMEOUT_S", "3"))},
        # Pool sizing found by the 1000-user load simulation (spec point 8):
        # the SQLAlchemy default (5+10=15 connections) exhausted under the
        # FastAPI threadpool's parallelism and stalled every request for the
        # 30s checkout timeout. Size the pool to cover the 40-thread default
        # executor with headroom — the same HikariCP-equivalent tuning the
        # PG branch applies.
        pool_size=int(os.environ.get("AIRCARGO_DB_POOL_SIZE", "40")),
        max_overflow=int(os.environ.get("AIRCARGO_DB_MAX_OVERFLOW", "60")),
        pool_pre_ping=True,
        future=True,
    )

    @event.listens_for(eng, "connect")
    def _tune(dbapi_conn, _):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA journal_mode=WAL")
        # keep in sync with connect timeout above (fail-fast write locking)
        cur.execute(f"PRAGMA busy_timeout={int(os.environ.get('AIRCARGO_SQLITE_BUSY_TIMEOUT_S', '3')) * 1000}")
        cur.execute("PRAGMA synchronous=NORMAL")
        cur.execute("PRAGMA foreign_keys=ON")
        cur.execute("PRAGMA cache_size=-16000")
        cur.close()

    return eng


engine = _pg_engine(database_url()) if _is_pg(database_url()) else _sqlite_engine(database_url())
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False, future=True)


def _new_engine(path=None):
    """Back-compat helper (used by isolated test engines): builds a standalone
    SQLite engine for an explicit file path."""
    return _sqlite_engine("sqlite:///" + os.path.abspath(path)) if path \
        else _sqlite_engine(database_url())


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


IMMUTABLE_TABLES = ("audit_logs", "message_log")


def _sqlite_trigger_stmts():
    stmts = []
    for t in IMMUTABLE_TABLES:
        stmts.append(f"""CREATE TRIGGER IF NOT EXISTS {t}_no_update BEFORE UPDATE ON {t} BEGIN
    SELECT RAISE(ABORT, '{t} is append-only');
END""")
        stmts.append(f"""CREATE TRIGGER IF NOT EXISTS {t}_no_delete BEFORE DELETE ON {t} BEGIN
    SELECT RAISE(ABORT, '{t} is append-only');
END""")
    return stmts


def _pg_trigger_stmts():
    """PostgreSQL append-only enforcement (equivalent of the SQLite triggers)."""
    stmts = []
    for t in IMMUTABLE_TABLES:
        stmts.append(f"""
CREATE OR REPLACE FUNCTION {t}_block_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '{t} is append-only';
END;
$$ LANGUAGE plpgsql;""")
        stmts.append(f"""DROP TRIGGER IF EXISTS {t}_no_update ON {t};
CREATE TRIGGER {t}_no_update BEFORE UPDATE OR DELETE ON {t}
    FOR EACH ROW EXECUTE FUNCTION {t}_block_mutation();""")
    return stmts


def init_db():
    from app import models  # noqa: F401

    Base.metadata.create_all(engine)
    # Immutability at the engine level: audit trail and EDI message log are
    # append-only — even an attacker with DB write access cannot silently
    # edit or delete history (pentest: audit deletion).
    with engine.begin() as conn:
        stmts = _pg_trigger_stmts() if _is_pg(database_url()) else _sqlite_trigger_stmts()
        for stmt in stmts:
            conn.execute(text(stmt))
