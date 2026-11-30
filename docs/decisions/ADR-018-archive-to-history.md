# ADR-018: Runs and pipelines go to History, never deleted: runs by a fold rule or `run-archived`, pipelines by a move to `.tako/archive/`

Status: accepted 2026-11-27 (maintainer: yes to all five defaults in api.md §17.8). The shape is the maintainer's (2026-11-27): runs go to
History by themselves once nothing is left to do, Archive for the rest,
pipelines move to `.tako/archive/`, History (N) with Restore, no delete.
Five choices are open with defaults in [api.md](../api.md) §17.8.

## Context

The run list and the Pipelines list only grow. The maintainer asked how to delete
runs and pipelines, and chose History over delete. A run's state lives only
in its `events.jsonl`; a pipeline is only its `.tako` file. Hiding either
must not add a second store, and must lose nothing.

## Decision

- **A run is in History by one fold rule.** The last `run-archived` or
  `run-restored` decides. Without either, a run is in History when nothing
  is left to do: merged or discarded, finished with no changed file, or
  finished in the main tree. That part is derived, never written.
- **Two new run events, written only by E31:** `run-archived` and
  `run-restored`, no fields, through the run's runner. They change no
  state: a `ready` run stays `ready`.
- **Archive takes** a `ready` run, and a finished or stopped run with no
  result to merge. It refuses a run that still works or waits, and one
  with a result to merge ("merge or discard it").
- **E1 leaves History out** and counts it; `?archived=1` lists it. E29
  never counts it.
- **A pipeline goes to History by one rename** (E32), under the server
  lock, to `.tako/archive/NAME.tako`, then `NAME.2.tako` when taken. The
  lookup never reads that folder, so an archived file shadows nothing.
  Restore renames it back; `409` if `.tako/NAME.tako` exists.

## Consequences

- The log stays the only truth: History is a fold, and every run finished
  before this slice is sorted with no migration.
- A restored run stays visible for good; a run that opens again (E16)
  leaves History by itself.
- The fold's "ready = no events" becomes "no events but these two", in Raku
  and TypeScript. Missing it would make recovery take up an archived
  `ready` run (Server.rakumod:148).
- Archiving a "Make it mine" copy or a broken file brings the shipped
  template of that name back. A `ready` run naming an archived pipeline
  shows a problem until Restore.
- `.tako/archive/` is tracked by git; the move shows as a rename.

## Revisit when

History grows too long to scan, the user needs a real delete, or wants to
hide shipped or home templates (that would need a list, a second store).
