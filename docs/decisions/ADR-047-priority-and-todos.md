# ADR-047: Priority and to-dos live in the run's log for runs and in `~/.tako/pipelines.json` for pipelines; fixed levels, a filter, an opt-in sort, and a run copies its pipeline's priority once

Status: accepted 2026-12-10. The levels, the list behaviour and what a run
takes from its pipeline are the maintainer's. The stores, the event shape
and the rest are the architect's (veto in [api.md](../api.md) §48.13).
Facts in the [constraint check](../notes/priority-todos-constraints.md).

## Context

The maintainer wants to mark how much a run or a pipeline matters, and keep
a short to-do list on each. Runs have a log, the only truth. Pipelines have
none: their `.tako` file is shared by git and frozen into every run, so a
personal mark cannot go there without a language change. Amber, blue, red
and green already have fixed meanings (style.md:3).

## Decision

- **Fixed levels:** High, Medium, Low, or none. Each has its own colour
  (violet, teal, slate) outside the four reserved ones, and always its word.
  Never a pill, never a left bar.
- **Runs: two new events**, `run-priority` and `run-todo` (one per change:
  add, edit, check, uncheck, move, delete, keyed by a server-made id). E86
  and E87 write them as E71 writes `run-status`. They are not activity and
  not a start.
- **Pipelines: `~/.tako/pipelines.json`**, keyed by E13 project id, then
  name, written by E88, E89 and E43. Rename moves the entry, archive keeps
  it, a moved project falls back to none.
- **Lists:** the word in colour on rows, a Priority filter per view, the
  drag order kept. "Sort by priority" is one opt-in menu choice. Needs-you
  stays on top either way.
- **A run copies its pipeline's priority once at start** (`run-priority`,
  `from: "pipeline"`), changeable after. To-dos are never copied.

## Consequences

- The log stays the only truth for runs; the pipeline file is personal
  config, as `statuses.json` is. No language item.
- Two tabs editing one list both land: each change is its own event or op.
- Priority and to-dos work on ready, stopped, archived and imported runs.
- A broken `pipelines.json` never stops a start; it blocks only pipeline
  edits and renames until fixed.
- The marks do not follow a project to a new folder, or to another machine.

## Revisit when

He wants his own levels or colours, to-dos shared with a team, to-dos
copied into runs, open to-dos that hold a run out of History, or the
ticket's own priority from Linear or Jira.
