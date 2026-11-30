# How We Build System Prompts — the intake-to-prompt workflow

> Companion to the **[System Prompt Primer](SYSTEM-PROMPT-PRIMER.md)** (principles + session handling). That one tells you *what good looks like*; this one is *how we produce one together*. You bring the **what**; I apply the **how**. The `/build-prompt` skill runs this workflow automatically.

## 1. The division of labor

| You provide (the *what*) | I produce (the *how*) |
|---|---|
| Which agents / the pipeline shape + where **you** approve | The full `<role>…<boundaries>` block in the house format |
| The **context** (domain/feature facts) | Phased `<instructions>` with gates, expected outputs, and exact delegation text |
| The **explanation** (what's changing, why now, doc to read) | The format, the fresh-context handovers, the verdict-gates, the boundaries |

**The principle:** you own product and task knowledge; I own prompt structure and agent mechanics.

## 2. The intake — what you hand over

**Three required** (write them loosely; I formalize):

1. **Agents / pipeline** — which specialists, rough order, and where *you* (human) approve. `"PO check → I approve → backend-engineer builds → peer review → QA → I approve"` is enough. Or just `"backend-feature variant for this task"`.
2. **Context** — the durable facts of the domain/feature.
3. **Explanation** — what's changing, why now, and any doc(s) to read.

**Optional** (I default and tell you): the **repo** it runs from, the **expected-output artifacts** per phase, special **boundaries**, and the **role** (defaults to the `ai-engineer` orchestrator).

## 3. The assembly — how your inputs become the five tags

- **`<role>`** → the registered `ai-engineer` orchestrator, its *agents-you-delegate-to* roster set to the ones you named. I **reference** it, never re-paste a role body. If there are no registered agents, I inline a condensed orchestrator role.
- **`<context>`** → I clean and tighten your facts, strip any instructions out (those go in `<instructions>`), and quarantine any **untrusted content** here.
- **`<explanation>`** → I frame the situation and the "read `X.md`" pointers.
- **`<instructions>`** → the real work. I turn your pipeline into **ordered phases**; place **🛑 STOP human gates** where you approve; add **structured-verdict automated gates** between agents; name the **expected-output artifact** each phase must produce; write the **exact delegation text** per stage (which agent + *precisely* what to hand it, because every agent starts with a fresh window); and insert the **loops** the shape needs.
- **`<boundaries>`** → the standard invariants + repo-specific build/test rules + the always-rules: *human gates are hard stops · hand over full context each hop · ask if unsure*.

## 4. What I ask vs what I default

- **I ask you** (genuine forks): human-gate placement if unstated · the repo if ambiguous (it changes reachable agents) · a product decision that's yours · missing must-have context.
- **I default + tell you**: the orchestrator role · the expected-output artifacts · the standard boundaries · all delegation phrasing · the verdict schemas.

**The rule:** I never silently pick something that changes *what the pipeline does*; I always default the *mechanical scaffolding*.

## 5. The output

A complete, run-ready `<role>…<boundaries>` block in a copyable fence — plus a one-line note on **where to run it** (which repo) and any setup (usually: run it as your **main session**).

## 6. The loop (we iterate)

You review → tweak the context or move a gate → I regenerate. `<role>` and `<boundaries>` stay stable; we iterate on `<context>` and `<instructions>`. When it's right, freeze it as a template under `pipelines/`.

## 7. "Done" checklist for a built prompt

- [ ] Role registered/referenced; roster = exactly the named agents.
- [ ] `<context>` is facts only; any untrusted content is isolated.
- [ ] Every phase is ordered and either gates or hands off cleanly, and **names its output**.
- [ ] Human gates marked **STOP**; automated gates read a **structured verdict**.
- [ ] Every delegation names the agent **and** the exact handover — nothing implicit.
- [ ] Boundaries cover build/test/repo + the invariants.
- [ ] Run-location (repo) noted.
