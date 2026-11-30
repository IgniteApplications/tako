# ADR-022: The canvas moves, duplicates and repeats blocks through five more E28 ops; parallels stay in Text; the language does not change

Status: accepted 2026-11-28. The feature and its shape are the maintainer's
(feedback and approval, 2026-11-28; docs/ideas.md "Builder v2"). He took the
five defaults of [api.md](../api.md) §21.11 and kept parallels off the canvas.

## Context

Building a pipeline by hand is clunky: reordering, duplicating and deleting
take several steps, and loops can only be written in Text (ADR-014's v1
limits). "Gate" means nothing to a new user. The builder already edits the
`.tako` text through ops the server splices (ADR-014), so new gestures need
new ops, not a new store or new syntax.

## Decision

- **Five new E28 ops:** `move`, `duplicate`, `wrap-loop`, `set-loop`,
  `unwrap`. Widened: `after`/`before` may name `loop:N` and `parallel:N`;
  `connect` takes `feedback`; `remove` takes a container. Contract:
  [api.md](../api.md) §21.
- **Moves and wraps refuse, never carry.** The server refuses an op that
  adds a C2, C4, C7, C8 or C9 problem, naming the pair. "The taker moves
  down" stays for `connect` and the add ops.
- **Loops come with their test.** `wrap-loop` needs `until` and `max` (UI:
  last block, its first verdict or `pass`, max 3); `set-loop` changes them;
  `connect feedback` hands the tested result to the next round.
- **No parallel on the canvas.** Today a `parallel` runs its blocks one after
  another and its stages are read-only (R2), so it would add no speed. One
  written in Text still draws, moves, unwraps and is removed.
- **Undo is a version-checked E30** of the text before the gesture, from the
  tab's memory, only while nothing else wrote the file. Git stays the history.
- **"Approval" everywhere in the UI**; `gate` only in the file, Text and the
  server's messages.

## Consequences

- Still 12 items and C1–C12; syntax.md §9 gains how Tako writes a loop and
  how a moved block is re-indented.
- The canvas can do loops; `parallel`, `run`, `use`, `optional`, `when`,
  `interactive` and parameters stay text-only.
- The Builder starts calling the order checks (C2, C4, C7, C8, C9).
- A batch of ops names `loop:N` as renumbered by the ops before it.

## Revisit when

The runner runs a parallel's blocks at once (ideas.md, "real parallel
running"), the maintainer wants free placement, or a refused move proves
more annoying than a carried one.
