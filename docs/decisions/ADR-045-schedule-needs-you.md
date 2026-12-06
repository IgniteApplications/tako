# ADR-045: A schedule that failed, is not installed, or was skipped for the daily budget joins the one "needs you" count, from E33's facts, and clears only when the facts change

Status: accepted 2026-12-06. How it clears, where it counts, and that a
daily-budget skip counts are the maintainer's. The data path and the rest
are the architect's (veto in [api.md](../api.md) §46.6).

## Context

A schedule that failed or is not installed shows only in the Schedules
list of the Pipelines view. The UI reads E75 only while that view shows
(App.tsx:453-456), and the rail's `! N` counts only runs (App.tsx:1401).
So a 07:00 fire that did not happen goes unseen from the Runs view
(ideas.md:34).

## Decision

- **Needs you**, for a schedule that is on: it is not installed, or its
  last fire failed, or the daily budget skipped its last fire. A broken
  `schedules.json` counts once.
- **Not counted:** missed fires (nothing records them), skips for an open
  run (that run is already a row), skips for `off`, and schedules switched off.
- **E33 gains `schedules`** (every schedule's facts, with `last`) and
  `schedules_error`. E33 and E75 share one fold for `last`. The UI holds
  the one rule, `scheduleNeedsYou` in status.ts.
- **Shown** in the rail's `! N` on Runs and as one line per schedule atop
  the Runs list, e.g. "! waiting for you · schedule update-docs · shop ·
  skipped Wed 07:00: daily budget reached". A click opens the schedule's row in Pipelines.
- **Clears only by facts:** a newer fire that neither failed nor was
  skipped for the daily budget, Install again, Off, or Delete. No Dismiss.
- **A daily-budget skip clears also when the budget is set to warn**
  (`budget_pauses` false in E33 and E75; maintainer 2026-12-06 after UX review).

## Consequences

- No new endpoint, event or file. Nothing is stored: the plist stat and
  the two logs are the truth.
- E33 reads `schedules.json` and `schedule-log.jsonl` again only when
  their size or modified time changes, so its 5 s poll stays cheap.
- After a fix by Edit, the line stays until the next fire proves the fix.
- With the daily budget in `pause` mode, a busy week shows a schedule line
  every skipped day; switching it to `warn` clears them.
- A LaunchAgent that cannot start `tako fire` leaves no line, so it still
  shows nothing. Without launchctl (Linux, Windows) every schedule that is
  on counts as not installed.

## Revisit when

Daily-budget skips nag more than they help, or he asks to dismiss a line.
Revisit also when a fire that never started (a stale plist) must show.
