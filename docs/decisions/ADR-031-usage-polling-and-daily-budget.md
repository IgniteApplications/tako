# ADR-031: Usage numbers come free from `/usage`, polled while the page is visible; a pace line shows the week against a daily share

Status: accepted 2026-11-30 (all five defaults of §32.9). Proposed 2026-11-29. Both asks are the maintainer's (ideas.md, 2026-11-29:
"Poll the usage numbers automatically", "Daily share of the weekly usage").
Facts: [usage-source-challenge.md](../notes/usage-source-challenge.md) (verified),
[daily-budget-constraints.md](../notes/daily-budget-constraints.md). Decided: [api.md](../api.md) §32.9.

## Context

Today a fresh usage reading costs a Haiku call (E35, §20), so nothing polls.
`claude -p "/usage"` returns the same numbers as `usage_report`, at no token
cost (verified). Its endpoint's rate limit is shared with the user's own
`/usage` and VS Code meter. The weekly window is a fixed slot (Sat 22:00
local) that starts at 0, so pace against the week needs no midnight reading.

## Decision

- **E35 reads `/usage`** (`session` → `five_hour`, `weekly_all` → `seven_day`).
  The button and the runner's budget check fall back to the Haiku call when
  `usage_report` is missing. A poll never falls back. (§31.1)
- **The browser polls** E35 with `max_age: 300` every 5 min while the page
  is visible. The server skips the call when a reading is fresher, never
  returns 409 to a poll, and backs off 30 min after a failed read. (§31.2–31.3)
- **A pace, not a delta since midnight.** One pure function: the week's
  `used` against the working hours elapsed since `resets_at − 7 d`, by the
  end of today. Unused days carry over. Setting `~/.tako/daily-budget.json`
  `{days, mode}`, default Mon–Fri (20% a day), `warn`. Set by E55. (§32.2–32.4)
- **Warning is one line** in the usage line. `pause` is an option: stages wait
  (`run-paused` reason `daily-budget`), new runs get a 409 unless "anyway",
  chats are never stopped. Auto-resume when the allowance next rises. (§32.5–32.7)

## Consequences

- Amends §20 (E35's call, §20.1 row 1) and reopens §23.6 ("weekly window as a budget: out").
- No new event type and no history file. `run-paused` gains a reason, and E7, E11 and E4 take `daily_budget: false`.
- `usage.jsonl` grows by up to 12 lines an hour while a tab is visible (the "grows forever" idea gets nearer).
- `usage_report` is experimental. If its shape changes, polls go quiet and the button falls back to paid calls.
- Whole points and lagging readings: the pace is ±1 point, and a hard limit can be overshot by one stage per running run.

## Revisit when

His VS Code meter shows "rate limited", Anthropic moves the weekly anchor or
changes `usage_report`, or the warning proves not enough and he wants chats capped too.
