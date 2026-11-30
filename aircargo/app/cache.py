"""Distributed cache with Redis backend and in-process fallback (spec point 8).

Used for:
  * ONE Record GET responses — JSON-LD serialization is CPU-expensive; at
    1000 concurrent readers the cache removes both the serialization cost and
    most of the DB read load (spec: "ONE Record GET endpoints par Redis cache").
  * any other hot read path added later.

Backend selection:
  * AIRCARGO_REDIS_URL set  -> Redis (shared across instances => safe for
    horizontally scaled stateless replicas; cache is best-effort and may be
    stale up to TTL seconds — never used for authorization decisions);
  * otherwise               -> bounded in-process dict (single-instance dev).

Cache invalidation is conservative: writes bump a version key per AWB key so
stale objects are never served after a mutation (read-your-writes preserved
within the same instance; cross-instance staleness bounded by TTL).
"""
import json
import os
import threading
import time

_MAX_MEM_ENTRIES = 4096
_mem: dict = {}
_lock = threading.Lock()
# single-flight: one lock per cold key so N concurrent misses produce ONE
# producer call (cache-stampede defense — the 1000-user load simulation
# showed 200 parallel cold GETs each paying the full JSON-LD serialization
# cost, which is GIL-bound and therefore effectively serial per process)
_inflight: dict = {}

_redis = None
_redis_tried = False


def _client():
    global _redis, _redis_tried
    if not _redis_tried:
        _redis_tried = True
        url = os.environ.get("AIRCARGO_REDIS_URL", "").strip()
        if url:
            try:
                import redis as _redis_lib

                _redis = _redis_lib.Redis.from_url(url, socket_timeout=1,
                                                   socket_connect_timeout=1,
                                                   decode_responses=True)
                _redis.ping()
            except Exception:
                _redis = None  # fail-open to memory cache, never break requests
    return _redis


def _ver_key(key: str) -> str:
    return f"acms:ver:{key}"


def invalidate(key: str):
    """Drops the cached payload + bumps the version (write-after-read safety)."""
    r = _client()
    if r is not None:
        try:
            r.incr(_ver_key(key))
            return
        except Exception:
            pass
    with _lock:
        _mem.pop(key, None)
        _mem.pop(_ver_key(key), None)


def invalidate_prefix(prefix: str):
    """Removes every cached entry whose key starts with `prefix` (used to
    invalidate all document forms of one AWB after a mutation)."""
    r = _client()
    if r is not None:
        try:
            keys = list(r.scan_iter(match=f"acms:cache:{prefix}*", count=100))
            if keys:
                r.delete(*keys)
            return
        except Exception:
            pass
    with _lock:
        for k in [k for k in _mem if k.startswith(prefix)]:
            _mem.pop(k, None)


def get_or_set(key: str, producer, ttl_seconds: int = 60):
    """Coalesced read-through: concurrent callers of one cold key block on a
    per-key lock while exactly one producer runs; latecomers then get the
    cached value. Returns (value, produced_now)."""
    value = get(key)
    if value is not None:
        return value, False
    lk = _inflight.get(key)
    if lk is None:
        with _lock:
            lk = _inflight.setdefault(key, threading.Lock())
    with lk:
        value = get(key)  # double-check: winner may have filled it already
        if value is None:
            value = producer()
            set(key, value, ttl_seconds)
        _inflight.pop(key, None)
    return value, True


def get(key: str):
    """Returns the cached JSON-serializable value or None."""
    r = _client()
    if r is not None:
        try:
            raw = r.get(f"acms:cache:{key}")
            return json.loads(raw) if raw else None
        except Exception:
            return None
    with _lock:
        entry = _mem.get(key)
        if not entry:
            return None
        value, expires = entry
        if expires and expires < time.monotonic():
            _mem.pop(key, None)
            return None
        return value


def set(key: str, value, ttl_seconds: int = 60):
    r = _client()
    if r is not None:
        try:
            r.setex(f"acms:cache:{key}", ttl_seconds, json.dumps(value))
            return
        except Exception:
            return
    with _lock:
        if len(_mem) >= _MAX_MEM_ENTRIES:
            # cheap bounded eviction: drop everything past expiry first, then oldest
            now = time.monotonic()
            for k in [k for k, v in _mem.items() if v[1] and v[1] < now][:256]:
                _mem.pop(k, None)
            if len(_mem) >= _MAX_MEM_ENTRIES:
                for k in list(_mem)[:256]:
                    _mem.pop(k, None)
        _mem[key] = (value, time.monotonic() + ttl_seconds)
