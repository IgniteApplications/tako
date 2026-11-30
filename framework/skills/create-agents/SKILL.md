---
name: create-agents
description: Create a GROUNDED set of specialist agents for a project — backend-engineer / frontend-engineer / data-engineer / product-owner-validator / qa-engineer / ai-engineer, plus the supporting cast (business-analyst, test-plan-author, software-architect, constraint-challenger) as the project needs — and install the portable skills layer (build-prompt, walkthrough). Use when the user says "create the agents for project X", "set up agents for this repo", "seed a new project", "ground agents for <path>", or wants to bootstrap the multi-agent system in a new codebase. Runs the recon → propose-set → mine → write → register → bundle recipe. Roles are re-grounded per codebase (the framework ports; the roles don't).
argument-hint: [project path or name]
---

# Create a grounded agent set for a project

When this runs, produce a **grounded** set of specialist agents for a project the user names — the same recipe that produced the reference set (Tako's own `.claude/agents/`). The user brings the codebase; this seed is the *how-to* and the *what-matters*. `$ARGUMENTS` may carry a project path/name; otherwise use the cwd or ask.

**The core principle — internalize it:** *the framework ports, the roles are re-grounded per codebase.* The system-prompt format, the skills (`/build-prompt`, `/walkthrough`), the primers, and the pipeline shapes are project-agnostic and copy unchanged. The **roles are not** — each is grounded in the target project's real stack, conventions, and domain, around one idea: **"seniority here = fluency in THIS project's house style, not generic best-practice."** Never hand a project a role grounded in a different codebase.

## Step 0 — Identify the target(s)

Which repo(s)? Agents are **per-repo** (a subagent runs in the session's cwd). If the "project" spans repos (backend + frontend, a monolith + its extracted services), name each and treat each as its own target. Confirm the paths.

## Step 1 — Recon (fast, Bash)

Characterize each target: language(s) + file counts, build tool (maven/gradle/npm/…), framework/stack, DB + migrations, test setup, existing `.claude/` / `CLAUDE.md`, git activity, top-level structure, any README/docs. Enough to propose the set. Don't deep-mine yet.

## Step 2 — Propose the agent SET, then CONFIRM before writing

The set **differs per project — decide it, don't assume.** Map to lanes:
- **Builder(s)** — one per stack surface: a `backend-engineer` (the server language/framework), a `frontend-engineer` (the FE framework), a `data-engineer` **only** if there's real ETL / data-migration / reconciliation tooling (ordinary schema migrations belong to the backend engineer, not a separate role).
- **`product-owner-validator`** — a domain / intent validator grounded in the project's business rules.
- **`qa-engineer`** — general clean/correct/covered (ports; light-tune the test conventions).
- **`ai-engineer`** — the orchestrator/conductor (generic).
- **The supporting cast** — add each only if the project's workflow actually has that step:
  - **`business-analyst`** — request → short ticket, written in plain everyday language, holding only the core of the request plus **at most six** numbered, observable acceptance criteria. Add it if the project tracks work in a tracker (Linear/Jira) and you want the ACs the validator later ticks off. Two ends of one contract with `product-owner-validator`.
  - **`test-plan-author`** — the manual QA table (`# / Change / Where / Do this / Expect`) from the diff, for a human tester. Add it if a person tests by hand before merge. Needs the project's real surfaces/routes to fill the "Where" column.
  - **`software-architect`** — ADR authoring after a change plus architectural fit review before one. Add it if the project keeps decision records (or should).
  - **`constraint-challenger`** — attacks the *constraints* behind a proposal (problem law / platform property / merely our code today) and sweeps what the stack's technologies already offer for the problem's shape. Add it wherever design proposals get written and reviewed — i.e. almost anywhere with a `backend-engineer`. **It is not a second reviewer:** a peer reviewer is handed the proposal and therefore inherits its framing, so it checks whether the *answer* is right and never whether the *limits* are real. Run this one **before or in parallel with** the proposal, never only after.
  - **`code-reviewer`** — the independent diff review: reads only the diff + the spec card, never the builder's reasoning; data safety first, proves findings with a concrete input. Add it whenever agents review each other so the human can gate only the irreversible layers (money, data safety, logic-breaking UI changes); pair it with a small `gate-check` script listing the gated paths and a `make verify` that runs every suite and build. Runs after `qa-engineer`, before `product-owner-validator`. (In its first grounded use it blocked, on day one, two gated diffs with real data-loss bugs.)
- **Skip what doesn't apply** (no `frontend-engineer` without a frontend; no `data-engineer` without ETL; no `test-plan-author` if nobody tests by hand).

**Present the proposed set + reasoning and confirm/adjust with the user before grounding.** The set — and whether the domain has a spec or must be extracted from code — is the user's call. Flag if the domain docs look thin (the validator will be code-derived).

## Step 3 — Ground each role (mine the codebase)

Mine **in parallel** — spawn exploration subagents (Agent tool: `general-purpose`), one per dimension. *(If the user opted into multi-agent orchestration — ultracode on, or they said "use a workflow" — use the Workflow tool for the fan-out instead.)* Dimensions:
- **Architecture & stack** — framework, runtime, module structure, build/deploy, and the *deliberate/unusual* choices ("why it's built this way" — pins, platform starters, non-standard persistence, etc.). These are the highest-value.
- **Conventions & testing** — layering, DI style, error handling, logging, API style, lint/format, the test framework, and the **CI reality** (does CI actually run tests?).
- **Domain** (for the validator) — what the product is, its users/journeys, the business invariants, and any regulatory/privacy constraints. If docs are thin, extract from the domain model + say so.
- **Security / data-protection** where relevant — auth model, secrets pattern, per-tenant/per-user isolation, PII.

Use only what the code evidences — **never invent conventions or business rules.** Surface real findings (security debt, footguns) honestly.

## Step 4 — Write the role files (the house format)

Each `.claude/agents/<name>.md`:
- **Frontmatter:** `name` (matches filename), a **trigger-style `description`** (says *when to use it* — drives auto-delegation), `tools` (per the table below), `model: opus`, a distinct `color`.
- **Body sections:** *Identity* (who + the "seniority = fluency in this house style" framing) → *The system you work in* (the grounded stack/architecture) → *The house style you respect* (deviate only with a stated reason — the deliberate conventions) → *What you value* (the craft bars + domain/security invariants) → *How you work* → **Write it simply** (see below) → *Boundaries* (the non-overlapping lane).

**Every agent that hands a human something to read carries a `## Write it simply` section.** That is all of them — a ticket, a test table, an ADR, a review verdict, a change summary, a synthesis. This is the standing house style across every project, added after repeated feedback that the artifacts were too long and too detailed to be useful. It is short itself, and it always carries a **hard size cap** so it can actually be obeyed:

```markdown
## Write it simply

**Three steps, 1–3 lines each: PROBLEM → SOLUTION → NEXT**; when nothing is
wrong, **INFORMATION → ACTION → NEXT**. Problems first, the moment you know
them. No preamble; detail is one link away. A decision comes as options with
a recommendation, so a yes is enough. <how this agent's artifact maps onto
the three steps, e.g. "PROBLEM opens with the verdict">.

<the artifact> is read in a hurry by someone who wasn't in the conversation and
then has to act on it. **Simple beats complete.**

- **Lead with the point** — the verdict, the decision, the outcome. Never a build-up.
- **Everyday words, one idea per sentence, one fact per bullet.** No nested clauses,
  no consultant vocabulary, no abstract nouns where a concrete thing will do.
- **Say the thing, then stop.** No preamble, no recap of the task, no closing summary.
- **Detail earns its place.** If it doesn't change what someone decides or does, cut it.
- **<the hard cap for this artifact>** — see the table.

The test: a colleague reads it once, at speed, and knows what it is and what to do.
Short does not mean vague — cut words, never facts: the number, the state, the
`file:line` always survive the cut.
```

Caps that have ported across projects so far, and the shape to copy when a role isn't listed — **a cap is a ceiling, not a target**, and going over it means splitting the work, not shrinking every line:

| Artifact | Cap |
|---|---|
| ticket (`business-analyst`) | ≤ 30 lines · 3–5 bullets · **max 6 acceptance criteria** (a 7th = two tickets) |
| manual QA table (`test-plan-author`) | **12 rows target, 18 ceiling** · one sentence per cell · one footnote |
| ADR (`software-architect`) | **one page** · business summary 2–4 sentences · ≤ 5 consequence bullets · 6-line ticket comment |
| review verdict (`product-owner-validator`, architect Mode B) | verdict on line 1 · **≤ 5 findings**, 2 lines each · never drop a blocker to fit |
| findings report (`qa-engineer`, `constraint-challenger`) | **≤ 5 findings** · 1–2 lines each · say how many you dropped |
| review verdict (`code-reviewer`) | `pass`/`blocking` on line 1 · **≤ 5 findings**, 2 lines, `file:line` + the breaking input · on `pass`, remaining risks one line each |
| PO page (`ai-engineer`, per finished feature) | what we built **≤ 6 sentences** · breaking changes **≤ 5** · risks **≤ 5** · then the cards inline |
| change summary (builders) | **≤ 10 lines** · files + `file:line`, the one risk, the build result |
| synthesis (`ai-engineer`) | **≤ 15 lines** · one line per stage · never relay a sub-agent report verbatim |

**Tool scoping (enforced by `tools:`, not prose):**

| Role | `tools:` |
|---|---|
| `product-owner-validator` (read-only gate) | `Read, Grep, Glob` |
| `business-analyst` (drafts docs, no code) | `Read, Write, Grep, Glob` |
| `test-plan-author` (reads diff, writes docs) | `Read, Write, Bash, Grep, Glob` |
| `software-architect` (docs only, never source) | `Read, Edit, Write, Bash, Grep, Glob` |
| `constraint-challenger` (probes + writes findings, never patches — **no `Edit` by design**) | `Read, Write, Bash, Grep, Glob` |
| `code-reviewer` (independent read, probes + tests, never edits) | `Read, Grep, Glob, Bash` |
| `qa-engineer`, `data-engineer` (edit + run) | `Read, Edit, Write, Bash, Grep, Glob` |
| `backend-engineer`, `frontend-engineer` (builders) | *omit → inherit all* |
| `ai-engineer` (orchestrator, delegates) | `Read, Edit, Write, Bash, Grep, Glob, Agent` |

**Closing work (ports to every project):** spec card before, brief card after (pair = one implementation complete); when a feature's last pair lands, the conductor writes its **PO page** — what we built (user view), breaking changes, risks — and the validator checks it is honest.

**Non-overlapping lanes:** BA = *what does the business want, in checkable ACs*; PO = *is it the right thing for the user*; builders = *build it right in the house style*; QA = *clean / correct / covered*; `test-plan-author` = *what the human must test by hand*; `software-architect` = *does it fit, and what got decided*; `constraint-challenger` = *are the limits we're designing around even real*; `code-reviewer` = *is this diff correct and safe, read cold*; orchestrator = *conductor*.

**Which of these port:** `qa-engineer` + `ai-engineer` port near-verbatim. `test-plan-author` ports its craft rules but needs the project's surfaces. `software-architect` ports the ADR format but re-grounds its fit-review dimensions to the stack (tenancy, transactions, seams). `business-analyst` ports the AC style but re-grounds the domain — and its two hard rules port **verbatim, to every project**: plain everyday language covering only the core of the request, and a ceiling of **six acceptance criteria** (a seventh means it's two tickets, never smaller criteria). `constraint-challenger` ports its method verbatim but **must be re-grounded twice**: its platform-capability checklist to the actual stack (e.g. Raku, the Claude Code CLI, git and the browser in Tako; whatever the target uses there), and its worked example to a real near-miss from *that* project if one is known — a generic example teaches nothing. `product-owner-validator` + the builders are grounded from scratch.

**One rule that belongs in every builder, not just an agent:** require a **"Constraints I am treating as fixed"** section in any analysis or proposal — each limit classified as a *law of the problem*, a *documented platform property*, or *merely how our code works today* (with `file:line`). Only the first two are real. This single required section catches most of what `constraint-challenger` exists for, at zero cost: writing *"this cannot be changed"* about a line of your own code is usually the moment you notice it can.

## Step 5 — Register + bundle

Three layers land in the target: the **agents** (grounded per repo), the **docs** (portable), the **skills** (portable, machine-level).

- **Agents** — write the role files into each target repo's `.claude/agents/`.
- **Docs** — copy the project-agnostic primers into `docs/agent-roles/`: `SYSTEM-PROMPT-PRIMER.md`, `BUILDING-SYSTEM-PROMPTS.md`, `USING-THE-BUILD-PROMPT-SKILL.md`, `USING-THE-WALKTHROUGH-SKILL.md`. Write a short project README (agent table + docs list + where each skill slots into the pipeline) and add/append a `CLAUDE.md` "Agent system & prompt-building" pointer naming the registered agents **and** the skills.
- **Skills** — user-level in `~/.claude/skills/`, so one copy covers every project on the machine. **Verify they're actually present** (`ls ~/.claude/skills/`) — on a new machine they won't be. Copy the missing folders from this repository's `framework/` folder (`framework/skills/<name>/`):

| Skill | Needs | What it does |
|---|---|---|
| `build-prompt` | agents registered in the repo | assembles the pipeline system prompt; discovers whatever roster it finds |
| `walkthrough` | nothing — reads the diff | interactive one-step-at-a-time Q&A tour of a finished change, for the human to understand it |
| `create-agents` | nothing | this seed |

Skills are auto-discovered within seconds, no restart. If a project must ship them to a team via git, put them in that repo's `.claude/skills/` instead of user-level and commit.

## Step 6 — Smoke-check + report

Validate each agent's frontmatter (name matches filename, description present, tools valid, body non-empty, no YAML footguns like a value starting with a quote or containing `": "`). Report what was created, where, the set, and any findings surfaced. Note that live `/agents` verification is the user's (it runs in the target repo's cwd).

## Reference implementations

The public reference set is **Tako itself**: its `.claude/agents/` (a Raku backend + React frontend project — conductor, architect, constraint-challenger, builders per surface, a QA agent per surface, DX and UX reviewers, a read-only product-owner validator) and its `docs/agent-roles/` (the portable primers, the project README with lanes and pipelines). Mirror it for structure and depth. Copy its primers as the portable layer; copy + re-ground `ai-engineer`, the QA agents and `software-architect`; write the builders + `product-owner-validator` fresh for the target `<project>`.

## What matters (the principles behind the steps)

1. **Ground from the code, per codebase.** A grounded role behaves; a generic one drifts. Capture the deliberate/unusual choices.
2. **The set is a decision, not a default.** Different projects need different agents.
3. **Confirm the set with the user before writing.** Don't ground silently.
4. **Never invent** conventions or business rules — extract, or say the docs are thin.
5. **Tool-scope by lane; keep lanes non-overlapping.**
6. **Framework ports, roles re-ground.** The primers/skills/pipeline-shapes are copied; the roles are earned.
7. **Don't assume the skills are installed.** They're user-level, so they're free on a machine that has them and absent on one that doesn't. Check.
8. **Report findings honestly** — the grounding often surfaces real security/quality debt.
9. **Every report is three steps.** PROBLEM → SOLUTION → NEXT, or INFORMATION → ACTION → NEXT when nothing is wrong; 1–3 lines each, problems first, a decision as options with a recommendation. Every agent carries it in its `Write it simply` section.
