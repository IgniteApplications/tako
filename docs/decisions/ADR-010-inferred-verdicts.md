# ADR-010: An agent with no declared verdicts gets them from how the pipeline tests it

Status: accepted 2026-11-26 (the maintainer's decision, recorded by grammar-engineer).

## Context

Real repositories have `.claude/agents/*.md` files but no `.tako/agents.tako`.
Such an agent has no verdict values, so C6 rejected `loop until qa is clean`.
As a result bugfix and feature could not start in a fresh project. Separately,
a block that was switched off (`skip`) was still checked, so bugfix
failed on `/walkthrough is not known` for `explain` even when `explain` was off.

## Decision

- **Inferred verdicts.** An agent that declares no verdict values gets every
  value the pipeline tests on its stages (`when` and `loop until`, through
  agent parameters and `use`), in the order tested, plus `other`. The runner
  passes that set to `--json-schema` exactly like a declared one.
- **`other`, not `not-clean`.** One fixed word works for an agent tested on
  several values (`clean | pass | other`), and never builds a name out of
  another name. The pipeline text already reads plainly (`is not clean`).
- **A declared contract wins.** `.tako/agents.tako`, `~/.tako/agents.tako`
  and the built-in contracts (`/code-review`) keep their values, and C6
  stays strict for them. Skills are never inferred.
- **Switched-off blocks are not checked.** A block named in `skip` (and, for
  `tako run`, each optional interactive stage) has its own references, test
  and performer left unchecked, and so does an agent-parameter default that
  only switched-off stages use. References to it are still checked.

The inference lives in `Tako::Check` (`inferred-verdicts`); the check and
`run-contracts` in `Tako::Parse` both call it, and `run-contracts` builds the
runner's contracts for `tako run` and for the server (E4, E11).

## Consequences

- The language stays at 12 items; only C6 gets looser.
- A misspelt tested value on an undeclared agent is no longer caught by C6:
  the agent is simply asked for it. Declaring a contract brings the check back.
- `tako run` now writes the blocks it switches off into the frozen `start`,
  so `serve` checks that run the same way.
