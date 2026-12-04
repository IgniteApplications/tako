# ADR-043: A schedule starts a pipeline run through a LaunchAgent that runs `tako fire`: at the time or the first wake after, from your folder as it is, with a required budget, skipped while its last run is open, the Mac kept awake while it works

Status: accepted 2026-12-04. Timing, base, overlap and budget are the
maintainer's; where schedules live, the skip on a daily-budget pause and the
rest are the architect's (veto in [api.md](../api.md) §44.16). Facts in the
[constraint check](../notes/scheduled-runs-constraints.md), with a launchd probe.

## Context

The maintainer wants a pipeline to start by itself, e.g. "update the docs"
on weekdays at 07:00. An app-started Tako stops a minute after its last
page (ADR-036), so a timer inside the server almost never fires. launchd is
local and needs no root, so "no launchd" was never part of local-first. A
launchd job gets a bare `PATH`, and the Mac sleeps after one minute.

## Decision

- **Schedules live in `~/.tako/schedules.json`**: one list for all
  projects, each with project, pipeline, parameters, skipped blocks,
  `weekdays` or `daily`, a time, a required budget, and on or off.
- **One LaunchAgent per schedule that is on**:
  `~/Library/LaunchAgents/local.tako.schedule.<id>.plist`, loaded with
  `launchctl bootstrap gui/<uid>`. It holds the recorded environment
  (`App.rakumod:17`) and `AbandonProcessGroup`. It never runs as root,
  never uses `pmset`, and never wakes the Mac.
- **`tako fire <id>`** starts a Tako with no page if none answers
  (`--idle-stop 60`), then calls E79. The server checks the skip rules and
  starts the run as E11 does, with the budget. `run-started` gets
  `schedule`. While the run works, `tako fire` holds `caffeinate -i`.
- **Skip** when the schedule's last run is still open (running, paused,
  waiting for him, or with a result to merge), or when the daily budget
  pauses new runs. A skip or a failure is one line in
  `~/.tako/schedule-log.jsonl`. A fired run is recorded only in its own log.
- **The run starts from the working folder, uncommitted changes included**
  (ADR-012, unchanged). The UI says so. Only pipelines that work in a
  worktree, conducted by Tako.

## Consequences

- Second exception to "Tako writes only `.tako/` and `~/.tako/`" (the
  first is Tako.app, ADR-035). Tako writes and removes only its own
  `local.tako.schedule.*` plists.
- No language item and no new run state: a schedule is a saved E11 body
  plus a time. Five endpoints (E75 to E79). E1 and E33 rows gain `schedule`.
- "07:00" means 07:00 or the first wake after it. Several missed times
  give one run. A Mac that is off or logged out at 07:00 does not catch up
  (not verified). Closing the lid still puts it to sleep.
- A run that stops at a gate or a refused command waits until he looks. It
  keeps its worktree, and the next fires skip until it is closed.
- Tests use a scratch home and a stub `launchctl`, so they never touch the
  real `~/Library/LaunchAgents`. How launchd behaves is checked by hand on macOS.

## Revisit when

He wants the run at 07:00 sharp (a one-time `sudo pmset repeat`), or a base
on `HEAD`. Revisit also when git-event triggers come, when Linux or Windows
users ask, or when launchd kills the server despite `AbandonProcessGroup`.
