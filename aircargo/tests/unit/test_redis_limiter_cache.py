"""Unit tests — Redis-backed distributed rate limiter + ONE Record cache.

Uses fakeredis (Redis-protocol-compatible in-memory server) so the production
code paths (INCR/EXPIRE pipelines, SCAN deletes) are exercised exactly as
they run against real Redis.
"""
import pytest

from fakeredis import FakeStrictRedis


@pytest.fixture()
def fake_redis(monkeypatch):
    r = FakeStrictRedis()
    import app.ratelimit as rl
    import app.cache as cache_mod

    monkeypatch.setattr(rl, "_redis", r, raising=False)
    monkeypatch.setattr(rl, "_redis_tried", True, raising=False)
    monkeypatch.setattr(cache_mod, "_redis", r, raising=False)
    monkeypatch.setattr(cache_mod, "_redis_tried", True, raising=False)
    return r


def test_redis_window_blocks_across_clients(fake_redis):
    """Distributed semantics: the counter lives in Redis, so it does not reset
    per API instance — 3 hits pass, the 4th (over limit=3) is blocked."""
    from app.ratelimit import RedisWindow

    w = RedisWindow(limit=3, window_seconds=60, prefix="t")
    assert w.hit("user-a") and w.hit("user-a") and w.hit("user-a")
    assert not w.hit("user-a")
    assert w.hit("user-b")  # independent key


def test_redis_window_expiry(fake_redis):
    from app.ratelimit import RedisWindow

    w = RedisWindow(limit=1, window_seconds=1, prefix="t2")
    assert w.hit("u")
    assert not w.hit("u")
    fake_redis.expire("acms:t2:u:0", 0)  # force bucket out
    # new bucket on next window tick; simulate by deleting the bucket
    keys = list(fake_redis.scan_iter("acms:t2:u:*"))
    if keys:
        fake_redis.delete(*keys)
    assert w.hit("u")


def test_redis_window_fail_open_on_outage(monkeypatch):
    """Redis outage must not take the API down: limiter fails open (the DB
    account-lockout still applies for login)."""
    import app.ratelimit as rl

    class Dead:
        def pipeline(self):
            raise ConnectionError("redis down")

    monkeypatch.setattr(rl, "_redis", Dead(), raising=False)
    monkeypatch.setattr(rl, "_redis_tried", True, raising=False)
    from app.ratelimit import RedisWindow

    w = RedisWindow(limit=1, window_seconds=60, prefix="t3")
    assert w.hit("any")  # allowed despite the outage


def test_cache_round_trip_and_invalidation(fake_redis):
    from app import cache

    cache.set("onr:h1:07412345675:compacted", {"a": 1}, 60)
    assert cache.get("onr:h1:07412345675:compacted") == {"a": 1}
    cache.invalidate_prefix("onr:h1:07412345675:")
    assert cache.get("onr:h1:07412345675:compacted") is None


def test_cache_memory_backend_round_trip(monkeypatch):
    import app.cache as cache_mod

    monkeypatch.setattr(cache_mod, "_redis", None, raising=False)
    monkeypatch.setattr(cache_mod, "_redis_tried", True, raising=False)
    cache_mod._mem.clear()
    cache_mod.set("k1", {"b": 2}, 60)
    assert cache_mod.get("k1") == {"b": 2}
    cache_mod.invalidate_prefix("k")
    assert cache_mod.get("k1") is None
