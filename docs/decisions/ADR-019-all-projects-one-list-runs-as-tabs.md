# ADR-019: All projects in one left list from one new call (E33); open runs are tabs the browser remembers

Status: accepted 2026-11-27. The shape (one list grouped by project, tabs
with a preview, an icon rail) and the four choices in [api.md](../api.md)
§18.12 are the maintainer's (2026-11-27): E33 replaces E29; Alt+W closes a
tab only outside text fields and CodeMirror, × and middle click always; New
run is a panel, the builder a tab; no Settings item.

Amended 2026-11-29 by [ADR-027](ADR-027-rename-runs-and-pipelines.md):
the rail gains a fourth item, Sessions (import a Claude Code session);
readiness and the framework default move from New run's body into its
Options section.

## Context

The left list shows one project at a time, behind a picker (App.tsx:948);
waits elsewhere show as one line fed by E29 (App.tsx:928-947). The user wants
every project's runs in one list, open runs as editor tabs, and a rail for
Runs, Pipelines and History. Polling E1 per project is too dear: E1 parses
and checks every run on every call (Runs.rakumod:222-262, 296-297).

## Decision

- **New `GET /api/all-runs` (E33):** every project with a `.tako/`, its
  live runs as E1 rows (History left out), and its History counts. Served
  from the E29 run memo, widened to the full row. A started run's
  `problems` is `null` (not checked); a `ready` run is checked as in E1.
  Polled every 5 s while visible; no SSE.
- **The UI polls E33 only.** E1 stays for History and the tests; E29 goes
  once `web/` reads E33.
- **Tabs live in the browser:** `localStorage` key `tako.workspace` (tabs,
  active tab, rail view, open groups), read in `try`/`catch`. Addresses
  only, never a status. The URL names the active tab and is replaced, not
  pushed.
- **One stream:** only the active tab holds E3; switching reads E2 and
  opens E3 again.
- **Per-project things move:** readiness and the framework default into
  New run, Pipelines and History into rail views; the picker and the
  "waiting in" line go.

## Consequences

- No new event, nothing new on the server's disk; the log stays the only
  truth. The tab list is a second store of *addresses*, not of state.
- One poll covers every project; an unchanged poll costs stats and
  listings, no parse, no git.
- Back no longer moves between runs; a pasted `?project=&run=` link still opens.
- The six-connection limit holds with many tabs, since only one streams.
- The fixture server answers E33 from its sources and gains a `blog`
  project with a wait; a recorded `all-runs.json` keeps Raku and TypeScript equal.

## Revisit when

An unchanged poll gets slow with many projects, tabs need to follow the user
across browsers, or Back between runs is missed.
