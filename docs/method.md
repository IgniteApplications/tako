# The Tako method

Tako runs pipelines of agents. The method is how those pipelines are
meant to work: **agents write the code; you write and approve specs, and
decide at gates.** Tako itself is built this way, and its tool exists to
make the method cheap to follow.

## 1. Spec first

Nothing is built before it is written down and attacked.

- **The spec card.** The conductor (`ai-engineer`) turns a task into a
  card: the goal in one sentence, what is in, what is out, at most six
  checkable acceptance criteria, and the docs that apply. You approve it.
- **The contract.** Where a change crosses a seam (an API, an event
  format, a data shape), the architect writes the contract first. Both
  sides then build against it.
- **The limits, attacked.** The constraint challenger runs before or
  alongside the design. It sorts every "we can't because…" into a law of
  the problem, a documented property of the platform, or just how the
  code happens to work today. Only the first two are real.
- **The decision, recorded.** A real decision gets an ADR (section 5).

**The spec file** ([ADR-021](decisions/ADR-021-spec-pipeline.md)).
In the `spec` template the card is a file, `specs/<feature>.md`. It is
committed with the code it describes, and the product owner checks the
result against it. The pipeline: spec → plan → tasks → build → verify
([examples.md](examples.md) section 7). The format:

```markdown
# Discount code in the cart

Goal: A shopper can enter a discount code in the cart and pays the reduced total.

## In
- A code field in the cart; the total updates when the code is valid.

## Out
- Creating and managing codes.

## Acceptance criteria
1. A valid code lowers the cart total by its amount, shown before payment.
2. An unknown or expired code shows "This code is not valid" and changes nothing.
3. Codes are not case-sensitive.

## Applies
- docs/pricing.md; src/cart/total.ts
```

Six criteria at most; a seventh means two specs.

## 2. You review specs and gates, not code

You spend your attention where it changes the outcome.

- **At design time** you decide. Every decision comes as options with a
  recommended default, so a "yes" is enough.
- **At gates** you approve or reject, with the verdicts in front of you.
- **Agents write the code and review each other.** QA checks it is clean,
  correct and covered and loops the builder until it is. The DX and UX
  reviewers use it as a newcomer would. The product owner checks the
  result against the spec card and against the user's own words, and
  rejects anything that doesn't remove a real cost or breaks a product
  rule.
- **Reviewers start cold.** They get the diff and the spec, never the
  builder's reasoning, so they don't inherit its blind spots.

## 3. One lane per role

| Role | Owns | Answers with |
|---|---|---|
| `ai-engineer` | Conducting: spec card, handovers, gates, synthesis | A synthesis of at most 15 lines |
| `constraint-challenger` | Are the limits real? | A ledger, no verdict |
| `software-architect` | Contracts, fit with the system, ADRs | `fits` / `conditions` / `conflicts` |
| `grammar-engineer` | The `.tako` grammar and its checks | A change summary |
| `raku-engineer` | Runner, event log, API server, CLI | A change summary |
| `react-engineer` | The web UI | A change summary |
| `backend-qa` / `frontend-qa` | Clean, correct, covered | `clean` / `blocking` |
| `dx-reviewer` | How it feels to a developer | `yes` / `friction` / `no` |
| `ux-reviewer` | How it feels to a user | `yes` / `mostly` / `no` |
| `product-owner-validator` | The right thing, and the product rules kept | `pass` / `reject` |

No role does another's job. Agents don't call agents: the conductor hands
each result on, so every handover is visible.

## 4. How agents talk to you

**Every report or question is three steps, one to three lines each:**

1. **PROBLEM** — what is wrong or needs deciding.
2. **SOLUTION** — what we do about it. For a decision: the options and a
   recommendation, so a yes is enough.
3. **NEXT** — the next steps, and which of them are yours.

When nothing is wrong: **INFORMATION → ACTION → NEXT.** Problems come
first, the moment they are known. No preamble, no recap; detail is one
link away.

**Write it simply.** Every agent has this rule, with a hard cap so it can
be obeyed:

| Artifact | Cap |
|---|---|
| Synthesis (conductor) | ≤ 15 lines, one per stage |
| Change summary (builders) | ≤ 10 lines |
| QA, DX, UX, PO findings | ≤ 5, one or two lines each; say how many were dropped |
| Constraint ledger | ≤ 8 rows, ≤ 3 questions |
| ADR | One page |
| Acceptance criteria | ≤ 6; a seventh means two tickets |

Short does not mean vague: the verdict, the `file:line`, the failing test
and the open question always survive the cut.

## 5. Decisions are recorded

A new seam, a contract, a deviation from the docs or a one-way door gets
an ADR: one page, the decision in its title, in
[decisions/](decisions/README.md). Each one also gets a row in the
"Decided" table of the [overview](overview.md), so the whole design can
be read on one page. Routine changes get no ADR.

## 6. The event log is the only truth; local-first

Every run is one append-only log. The state you see is what reading it
from the top produces, so a run can be resumed, replayed and costed from
that file alone. Nothing is kept anywhere else. Everything runs on your
machine; nothing leaves it except Claude Code's own calls.

## 7. Grounded agents

Generic agents drift. `/create-agents` grounds each role in the
repository it works in: its stack, its conventions, its domain. In each
agent file: **seniority means fluency in this house style**, not generic
best practice. The method and the skills carry over to any repository
unchanged; the roles are written again for each one.

A stage can also use another repository's own grounded agent (`shop-web/frontend-engineer`) instead of a drifted copy.


## How Tako supports the method

- **Gates** stop a run where you decide, with the inputs and verdicts in
  front of you.
- **Question cards**: an agent that is unsure asks instead of guessing,
  and the run waits for your answer.
- **Framework ready** checks that a project has grounded agents and the
  skills, and offers to create the agents.
- **The builder** draws a pipeline and edits its text, so the shape of
  your process is visible and reusable.
- **History** keeps every run and its log; nothing is deleted.
