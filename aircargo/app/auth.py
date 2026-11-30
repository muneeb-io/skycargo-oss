"""Authentication: PBKDF2 password hashing, JWT issue/verify, FastAPI RBAC deps.

JWT algorithms (spec point 6: "sirf signed tokens — RS256 ya strong HS256"):
  * AIRCARGO_JWT_ALG=RS256 (production) — asymmetric: the API verifies with the
    PUBLIC key only; the private key never needs to be on read-scale instances
    and cannot be brute-forced from a leaked token sample.
  * AIRCARGO_JWT_ALG=HS256 (default/dev) — accepted only with a >=32-char
    random secret (CWE-321: no hardcoded fallback; boot refuses without one).

Algorithm-confusion defense ("alg: none" / HS-RS downgrade attacks): the
verify call pins EXACTLY ONE algorithm — the configured one. A token signed
with any other algorithm is rejected before signature checks even run.
"""
import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

import jwt
from fastapi import Depends, Header, HTTPException

from app.db import get_db

PBKDF2_ITERATIONS = 240_000

# FIX A5 (CWE-321): no hardcoded fallback. The application refuses to start
# without AIRCARGO_JWT_SECRET — a weak/guessed HMAC key allowed admin forgery.


def jwt_alg() -> str:
    alg = os.environ.get("AIRCARGO_JWT_ALG", "HS256").upper()
    if alg not in ("HS256", "RS256"):
        raise RuntimeError("AIRCARGO_JWT_ALG must be HS256 or RS256")
    return alg


def _key_path(env_name: str) -> str:
    p = os.environ.get(env_name, "").strip()
    if not p:
        raise RuntimeError(f"{env_name} must be set when AIRCARGO_JWT_ALG=RS256")
    return p


def jwt_signing_key() -> str:
    """Key used to SIGN tokens: HS256 -> shared secret; RS256 -> private PEM."""
    if jwt_alg() == "RS256":
        with open(_key_path("AIRCARGO_JWT_PRIVATE_KEY_PATH")) as f:
            return f.read()
    secret = os.environ.get("AIRCARGO_JWT_SECRET")
    if not secret or len(secret) < 32:
        raise RuntimeError("AIRCARGO_JWT_SECRET must be set (>=32 chars) before boot")
    return secret


def jwt_secret() -> str:
    """Back-compat accessor. In RS256 mode the shared secret is not used."""
    if jwt_alg() == "RS256":
        raise RuntimeError("RS256 mode: use jwt_signing_key()/jwt_verify_key()")
    return jwt_signing_key()


def jwt_verify_key() -> str:
    """Key used to VERIFY tokens: RS256 -> PUBLIC PEM (safe to distribute);
    HS256 -> the same shared secret."""
    if jwt_alg() == "RS256":
        with open(_key_path("AIRCARGO_JWT_PUBLIC_KEY_PATH")) as f:
            return f.read()
    return jwt_signing_key()

ISSUER = "aircargo"
AUDIENCE = "aircargo-api"


class TokenError(Exception):
    pass


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF2_ITERATIONS)
    return f"pbkdf2${PBKDF2_ITERATIONS}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, iters, salt_hex, dk_hex = stored.split("$")
        dk = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt_hex), int(iters))
        return hmac.compare_digest(dk.hex(), dk_hex)
    except Exception:
        return False


def create_token(claims: dict, secret: str = None, ttl: int = 1800) -> str:
    """Signs a token with the CONFIGURED algorithm only. `secret` is kept for
    call-site compatibility; when omitted the configured signing key is used."""
    now = datetime.now(timezone.utc)
    payload = {
        "sub": claims["sub"],
        "role": claims["role"],
        "station": claims["station"],
        "jti": secrets.token_hex(8),
        "iat": now,
        "exp": now + timedelta(seconds=ttl),
        "iss": ISSUER,
        "aud": AUDIENCE,
    }
    return jwt.encode(payload, secret or jwt_signing_key(), algorithm=jwt_alg())


def decode_token(token: str, secret: str = None) -> dict:
    """Verifies with the configured algorithm PINNED (list of one). This is the
    alg:none / algorithm-confusion defense: PyJWT would otherwise trust the
    token's own header `alg` field."""
    try:
        return jwt.decode(token, secret or jwt_verify_key(), algorithms=[jwt_alg()],
                          audience=AUDIENCE, issuer=ISSUER)
    except jwt.ExpiredSignatureError:
        raise TokenError("token expired")
    except jwt.InvalidTokenError as e:
        raise TokenError(f"invalid token ({e.__class__.__name__})")


# ---------------- FastAPI dependencies ----------------

def get_current_user(authorization: Optional[str] = Header(default=None), db=Depends(get_db)):
    from app.models import User

    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token")
    token = authorization.split(" ", 1)[1].strip()
    try:
        claims = decode_token(token, jwt_secret())
    except TokenError as e:
        raise HTTPException(status_code=401, detail=str(e))
    user = db.query(User).filter_by(username=claims.get("sub")).first()
    if not user or not user.active:
        raise HTTPException(status_code=401, detail="Unknown or disabled user")
    return user


def require_roles(*roles):
    def dep(user=Depends(get_current_user)):
        if user.role not in roles:
            raise HTTPException(status_code=403, detail=f"Requires role in {sorted(roles)}")
        return user

    return dep
