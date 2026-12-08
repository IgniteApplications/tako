# ADR-046: What raises `! N` also shows as `(N) Tako` in the tab and as a notification: the page's when a page is open; with none, `tako fire` opens the page

Status: accepted 2026-12-06. The no-page channel, what notifies and the
missing off switch are the maintainer's. The rest is the architect's (veto
in [api.md](../api.md) §47.7).

## Context

A wait or a failed schedule shows only in the rail's `! N` and the Runs
list, so he must watch the tab (ideas.md:46). A 07:00 schedule often runs
with no page open: `tako fire` starts Tako, and Tako stops 60 s after the
run waits (§44.3). README "Scheduled runs" says nothing alerts him.

## Decision

- **One rule:** everything the rail's `! N` counts notifies (run waits,
  results to merge, budget pauses, schedules that need you).
- **New** means a fact key absent from the page's previous E33 answer.
  A page's first answer is only the baseline. Nothing is stored.
- **Tab title** `(N) Tako`, always on. E33 now polls hidden tabs too.
- **Page notifications** are opt-in by a bell in the rail, per browser.
  Only the presence-lock holder notifies, once per answer, never while the
  page is visible and focused. A click opens the run or schedule row.
- **Replaced 2026-12-08 by the next bullet (the probe showed no banner):** first decided: with no page open, `tako fire` posts a macOS
  notification (`osascript display notification`) for a failed fire, a daily-budget
  skip, and a run that stops needing you; only when E13's new `pages` is
  0. No off switch in Tako: macOS Settings turns it off.
- **Probe failed 2026-12-08; `tako fire` opens the page instead**
  (`open -g`: the run's tab for a wait, the root page otherwise). Probe 2
  (2026-12-08, real Mac): `open -g` run by a LaunchAgent opened a tab in
  the background, exit 0 (§47.8).
- **Follow-ups 2026-12-08 (maintainer):** each url `tako fire` opens
  carries `new=1`, so that page's first answer counts as new (then `new`
  leaves the url); the favicon shows a dot while `! N` > 0; the Schedule
  panel hints at the bell while it is off.

## Consequences

- One wait gives one alert: the page's banner, or `tako fire` opening the
  page, never both.
- No Script Editor banners and no macOS Settings to manage: the opened
  page shows `(N) Tako` in its tab, a dot on its icon, and with the bell on
  a banner for it.
- Each open is a new browser tab, and that page keeps Tako running.
- When no Tako runs at all, there is no page to open: fire.log says why.
- Tests set `TAKO_NOTIFY` to a stand-in, so none opens a real page.
- A hand-started run that waits with no page open still alerts no one.

## Revisit when

The opened tabs pile up or nag more than they help. Revisit also when hand-started runs with no page must alert.
