# ADR-001: The frontend prototype uses Vite, React, strict TypeScript, @xyflow/react and CSS modules

Status: accepted, approved by the maintainer 2026-11-25.

## Context

The frontend is built by AI against the API and recorded runs
([api.md](../api.md)). The prototype is one screen: a list of runs and one
run drawn as a canvas with live block states. Nothing about the stack was
written down.

## Decision

- **Vite** for the build and the dev server, which proxies `/api` to the backend.
- **React** with **TypeScript in strict mode**.
- **@xyflow/react** draws the stage graph as a canvas.
- **CSS modules** for styles.
- **No state library, no UI kit, no router.** The only navigation is the
  selected run id.

## Consequences

- Block and run states come from folding the events (api.md §6) in plain
  React state; there is no second store to keep in step.
- The stage graph types in TypeScript mirror api.md §4 one to one.
- The frontend runs against `web/fixtures/` with no backend.
- Adding a library from the "no" list needs a new ADR.

## Revisit when

A second screen needs its own URL, or folding events in components becomes
hard to follow.
