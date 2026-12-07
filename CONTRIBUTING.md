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
