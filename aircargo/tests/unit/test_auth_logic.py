"""Unit tests — password hashing (PBKDF2) and JWT issue/verify."""
import pytest

from app.auth import TokenError, create_token, decode_token, hash_password, verify_password


def test_password_hash_roundtrip():
    h = hash_password("S3cret!x")
    assert h != "S3cret!x"
    assert h.startswith("pbkdf2$")
    assert verify_password("S3cret!x", h)
    assert not verify_password("wrong", h)


def test_salt_unique_per_hash():
    assert hash_password("same") != hash_password("same")


def test_token_roundtrip():
    tok = create_token({"sub": "ops.dxb", "role": "OPS", "station": "DXB"}, secret="s" * 64)
    claims = decode_token(tok, secret="s" * 64)
    assert claims["sub"] == "ops.dxb"
    assert claims["role"] == "OPS"
    assert claims["station"] == "DXB"


def test_tampered_token_rejected():
    tok = create_token({"sub": "x", "role": "OPS", "station": "DXB"}, secret="s" * 64)
    bad = tok[:-3] + ("aaa" if not tok.endswith("aaa") else "bbb")
    with pytest.raises(TokenError):
        decode_token(bad, secret="s" * 64)


def test_foreign_secret_rejected():
    tok = create_token({"sub": "x", "role": "OPS", "station": "DXB"}, secret="a" * 64)
    with pytest.raises(TokenError):
        decode_token(tok, secret="b" * 64)


def test_expired_token_rejected():
    tok = create_token({"sub": "x", "role": "OPS", "station": "DXB"}, secret="s" * 64, ttl=-10)
    with pytest.raises(TokenError):
        decode_token(tok, secret="s" * 64)
