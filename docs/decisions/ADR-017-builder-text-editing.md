# ADR-017: The builder edits the whole file in CodeMirror 6 (E30) and a block's text (`set-text`); parameters stay in the text

Status: accepted 2026-11-27. The goal ("a pipeline never needs an editor")
is the maintainer's (docs/ideas.md). The order (c) is the constraint-challenger's
([probe](notes/builder-text-probe.md)). The maintainer's answers, 2026-11-27
([api.md](../api.md) §16.9): save text that does not parse, yes; task text
means a block's text, yes; parameters and purpose only in Text, yes;
multi-line texts over several lines when exact, yes; and instead of a
plain textarea, CodeMirror 6 with line numbers and colours.

## Context

ADR-014's builder edits stages, gates and connections. Task texts,
parameters, loops, `parallel`, `run` and `use` still need VS Code. A file
that does not parse is refused by E28 (`Server.rakumod:694`), and graph
ops cannot fix it, since each op parses first (`Builder.rakumod:81`). Only
a text editor reaches "never VS Code".

## Decision

- **Text first.** New E30 saves the whole file under the same `version`
  as E28 (`write-template`, `Server.rakumod:629-641`).
- **The Text panel is CodeMirror 6:** line numbers, a small
  `StreamLanguage` for `.tako` colours, problems as gutter markers and
  marked lines, plus the list that jumps to the line. Light and dark from
  CSS variables. Packages pinned exactly (api.md §16.4a).
- **Then one op, `set-text {block, text}`,** for a stage's task, a gate's
  message, a `run`'s command, in a plain textarea on the card.
- **Save on blur and after 1 s without typing.** One queue, one `version`
  for the canvas and both boxes; a 409 keeps what was typed.
- **A file that does not parse can be saved** through E30. E15 still lists
  it with its problem, and E11 refuses it, so a shipped template of that
  name never runs in its place. Ops still never write such text.

## Consequences

- The language and the grammar do not change: 12 items, C1–C12.
- New dependency: five `@codemirror/*` packages and `@lezer/highlight`
  (CodeMirror's own, already pulled in by `@codemirror/language`; the
  colours need it). Loaded only when Text opens.
- No second store: what is in a box between two saves is read by nothing
  else; the file in git stays the history.
- Renaming a parameter in Text does not follow into ready runs' `start` or
  other templates' `use`; they show C11/C12 problems.
- The fixture server keeps text it cannot parse; its canvas does not
  follow text edits (api.md §16.7).

## Revisit when

The user edits parameters often from the canvas (then fields and ops), or
wants completion or checks while typing (then a Lezer grammar).
