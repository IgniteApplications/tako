# ADR-023: New run shows a rough usage estimate from past runs; an optional budget pauses the run between stages

Status: accepted 2026-11-28. The feature and its shape are the maintainer's
(2026-11-28: "roughly plan a pipeline to fit within a defined amount of
usage … close is enough"). He took the four defaults of
[api.md](../api.md) §23.8 the same day.

## Context

Tako shows the 5-hour and weekly windows (§20) but cannot say what a run
will use before it starts, or stop one that uses too much. Every stage's
cost is already in the logs, and every Claude stream carries the window
level. What is missing is a link between the two: `usage.json` keeps only
the newest reading.

## Decision

- **Estimate from the logs, computed on read.** Per stage: median and 80th
  percentile of its performer's past costs (this project, else all, else
  a global "guess"); loops × their past rounds (default 1–2, never above
  `max`). New endpoint E38 returns a range in dollars and, when known, in
  share of the 5-hour window. Nothing is stored.
- **Dollars to window % from an append-only `~/.tako/usage.jsonl`.** Every
  reading and every Tako call's cost are appended; `per_dollar` is the
  median of (window delta ÷ Tako cost) over recent windows. Unknown until
  one window has $1 of Tako use: then the UI shows dollars and "window %
  unknown yet".
- **The budget is part of the run's start.** E11 and E4 take
  `budget: {five_hour, cost}`; `run-started` records it. `five_hour` is a
  level of the window, `cost` this run's dollars.
- **Checked before each stage, in the runner, never the planner.** Reached:
  `run-paused` with `reason: "budget"`, a needs-you pause, not a new block
  state. E7 resumes with a new budget or none.
- **A `five_hour` pause resumes itself after the reset**, as a usage-limit
  wait does; a `cost` pause waits for you.

## Consequences

- No new run state, block state or wait reason: `run-paused` gains fields,
  E1/E33 rows gain `pause`, and needs-you gains one case.
- A second account file next to `usage.json`; it grows by about two short
  lines per Claude call and is never trimmed in the prototype.
- The check may make one haiku call (≈ $0.002) when the reading is older
  than 10 minutes.
- A budget can be passed by up to one stage: readings lag by one call.
- The estimate errs high when the user also uses Claude outside Tako.

## Revisit when

Estimates are often off by more than 2×, the window turns out to weigh
models very differently from their dollar prices, or the maintainer wants
a weekly budget or a budget changed mid-run.
