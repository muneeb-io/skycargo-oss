"""Rate limiting (spec point 6: "Redis-based distributed limiter").

Two backends behind one interface:
  * RedisSlidingWindow — when AIRCARGO_REDIS_URL is set. Counters live in
    Redis, so the limit is ENFORCED ACROSS all horizontally-scaled API
    instances (a per-instance limiter would let 5 instances pass 5x traffic).
    Fixed-window counters via INCR/EXPIRE: O(1), atomic, no Lua needed.
  * SlidingWindow (in-process) — single-instance dev/test fallback.

Fail-open vs fail-closed: if Redis errors mid-request the limiter fails OPEN
(request allowed) — availability beats strictness for a transient cache
outage; the per-user login lockout additionally enforces account lockout in
the DB (auth_router), which still applies when Redis is down.
"""
import threading
import time
from collections import defaultdict, deque

_redis = None
_redis_tried = False


def _redis_client():
    global _redis, _redis_tried
    if not _redis_tried:
        _redis_tried = True
        url = __import__("os").environ.get("AIRCARGO_REDIS_URL", "").strip()
        if url:
            try:
                import redis as _redis_lib

                _redis = _redis_lib.Redis.from_url(url, socket_timeout=1,
                                                   socket_connect_timeout=1,
                                                   decode_responses=True)
                _redis.ping()
            except Exception:
                _redis = None  # fail-open to the in-process limiter
    return _redis


class SlidingWindow:
    def __init__(self, limit: int, window_seconds: float):
        self.limit = limit
        self.window = window_seconds
        self._hits = defaultdict(deque)
        self._lock = threading.Lock()

    def hit(self, key: str) -> bool:
        """Returns True if allowed, False if over the limit."""
        now = time.monotonic()
        with self._lock:
            q = self._hits[key]
            while q and now - q[0] > self.window:
                q.popleft()
            if len(q) >= self.limit:
                return False
            q.append(now)
            return True

    def reset(self, key: str = None):
        with self._lock:
            if key is None:
                self._hits.clear()
            else:
                self._hits.pop(key, None)


class RedisWindow:
    """Fixed-window counter in Redis; one bucket per (window) per key."""

    def __init__(self, limit: int, window_seconds: int, prefix: str = "rl"):
        self.limit = limit
        self.window = int(window_seconds)
        self.prefix = prefix

    def hit(self, key: str) -> bool:
        r = _redis_client()
        if r is None:
            return True  # fail-open: DB-level lockouts still apply
        bucket = int(time.time()) // self.window
        name = f"acms:{self.prefix}:{key}:{bucket}"
        try:
            pipe = r.pipeline()
            pipe.incr(name)
            pipe.expire(name, self.window + 1)
            count = pipe.execute()[0]
        except Exception:
            return True  # Redis outage -> fail-open (see module docstring)
        return count <= self.limit

    def reset(self, key: str = None):
        r = _redis_client()
        if r is None:
            return
        try:
            pattern = f"acms:{self.prefix}:{key or '*'}:*"
            keys = list(r.scan_iter(match=pattern, count=100))
            if keys:
                r.delete(*keys)
        except Exception:
            pass


def limiter(limit: int, window_seconds: float, distributed: bool = None,
            prefix: str = "rl"):
    """Backend factory: Redis when configured (or forced), else in-process."""
    if distributed is None:
        distributed = _redis_client() is not None
    if distributed:
        return RedisWindow(limit=limit, window_seconds=max(1, int(window_seconds)),
                           prefix=prefix)
    return SlidingWindow(limit=limit, window_seconds=window_seconds)


def login_limiter():
    import os

    limit = int(os.environ.get("AIRCARGO_LOGIN_LIMIT", "5"))
    return limiter(limit=limit, window_seconds=900, prefix="login")


# FIX A7: module-level limiter shared by all login requests. The limit is
# env-configurable so test environments can raise it.
LOGIN_LIMITER = login_limiter()
