# ADR-014: The builder edits the `.tako` text through graph edits; the server splices, checks and returns the graph

Status: accepted 2026-11-26. The feature and "the `.tako` file is the only
source" are the maintainer's (docs/ideas.md); they accepted every default marked
"(was a default)" on 2026-11-26.

## Context

The maintainer wants to build pipelines by drag and drop: agents from a sidebar,
stages on a canvas, an edge as `<-`, then Run. The UI and the text are two
views of one pipeline, and hand-written templates carry comments, including
the purpose comment New run shows. The [builder probe](notes/builder-probe.md)
found the grammar already gives each block its source span, so one block
can be replaced without touching the rest.

## Decision

- **Graph edits, one writer.** The UI sends ops (`add-stage`, `add-gate`,
  `remove`, `connect`, `disconnect`, `set-agent`, `rename`) to E28; the
  server applies them all or none, writes the file, checks it (C1–C12)
  and returns text, version and graph. Contract: [api.md](../api.md) §13.
- **Splice, never re-print.** Only touched blocks are re-written, in the
  canonical form of [syntax.md](../syntax.md) §9; every other byte stays.
  The comment lines directly above a block, and one at its line end, move
  and go with it. Comments are found by the grammar's `ws`, never a regex.
- **Version precondition.** Each edit names the `sha256` of the text it
  was made on; a different file on disk is `409` with the current file.
  The file is hashed again just before the rename, under the server lock.
- **Where (was a default).** Only templates in the project's `.tako/` are edited.
  New ones go to `.tako/<name>.tako`. A home or shipped one is copied
  there first (E26 `from`), and the copy wins the lookup.
- **Order (was a default).** Blocks run in file order. When a new
  reference points to a later block, the taker moves down to just after
  the source, with what depends on it; loops move whole. `400` only on a
  cycle or two siblings of one `parallel`.
- **No positions (was a default).** Layout comes from file order; a drop means
  "insert here". No sidecar.
- **Also (was a default):** problems block a run, not a save; every gesture saves
  at once; new templates get `task` and `context`; E25 returns each
  agent's prompt; Run opens New run with the template chosen. E11
  refuses a template with no blocks (`400`, no new check).

## Consequences

- The language and the grammar do not change: still 12 items, C1–C12.
- No second store: no layout file, no draft. The file in git is the
  history; a template edit writes no events.
- A ready run that names the template starts with the edited shape;
  started runs are frozen (ADR-007) and never change.
- The canvas must draw `<-` inputs as edges; today it draws only file
  order (`web/src/layout.ts:87`).
- v1 cannot create loops, parallel, `run` or `use` blocks, edit
  parameters or task texts; those stay text-only, so for now the text can
  do more than the canvas.
- v1 limit (QA, 2026-11-26): `after`/`before` cannot name a loop, so a
  drop just before a loop that starts the pipeline, or between two loops,
  lands inside the loop. Fix: let them name a top-level `loop:N`.
- Like CRLF → LF, a written file comes back in Unicode NFC (Raku strings
  are NFC): a decomposed character in an untouched comment changes bytes,
  not text. Fix if it ever matters: read and write as `utf8-c8`.

## Revisit when

The maintainer wants free placement on the canvas, loops or parallel in the
builder, or to edit home or shipped templates in place.
