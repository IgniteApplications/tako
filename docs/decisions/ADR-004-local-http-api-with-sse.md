# ADR-004: Backend and frontend meet at a local HTTP API with live events over SSE

Status: accepted, 2026-11-25. Amended 2026-11-25 (plain Raku server, no
Cro; endpoints E9 and E10). Contract in [api.md](../api.md).

## Context

The frontend was blocked on an undesigned API (overview.md, "Open"). The UI
needs to list runs, show one, follow it live and send a few commands. All
state is a fold over `events.jsonl`, so the live part only has to deliver
new log lines in order.

## Decision

- Ten endpoints under `/api` on `127.0.0.1:8256`: list, read, live events,
  start, answer, pause, resume, stop, a block's output, a block's diff.
- Reads return the stage graph and the raw events; the frontend folds them.
- Live events use **Server-Sent Events**; the SSE `id` is the event's `seq`.
- Each POST writes exactly one event, then acts. The UI learns the result
  from the stream, not from the response.
- The runner writes the allowed `choices` into `block-waiting`; the UI only
  renders them.
- **The server is plain Raku** (amended): `IO::Socket::Async` for HTTP,
  `IO::Path.watch` on `events.jsonl` for new lines. No Cro.

**Why SSE.** Only the server pushes; commands are plain POSTs. The browser's
`EventSource` reconnects by itself and sends `Last-Event-ID`, which is
exactly "resume after `seq`" with no client code.

**Why no Cro** (measured 2026-11-25 on the maintainer's Mac). Installing Cro::HTTP
fails its tests on OpenSSL. It works only with `--/test` and
`DYLD_LIBRARY_PATH` set. It pulls in about 20 modules, TLS included, for a
server that only ever listens on `127.0.0.1`. A 25-line plain-Raku SSE
server with `Last-Event-ID` = `seq` worked, also across a server restart.

## Consequences

- The frontend is built against `web/fixtures/` with no runner running.
- The event format gains `run-resumed`, `choices` and `text` on
  `block-waiting`, and `waiting` on `human-answered` (runner.md §3).
- Loops and parallels get ids `loop:N` and `parallel:N`, shared by the
  stage graph and the runner's events.
- Host-header check and JSON-only POSTs keep other web pages from driving
  Tako. With no framework, Tako's own code does both checks and the HTTP parsing.
- The fold exists twice: in Raku for the run list, in TypeScript for the canvas.

## Revisit when

The hand-written HTTP code grows past the endpoints in api.md, or Cro
installs cleanly. If `IO::Path.watch` misses lines, poll the file every
second on the server side; the API does not change.
