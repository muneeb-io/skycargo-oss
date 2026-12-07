# Contributing to SkyCargo OSS

Community PRs welcome! Roadmap items labelled "good first issue" are ideal starts.

## Dev setup (5 minutes)
    sh scripts/setup.sh    # deps + .env + schema + demo seed
    bun run dev            # http://localhost:3000 (login: admin / admin)

## Before opening a PR
    bun run lint
    bash tests/run.sh all

## Rules
- One module/feature per PR, keep it small.
- Engines in `src/lib/cargo/` need unit tests in `tests/unit/`.
- Demo data: fictional carrier only (SQX / SKYCARGO (DEMO)), XX-C** tails,
  AWB prefix 555 — never real airline data.
- Commits: `feat|fix|docs|test|chore(scope): message`.

## Acceptance requirements for contributions
- **Tests required for new functionality** (project test policy): every new
  module or behavior change lands together with tests — engines in
  `src/lib/cargo/` with unit tests under `tests/unit/`, API routes with
  integration tests under `tests/integration/`, and security-relevant fixes
  with a regression test under `tests/security/` (see the existing pentest
  regression suites P-01…P-16 for the pattern). CI (`bash tests/run.sh all`)
  must pass; a PR that reduces coverage of a changed module needs a stated
  reason in the PR description.
- **Code style**: TypeScript strict mode, ESLint must pass (`bun run lint`),
  `bunx tsc --noEmit` must pass, no `any` in new engine code without
  justification in the PR.
- **Security changes** follow `docs/SECURITY-AUDIT.md` conventions: reference
  the finding id, note the trust boundary, and add a regression test.
- **Static analysis**: CodeQL runs on every push to `main` and every PR; any
  CodeQL alert on touched code must be fixed or explicitly triaged in the PR.
- Bug reports and code comments in English, please.
