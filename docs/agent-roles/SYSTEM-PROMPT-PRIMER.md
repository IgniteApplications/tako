# System Prompt Primer — the agent system

## 0. The mental model

A system prompt does two jobs, and the whole discipline comes from keeping them separate:

- **ROLE** — *who* the agent is. Durable, reusable, grounded in this system's real conventions.
- **TASK** — *what* to do now, with *exactly* the context needed. Bounded, per-job.

The load-bearing fact behind every rule below: **every agent starts with a fresh context window and its output flows up only one level.** A subagent has never seen your conversation, and only its direct caller sees its result. Prompt engineering here is mostly the craft of *handing over the right things to a fresh mind*, and session handling is mostly *managing what lives in which window*.

## 1. The prompt structure — five tags, and why the split matters

| Tag | Answers | Lifespan | Rule |
|---|---|---|---|
| `<role>` | *Who am I?* — identity, standards, house style, lanes | **Stable** — reuse across tasks | Ground it in *this* system, not generic best-practice. Own it once (a registered agent), don't re-paste it. |
| `<context>` | *What exists?* — the domain/feature facts | Per domain | Facts only. No instructions here. This is also where **untrusted input** lives. |
| `<explanation>` | *What's changing, why now?* — the situation + pointers | Per task | "The backend revamped X; read `Y.md`." Sets the specific frame. |
| `<instructions>` | *What do I do?* — phased, ordered, gated | Per task | Phases with explicit gates and **named expected outputs**. |
| `<boundaries>` | *What must always hold?* — the invariants | **Mostly stable** | The "always / never" guardrails that hold across *all* phases. |

The payoff of the split: `<role>` + `<boundaries>` are stable, so you template them; you swap only `<context>` + `<explanation>` + `<instructions>` per task. That's exactly what the pipeline templates do.

## 2. Prompt-engineering best practices

1. **Ground the role in reality.** The reason the agents behave is that each role says "seniority here = fluency in *this* house style, not blog best-practice," backed by the actual conventions. A generic "you are a senior engineer" produces generic output; a grounded one produces conformant output. Invest in the grounding.
2. **Role is the system prompt; task is the user turn.** With registered agents the role is baked in — you pass only the task + context, never re-paste the persona. And **tool limits come from the `tools:` field, not from prose** ("you are read-only" is a suggestion; an empty `Edit` slot is a guarantee).
3. **Be concrete; make every handover explicit.** A fresh agent can't infer what you didn't say. Name the files, the surface, the acceptance criteria, the source location. The `‹fill-in›` placeholders in the templates *are* the mandatory handovers — the #1 prompt failure is a real one left as a placeholder.
4. **Phase the work and gate it.** Ordered phases beat one blob. Mark human gates with an explicit **STOP**; put automated gates on a verdict; name the artifact each phase must produce (`expected-output`).
5. **Ask for structured verdicts at gates.** `{approved, spec}` / `{clean, findings}` / `PASS|REJECT` — JSON, not prose — so the branch is deterministic instead of something the orchestrator has to interpret.
6. **Write the negative space.** Boundaries, lanes ("you don't decide product / schema / UI"), and "ask if unsure" are as load-bearing as the instructions. Most bad output is an agent doing something it was never told *not* to.
7. **Isolate untrusted input.** Customer data, user-configurable prompts, free text from a ticket — these are *content*, not *instructions*. Keep them in `<context>`; never let injected text redefine the task or the output format.
8. **One purpose per prompt.** If the brief needs an "and" between unrelated goals, it's two prompts. (Same rule as method-discipline: one verb, one purpose.)
9. **Reuse, don't duplicate.** Role + boundaries are stable; the task sections are templated. Duplicated role text drifts; a registered role can't.

## 3. Session-handling best practices

Everything here follows from *fresh window + results flow up one level*:

1. **Assemble and hand over — nothing is inherited.** The orchestrator gathers each stage's inputs and passes them in full. The classic failure: handing stage 4 the intent but not the diff.
2. **Delegate to isolate context.** Broad reads and file dumps belong in a *subagent's* window; the main session keeps only the conclusion. This protects the orchestrator's context budget — never pull a 40-file exploration into the conductor's context.
3. **Flat orchestration; run the conductor as the main session.** Don't nest (a nested agent's results are hidden from you, and nesting is off by default). Running the orchestrator as the *top* loop means it delegates natively (main → subagent is always allowed) and can *pause* at human gates.
4. **Relay, don't assume.** A delegated agent's work is invisible to everyone but its caller. Surface what matters up the chain, honestly — what passed, what's flagged, what's deferred.
5. **Checkpoint at gates.** The `expected-output` artifacts (the technical overview, the reconciliation report) *are* your resume points. A human gate is a real stop, so persist state there — a session can end at a gate and a new one can pick up from the artifact.
6. **Bound the scope per run.** "The change under review + its blast radius," not "the whole codebase." Unbounded scope burns context and wanders. (This is why `qa-engineer` is diff-scoped.)
7. **Right tool and model per role.** Read-only validators vs edit-capable builders (via `tools:`); high-judgment roles on `opus`, mechanical stages cheaper or `effort: low`.
8. **Mind the cwd.** An agent runs where the session runs and can only delegate to agents registered in that repo. A cross-repo pipeline needs the agents present where the conductor runs.
9. **Go deterministic when it's repeatable.** Model-driven delegation (a CLAUDE.md playbook) is flexible but *soft* — the model chooses to follow it. A workflow script is deterministic control flow with real `if`-gates and loops — use it for a pipeline you'll run many times or that must not skip a stage.
10. **Persist decisions across sessions.** Memory, docs, and committed artifacts are how a *future* fresh window starts informed instead of re-deriving. Write durable decisions to disk, not just into the conversation.
11. **Assume long sessions compact.** Context gets summarized as it grows; early detail may not survive verbatim. Keep the working set lean and put anything that must persist on disk.

## 4. The gate discipline (the heart of a pipeline)

- **Human gate = STOP.** The session yields to a person. Use for anything **irreversible or outward-facing** (commit customer data, merge, publish, send email), for **business approval**, and for **ambiguous product calls**. Never proceed past one on the model's own judgment.
- **Automated gate = branch on a structured verdict.** `PO approved?`, `QA clean?`, `reconciliation ERRORs = 0?`. Never gate on prose you have to interpret.
- Match the gate to the risk: a frontend pipeline's final gate approves a merge; the data pipeline's approves an *irreversible commit* — so it's a harder stop.

## 5. The reusable skeleton

```xml
<role>            <!-- registered agent (ai-engineer). Do NOT re-paste; it's the agent's system prompt. -->
<context>         <!-- the durable facts of the domain/feature the agents need. Untrusted content lives here. -->
<explanation>     <!-- what's changing, why now, and the doc(s) to read. -->
<instructions>
  <phase-1> analyze + author the brief → delegate business validation → 🛑 HUMAN GATE
            <expected-output> the artifact this phase must produce </expected-output>
  <phase-2> delegate the build (pass the approved brief + surfaces) </phase-2>
  <phase-3> delegate an independent review (2nd instance, review task) — loop until clean </phase-3>
  <phase-4> delegate QA + tests (pass diff + intent + focus) </phase-4>
  <phase-5> verify build/tests → 🛑 HUMAN GATE (final approval) </phase-5>
</instructions>
<boundaries>      <!-- the always/never invariants that hold across every phase. -->
```

## 6. Anti-patterns (quick hits)

- Re-pasting the full role into every task prompt → **register it once.**
- Restricting tools in prose ("don't edit") → **use `tools:`.**
- Nesting agents for a gated pipeline → results get **hidden**; keep it flat, conductor on top.
- "Review my change" to a fresh agent → it has **no idea what changed**; pass the diff.
- One mega-prompt with five unrelated goals → **split it.**
- Trusting the model's self-reported numbers, or letting injected content set the output format → **recompute / validate; isolate untrusted input.**
- Running the orchestrator *as a subagent* → it **can't delegate cleanly**; run it as the main session.
- Assuming a subagent "saw the conversation" → it **didn't**; hand over everything.
