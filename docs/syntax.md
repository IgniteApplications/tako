# Tako syntax (version 1)

Status: fixed for implementation. Every construct here is one of the items
admitted in [building-blocks.md](building-blocks.md); worked pipelines are
in [examples.md](examples.md). The syntax was checked with a throwaway Raku
grammar: all six examples parse, and the exercise tests in `xt/grammar/`
(24 groups of cases) pass against it. That grammar is not part of the repository.

## 1. Files

A `.tako` file contains any number of declarations, in any order. There are
four kinds:

| Declaration | Purpose | Written by |
|---|---|---|
| `pipeline` | A pipeline shape with parameters (a template) | You, once |
| `start` | One run: which pipeline, with which values | `/build-prompt`, per task |
| `agent` | An agent's standard task and verdict values | You, once per agent |
| `skill` | The same for a skill | You, once per skill |

A `start` may sit in the same file as a `pipeline` of the same name. That is
how a run carries its own modified copy: the pipeline in the same file wins
over a template with that name.

## 2. Basics

| Element | Form | Examples |
|---|---|---|
| Name | Lower-case letters, digits and single hyphens; starts with a letter, does not end with a hyphen | `qa`, `approve-spec`, `backend-engineer` |
| Skill name | A slash and a name | `/walkthrough` |
| Text | In double quotes; may span lines; `\"` for a quote, `\\` for a backslash, `\n` for a line break, no other escapes | `"make verify"` |
| Number | A whole number from 1 | `3` |
| Comment | `#` to the end of the line | `# why this gate exists` |
| Whitespace | Spaces and line breaks are interchangeable; layout is free | |

Reserved words cannot be used as names: `pipeline`, `start`, `agent`,
`skill`, `stage`, `run`, `gate`, `use`, `loop`, `parallel`, `optional`,
`interactive`, `until`, `max`, `when`, `is`, `not`, `skip`, `conductor`. A
name may begin with one (`stage-one`, `runner`).

Text that spans lines keeps its line breaks. The indentation common to all
continuation lines is removed, so text can be indented with the pipeline.
A `\n` is a line break that this never touches: Tako writes text it stores
(a `start` it freezes) on one line with `\n`, so any text reads back
unchanged, indentation included (decided 2026-11-26).

## 3. Pipeline

```
pipeline NAME ( PARAMETERS ) { BLOCKS }
```

**Parameters** are separated by commas. Each is `NAME: KIND`, optionally
with a default:

| Kind | Value | Default written as |
|---|---|---|
| `text` | Text | `verify: text = "make verify"` |
| `agent` | The name of an agent | `builder: agent = backend-engineer` |

A parameter without a default must be given in every `start`.

**Blocks**, in the order they run. Any block may be prefixed with
`optional`.

| Block | Form |
|---|---|
| Stage | `stage NAME: PERFORMER  <- INPUTS  "TASK"  when TEST` |
| Interactive stage | `interactive stage NAME: PERFORMER  <- INPUTS  "TASK"  when TEST` |
| Shell command | `run NAME: "COMMAND"  when TEST` or `run NAME: PARAMETER  when TEST` |
| Human gate | `gate NAME  <- INPUTS  "MESSAGE"  when TEST` |
| Another pipeline | `use NAME: PIPELINE  <- INPUTS  when TEST` |
| Loop | `loop until TEST, max NUMBER { BLOCKS }` |
| Parallel | `parallel { BLOCKS }` |

Only the keyword, the name and (where shown) the part after the colon are
required. The parts after that are each optional but must come in the order
shown.

- **PERFORMER** is an agent name, a parameter of kind `agent`, or a skill
  name. The agent `claude` is built in: plain Claude Code, with no agent
  file and no `--agent` (`resources/agents.tako`, ADR-009). A
  `.claude/agents/claude.md` replaces it, like any agent file.
- **INPUTS** is a comma-separated list of references (section 4).
- **TASK** is added to the agent's standard task. A stage without it runs
  the standard task alone.
- **MESSAGE** is what the gate shows above its inputs.
- **TEST** is `NAME is VALUE` or `NAME is not VALUE`, where NAME is a block
  and VALUE one of its verdict values. There is no `and` or `or`. A test
  on a block that was skipped or has not run is false, with `is` and with
  `is not` alike (decided 2026-11-25).

Differences from earlier drafts, all following from the admission test:
`run` takes no inputs (no pipeline in use hands data to a shell
command), `when` is not available on `loop` and `parallel`, and there is no
yes/no parameter (`optional` and `skip` cover it).

## 4. References and results

A reference names something that exists earlier in the pipeline:

| Form | Meaning |
|---|---|
| `ticket` | A parameter |
| `spec` | The output of the block `spec` (same as `spec.output`) |
| `build.diff` | A specific result of the block `build` |
| `qa?` | Handed over only if that block has run; otherwise left out |

Every block has the same results; there are no others:

| Result | Stage | `run` | `gate` | `use` | `loop`, `parallel` |
|---|---|---|---|---|---|
| `output` | The agent's reply | What the command printed | What the human wrote, if anything | That of the pipeline's last block | none; refer to the blocks inside |
| `verdict` | One of the agent's values | `ok` or `failed` | `approved` or `rejected` | That of the pipeline's last block | none |
| `question` | The agent's question, if it asked one | none | none | none | none |
| `diff` | What the stage changed, read from git | none | none | Everything the pipeline changed | none |

A block inside a loop can be referenced after the loop; it then has the
results of the last round.

## 5. Start, agent and skill

```
start PIPELINE {
  PARAMETER   "text"            # one line per parameter
  PARAMETER   agent-name
  skip        NAME, NAME, ...   # optional blocks to switch off
  conductor   tako | session    # default: tako
}
```

```
agent NAME {
  task     "The standard task for this agent."
  verdict  VALUE | VALUE | ...
}

skill /NAME {
  task     "..."
  verdict  VALUE | VALUE | ...
}
```

`skip` separates its names with commas (decided 2026-11-25). With spaces,
`skip explain` followed by the line `builder backend-engineer` read as one
list of three names.

Both lines are optional. An agent or skill with no declared verdict cannot
be used in a `loop until` or `when`.

Where these declarations live is still open
([building-blocks.md](building-blocks.md), section 7). The syntax assumes a
`.tako` file of Tako's own rather than the agent files' frontmatter.

## 6. Grammar rules

The structure as rules, named so they can be used as they are. `rule` means
whitespace is allowed between the parts; `token` means it is not.

| Name | Kind | Matches |
|---|---|---|
| `TOP` | rule | zero or more `declaration` |
| `declaration:sym<pipeline>` | rule | `pipeline` `name` `(` `param` list `)` `{` `block`* `}` |
| `declaration:sym<start>` | rule | `start` `name` `{` `setting`* `}` |
| `declaration:sym<agent>` | rule | `agent` `name` `{` `contract-line`* `}` |
| `declaration:sym<skill>` | rule | `skill` `skill` `{` `contract-line`* `}` |
| `param` | rule | `name` `:` `kind`, optionally `=` `default` |
| `kind` | token | `text` or `agent` |
| `default` | rule | `string` or `name` |
| `block` | rule | optional `optional`, then one `step` |
| `step:sym<stage>` | rule | optional `interactive`, `stage` `name` `:` `performer`, then optional `inputs`, `string`, `condition` |
| `step:sym<run>` | rule | `run` `name` `:` (`string` or `name`), optional `condition` |
| `step:sym<gate>` | rule | `gate` `name`, then optional `inputs`, `string`, `condition` |
| `step:sym<use>` | rule | `use` `name` `:` `name`, then optional `inputs`, `condition` |
| `step:sym<loop>` | rule | `loop` `until` `test` `,` `max` `number` `{` `block`+ `}` |
| `step:sym<parallel>` | rule | `parallel` `{` `block`+ `}` |
| `performer` | token | `skill` or `name` |
| `skill` | token | `/` `name` |
| `inputs` | rule | `<-` then `ref` list separated by `,` |
| `ref` | token | `name`, optionally `.` `result`, optionally `?` |
| `result` | token | `output`, `verdict`, `question` or `diff` |
| `condition` | rule | `when` `test` |
| `test` | rule | `name` `is`, optionally `not`, then `name` |
| `setting:sym<skip>` | rule | `skip` then `name` list separated by `,` |
| `setting:sym<conductor>` | rule | `conductor` then `tako` or `session` |
| `setting:sym<value>` | rule | `name` then `string` or `name` |
| `contract-line:sym<task>` | rule | `task` `string` |
| `contract-line:sym<verdict>` | rule | `verdict` then `name` list separated by `|` |
| `name` | token | not a `keyword`; a lower-case letter, then letters, digits or single hyphens |
| `keyword` | token | one of the reserved words, not followed by a name character |
| `number` | token | a digit 1 to 9, then digits |
| `string` | token | `"`, then any characters with `\"`, `\\` and `\n` escaped, then `"` |
| `ws` | token | not between two word characters; then any mix of whitespace and `#` comments |

Six things that cost time in the throwaway version:

- **Lists inside a `rule`.** `<ref>+ % ','` does not accept a space before
  the comma, and `<name>+` does not accept spaces between the names. Wrap
  the item in brackets: `[ <ref> ]+ % ','` and `[ <name> ]+`.
- **Keywords at the start of a name.** `stage-one` must be a valid name, so
  `keyword` has to check that no name character follows the reserved word.
- **`optional` must end at a word boundary**, or `optionalx` would be read
  as `optional` followed by `x`.
- **A custom `ws` must start with `<!ww>`.** Raku's default whitespace
  refuses to match between two word characters. A replacement without that
  guard accepts `pipelinep()` and `whenqa is clean`.
- **An optional named capture needs brackets.** `[ $<maybe>='?' ]?` leaves
  no capture when the mark is absent. `$<maybe>='?'?` always creates one,
  so it looks present when it is not.
- **Write lookaheads as `<!before <[a..z]>>`.** The shorter `<![a..z]>` did
  not work on Rakudo 2026.11.

Inputs that must be rejected by the grammar itself, each checked:

| Input | Why |
|---|---|
| `loop until qa is clean { ... }` | `max` is mandatory |
| `stage loop: x` | reserved word as a name |
| `stage a: x <- b.summary` | no such result |
| `... when c is d and e is f` | no `and` |
| `interactive gate g` | only a stage can be interactive |
| `stage Build: x`, `stage a-: x` | name form |

## 7. Checks after parsing

The grammar only checks form. These need the whole pipeline and belong in
a separate pass over the parsed result:

| # | Check |
|---|---|
| C1 | Block names are unique within a pipeline, and differ from its parameter names |
| C2 | A reference points to a parameter or to a block that comes earlier |
| C3 | A reference to a block that may not have run (it is `optional`, has a `when`, or comes later in the same loop) carries `?` |
| C4 | A reference with `?` to a later block is only allowed inside the same loop |
| C5 | The result asked for exists for that kind of block (section 4) |
| C6 | In a test, the block has verdict values and the value is one of them. An agent that declares none has the values the pipeline tests on it, plus `other` |
| C7 | A `loop until` tests a block inside that loop |
| C8 | Blocks inside `parallel` do not reference each other |
| C9 | No `interactive` stage inside `parallel` |
| C10 | Every performer is a known agent, a parameter of kind `agent`, or a known skill |
| C11 | `use` names a known pipeline, the number and kinds of inputs match its parameters, and a pipeline does not use itself, directly or through others |
| C12 | `start` names a known pipeline, gives every parameter without a default, gives nothing else, and `skip` names only `optional` blocks. A parameter's default matches its kind: `text` takes a string, `agent` a name |

Each check should report the line and name the block, since the UI will show
these messages next to the drawing.

**Inferred verdicts** (decided 2026-11-26, [ADR-010](decisions/ADR-010-inferred-verdicts.md)).
An agent with no `verdict` line anywhere (only `.claude/agents/NAME.md`, or
an `agent` declaration without one) gets as its verdicts every value the
pipeline tests on its stages — `clean` in `until qa is clean` — plus
`other` for everything else. The runner asks the agent for one of those.
A declared contract, and every skill, keeps its own values, and C6 checks
against them as before.

**Switched-off blocks** (decided 2026-11-26). A block named in the start's
`skip` (and, for `tako run`, an optional interactive stage) is not checked
itself: not its references, its test or its performer. References *to* it,
and everything else, are checked.

## 8. Suggested order of work

Each step is testable on its own with `.parse($text, rule => '...')`.

| Step | Build | Result |
|---|---|---|
| 1 | `name`, `string`, `number`, `ws`, `keyword` | The basics, with tests for the name forms |
| 2 | `ref`, `inputs`, `test`, `condition` | References and conditions |
| 3 | `pipeline` with `stage` and `gate` only | The `quick` shape without `run` parses |
| 4 | `run`, `loop`, `parallel`, `use`, `optional`, `interactive` | All five example pipelines parse |
| 5 | `start`, `agent`, `skill` | The run file parses |
| 6 | The actions class | The stage graph as a data structure |
| 7 | Checks C1 to C12 | Useful error messages |

## 9. What Tako writes (canonical form)

Decided with the pipeline builder (2026-11-26,
[ADR-014](decisions/ADR-014-pipeline-builder.md), [api.md](api.md)
section 13). The language does not change: this is only how Tako lays out
the text it writes. Hand-written text keeps its own layout.

**A new template** (E26 without `from`):

```
# NAME: PURPOSE

pipeline NAME(task: text, context: text = "") {
}
```

The first line only with a purpose. The file ends with a line break.

**A block Tako writes or re-writes** is one line:

```
[optional ][interactive ]stage NAME: PERFORMER[ <- REF, REF][ "TASK"][ when BLOCK is [not ]VALUE]
[optional ]gate NAME[ <- REF, REF][ "MESSAGE"][ when BLOCK is [not ]VALUE]
```

| Rule | |
|---|---|
| Spaces | One space between parts, `, ` between references, no column alignment |
| Indentation | That of the block it is placed next to; else two spaces per level |
| Texts | A string already in the file is copied byte for byte from quote to quote, multi-line ones too; its continuation lines are never re-indented and its first line stays right after the opening quote. Safe at any new indentation: the common indentation is removed anyway (section 2). A new string is written on one line, with `\n` for a line break |
| `?` | Added where C3 needs it |
| Place | On its own line: with `after`, below that block's last line; with `before`, above that block's own comments. No blank line added |

**Which comments belong to a block** (for removing and moving it): the
comment lines directly above it, with no blank line between, and a comment
at the end of its last line. Every other comment belongs to no block and
stays where it is. A comment inside a re-written block (after `<-`, between
two inputs, before `when`) moves to the line above it. Comments are found
by the grammar, from what `ws` matches, never by searching for `#`: a `#`
inside a text is not a comment. Nothing outside the edited `pipeline` changes. Text is read with
line breaks normalised to LF, so a CRLF file is written back with LF.

**Decided 2026-11-27** ([ADR-017](decisions/ADR-017-builder-text-editing.md),
[api.md](api.md) section 16). A text set from the builder
(`set-text`) that has line breaks is written over several lines: the first
right after the opening quote, each next one indented two spaces more than
the block, blank lines empty. Only when reading it back (section 2) gives
exactly that text; otherwise on one line with `\n`, as above. Escapes stay
`\"`, `\\` and `\n`. A block holding such a text is the one exception to
"one line". Texts saved through the Text editor (E30) are written as typed.

**Decided 2026-11-28** ([ADR-022](decisions/ADR-022-builder-v2.md),
[api.md](api.md) section 21). Loops Tako writes (`wrap-loop`, `set-loop`);
a `parallel` is never made by Tako, only re-indented or unwrapped:

```
loop until BLOCK is [not ]VALUE, max NUMBER {
  BLOCKS
}
```

| Rule | |
|---|---|
| Header | One line, at the indentation of the first block it wraps. `set-loop` splices only the test and the number; the rest of a hand-written header stays |
| `}` | Its own line, at the header's indentation |
| Blocks inside | One level deeper (two spaces), each with its own comments, byte for byte except the indentation |
| Re-indenting (`move` to another level, `wrap-loop`, `unwrap`) | The block's first line takes the indentation of its new place. Every other line that does not start inside a text keeps its offset from the old first line, never less than the new place. Continuation lines of a text are never re-indented (as above); its value does not change, since their common indentation is removed anyway (section 2) |

## 10. A project in front of an agent

**Accepted 2026-11-27** ([ADR-020](decisions/ADR-020-multi-repo-runs.md),
[api.md](api.md) §19.9). It amends sections 3, 5 and 6 as below. It changes the form of the performer and of an agent
value; it adds no item.

An agent may be written `PROJECT/AGENT`: the agent of another of the
user's projects, which then works in that project. `PROJECT` is a
project's handle ([api.md](api.md) §19.1). A skill takes no project.

```
stage ui: shop-web/frontend-engineer <- spec, build.diff
pipeline fullstack(task: text, web: agent = shop-web/frontend-engineer) { … }
start fullstack { task "…"  web shop-web/frontend-engineer }
```

| Rule | Was | Becomes |
|---|---|---|
| `agent-ref` (new token) | | optional `name` `/`, then `name`. No space around `/` |
| `performer` | `skill` or `name` | `skill` or `agent-ref` |
| `default` | `string` or `name` | `string` or `agent-ref` |
| `setting:sym<value>` | `name` then `string` or `name` | `name` then `string` or `agent-ref` |

```raku
token agent-ref { [ <project=.name> '/' ]? <name> }
token performer { <skill> | <agent-ref> }
```

Rejected by the grammar: `shop-web / qa`, `shop-web//review`, `/review/x`,
`Shop/qa`. Checked after parsing (C10, C12): the prefix names exactly one
known project, and that project has the agent. A prefixed value given for
a `text` parameter fails C12 as any name does.
