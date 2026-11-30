# Tako building blocks (draft 2)

Status: proposal. Every row in section 3 is a recommendation waiting for a
yes or no; nothing is implemented. This version replaces the first draft,
its challenge and the counter-position, which stood side by side.

## 1. Principles

1. **Tako is the conductor by default.** The runner decides what runs
   next; agents are called only for the stages. A run can instead be handed
   to an AI session as conductor (see below). One run has exactly one
   conductor: the two are never mixed inside a run. That is a hard rule.
2. **Fixed building blocks, no user-defined syntax.** The UI and the text
   form are two views of the same pipeline.
3. **Not a programming language.** No variables that change, no arithmetic,
   no string operations, no user-defined functions.
4. **Advanced means composing, not more settings.** When the blocks are not
   enough, the answer is a `run` script or a stage that returns a verdict.
   Both are visible steps with a status. The language itself stays small.
5. **Simple by default.** Agents carry their own contract, results have a
   fixed shape, and templates cover the common pipelines.

### Two ways to run the same pipeline (decided 2026-11-18)

The conductor is chosen per run, not per pipeline. It is not an item of the
language; the pipeline text is identical in both cases.

| | Tako conducts (default) | An AI session conducts |
|---|---|---|
| How it runs | The runner starts each block itself | Tako turns the pipeline into an orchestrator prompt (what `/build-prompt` produces today) and starts one session with it, shown in the chat panel |
| Order, loops, gates, handover | Guaranteed | Instructions the model is expected to follow |
| Status per block | Exact | Inferred from the agent calls visible in the session's output; marked as inferred in the UI |
| Usage | Per block | Exact for the whole run; per block only as far as the session reports it |
| After a crash | Resumes from Tako's log at the block that was running | The session is continued by its id; what it had in mind is whatever survived in its context |
| Good for | Repeatable work: `bugfix`, `feature`, `quick` | Open-ended work where the route is not known in advance, and comparing against today's behaviour |

For the runner, an AI-conducted run is a single interactive stage whose task
is the generated prompt. It therefore needs one addition, the pipeline-to-
prompt generator, and no second runner.

Hard rule: no mixing inside one run. A run is conducted entirely by Tako or
entirely by an AI session.

## 2. The admission test

An item gets into the language only if all five hold:

| # | Test | Question |
|---|---|---|
| T1 | Evidence | Does a pipeline in use today need it? A plausible future need does not count |
| T2 | No substitute | Can it not be built from items already admitted without contortions? |
| T3 | Visible | Is it one box or one field in the UI, with a status during a run? |
| T4 | Bounded | Does it avoid names or values the user invents and then computes with? |
| T5 | One sentence | Can it be explained in one sentence to someone who has never seen Tako? |

An item that fails is **deferred**, not rejected: it comes back when a real
pipeline cannot be built without it. That pipeline is then the evidence.

## 3. Decisions, item by item

### Blocks

| Item | Verdict | Reason |
|---|---|---|
| `stage` | **In** | Runs one agent once. Every row of the agent table |
| `gate` | **In** | Stops for a human. Spec approval, final approval, gated work |
| `loop` | **In, restricted** | Repeats until a condition holds. A maximum number of rounds is mandatory. No other loop form |
| `run` | **In** | Runs a shell command; the exit code is the result. Needed for `make verify` and `gate-check`, and it is the outlet principle 4 depends on |
| `parallel` | **In** | Runs its children at the same time and continues when all are done. `review` mode, challenger alongside the design |
| Pipeline as a block | **In** | Any saved pipeline can be used inside another. Replaces `group`; this is how the modes become reusable |
| `session` | **Merged** | Becomes the setting `interactive` on a stage. It was a stage that waits for you, not a different thing |

### Settings on a block

| Item | Verdict | Reason |
|---|---|---|
| `pass` | **In** | Exactly which earlier results the block receives. Nothing is handed over implicitly. Not on `run`: no pipeline in use hands data to a shell command |
| Task text | **In, optional** | The agent's standard task applies; a stage may add to it or replace it |
| `optional` | **In** | The human can switch the block off when starting a run. PO acceptance, fit review, test plan |
| `when` | **In, restricted** | The block runs only if an earlier result has a given value. Reads results only, so it does not overlap with `optional` (you decide at start) |
| `interactive` | **In** | The stage is a conversation in the chat panel and ends when you press Done. `/walkthrough`, `solo`. Any finished stage can also be continued as a chat; that is an action in the UI, not a setting ([ADR-011](decisions/ADR-011-chat-stage.md)) |
| Named results (`returns`) | **Deferred** | Fails T2: passing the whole output works. Also the item most likely to grow (T4) |
| `writes` | **Deferred** | Fails T2: a `run` that checks the file exists does the same |
| `on question -> target` | **Deferred** | Fails T1: in the agent table every question goes back to the human. That behaviour is built in and needs no setting |
| `in` per block | **Replaced** | Its evidence came (2026-11-27): a stage names another project's agent as `project/agent`, a form of the performer, not a new item ([ADR-020](decisions/ADR-020-multi-repo-runs.md), [syntax.md](syntax.md) section 10) |
| `retry`, `timeout` per block | **Deferred** | One default for all blocks in Tako's configuration. No evidence yet for per-block values |

### Pipeline level

| Item | Verdict | Reason |
|---|---|---|
| Parameters | **In** | What the human supplies when starting a run. Two kinds: text and agent. A yes/no kind was dropped when the syntax was fixed: `optional` and `skip` cover it |
| `role` | **Merged** | A parameter of kind agent ("which agent is the builder") |
| `context` | **Merged** | A parameter of kind text, handed over with `pass` like anything else |
| `boundaries` | **Deferred** | Would be handed to every stage implicitly, against `pass`. The agent files already carry their boundaries |

### Fixed parts (not items the user declares)

| Part | Decision |
|---|---|
| Results of a block | Always the same four: `output` (the reply), `verdict` (one of the agent's values), `question` (if it asked one), `diff` (read from git by Tako, not reported by the agent). For `run`: `output` and `verdict` (`ok` / `failed`) |
| Conditions | One form: `<block> is <VALUE>` or `<block> is not <VALUE>`. No `and`, `or`. Deferred until a pipeline needs it |
| Questions | Any stage may ask. The run pauses, you answer in the chat panel, and the same session continues with its context intact |
| A failed block | Retried per the global default, then the run pauses like a gate: retry, skip or stop |

### Count

In the language: 6 blocks, 5 settings, 1 kind of declaration. Twelve
things, of which a basic pipeline uses four (`stage`, `gate`, `loop`,
`pass`). The first draft had 19.

## 4. The agent contract

Each agent states once what the agent table already records:

| Part | Example for `qa-engineer` |
|---|---|
| Standard task | "Harden this change and add tests." |
| Expects | the diff, the spec |
| Verdict values | `clean`, `blocking` |

A stage then only names the agent and wires its inputs. Where Tako reads
the contract from is open (section 7).

## 5. Templates

A template is an ordinary pipeline with parameters, written in the same
language and shipped with Tako. The first set is the six `/build-prompt`
modes: `feature`, `fix`, `content`, `artifact`, `explore`, `review`.

1. **Use a template.** Fill in the parameters, run.
2. **Use a template as a block** inside your own pipeline.
3. **Copy a template and change it.** The copy is yours and no longer
   follows the original. There is no "linked but modified" state.

### How a run starts (added after the maintainer described their flow, 2026-11-18)

Today's flow: in a session you describe the task (a bug from a ticket, a
feature), the AI writes the input for `/build-prompt`, you invoke the skill,
and it saves a pipeline prompt to a file for execution.

Proposed flow in Tako, same three steps:

| Step | Today | With Tako |
|---|---|---|
| 1 | The AI writes the intake (context, explanation) for the task | Unchanged |
| 2 | `/build-prompt <mode>` turns it into a full orchestrator prompt | `/build-prompt <template>` writes a **run file**: which template, and the values for its parameters |
| 3 | A main session executes the prompt | Tako executes the run file and shows it |

This splits what is stable from what changes per task, as the Primer already
does (`<role>` and `<boundaries>` stable, `<context>` and `<explanation>`
per task):

- **Template:** the pipeline shape. Written once, reused.
- **Run file:** template name plus parameter values. Written per task, by
  the AI, in the text form. This makes the text form the interface between
  a Claude session and Tako, not only a storage format.

A run file looks like this (the keyword is `start`, because `run` is the
block for shell commands):

```
start bugfix {
  ticket      "TKT-1234"
  context     "Reminders go out from a nightly job and a retry queue ..."
  explanation "The retry queue does not check what was already sent ..."
  builder     backend-engineer
}
```

### Seeing and changing a generated pipeline (proposal)

A run file is text in Tako's grammar, so Tako can draw whatever
`/build-prompt` writes.

1. `/build-prompt` writes the run file as `.tako/runs/<id>/run.tako`, one
   folder per run (decided 2026-11-25,
   [ADR-007](decisions/ADR-007-one-folder-per-run.md)).
2. The run appears in the UI as "ready to start", drawn with the template's
   full shape and the filled-in parameters.
3. Before starting you can change it in the UI or in the text:
   - **Parameters and optional switches** change freely; the run stays
     linked to its template.
   - **Structure** (add, remove or reorder blocks): the run then carries its
     own full copy of the pipeline and no longer follows the template.
4. Starting the run freezes the pipeline it uses: Tako copies it, and every
   pipeline it `use`s, into the run's `run.tako`. A later change to the
   template does not affect a run that has already started.

Changing blocks that have not started yet while a run is paused is
possible in principle but deferred: it needs rules for what happens to
results that later blocks expected.

### The first four templates

Shapes are proposals taken from the modes and the agent table; each needs
your confirmation.

| Template | Shape | From |
|---|---|---|
| `bugfix` | builder → review → QA (loop until clean) → gate | mode `fix` |
| `feature` | analyst writes the spec → gate → builder → QA (loop) → code review → PO check → gate → walkthrough (optional) → test plan | mode `feature`, agent table rows 1 to 7 |
| `analysis` | read-only agents in parallel → one summary → gate. Nothing is built | modes `review` and `explore` |
| `quick` | builder → `run` the project's verify command. No gates | new |
| `solo` | one interactive stage of plain Claude Code (`claude`): a chat that starts with the task. No pipeline | new, 2026-11-26 ([ADR-009](decisions/ADR-009-start-from-tako.md)); a chat since [ADR-011](decisions/ADR-011-chat-stage.md) |

The five ship with Tako in `resources/templates/` (2026-11-25; `solo`
2026-11-26). Each has a `context: text = ""` for free text. Every role
in them is a parameter of kind `agent` with a default (`tester: agent =
qa-engineer`), so a repository whose agents have other names passes its own
in the run file; `builder` has no default. A template is looked up by name
in the repository's `.tako/*.tako` first, then `~/.tako/*.tako`, then the
shipped ones: a file of yours with `pipeline bugfix` replaces Tako's.

### Skills in a pipeline

A stage runs either an agent or a skill. Examples: `/walkthrough` as an
interactive stage, `/code-review` or `/security-review` as a review step,
the migration skill in a data pipeline.

This is one more thing a stage can name, not a new block. It passes the
admission test: you use skills in pipelines today (T1), and although
writing `/walkthrough` into a task text would work, Tako could then neither
list the available skills nor check that the named one exists (T2).

Verified: a skill runs when sent to a non-interactive session (section 7).

### Plain Claude Code as a performer (2026-11-26)

The agent name `claude` is built in: Claude Code with no agent file and no
`--agent`. It is a contract in `resources/agents.tako`, like `/code-review`,
not a new item: the language stays at twelve, the grammar is unchanged and
C10 knows it. It has no verdict values. A `.claude/agents/claude.md` of
yours replaces it ([ADR-009](decisions/ADR-009-start-from-tako.md)).

## 6. Illustration

The syntax is fixed in [syntax.md](syntax.md); more pipelines are in
[examples.md](examples.md).

```
pipeline spec-build-qa(task) {
  stage spec:  business-analyst  <- task
  gate  approve-spec             <- spec
  loop until qa is clean, max 3 {
    stage build: frontend-engineer <- spec, qa?
    stage qa:    qa-engineer       <- build.diff, spec
  }
  optional stage accept: product-owner-validator <- build.diff, spec
}
```

## 7. Open decisions

1. **Where the agent contract lives.** Challenged 2026-11-19; decided:
   option B.

   | Option | For | Against |
   |---|---|---|
   | A. Extra fields in the frontmatter of `.claude/agents/*.md` | One file per agent. Tested: Claude Code 2.1.327 loads an agent with unknown fields | The format belongs to Claude Code; tolerance is observed, not promised. The model does not see frontmatter, so the body still states the verdicts separately. Tako needs a YAML reader besides its grammar |
   | B. A file of Tako's own (`.tako/agents.tako`) | Parsed by the same grammar. Tako writes only files it owns, which matters once the UI edits contracts. Works for every agent and skill | A second place per agent; it can drift from the agent's prose |
   | C. No stored contract; the pipeline's tests imply the values | Nothing to maintain | A test names one value (`clean`), not the full set. Verdict names end up scattered across pipelines. The standard task has no home |
   | D. A marked `tako` block inside the agent file's body | One place, read by both the model and Tako | Tako edits files that Claude Code and `/create-agents` own |

   What decides it: **A and D are impossible for agents and skills that have
   no editable file.** `/code-review` and `/security-review` are built in,
   and plugin agents are installed, not written by you. Tako needs its own
   place for those in any case, and two mechanisms for one thing breaks the
   "one way" principle. That leaves B.

   B's weakness, drift, is handled at run time: Tako adds the verdict
   requirement to every task it sends and enforces the values with
   `--json-schema`. The agent file then does not need to repeat them; its
   prose keeps explaining what each verdict means. Today
   `product-owner-validator.md` states its verdicts in the body and
   `qa-engineer.md` does not, so the body is not a reliable source anyway.

   Two levels, mirroring Claude Code's own: `~/.tako/agents.tako` for what
   you use in every repository (`/walkthrough`, `/code-review`), and
   `.tako/agents.tako` in a repository, which wins.

2. **Permissions in unattended stages.** In the skill test below, one
   shell command was refused because nobody was there to approve it. Tako
   needs a rule per stage: what is allowed in advance, and whether a refusal
   pauses the run for the human.
3. **Verified (2026-11-25):** `--json-schema` with `--agent` returns the
   verdict only if the agent has the `StructuredOutput` tool. Tako passes
   the agent inline with that tool added
   ([ADR-005](decisions/ADR-005-agents-passed-inline-for-verdicts.md)).

### Verified

- **A skill runs in a non-interactive session** (2026-11-18, Claude Code
  2.1.327): `claude -p "/walkthrough" --output-format stream-json` in the
  Tako repository. The session listed the skill at start and began reading
  the staged changes as the skill instructs. Stopped by the test's own limit
  of three turns. The output stream carried the session id, every tool call,
  a refused permission, rate-limit notices and the cost of the run.
- **An interactive stage can be continued turn by turn** (2026-11-19): the
  same session was continued twice with `--resume`. The first call made the
  skill present its opening and stop for the human; the second answered a
  question in the walkthrough's form. The skill stayed active across calls.
- **Unknown frontmatter fields do not break an agent** (2026-11-19, Claude
  Code 2.1.327): an agent file with two extra fields loaded and ran with
  `--agent`.
- **A continued session can carry outdated facts.** The walkthrough session
  listed `docs/` on its first call, before `syntax.md` existed, and on a
  later call reported that file as missing. This supports keeping reviewers
  on a fresh session in every loop round.
- **The cost in a result is a running total for the session; the token
  counts are per call** (2026-11-19). Three calls of one session reported
  $0.47, $1.19 and $1.25, with output tokens of 1079, 1160 and 834 per call
  and 1079, 2239 and 3073 in the per-model totals.

## 8. Decided so far

| Date | Decision |
|---|---|
| 2026-11-18 | Fixed building blocks, no user-defined syntax; one fixed grammar |
| 2026-11-18 | Chat panel on resumable sessions is the base for interaction; a forwarded terminal is a possible later extra |
| 2026-11-18 | Not a programming language; every block and setting gets an explicit decision |
| 2026-11-18 | Draft 2 and the examples accepted as the basis: the 12 items, templates and run files, a stage runs an agent or a skill, the four templates `quick`, `bugfix`, `feature`, `analysis` |
| 2026-11-18 | Two conductors, chosen per run: Tako (default) or an AI session. Never mixed inside one run (hard rule) |
| 2026-11-18 | Syntax version 1 fixed in `syntax.md` |
| 2026-11-19 | The run record is an event log; the runner's design is in `runner.md` |
| 2026-11-19 | Agent and skill contracts live in Tako's own files: `~/.tako/agents.tako` for all repositories, `.tako/agents.tako` per repository, which wins. Tako adds the verdict requirement to each task at run time |
| 2026-11-18 | Gaps from the examples, taken as recommended unless the maintainer objects: keep the `?` marker for inputs that may not exist yet; a pipeline used as a block has the results of its last block plus its total diff; nested loops instead of `and` |
| 2026-11-25 | `skip` takes a comma-separated list; text escapes are only `\"` and `\\`; C12 checks that a parameter's default matches its kind (syntax.md) |
| 2026-11-25 | `/build-prompt` writes one folder per run; starting the run freezes the pipeline into its `run.tako` (ADR-007) |
| 2026-11-26 | Text gets one more escape, `\n`, so a frozen `start` keeps any text unchanged, indentation included; still 12 items (syntax.md §2) |
