# ADR-041: A run's own status is a `run-status` event from a personal list; a status keeps a run listed until the last one, and a merged run's chat goes on in a new round

Status: accepted 2026-12-03. The maintainer chose the list location, the
History rule, a label plus a filter, and chatting on after a merge; the
conductor chose what the event stores; the round's shape is the
architect's (veto in [api.md](../api.md) §42.13). Facts in the
[constraint check](../notes/custom-status-constraints.md).

## Context

The maintainer keeps tabs open as reminders: a run is in review, merged to
dev, in integration, and feedback may need more changes. Tako's status is
automatic (ADR-016) and knows nothing of his process. A merged run or a
finished chat goes to History by itself (ADR-018 rule 2), and E16 refuses a
merged run, so the run leaves the list just as his review starts.

## Decision

- **One new event, `run-status`** (`status` id or `null`, `label`, `end`,
  `note`), written by E71 like `run-renamed`: lock, append, not `!emit`, so
  ended runs take it. `label` and `end` are frozen when it is set, so the
  fold reads only the log. Not activity, not a start.
- **A personal list:** `~/.tako/statuses.json`, a default plus per-project
  lists. Built-in: `In review → Merged to dev → Integration → Done`. At most
  12. The last status ends the work. E72 reads the lists; E73 replaces one.
- **History's rule 2 gains one condition:** the run has no status, or its
  last one. "Done" lets a run go with no second event.
- **The automatic state stays.** The status is a separate label: on the row
  (plus a filter at the top), on the tab, in a header picker with the note
  and history. Rows show "Can resume until" from `cleanupPeriodDays`.
- **E16 after a merge starts a new round:** a second `worktree-created` at
  the same path and branch, a new base, the same session; merged again.
- **The runner is released after a write to an ended run.** This also fixes
  E31, E41 and E42.

## Consequences

- The log stays the only truth. The list file is configuration, as
  `rules.json` is, and no fold reads it.
- Closing a tab loses nothing. Renaming a status carries to its runs.
  Removing one leaves its runs with the frozen label.
- A run can now be merged more than once. Each round is one commit; earlier
  diffs are kept as `result.<n>.diff`.
- A conversation idle for 30 days is deleted by Claude Code, not Tako. Tako
  shows the date and falls back to its recap. It never writes
  `~/.claude/settings.json`.
- `@NOT-A-START`, rule 2 and E16 change on both sides, tested on shared
  fixtures.

## Revisit when

He wants the list shared with a team, statuses that move by themselves (on
merge, on PR checks), a board by status, or rounds that need their own diffs
in the UI.
