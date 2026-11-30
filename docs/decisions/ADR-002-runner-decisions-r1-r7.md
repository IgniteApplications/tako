# ADR-002: The runner takes the recommendations for R1 to R7

Status: accepted, approved by the maintainer 2026-11-25. Each row can be vetoed on
its own.

## Context

[runner.md](../runner.md) §9 left seven decisions open. The runner cannot
be built while they are open. The prototype takes the recommendation for
each.

## Decision

| # | Question | Decided |
|---|---|---|
| R1 | A gate is rejected | The run stops, unless the gate is inside a loop whose `until` tests that gate; then the loop begins another round |
| R2 | May blocks in `parallel` change files? | No. Tako starts them with the editing tools switched off |
| R3 | A block finishes with refused permissions | It becomes `waiting` (reason `permission`): continue the session, or accept the result |
| R4 | Permissions of an unattended stage | The tools in the agent's own file, file edits accepted without asking, plus a per-repository list of allowed shell commands in `.tako/` |
| R5 | Time limits | No stream line for 10 minutes counts as no progress. No limit on total time. One setting for all blocks |
| R6 | Where runs are stored | `.tako/runs/` in the repository, ignored by git (amended 2026-11-25, see below) |
| R7 | Pausing a single block | Not in version 1. Pausing applies to the whole run |

Amended 2026-11-25, R6 as built: `.tako/.gitignore` holds `runs/` only.
`.tako/agents.tako` and the repository's templates stay committable.

## Consequences

- The runner can be built against runner.md as written.
- R1: "rejected, try again" is a loop around a stage and its gate. No new block.
- R2: the stages of `analysis` and review shapes run read-only.
- R4 needs a file format for the allowed commands in `.tako/`; not yet written.
- Permission editing in the UI stays out of the prototype; the list is edited by hand.

## Revisit when

A real pipeline needs parallel blocks that edit files (R2), or a stuck block
must be paused while others go on (R7).
