# Security Policy

## Supported versions

| Version | Supported |
|---------|-----------|
| 2.0.x   | Yes       |
| < 2.0   | No        |

## Reporting a vulnerability

**Do NOT open a public GitHub issue for security vulnerabilities.**

Report privately via GitHub's [private vulnerability reporting](https://github.com/muneeb-io/skycargo-oss/security/advisories/new) (Security tab → Report a vulnerability). Include:

1. Affected component / file path (e.g. `src/lib/auth.ts`)
2. Attack scenario and impact
3. Reproduction steps or a proof of concept
4. Suggested fix (if any)

You will receive an acknowledgment within 72 hours, and a status update at least every 7 days until resolution. Credit is given in the CHANGELOG unless you ask to remain anonymous.

## Scope

In scope:

- This repository's Next.js application (`src/`), the tracking mini-service (`mini-services/`), the Python EDI backend (`aircargo/`), Docker/compose deployment files, and CI workflows.
- Authentication, authorization/RBAC, tenant isolation, injection, SSRF, XSS, CSRF, rate-limit bypass, supply-chain issues in declared dependencies.

Out of scope:

- Vulnerabilities in the demo seed dataset or anything gated behind `DEMO_AUTH=1` (explicitly non-production).
- Missing hardening on a deployment you modified yourself (e.g. publishing port 3000 directly, contrary to the documented gateway invariant).
- Automated scanner output without a demonstrated impact.

## Security posture notes for operators

- `AUTH_SECRET` (>= 32 chars) is **required in production**; the app refuses to start logins without it.
- `DEMO_AUTH=1` enables role-impersonation headers — never set it on a network-reachable deployment.
- Rate limiting trusts `x-real-ip`/`X-Forwarded-For` from the gateway; publish port 3000 only behind the Caddy gateway (see `Caddyfile`).
- First-boot demo logins (`admin/admin`, `gha/gha`, `agent/agent`) are for evaluation only — change them before any real use.
- `docs/SECURITY-AUDIT.md` documents completed pentest rounds and residual risks; read it before production use.
