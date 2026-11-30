# Builder probe (2026-11-26)

Input for the drag-and-drop builder (api.md §13, ADR-014). Probed with Raku against `lib/` and the `web/` install; no Claude calls, no code changed.

**The limit that isn't real:** "the server must pretty-print the whole file, so comments are lost". The grammar already gives every block its exact source span (`Match.from`/`.to`), `lib/Tako/Runs.rakumod:137` already cuts declarations out by span, and a splice of one block kept every other byte and re-parsed. A full re-print would also break something visible: a template's purpose in the picker is read from the comment above it (`lib/Tako/Runs.rakumod:91`).

## Findings

1. **The graph round-trips.** A 25-line printer (graph → text) re-parsed every shipped template (5) and every `docs/examples.md` fence (6) to the same graph (`.data` without `line`): 11/11 SAME. The graph keeps order, `?`, `.diff`, `optional`, `interactive`, and whether a default was written quoted (`default-form`, `lib/Tako/Graph.rakumod:12`, not in the API JSON). It loses comments (12 lines across the templates), blank lines (16), column alignment and the line layout of multi-line texts. *Our code today* — no writer exists.
2. **Splicing one block works, with one catch.** A `rule` adds whitespace after its last part, so a block's span ends after the comments and blank lines that follow it. Measured: block `a` = `"stage a: builder <- task   # trailing on a\n  # comment above b\n\n  "`. Splice the span minus its trailing whitespace and comments and the file stays byte-for-byte outside the block; it re-parses. *Grammar mechanics* (`lib/Tako/Grammar.rakumod:27`, `rule block`), fixed by trimming in the splicer, no grammar change needed.
3. **Which comment belongs to which block is a law of the problem.** `#` is whitespace (`Grammar.rakumod:77`) and `docs/syntax.md` gives a comment no owner. Deleting a block must pick a rule (e.g. "the comments directly above it go with it"). Every editor that keeps comments has to choose one.
4. **An arrow drawn on the canvas today shows run order, not an input.** `layout.ts:87-93,121-126` chains each block to the next; `<-` inputs are not drawn at all. A new stage with no inputs still gets an arrow and a slot at the end of the row: layout needs no stored positions (`layout.ts:83`). So a drop's x/y can only mean "insert at index N". *Law of the problem*: blocks run in file order (`docs/syntax.md:63`), and an input must point to an earlier block. A connection from a later block to an earlier one gets C2 (measured: `the reference "b" points to a block that comes later — move "b" before "a"`).
5. **The stack already covers the gestures, and agents need no YAML library.** `@xyflow/react` 13.0.3 has `screenToFlowPosition`, `onConnect`, `isValidConnection`, `deleteKeyCode` and an async `onBeforeDelete` that returns `Promise<boolean | {nodes, edges}>`. That async hook lets the server say yes or no to a delete. `ReactFlowProps` extends the div props, so `onDrop`/`onDragOver` come from the DOM. They are off today by our code (`Canvas.tsx:49,253-254`, `isConnectable={false}`, `nodesConnectable={false}`). Agent frontmatter is `name, description, tools, model, color` (3 of 11 have no `tools`). `agent-file` (`lib/Tako/Claude.rakumod:134`) already reads description, tools and model for all 11 without a dependency. `META6.json` depends on `JSON::Fast` only. The palette list already exists (`agents` in `GET …/templates`, `Server.rakumod:547`).

Smaller, dropped from the list: loop ids are positional (`Actions.rakumod:56`), so adding a loop renumbers the later ones. Positions are in CRLF-normalised text (`Parse.rakumod:82`), so a splice rewrites a CRLF file as LF.

## Open for the maintainer

- Which file does the builder edit? Shipped templates are install resources. A `.tako/` copy in the repository wins over them (`Runs.rakumod:41-49`).
- Do you hand-edit `.tako` (comments) in the same files you build in? If never, a whole-file re-print is enough.
- Should the canvas draw `<-` inputs as edges? The builder's "connect" adds one, but today nothing shows it.

## Commands

- Round trip: a scratch printer over `resources/templates/*.tako` + the ```` ``` ```` fences of `docs/examples.md`, compare `to-json(.data minus line)` → 11/11 SAME.
- Spans: `Tako::Grammar.parse($text)<declaration>[0]<block>[$i].from/.to` on a file with comments around blocks.
- `raku -Ilib -e 'use Tako::Claude; …agent-file(.slurp)…'` over `.claude/agents/*.md`.
- `grep -n onBeforeDelete web/node_modules/@xyflow/react/dist/index.d.ts` → line 714.

## Round 2: open questions on the contract (api.md §13, syntax.md §9, ADR-014)

Probed the same way (Raku against `lib/`, scratch files only, no Claude calls).

**(a) A multi-line string copied unchanged into a moved or re-written block: safe.** `text-value` (`Actions.rakumod:18-25`) strips the indentation the continuation lines share. The column of the block's own line never counts. Measured: the same string gives `"Fix the handler.\nKeep the scheduler.\n  - indented bullet\n\nDone."` when its block starts at column 0, 2 or 4, after shifting every continuation line by -2 or +2, and with the inputs moved to their own line. Two ways the value does change:
- **Lines indented partly with tabs and partly with spaces.** They share no prefix, so a uniform re-indent changes the value. Measured: `"A\n\t  b\n    c"` keeps its raw indentation.
- **Moving the text after the opening quote.** Putting it on the next line adds a leading `\n`. Measured: `"\nFix the handler.\n…"`.

Rule (already in §9): copy the string's bytes from quote to quote, and never re-indent its continuation lines.

**(b) Comment inside a block: needs a rule for finding comments.** A `#` comment parses wherever whitespace may go. Measured, all of these parse:
- between two inputs (`<- t, # why t` / `u`)
- after `<-`
- between `stage` and the name
- before `when`

Moving them above the block keeps them all, so the §9 rule is enough. The trap is finding them. A regex for `#` also matches inside a text: `"use # as a sign"` gave `# as a sign"`. Rule: find comments with the grammar. A `ws` override that records each `#` match does it, like `Tracking` (`Parse.rakumod:20`). Measured: `["# why t", "# end"]`, nothing from the string.

**(c) Hash check vs. rename while an editor saves: low risk, cheap fix, and the rest is a platform property.** Measured on `feature.tako`:
- hash: 4 ms
- parse and check: 6–23 ms
- hash again: 4 ms

So the window is about 10–30 ms per edit. Hitting it needs a save in the editor during that window. The cost if it happens: a hand edit is silently lost.

Fix:
1. Read and hash the file.
2. Splice, parse and check.
3. Write the tmp file.
4. Read and hash the file again, right before the rename. `409` if it differs.

That leaves only the rename itself, under 1 ms. mtime and size would also work, since APFS mtime is in nanoseconds (`1795683809.023330438`) and 100 stats take 0.5 ms. But the hash is exact and already part of the contract.

The rest cannot be closed: `rename` has no compare-and-swap, and editors take no lock (platform property). Two Tako tabs are fully safe when E28 runs inside the server's `$!lock` (`Server.rakumod:37`), as E11 does. Contract change: one sentence in §13.2 E28, "re-hashed just before the rename, under the server lock".

**(d) Reordering across a loop boundary: needs a rule, and the 400 case shrinks.** Every crossing case resolves by moving a **whole** loop or block within the innermost container that holds both blocks. No block ever leaves its loop. Measured with C2:

| Case | Fix |
|---|---|
| A top-level block reads a block inside a later loop | Move the loop up: ok |
| A loop child reads a later top-level block | Move that block above the loop: ok |
| A child of loop 1 reads a child of the later loop 2 | Swap the loops: ok |

Rule:
- Lift each reference to the two blocks that hold its ends inside that common container.
- Sort that container topologically, moving units whole.
- Refuse (`400`) only on a cycle, or for two siblings of one `parallel`. C2 says "runs at the same time in the same parallel", and no order fixes that.

Contract changes in §13.3:
- **`when` and `until` tests are edges too.** A test naming a later block is a C2 problem: "the test is always false".
- **`?` feedback** is ignored only when both ends share a loop at some level. That is the `feature.tako` shape, `r?` from the outer loop into the inner one, which passes. A `?` to a later block outside any loop is still C2.
- **"Stable topological order" is not always the fewest moves.** Pick one rule (for example, move the block just connected) and pin it with a test.

**(e) Empty pipeline `{ }`: contract change in E11.** What happens with `.tako/empty.tako` = `pipeline empty(task: text, context: text = "") {\n}`:
- The grammar allows zero blocks (`Grammar.rakumod:13`).
- `tako check` exits 0, and `tako templates` lists it with its purpose.
- `tako run` of `start empty { task "hello" }` (with `--claude=/usr/bin/false`) **finishes successfully**: `run-started`, `worktree-created`, `worktree-committed` (`files: []`), `run-finished` with cost 0.
- It leaves a worktree folder and a `tako/<id>` branch behind, because `wants-worktree` is true for zero blocks (`Worktree.rakumod:41-44`).
- E11 has no block-count check (`Server.rakumod:813-866`), so only the UI's disabled Run button (§13.6) stops it.

Change: E11 answers `400` "The template \"NAME\" has no blocks yet." No new check C13; the language stays the same. The probe's worktree and its folder under `~/.tako/worktrees` were removed afterwards.
