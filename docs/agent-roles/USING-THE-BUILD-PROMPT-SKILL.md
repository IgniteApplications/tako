# Using the `/build-prompt` skill

## What it is

A Claude Code skill that generates a complete multi-agent pipeline system prompt (the `<role>/<context>/<explanation>/<instructions>/<boundaries>` format) from a short intake. You bring the *what* (agents + context + explanation); it produces the run-ready prompt with gates, delegation text, and boundaries.

## Where it lives / how to install

- Installed at **user level**: `~/.claude/skills/build-prompt/SKILL.md`. User-level = available in **every** project on this machine, no per-repo setup. (Precedence: personal > project, so it wins over a same-named project skill.)
- **On another machine / for someone else:** copy the folder `~/.claude/skills/build-prompt/` into their `~/.claude/skills/`. Claude Code auto-discovers it within seconds — no restart.
- **Team-shared (via git):** put it at **project level** instead — `.claude/skills/build-prompt/SKILL.md` in a repo — and commit it. (User-level stays on your machine only.)

## How Claude finds it

Auto-discovered every session. Two ways it fires:
- **You type `/build-prompt`** — the directory name is the command.
- **Automatically** — the `description` lets Claude pull it in when you say "build me a pipeline prompt for X" without the slash.

## How to use it

1. **Invoke:** `/build-prompt`, or `/build-prompt <rough intake or task>` to seed it, or just describe the task.
2. **Give the intake** (it asks for anything missing):
   - **Agents / pipeline** — which specialists, order, and where *you* approve.
   - **Context** — the domain/feature facts.
   - **Explanation** — what's changing, why now, doc to read.
3. **It produces** the full `<role>…<boundaries>` prompt in a copyable block, tells you which repo to run it from, and offers to save it under `docs/agent-roles/pipelines/`.
4. **Iterate:** tweak the context or a gate and ask it to regenerate. `<role>` + `<boundaries>` stay stable.

Fastest path — give all three fields in the invocation:

```
/build-prompt backend feature: PO check → I approve → backend-engineer → peer review → QA → I approve.
Context: <the feature/domain facts>. Explanation: <what's changing, why now>, read X.md
```

## Two things to remember

- **Run the built prompt as your main session** (not as a subagent), so it delegates natively and pauses at your human gates.
- **The agents must be registered in the repo you run from.** The skill is available everywhere, but a pipeline that delegates to `qa-engineer` only works where `qa-engineer` is registered. (Tako registers its eleven agents in `.claude/agents/`.)

## Updating / removing

- Edit `~/.claude/skills/build-prompt/SKILL.md` to change how it builds prompts.
- Delete the folder to uninstall.
