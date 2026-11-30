"""Unit tests — JWT security primitives (spec point 6 + pentest 3.1).

Covers: RS256 round-trip, algorithm pinning (alg:none + HS/RS confusion),
expired-token rejection, password hashing.
"""
import pytest

from app.auth import (TokenError, create_token, decode_token, hash_password,
                      verify_password)


@pytest.fixture()
def rsa_keys(monkeypatch, tmp_path):
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    priv = tmp_path / "jwt_private.pem"
    pub = tmp_path / "jwt_public.pem"
    priv.write_bytes(key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption()))
    pub.write_bytes(key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
    monkeypatch.setenv("AIRCARGO_JWT_ALG", "RS256")
    monkeypatch.setenv("AIRCARGO_JWT_PRIVATE_KEY_PATH", str(priv))
    monkeypatch.setenv("AIRCARGO_JWT_PUBLIC_KEY_PATH", str(pub))
    return {"priv": str(priv), "pub": str(pub)}


CLAIMS = {"sub": "ops.lhe", "role": "OPS", "station": "LHE"}


def test_rs256_round_trip(rsa_keys):
    tok = create_token(CLAIMS)
    claims = decode_token(tok)
    assert claims["sub"] == "ops.lhe" and claims["role"] == "OPS"


def test_alg_none_rejected(rsa_keys):
    import jwt as pyjwt

    # attacker crafts an unsigned token claiming admin
    unsigned = pyjwt.encode({**CLAIMS, "role": "ADMIN", "exp": 9999999999,
                             "iss": "aircargo", "aud": "aircargo-api"},
                            key="", algorithm="none")
    with pytest.raises(TokenError):
        decode_token(unsigned)


def test_hs256_downgrade_rejected_in_rs256_mode(rsa_keys, monkeypatch):
    import jwt as pyjwt

    monkeypatch.setenv("AIRCARGO_JWT_SECRET", "s" * 64)
    # token signed with HS256 while the server is in RS256 mode -> rejected
    hs = pyjwt.encode({**CLAIMS, "exp": 9999999999, "iss": "aircargo",
                       "aud": "aircargo-api"}, "s" * 64, algorithm="HS256")
    with pytest.raises(TokenError):
        decode_token(hs)


def test_expired_token_rejected():
    monkey_freeze = -10  # ttl in the past
    tok = create_token(CLAIMS, ttl=monkey_freeze)
    with pytest.raises(TokenError, match="expired"):
        decode_token(tok)


def test_weak_secret_refused_to_boot(monkeypatch):
    monkeypatch.setenv("AIRCARGO_JWT_ALG", "HS256")
    monkeypatch.setenv("AIRCARGO_JWT_SECRET", "short")
    from app.auth import jwt_signing_key

    with pytest.raises(RuntimeError, match=">=32"):
        jwt_signing_key()


def test_password_hashing_round_trip():
    h = hash_password("S3cret!pass")
    assert verify_password("S3cret!pass", h)
    assert not verify_password("wrong", h)
    assert "S3cret" not in h  # plaintext never stored


def test_invalid_alg_refused(monkeypatch):
    from app.auth import jwt_alg

    monkeypatch.setenv("AIRCARGO_JWT_ALG", "none")
    with pytest.raises(RuntimeError, match="HS256 or RS256"):
        jwt_alg()


def test_rs256_without_key_paths_refused(monkeypatch):
    from app.auth import jwt_signing_key

    monkeypatch.setenv("AIRCARGO_JWT_ALG", "RS256")
    monkeypatch.delenv("AIRCARGO_JWT_PRIVATE_KEY_PATH", raising=False)
    with pytest.raises(RuntimeError, match="PRIVATE_KEY_PATH"):
        jwt_signing_key()


def test_jwt_secret_in_rs256_mode_refused(monkeypatch, rsa_keys):
    from app.auth import jwt_secret

    with pytest.raises(RuntimeError, match="RS256 mode"):
        jwt_secret()


def test_verify_password_malformed_hash():
    assert verify_password("x", "not-a-valid-hash") is False
    assert verify_password("x", "") is False


def test_unknown_or_disabled_user_rejected(client, seeded, monkeypatch):
    """Valid signature but unknown/disabled subject -> 401 (defense in depth
    beyond the token itself)."""
    from app.auth import create_token

    tok = create_token({"sub": "ghost.user", "role": "OPS", "station": "DXB"},
                       ttl=600)
    r = client.get("/awb", headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 401


def test_get_current_user_requires_bearer(client, seeded):
    r = client.get("/awb", headers={"Authorization": "Token abc"})
    assert r.status_code == 401
    r = client.get("/awb")
    assert r.status_code == 401
