# ADR-015: "Make framework ready" is a Just Claude chat running /create-agents plus E23; E13 reports readiness, Tako never writes agents or skills

Status: accepted 2026-11-26 (the maintainer accepted every (veto) default). The shape (one action: ground agents with
`/create-agents`, check the user's skills, set `full`) is the maintainer's. The rest are
defaults they can veto; each is marked (veto) in [api.md](../api.md) §14.
Probe: [framework-ready-probe](notes/framework-ready-probe.md).

## Context

The maintainer wants a new repository "framework ready" from Tako: agents grounded
in that repository, the user's communication format, their skills and the pipeline
format. Format and skills are user-level and already applied by `full`
(ADR-013). A fresh repository lacks its own agents: template defaults name
agents it does not have, and the builder's sidebar shows only `claude`.

## Decision

- **Ready** means: at least one `.claude/agents/*.md` in the repository
  (home agents do not count, and a chat cannot use them as subagents),
  the skills `build-prompt`, `walkthrough`, `create-agents` present as
  folders, and the project's framework is `full`.
- **E13 gains `readiness`:** those facts, plus per template the `agent`
  defaults without an agent file. Read from the files on every call;
  never stored.
- **The action uses existing endpoints.** No repository agents: E11 with
  `solo`, framework `full` always, task `/create-agents`. Framework not
  `full`: then E23. No new endpoint.
- **A missing skill is reported, never installed.** The UI refuses the
  chat without `create-agents`: without the plugin it is a silent, paid
  miss.
- **Claude writes the agent files in the chat**, each `.claude/` write a
  tool wait (a Claude Code safety check). The Tako server writes none.
- **Two rules for every chat** (api.md §10): the process runs with
  `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, and `AskUserQuestion` waits
  are answered with `answers`.

## Consequences

- The log stays the only truth: the grounding is an ordinary `solo` run;
  readiness is a view of the disk, with no event and no state of its own.
- Contract option B holds: Tako's own code edits no agent or skill file.
- The language is untouched: no new item, no new check.
- The three skill names are a constant in the server (veto: a framework
  field instead).
- Subagents in any chat now finish inside their turn. Their approvals
  are no longer lost. A turn with subagents lasts longer.

## Revisit when

The real `/create-agents` writes outside the repository, E13 gets
slow with many projects (then readiness moves to its own GET), Claude
Code changes background subagents or the `.claude/` safety check, or
the maintainer wants other skills to count.
