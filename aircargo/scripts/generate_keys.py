#!/usr/bin/env python3
"""Generates the RSA-2048 keypair for JWT RS256 signing (production mode).

Usage:
    python3 scripts/generate_keys.py keys/
    # then in the environment:
    #   AIRCARGO_JWT_ALG=RS256
    #   AIRCARGO_JWT_PRIVATE_KEY_PATH=keys/jwt_private.pem
    #   AIRCARGO_JWT_PUBLIC_KEY_PATH=keys/jwt_public.pem

Security notes:
  * 2048-bit RSA minimum (3072 recommended beyond 2030);
  * private key file mode 0600, owned by the service user;
  * the PRIVATE key must live ONLY on instances that issue tokens —
    read-only API replicas need the public key (jwt_public.pem) alone;
  * never commit these files; back them up in the secret manager.
"""
import os
import sys

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa


def main(outdir: str):
    os.makedirs(outdir, exist_ok=True)
    priv_path = os.path.join(outdir, "jwt_private.pem")
    pub_path = os.path.join(outdir, "jwt_public.pem")
    if os.path.exists(priv_path):
        print(f"[!] {priv_path} already exists — refusing to overwrite")
        sys.exit(1)
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    priv = key.private_bytes(serialization.Encoding.PEM,
                             serialization.PrivateFormat.PKCS8,
                             serialization.NoEncryption())
    pub = key.public_key().public_bytes(serialization.Encoding.PEM,
                                        serialization.PublicFormat.SubjectPublicKeyInfo)
    with open(priv_path, "wb") as f:
        f.write(priv)
    os.chmod(priv_path, 0o600)  # private key readable by service user only
    with open(pub_path, "wb") as f:
        f.write(pub)
    print(f"[ok] wrote {priv_path} (0600) and {pub_path}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "keys")
