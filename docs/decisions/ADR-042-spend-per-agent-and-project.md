# ADR-042: Spend per project and per agent is a fold over the run logs, split by subagent from Tako's own stream files, shown as an estimated share of the week next to the use outside Tako

Status: accepted 2026-12-04. The unit, the range, the subagent split and
"outside Tako" are the maintainer's; the rest is the architect's (veto in
[api.md](../api.md) §43.12 #5). Facts in the
[constraint check](../notes/spend-per-agent-constraints.md), probe at $0.

## Context

The maintainer works on many projects on one Claude subscription. He wants
to see which agents and projects use most of his window, so he can tune
them. Tako knows the cost and the agent of every stage and chat turn, but
nothing sums it. The probe showed that each subagent's spend is in the
stream files Tako already keeps. Most of his use is outside Tako for now.

## Decision

- **No new event, no new file.** E74 `GET /api/spend` folds the run logs:
  cost and time from `block-finished` and `turn` waits, the agent from
  `block-started.performer`, the project from the run's folder.
- **Subagents from the stream files.** Each event's cost is split by the
  agents in its stretch of `blocks/<id>.<exec>.stream.jsonl`, each message
  id once, a nested subagent counted for its top agent, priced by
  `modelUsage`. Stages, Just Claude chats and conductor sessions alike.
- **The main number is a share of the weekly window**: dollars × New run's
  `per_dollar` × `k`, where `k` turns 5-hour points into weekly points from
  the readings. Dollars at list price are the muted detail. The view says
  "≈", "an estimate", and "rough" when the factor is shaky.
- **"Tako's share" and "outside Tako".** This week also shows the week's
  reading minus Tako's share. Never below zero, and never a claim to the
  whole window.
- **This week by default**; today, 30 days, all time. A Spend rail item, and
  the usage line's week row, one click each.

## Consequences

- The log stays the only truth: the stream decides only how an event's cost
  splits, and the parts add up to it.
- History is there from the first run; runs in History count, imported
  runs and calls outside runs do not.
- Memos by size and modified time; a stream is read only when its events
  fall in the range.
- The ranking is exact (all rows share one factor); the % is not. Use outside
  Tako makes Tako's share read high until most work moves to Tako.
- Corrects §25.3 and §34.8: the stream does give cost per subagent.

## Revisit when

The factor's spread stays above 2 once most work runs in Tako; haiku and
Opus turn out to use the window very differently per dollar (then one
factor per model); or he wants use outside Tako per agent, which means
reading `~/.claude` transcripts, a separate decision.
