# ADR-003: Agents write all code, the grammar and the runner included

Status: accepted, decided by the maintainer 2026-11-25.

## Context

[overview.md](../overview.md) said the maintainer builds the grammar, runner, agent
execution, run record and API by hand, and AI builds the frontend.
[grammar-training.md](../grammar-training.md) was written as lessons for
the maintainer to write the grammar by hand.

## Decision

Agents write all code: grammar, actions, checks, runner, API server and
frontend. The maintainer decides; the agents build.

## Consequences

- "Built by" in overview.md now says agents for every part.
- The grammar lessons stay; their tests in `xt/grammar/` are the grammar's
  acceptance suite.
- Contracts (api.md, runner.md, syntax.md) must be complete enough for an
  agent to build against without asking.
- Decisions are recorded as ADRs in `docs/decisions/`.

## Revisit when

The maintainer wants to write a part by hand again.
