# ADR-033: A chat's agent calls are drawn as a flow folded from its stream; a run Claude conducts is one chat, with one inline agent per stage and stage states inferred, never written as events

Status: accepted 2026-11-30. The maintainer took all five defaults of
[api.md](../api.md) §34.14, with #3 replaced by the exact mapping from the
[constraint check](../notes/conductor-constraints.md), and allowed agents
outside the pipeline. The asks are his (ideas.md "Draw what happened" and
"Conductor session").

## Context

In Just Claude the AI often runs `/build-prompt` and conducts the repo's
agents itself. Tako shows at most three of those calls under the chat
(ADR-025, §25.7). building-blocks.md §1 already allows a run conducted by an
AI session, as one interactive stage with inferred status per block. Today
the runner refuses it at start (runner.md:395).

## Decision

- **The flow is a web fold over E12**, the same fold as the cards. One node
  per call, keyed by its `tool_use_id`. Columns come from stream line ids,
  not clock time, so a reload draws the same picture. `started` gains
  `parent` and `depth`, so nested calls draw under their parent (§34.1, §34.3).
- **The flow is drawn inside a stage's node**, never as graph nodes. It is
  open for Just Claude, and behind "Show flow" for a pipeline stage (§34.2).
- **A conducted run is one chat block, `conductor`**, in its own worktree.
  Its first message is `conductor.md`, written by code from the frozen
  `.tako` in `/build-prompt`'s five-tag shape (§34.4, §34.5).
- **One inline agent per stage, `stage-<id>`.** The call's `subagent_type`
  names the stage exactly. Other agents are allowed and drawn as "not in
  the pipeline" (§34.5, §34.6).
- **Stage states come from the stream, marked "inferred", never written as
  events.** "One conductor per run" (decided 2026-11-18) rests on one writer
  per `events.jsonl`. E12 reads from a byte offset, so long sessions stay
  cheap (§34.7, §34.9).

## Consequences

- No new endpoint, event type, block state or language item.
- The log holds only what Tako did: one session. Resume never acts on a guess.
- Order, loops and verdicts are the model's; only which stage a call is
  for is exact.
- Per-stage models, budget, pause and E54 are refused or `409` for a
  conducted run (§34.8).
- Probes first: V26 (a nested call in the top stream) and V27 (the gate
  question as asked).

## Revisit when

Claude Code's `Workflow` tool is confirmed for this account and runs inside
the turn: it could fix the order inside one session. Revisit also when a
conducted run must restart from a stage or keep a budget mid-turn.
