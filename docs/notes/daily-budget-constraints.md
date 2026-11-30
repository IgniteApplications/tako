# Daily budget: constraint challenge (2026-11-29)

Challenges the "Daily share of the weekly usage" entry (`docs/ideas.md:35`): "today = `seven_day` delta since local midnight", warning or hard limit, the hard limit pauses every run between stages and lifts at midnight.
Sources: `~/.tako/usage.jsonl` (50 lines, 25 readings, all from 2026-11-29), `lib/Tako/Usage.rakumod`, `lib/Tako/Runner.rakumod`, `docs/api.md` §23, `docs/decisions/notes/usage-probe.md`, `docs/notes/usage-source-challenge.md`. `claude` was not run; `~/.claude` was not read.

**Answer:** the midnight baseline is a choice in our design. The problem doesn't require it. The weekly window has a fixed start, and at that start `used` is exactly 0. So "on pace for the week" needs only the current reading and its `resets_at`. It needs no midnight reading, no special case for the reset day, and no guess when Tako was off. The other limits hold. Readings come in whole points. Use outside Tako shows up only at the next reading. A hard limit can only act between stages.

## Findings

1. **Platform property (measured over two windows): the weekly window is a fixed weekly slot. It does not roll.**
   - The probe had `resetsAt` 1795899600 = Sat 2026-11-28 22:00 local (`usage-probe.md:24`). All 25 readings today have `seven_day.resets_at` `2026-12-05T22:00:00+01:00`, also a Saturday at 22:00.
   - So the window runs Sat 22:00 → Sat 22:00. It does not start at midnight. On the reset day, "now − midnight" goes negative after 22:00. Any delta has to be split where `resets_at` changes.
   - The fixed start is also a free, exact baseline: `used` = 0 at `resets_at − 7 days`.
   - The anchor is 21:00 UTC, so it moves to 23:00 local in summer time. **Unverified:** whether Anthropic ever moves the anchor (a plan change, or a reset for everyone). Code should key on a change in `resets_at`, never on a computed weekday.

2. **Our design today: the midnight baseline is the weak point, and today's data shows it.**
   - `usage.jsonl` starts at `2026-11-29T11:18:44`, with `seven_day` 0.11. Nothing before that, and nothing near midnight.
   - Today's delta says 11 points (0.11 → 0.22). The true burn since midnight is somewhere between 11 and 22 points. Some of the first 11 fell on Sat 22:00–24:00, but how much is unknown.
   - "Last reading before midnight" overcounts: late-evening use lands in today. "First reading of the day" undercounts: everything before Tako's first call is lost. Neither is right without a reading at 00:00.
   - Free fix while the server runs: one `claude -p "/usage"` at local midnight (free, verified in `usage-source-challenge.md`). It doesn't help when the machine is off.

3. **Platform property: both sources give whole points.**
   - The stream's `utilization` is a 0–1 fraction with two decimals (`usage-probe.md:24`; see the comment at `Usage.rakumod:118`). `/usage` gives `percent` 0–100 (observed values 31 and 17). Whether `/usage` ever sends decimals is **unverified**.
   - A delta of two readings is off by up to ±1 point. That is ±5% of a 20-point day.
   - Good enough for a warning. A hard limit "at 20" can trip when the true burn is 19.0.
   - `usage.jsonl` keeps only `five_hour` and `seven_day` from `unifiedWindows` (`Usage.rakumod:51`). It has no `weekly_scoped` rows and no source tag. That's enough for this feature.

4. **Problem law + our code today: use outside Tako counts, but shows up late. The hard limit only caps Tako's own pipelines.**
   - Measured today: from 17:59 to 20:33, `seven_day` went 0.19 → 0.21 with no Tako reading in between. That burn only became visible at the next reading.
   - The check runs before `block-started` only (`Runner.rakumod:803-822`, `api.md:3586`). Gates, `run` blocks, retries, answers and chat turns are not checked. VS Code and the terminal can't be stopped at all.
   - Each stage already in flight overshoots. Today, active work moved the weekly bar about 1 point every 15–25 minutes (14:51 → 17:59: weekly 0.12 → 0.19; 5-hour 0.01 → 0.43). With k parallel runs, the overshoot can be k stages.

5. **Our code today: no real fight with ADR-023, but there are three gaps.**
   - Both pauses can use the same `run-paused` slot, because `resumes_at` is generic (`Runner.rakumod:705-711`, server timer `Server.rakumod:2206-2212`).
   - Gap 1: a run past both its 5-hour budget and the daily cap resumes itself at the 5-hour reset (`window-reset`, `Runner.rakumod:696-702`). It is then paused again at the next stage. That is harmless churn: two events per reset. Fix: one check that sets `resumes_at` to the later of the two times.
   - The usage-limit wait (`Runner.rakumod:1107-1123`) works inside a block. It sleeps to the reset and resumes the same execution. The daily check never sees it, so no conflict there.
   - Gap 2: E7's 409 rule and the paused card speak only of a per-run `budget` (`api.md` §23.4). A daily pause also hits runs that have no budget, so it needs its own reason and its own "go on anyway today" resume.
   - Gap 3: `api.md` §23.6 lists "the `seven_day` window as a budget" under **Out**. That was decided on 2026-11-28 and can be reopened on its merits. It wasn't an accident.

## Constraint ledger

| Limit | Bucket | Verdict |
|---|---|---|
| The numbers are account-wide; use outside Tako shows at the next reading | Problem law | real |
| The weekly window is fixed, Sat 22:00 local, and starts at `used` 0 | Platform property (measured, 2 windows) | real; whether it can move is unverified |
| Readings are whole points (stream 2 decimals of a fraction; `/usage` percent) | Platform property | real |
| The plan-usage endpoint is rate limited and shared with VS Code's meter | Platform property (`usage-source-challenge.md` finding 2) | real: a midnight read is fine, frequent polling is not |
| "Today" needs a reading at local midnight | Our design (`ideas.md:35`) | not real: pace against the window start needs none |
| A budget acts only between stages | Our code (`Runner.rakumod:803`) | real for Tako; nothing stops a stage mid-call except Stop |
| 20% per day | Our docs (`ideas.md:35`) | candidate: 5 × 20 = 100 only with zero weekend use; today is a Sunday with 11+ points burned |
| The `seven_day` window is out of scope as a budget | Decided (`api.md` §23.6) | can be revisited |

## Candidates by blast radius

1. **Blast 2, recommended first step: a pace line, warning only.**
   - One pure function in `Usage.rakumod`: target(now) = 100% × the share of working time elapsed since `resets_at − 7d`. Compare it with `seven_day.used`.
   - The line reads "week 22% · on pace for 20%".
   - "Today" is shown only when a reading from before midnight exists in the same window. Otherwise it says "since 11:18".
   - It needs no new event, timer or pause reason. Unused budget carries over inside the week.
2. **Blast 3–4: the hard limit as a new pause reason** (`run-paused`, reason `daily`).
   - It is checked in the same `!budget-pause`, with `resumes_at` = the later of midnight and the 5-hour reset.
   - It needs its own E7 resume rule and card text, and it reopens §23.6.
   - Add it only if the warning proves not enough.
3. **Conservative: the planned midnight delta, as a warning only.**
   - Use the last reading before midnight in the same window. With none, use the window start (0) if the window began after it. Otherwise label it "since HH:MM".
   - On the reset day, add the pre-reset part to the post-reset part.
   - Optionally, the server reads `/usage` once at midnight.

## Only the maintainer knows

1. **Which days count?**
   - Today, a Sunday, burned 11+ points.
   - Mon–Fri only gives 20% per day.
   - All seven days gives 14.3% per day (100 / 7).
   - This sets the unit and whether the weekend pauses everything.
2. **Carry-over or strict days?**
   - With carry-over (pace, candidate 1), a quiet Monday allows a busy Tuesday.
   - With strict days (candidate 3), it's use it or lose it, and a busy Tuesday is paused even when the week is on track.
3. **What should a hard limit stop?**
   - Option a: only Tako stages between steps, accepting overshoot of up to one stage per running run.
   - Option b: also new runs and chat turns.
   - Option c: a warning is enough, because VS Code burns outside it anyway.

Dropped: 2 findings (DST shift of the local anchor, folded into finding 1; the midnight cut-off for late-night sessions, e.g. a day that starts at 04:00, which is a setting and not a limit).
