# Tako pipeline examples (illustration)

Status: the examples follow the syntax in [syntax.md](syntax.md) and all
parse with a throwaway grammar written to check it. They exist to test whether the 12 items in
[building-blocks.md](building-blocks.md) are enough for real pipelines, and
they surfaced three gaps (last section), since decided.

## Reading the notation

| Notation | Meaning |
|---|---|
| `pipeline name(a: text, b: agent)` | A pipeline and the parameters you supply when starting a run |
| `stage qa: qa-engineer` | A block called `qa` that runs the agent `qa-engineer` |
| `stage review: /code-review` | A block that runs a skill; the slash marks a skill |
| `<- a, b` | What the block receives. Nothing else is handed over |
| `fix.diff` | The diff of the block `fix`, read from git by Tako |
| `qa?` | Received only if that block has already run |
| `run verify: "make verify"` | A block called `verify` that runs a shell command |
| `gate approve <- x` | Stops for a human and shows `x` |
| `loop until qa is clean, max 3 { }` | Repeats the blocks inside until the verdict of `qa` is `clean`, at most three times |
| `parallel { }` | Runs the blocks inside at the same time |
| `optional` | You can switch the block off when starting a run |
| `interactive` | The block is a conversation in the chat panel |
| `when verify is failed` | The block runs only if that condition holds |
| `use fix: bugfix <- a, b` | A block called `fix` that runs another pipeline; the inputs fill its parameters in order |
| `#` | Comment |

The task text for each stage is not shown because it comes from the agent's
own contract. A stage can add one: `stage fix: builder <- ticket "Only touch
the handler, not the scheduler."`

## 1. `quick`: a small task, no gates

```
pipeline quick(task: text, builder: agent, verify: text = "make verify") {
  stage build: builder <- task
  run   check: verify
}
```

Items used: `stage`, `run`, `pass`, parameters.

## 2. `bugfix`: fix, independent review, QA, your approval

```
pipeline bugfix(ticket: text, context: text, builder: agent) {

  loop until qa is clean, max 3 {
    stage fix:    builder       <- ticket, context, review?, qa?
    stage review: /code-review  <- fix.diff
    stage qa:     qa-engineer   <- fix.diff, ticket, review
  }

  gate approve <- fix.diff, qa

  optional interactive stage explain: /walkthrough <- fix.diff
}
```

The review receives only the diff, not the builder's reply. That is the
"reviewer must not inherit the builder's framing" rule, expressed by leaving
`fix` out of its inputs.

## 3. `feature`: a ticket from spec to test plan

```
pipeline feature(ticket: text, context: text, builder: agent) {

  stage spec: business-analyst <- ticket, context
  gate  approve-spec <- spec

  optional stage fit: software-architect <- spec, context

  loop until review is pass, max 3 {
    loop until qa is clean, max 3 {
      stage build: builder     <- spec, context, qa?, review?
      stage qa:    qa-engineer <- build.diff, spec
    }
    stage review: code-reviewer <- build.diff, spec
  }

  run  gated: "scripts/gate-check"
  gate gated-work <- build.diff, review   when gated is failed

  optional stage accept: product-owner-validator <- build.diff, spec
  gate final <- build.diff, review, accept?

  optional interactive stage explain: /walkthrough <- build.diff
  stage test-plan: test-plan-author <- build.diff
}
```

Two things to notice:

- **The nested loop** is what "QA clean and review passed" looks like
  without `and` in conditions: the inner loop gets QA clean, the outer one
  repeats the whole thing until the review passes.
- **`gated-work`** stops for you only when the `gate-check` script reports a
  gated path (money, data safety). Otherwise the run continues to `accept`.

## 4. `analysis`: several read-only views, one summary, then a conversation

```
pipeline analysis(question: text, context: text) {

  parallel {
    stage architecture: software-architect    <- question, context
    stage constraints:  constraint-challenger <- question, context
    optional stage performance: performance-engineer <- question, context
  }

  stage summary: ai-engineer <- question, architecture, constraints, performance?

  optional interactive stage discuss: ai-engineer <- summary
}
```

Nothing is built, so there is no gate. The last block lets you question the
summary in the chat panel.

## 5. A pipeline used as a block

```
pipeline hotfix-and-document(ticket: text, context: text, builder: agent) {
  use   fix: bugfix <- ticket, context, builder
  stage adr: software-architect <- fix.diff, ticket
}
```

## 6. A run file

What `/build-prompt bugfix` writes for one task: the template and the values
for its parameters.

```
start bugfix {
  ticket   "TKT-1234: reminder mail sent twice"
  context  "Reminders go out from a nightly job and from a retry queue.
            The retry queue does not check whether the job already sent
            the mail."
  builder  backend-engineer
  skip     explain
}
```

`skip` switches off blocks that the template marks `optional`. Several
are separated by commas: `skip explain, review`. The keyword
is `start`, not `run`, because `run` is already the block for shell commands.

## 7. `spec`: spec-driven development ([ADR-021](decisions/ADR-021-spec-pipeline.md), accepted 2026-11-27)

Spec → plan → tasks → build → verify against the spec. Shipped as
`resources/templates/spec.tako`, next to `feature` (example 3), which
stays as it is. The spec is a file, `specs/<feature>.md`, in the format
of [method.md](method.md) section 1. It is written in the run's worktree,
so it lands in the same commit as the code. Checked with Tako's own
parser and C1–C12 (2026-11-27): once with the default agents, once with
`claude` in every role.

```
# spec: spec-driven development. The spec is a file, specs/FEATURE.md, that
# you approve; the architect and the constraint challenger attack the plan
# side by side; the lead splits it into tasks; build, review and QA loop
# until clean; the product owner checks the result against the spec file.
# Merge from the result: the spec lands in the same commit as the code.

pipeline spec(task: text, context: text = "", feature: text = "",
              builder:       agent,
              lead:          agent = ai-engineer,
              architect:     agent = software-architect,
              challenger:    agent = constraint-challenger,
              tester:        agent = qa-engineer,
              reviewer:      agent = code-reviewer,
              product-owner: agent = product-owner-validator) {

  loop until approve-spec is approved, max 3 {
    stage spec: lead <- task, context, feature, approve-spec?
      "Write the spec for the task as the file specs/FEATURE.md, where FEATURE
       is the input feature; if it is empty, choose a short lower-case name.
       Exactly these parts: '# ' and a title; 'Goal: ' and one sentence;
       '## In'; '## Out'; '## Acceptance criteria', numbered, at most six,
       each checkable by reading or running the code; '## Applies', the
       docs and files it must respect. If the file exists, update it. If
       approve-spec holds text, it is the human's feedback: meet it.
       Change no other file. Reply with the path on the first line, then
       the file's text."
    gate approve-spec <- spec "Approve the spec, or reject and say what to change."
  }

  parallel {
    stage architecture: architect <- spec, context
      "Plan how this spec fits the codebase: the contract for any seam it
       crosses, and what it must not break. Say whether it fits, fits with
       conditions, or conflicts."
    stage constraints: challenger <- spec, context
      "List the limits a design for this spec would be built around, each
       a law of the problem, a platform property, or just today's code
       (file:line)."
  }
  gate approve-plan <- architecture, constraints
    "The architect sees a conflict. Approve to build anyway; reject to stop."
    when architecture is conflicts

  stage tasks: lead <- spec, architecture, constraints
    "Split the spec into an ordered list of small tasks for one builder,
     each naming its files and the criterion it serves. Change no file."

  loop until verify is pass, max 2 {
    loop until qa is clean, max 3 {
      stage build: builder <- spec, architecture, tasks, context, review?, qa?, verify?
        "Do the tasks in order. The spec file is the contract: do not edit
         it. Findings from review, qa or verify come first."
      optional stage review: reviewer <- build.diff, spec
      stage qa: tester <- build.diff, spec, review?
    }
    run changes: "git status --short && git diff HEAD"
    stage verify: product-owner <- spec, changes
      "Check the result against the spec file named on the first line of
       spec, criterion by criterion: met or not, and where. Read the files;
       changes lists them all. pass only if every criterion is met and
       nothing outside 'In' was built."
  }

  optional interactive stage explain: /walkthrough <- changes
}
```

- **The task texts carry the method.** Each says what to produce, so the
  shape holds with `claude` in a role. Verdicts are inferred (ADR-010):
  `claude` as tester answers `clean` or `other`.
- **There is no merge gate.** The run ends at the result panel, whose
  Merge and Discard show the whole diff (api.md section 11.4).
- **`changes` is a `run`, not a new result.** A stage's `diff` in a loop
  is its last round only; `git diff HEAD` in the worktree is everything
  since the base.

Constraints treated as fixed:

| Constraint | Kind | Where |
|---|---|---|
| No string operations: a task text cannot build `specs/<feature>.md`, so the agent reads the `feature` input | Law (of the language) | building-blocks.md:15, syntax.md:31 |
| Inputs reach the agent as `## <name>` sections, so a task text can name an input | Our code today | lib/Tako/Runner.rakumod:656-662 |
| A stage's `diff` is one execution; in a loop, the last round | Our code today | runner.md:287-294, syntax.md:118-119 |
| The worktree's HEAD is the base until the end commit, so `git diff HEAD` is the whole change, unless a stage commits | Our code today | runner.md:415, 447-460 |
| A rejected gate stops the run unless a loop tests it (R1) | Decided | runner.md:339 |
| `parallel` stages cannot edit files (R2); they run one after another today | Decided; our code today | runner.md:244, 340, 376 |
| Merge happens only on request, from the result | Decided | ADR-012, api.md:1004-1109 |
| The product owner is read-only (`Read, Grep, Glob`); the spec writer needs `Write` | Our agents today | framework/skills/create-agents/SKILL.md:98, 106 |

## Gaps the examples surfaced

| # | Gap | Where it shows | Options |
|---|---|---|---|
| G1 | Inputs that may not exist yet (`qa?`, `review?`, `accept?`) appear in every loop and after every optional block | Examples 2, 3, 4 | Keep the `?` marker; or let a repeat continue the builder's session with the findings, so the loop needs no marker |
| G2 | A pipeline used as a block needs results of its own (`fix.diff`) | Example 5 | Its `diff` is everything it changed; its `output` and `verdict` are those of its last block |
| G3 | Two verdicts must both hold (QA clean and review passed) | Example 3 | Nested loops as shown; or admit `and` in conditions after all |
