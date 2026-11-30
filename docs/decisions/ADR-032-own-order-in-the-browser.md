# ADR-032: Your own order of tabs, runs, pipelines and projects lives in the browser's saved workspace; needs-you still comes first

Status: accepted 2026-11-30 (all five defaults of [api.md](../api.md) §33.7).
The ask is the maintainer's (ideas.md "Reorder by drag and drop", 2026-11-30).

## Context

Tabs open right of the active tab and cannot move (workspace.ts:47-58). The
left list follows fixed rules: needs you, then `ready`, then `updated`
newest first (§15.2); groups that need you first, then E13's order (§18.4,
sideList.ts:4-6). The maintainer wants his own priority order, by drag and
by keyboard.

## Decision

- **The order is a browser choice:** `tako.workspace` gains `order`
  (`groups`, `runs` and `pipelines` per project id). Ids only, never a
  state. No endpoint, no event, no file in `~/.tako`. (§33.1, #1)
- **Needs-you rows and groups still come first**; the own order rules
  below them and among them. `ready` loses its tier where an own order
  exists. (§33.2, #2)
- **New items go on top**, gone items drop out, activity and rename never
  move a row. One project order serves Runs, Pipelines and History. (§33.2, #3)
- **Tabs move by drag**; `tabs` is already ordered, so only `moveTab` is
  new. A moved tab becomes kept. (§33.3)
- **Pointer events and one hook, no library**; Alt+Shift+arrows on a
  focused row, head or tab, with a spoken "Moved to 2 of 5". (§33.4–33.5, #5)

## Consequences

- The log stays the only truth; the workspace stays addresses and choices
  (ADR-019). Amends §18.4 "in E33's order" and §15.2's `ready` tier in the UI only.
- The order does not follow him to another browser or a cleared storage.
- A run restored from History lands on top, not at its old place.
- "Sort by activity" and "Default project order" bring the automatic order back. (#4)
- Works on recorded runs (`tako.fixtures.workspace`), no runner needed.

## Revisit when

He uses Tako from a second browser or machine and misses his order (then
`~/.tako/list-order.json` behind one GET and one POST), or needs-you rows
jumping above his order prove annoying.
