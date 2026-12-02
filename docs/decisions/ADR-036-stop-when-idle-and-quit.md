# ADR-036: A Tako started by the app stops 1 minute after its last page closes; every page says when Tako is stopped; Quit Tako sits in the rail (E57)

Status: accepted 2026-12-02. The maintainer took all five defaults in
[api.md](../api.md) §37.9.

## Context

ADR-035 keeps the server running after the browser closes, until Quit
Tako.app. The maintainer wants (2026-12-02): the server to stop when the
last Tako page closes, never while Claude works; an open page to say plainly
when Tako is gone; and a Quit control in the UI. Today a hidden tab sends
nothing, so the server cannot tell it from a closed one, and a cross-site
form can already post to two endpoints ([quit-constraints.md](../notes/quit-constraints.md) F1, F4).

## Decision

- **E58 `GET /api/presence`**: an SSE stream of pings only. One per
  browser, held by the tab that has the `tako-presence` Web Lock. Open
  presence streams are the server's count of open pages.
- **`tako serve --idle-stop 60`**, passed only by `tako app open`: the
  server stops at the 12th 5 s check in a row with no presence stream and
  nothing working (an active driver, an armed budget reset, a git action).
  Counted in checks, so a sleeping Mac is never idle time. A terminal
  `tako serve` is unchanged.
- **E57 `POST /api/quit`**: `202` and stop; `409` naming the work while
  Claude works, unless `{"force": true}`. The rail's foot carries the control.
- **Every page** shows one line, "Tako is stopped. Open Tako.app, or run
  `tako serve` in a terminal. This page reconnects by itself.", and clears
  it on the first answer.
- **Every POST** is refused (`403`) when its `Origin` is not Tako's own; E34
  hide and `usage/refresh` take a JSON body like the rest.

## Consequences

- Stopping reuses the SIGINT path: one way to stop, through a `stopped`
  promise that `serve` also waits on. Runs are safe: the log is written first.
- No event and no store: presence and idle time live in memory and vanish
  with the process, as they should.
- One more held connection per browser, of six per host.
- Dev mode needs the Vite proxy to set `Origin` to its target.
- An app-started Tako no longer runs overnight with no page, unless Claude works.

## Revisit when

A browser drops a hidden tab's stream (Memory Saver, freezing), users want
a terminal `tako serve` to stop by itself, or Tako moves past HTTP/1.1.
