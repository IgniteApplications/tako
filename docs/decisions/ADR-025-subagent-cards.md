# ADR-025: A subagent is a card, in the chat and under its stage on the canvas, folded from the stream file, not a block and not an event

Status: accepted 2026-11-29. The feature is the maintainer's: in Just
Claude he says "use the repo agents" and wants to watch each one. He
answered [api.md](../api.md) §25.11 the same day: #1, #2 and #4 took the
defaults; #3 changed, subagents also show on the canvas.

## Context

Claude Code streams a subagent's work live: its tool calls tagged with
`agent_id` and `parent_tool_use_id`, `task_started`, `task_progress` and
`task_notification` lines with a summary and usage, and its text only with
`--forward-subagent-text` ([probe](notes/subagent-linear-probe.md)). Tako
already writes every one of these lines to the execution's stream file,
but shows a subagent's tool calls as if the main agent made them
(Projects.rakumod:383-399).

## Decision

- **A card is a view of the stream file**, served by E12 with four new
  message kinds (`started`, `parts`, `progress`, `ended`), each keyed by
  `subagent` (the `agent_id`). The UI folds them into one card per
  subagent: agent, job, status, tool calls collapsed, messages, summary,
  tokens, tool uses, time.
- **No event and no block state for a subagent.** It changes no state of
  the run. A permission request inside one is already a `tool` wait; that
  wait gains `subagent` and `subagent_type`.
- **`--forward-subagent-text`** on every chat and stage launch, so cards
  show the subagent's words. `outcome-of` stops reading subagent lines. That
  also fixes today's bug where a subagent's `tool_use` cleared the main
  thread's reply text.
- **One wait per block stays.** A second subagent's request queues behind
  the first, as today. The wait shows in the card and in the chat's
  approval line, and either answers it.
- **Child cards on the canvas**, drawn inside the stage's node: name and
  status, at most 3 plus "+N more", a click opens the stage's view at
  that card. They come from E12 `?only=subagents`: live for a running
  stage, read once from the stream file for a finished one. They are not
  graph nodes and change neither the text nor the layout order.

## Consequences

- No new endpoint, event type, block state or language item.
- Cards work in stages too: a `-p` stream carries the same lines (V23,
  verified 2026-11-29).
- A card has tokens, but no cost: the stream gives none per subagent.
- Imported runs show no cards: they have no stream file.
- Opening a run tab reads one short E12 per started stage, one at a time.
- The chat stops showing a subagent's tool calls as the main agent's.

## Revisit when

Claude Code reports cost per subagent, or the user wants to stop or
answer one subagent alone. Revisit also if subagents are wanted in run
history or usage totals, which would make them events.
