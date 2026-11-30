# Builder text probe (2026-11-27)

Input for the next builder slice: edit task texts and parameters in the builder, so a `.tako` file never needs an outside editor. Probed with Raku against `lib/` on scratch files and with a grep of the `web/` install. No code changed, no git run.

**The limit that isn't real:** "a file that does not parse cannot be edited in Tako". It is one `unless` in our server (`lib/Tako/Server.rakumod:694`). The writer under it, `write-template` (`Server.rakumod:629-641`), already writes *any* text with the sha256 precondition. Graph ops can never fix a broken file, because every op starts with a parse (`lib/Tako/Builder.rakumod:81`). Only a text editor can. Today the builder shows a broken file as a read-only `<pre>` (`web/src/Builder.tsx:251`), so the way out is VS Code.

## Constraint ledger

| # | Limit the slice leans on | Bucket | Evidence | Verdict |
|---|---|---|---|---|
| 1 | The canvas cannot edit params, texts, loops, parallel, `run`, `use` | Our docs today (v1) | ADR-014:52-54, api.md:1304-1306 | candidate |
| 2 | Tako never writes text that does not parse | Our docs today. Right for the splicer; a choice for text the user types | api.md:1426, `Builder.rakumod:233-234` | candidate for the text path |
| 3 | A file that does not parse cannot be edited in Tako | Our code today | `Server.rakumod:694`, `Builder.tsx:251` | removable; nothing else needs it |
| 4 | Every gesture saves at once; no draft | Our docs today | ADR-014:38-39 and 46-47, api.md:1391-1392 | holds for typing if a pause counts as the gesture (finding 4) |
| 5 | A new string is written on one line with `\n` | Our docs today | syntax.md:43-45 and 303, `quoted` at `Runs.rakumod:311-313` | candidate (finding 2) |
| 6 | Continuation lines lose their common indentation | Language rule (decided 2026-11-26) | syntax.md:41-42, `Actions.rakumod:18-23` | real for this slice; changing it is a language change |
| 7 | Two writers on one file can overwrite each other | Problem law | `Server.rakumod:635-637` re-hashes before the rename | real, already handled |
| 8 | Parameters are referenced from other files (`start` in ready runs, `use` callers) | Problem law | building-blocks.md:175-183; C11/C12 at syntax.md:241-242 | real; a per-file edit cannot follow them |

## Findings

1. **Only a whole-text editor reaches "never VS Code" in one step.** *Our code today.* A file that does not parse gets `409 fix the text first` (`Server.rakumod:694`). Every graph op needs a parse first (`Builder.rakumod:81`), so per-field ops cannot fix it either. A save of the whole text can reuse `write-template` (`Server.rakumod:629-641`) and its version check unchanged. The same check runs again before the rename, so the canvas and the text editor can share one `version`. That save covers loops, parallel, `run`, `use`, params and texts all at once (ledger row 1).

2. **Strings: multi-line text is allowed; the only escapes are `\"`, `\\` and `\n`. Untouched strings survive the splicer byte for byte.** *Our docs today.* Grammar: `Grammar.rakumod:73`. `tako check` on scratch files: a multi-line text with `#`, a tab, `é ✓` and `\"` passes (exit 0). A `\t` gives `b.tako:2: in text a backslash must be followed by ", \ or n`. A missing closing quote gives `c.tako:2: this text has no closing quote.`. I ran `set-agent`, `rename` and `connect` on a block with a 4-line task: the string's bytes were kept every time (`string bytes kept: True` ×3). A new op that sets a task with `quoted()` (`Runs.rakumod:311`) gets back exactly the same text for all 6 values tried. But it writes them as **one line with `\n`**, so a hand-written multi-line task turns into one long line. Writing the text over several lines loses indentation when every continuation line is indented. Measured: `"x\n\n  y"` and `"trailing  \n"` came back wrong; the other 4 came back the same. The cause is the indentation rule (`Actions.rakumod:18-23`). A safe rule: write it over several lines only when the continuation lines have no indentation in common, else use `\n`.

3. **The browser already has what a plain editor needs; no code-editor package is installed.** *Platform.* `ls web/node_modules | grep -iE 'codemirror|monaco|prism|lezer|editor'` finds nothing. The dependencies are `@xyflow/react`, `react`, `react-markdown` and `remark-gfm` (`web/package.json`). `<textarea>` is already used in 4 components (`DetailPanel.tsx:197`, `NewRunPanel.tsx:252`, `ChatView.tsx:425`, `StartPanel.tsx:62`). The builder's keyboard handler already leaves a textarea alone (`Builder.tsx:162`). Every problem has a line number, syntax errors included (`Parse.rakumod:128-152`, `"line N: …"`). So "problems inline" can be a list under the textarea, where a click moves the cursor to that line (`setSelectionRange`). **Unverified:** setting the textarea's value from code may clear the browser's undo history. To settle it, test in Chrome and Safari. Until then, only replace the value when the server's text differs from what was typed.

4. **Saving cost does not force a Save button. Text that does not parse while you type does.** *Our docs today.* Measured on `resources/templates/feature.tako` (1182 chars): grammar 1 ms, `parse-text` 9 ms, `apply-ops` 9 ms, `check-text` 26 ms. So saving after a short pause (about 1 s) and when the box loses focus costs little. That still fits "every gesture saves at once" if a pause counts as the gesture. The clash is ledger row 2: half-typed text often does not parse (an open quote), so one of these must give:
   - **Save it anyway.** The canvas shows "does not parse", and the text box can fix it in Tako now.
   - **Keep it in the browser until it parses.** The text is lost if the tab closes.

   Git as the undo is too coarse for typing (ADR-014:47: the file in git is the history). The textarea's own Cmd+Z covers fine-grained undo.

5. **The grammar already gives every parameter reference's span; Builder has no parameter edit yet.** *Our code today* for what Tako can follow inside the file. *Problem law* for references in other files. Probe on `p.tako` (spans are start and end character positions): `param builder [23,30] default=[40,46]`, `performer builder [93,100]`, `ref task [104,108]`, `run-param verify [201,207]`, `start value verify [233,239]`. In Builder, `Doc.params` is only name → True (`Builder.rakumod:98`). `rename-block` follows inputs, `when` and `until` (`Builder.rakumod:390-414`), not performers or `run x: PARAM`. Extending it is small. Builder never changes the `(…)` parameter list. `feature.tako:5-11` lines its parameters up in columns by hand, so a parameter op must change one parameter in place, never re-print the whole list. A `start` in a ready run (`.tako/runs/<id>/run.tako`) or another template that `use`s this one breaks on a rename or removal. They show up as C11/C12 problems. A text editor has the same limit.

Dropped (3): agent prompts (`.claude/agents/*.md`) and `.tako/agents.tako` are not editable in Tako either (api.md:1317, E25 read-only). A CRLF file comes back as LF, and text comes back in Unicode NFC form; this is already accepted in ADR-014:58-60. `set-agent` saves an unknown agent as a problem, not as a refusal, which matches api.md:1423.

## Candidates by blast radius

1. **API (level 4, small):** one whole-text save, as an E28 op `set-text` or a new endpoint. It reuses `write-template` and `version`. The UI side is a `<textarea>` in the existing Text panel and the problems list. It does not need the parse at `Server.rakumod:694`.
2. **API (level 4):** one op `set-string {block, text}` for a stage task, a gate message and a `run` command. It writes over several lines only when that is safe (finding 2). It goes in the card's details panel.
3. **API (level 4):** parameter ops (`add-param`, `set-default`, `rename-param`, `remove-param`) that change one parameter in place. They are worth it only if the user edits parameters often from the canvas.

Conservative option: change nothing; text stays in VS Code. That contradicts the goal.

## Open for the maintainer

- Does "task text" mean a stage's string in the template? Or an agent's standard task (`.tako/agents.tako`), or an agent's prompt (`.claude/agents/*.md`)? Tako writes neither of the last two today, and a template text editor does not reach them.
- May Tako save text that does not parse? Yes: a broken file can be fixed in Tako. No: the half-typed text lives only in the browser until it parses.
- Is a monospace textarea with a problems list enough, or do you want line numbers and colours? The second needs a new dependency such as CodeMirror; its size is unverified, settle it with `npm view @codemirror/view dist.unpackedSize`.

## Commands

- `raku -Ilib bin/tako check {a,b,c}.tako` on scratch files: exit 0, and the two messages quoted in finding 2.
- `apply-ops` with `set-agent` / `rename` / `connect` on a 4-line task: `string bytes kept: True` ×3.
- `text-value(quoted($v)) eq $v` for 6 values: all True. The same values written over several lines at a 6-space indent: 4 True, 2 False.
- Timing: `Tako::Grammar.parse`, `parse-text`, `apply-ops`, `check-text` on `feature.tako`.
- Spans: `Tako::Grammar.parse($t)<declaration>[0]<param>[*]<name>.from/.to`, and the same for `<inputs><ref>`, `<performer>`, `<param>` and the `start` settings.

## Handover

Recommendation: **(c), in order: (a) first, then one per-field op.**
- (a) is the only option that fixes a file that does not parse. It covers everything the canvas cannot (loops, parallel, `run`, `use`, params, texts) in one endpoint. It reuses `write-template` and the version check (`Server.rakumod:629-641`).
- No new dependency: a `<textarea>` plus a problems list with line numbers.
- Save after a pause and when the box loses focus. Before building, decide whether text that does not parse is saved (ledger row 2); that is the maintainer's call.
- Then `set-string` in the card panel for task, message and command, written over several lines only when safe (finding 2).
- Skip parameter ops for now. The text editor covers them, and they cannot follow references in other files anyway (row 8).
- A version conflict in either view returns `409` with the file's current text and version. Keep one `version` shared by the canvas and the text box.
