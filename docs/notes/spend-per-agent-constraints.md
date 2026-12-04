# Spend per agent and per project: constraint challenge (2026-12-04)

Challenges the "Spend per agent and per project" entry (`docs/ideas.md:31`, queued 1st): show which agents and which projects use most of the window.
Sources: `lib/Tako/Claude.rakumod`, `lib/Tako/Usage.rakumod`, `lib/Tako/State.rakumod`, `lib/Tako/Runner.rakumod`, `docs/api.md` §20, §23, §25, §31, §34, `docs/decisions/notes/subagent-linear-probe.md`, the recorded streams `t/fixtures/conductor/v26-nested.jsonl` and `v27-bugfix.jsonl`.
Probe: Claude Code 2.1.332 against a fake Messages API, scratch HOME (`/private/tmp/tako-spend-probe*`), $0. One main turn (sonnet) calls repo agent `echoer` (`model: haiku`), which makes two model calls. Script: `scratchpad/spend-probe/fakesub2.py`. The real `~/.claude` and `~/.tako/usage.jsonl` were not read.

**Answer:** "no cost per subagent" is a line in our docs, not a limit of Claude Code. Every subagent `assistant` line carries its own `usage`, `model`, `agent_id` and `subagent_type`. The `result` line's `modelUsage` prices each model. Together they give a cost per subagent that adds up exactly to `total_cost_usd`. History is there from day one: run logs and stream files are kept, and runs are never deleted. The honest unit is dollars at API list price, with window % only as a derived estimate.

## Findings

1. **Our docs today: "no cost per subagent" is not real.**
   - `api.md` §25.3: "No cost per card. The stream gives none." §34.8: "per call only tokens". Both rest on probe finding 3 (`subagent-linear-probe.md:34`), which looked only at `task_notification`.
   - Measured: each subagent `assistant` line has `message.usage`, `message.model`, `message.id`, `agent_id`, `subagent_type`. Probe 2: `msg_1` haiku 1000 in / 5000 cache read / 200 out; `msg_2` haiku 2000 in / 400 out.
   - `result.modelUsage` splits by model with `costUSD`: sonnet (400/50) $0.00195, haiku (3000/600/5000 cache) $0.00065. Sum $0.0026 = `total_cost_usd` 0.0026.
   - So a subagent's cost = its tokens × its model's rate. The rate comes from `modelUsage[model].costUSD` over that model's weighted tokens. Weights 1 : 5 : 0.1 (in : out : cache read) reproduce both haiku calls exactly. The cache-write weight (1.25) is **unverified** here.
   - Two traps, both measured. One API message with N content blocks gives N `assistant` lines with the same `usage` (probe 2: `msg_1` twice; v26 has 1 repeat, v27 has 3). Count each `message.id` once. Nested subagents exist (v26: one `task_started` with `spawn_depth` 2), so lines must be walked up to the top agent via `task_started.tool_use_id`.

2. **Our code today: Tako's token counts leave subagents out, and a card's "tokens" is not spend.**
   - `exec-totals` sums `result.usage` (`Claude.rakumod:425-428`). That field is the main loop only: probe 2 gives 400 in / 50 out, while the real total is 3400 in / 5000 cache / 650 out. It goes into `block-finished.usage` (`Runner.rakumod:1417`).
   - Claude Code's own schema text (in the 2.1.332 binary) says `modelUsage` covers "main loop, Task subagents, sidechains … The correct field for token/cost accounting; treat it as an estimate, not a billing statement."
   - `task_notification.usage.total_tokens` was 2400 for a subagent whose two calls used 8600. That is the last call's in + cache + out, a context size, not a sum. The card's "33k tokens" (§25.3) means "context at the end", not "tokens spent".
   - The dollar `cost` is right: `total_cost_usd` includes subagents (0.0026 above).

3. **Platform property: no per-call window %. The honest unit is list-price dollars; window % is an estimate on top.**
   - Window readings are account-wide, whole points, one per stream or `/usage` read (§20, §31). No call or agent has its own %.
   - `modelUsage[*].costBasis` is `"list"`: API list price, not what the subscription charges.
   - Tako already turns dollars into window % with one number, `per_dollar` (§23.1). It assumes every model costs the window the same per list dollar. Per-model weekly limits exist (`weekly_scoped`, `usage-source-challenge.md:13`), so that may not hold across a mix of Opus and haiku. **Unverified.** To settle it, print the per-window `delta / cost` values that `per-dollar` already computes (`Usage.rakumod:122-140`) and look at how far apart they are.
   - Tokens are the worst unit. In probe 1, cache reads were 5000 of 6200 tokens but cost a tenth as much per token.
   - Honest wording: "$12.40 of Tako's $31 this week (40%) · ≈ 9% of the week". The share of Tako's own spend needs no model of the window.

4. **Our code today: `usage.jsonl` can't attribute anything, but run logs and stream files can, from day one.**
   - A cost line is `{at, cost}` only (`Usage.rakumod:100-104`). It has no project, run or agent.
   - Each `events.jsonl` has `block-started.performer` and the cost of `block-finished` and of `block-waiting` `turn` (`State.rakumod:278, :294`). Runs live in `<project>/.tako/runs/` and are never deleted (ADR-018). E38 already folds this per performer per project (`api.md` §23.1).
   - Every call's raw stream is kept as `blocks/<id>.<exec>.stream.jsonl` (§25.1). Subagent spend can be computed again from those files for all past runs.
   - Gaps: imported runs have `cost: null` (§23.1). Calls outside runs (E35 fallback, E53 commit message, rule suggest) go only to `usage.jsonl`, with no project. Old streams from a Claude Code without `modelUsage` would need a price table. **Unverified:** count the old streams that lack it.

5. **Platform property: Claude Code's own tools don't answer "which agent".**
   - `/cost` gives one session's total. `/usage` gives account windows (§31). Neither splits by agent.
   - OpenTelemetry metrics are in the binary (`claude_code.cost.usage`, `claude_code.token.usage`, `claude_code.subagent.spawn`, from `strings` on 2.1.332). With `CLAUDE_CODE_ENABLE_TELEMETRY=1` and `OTEL_METRICS_EXPORTER=console`, a `-p` run printed nothing. Whether they carry an agent attribute is **unverified**. It would also need a collector process.
   - Transcripts (scratch HOME only): a subagent goes to `<session>/subagents/agent-<id>.jsonl`, next to `.meta.json` with `agentType`, `model` and `toolUseId`. The same `message.id` repeats there as well. A ccusage-style reader would also see use outside Tako. It would read private transcripts in a format with no docs, and for Tako's own calls the stream files already hold the same data.

## Constraint ledger

| Limit | Bucket | Verdict |
|---|---|---|
| Claude Code gives no cost per subagent | Our docs (`api.md` §25.3, §34.8) | not real: usage + model on every subagent line; `modelUsage` gives the rate (probe 2, sums to `total_cost_usd`) |
| A line's `usage` can be counted per line | Platform property (measured) | false: repeated once per content block; count each `message.id` once |
| Tako's token numbers include subagents | Our code (`Claude.rakumod:425`, `Runner.rakumod:1417`) | false today: `result.usage` is the main loop only |
| Window % exists per call or per agent | Platform property (§20, §31) | real: readings are account-wide; per agent is `cost × per_dollar`, an estimate |
| Cost is what the subscription spends | Platform property (`costBasis: "list"`) | real: it is API list price; fine as a relative measure |
| One `per_dollar` fits every model | Our code (§23.1) | candidate, unverified: per-model weekly scopes exist |
| Use outside Tako is invisible | Problem law, for Tako's own data | real, unless Tako reads `~/.claude` transcripts (a scope and privacy decision) |
| History starts empty | Our code (`usage.jsonl` has no tags) | not real: run logs + stream files kept, runs never deleted (ADR-018) |

## Candidates by blast radius

1. **Blast 2, recommended: a fold over run logs, per stage agent and per project.**
   - A pure function next to Estimate's fold: performer × cost per project per week, memoized as in `Attention.rakumod:6-14`.
   - No new event. History from day one.
   - Shown as dollars and as a share of Tako's spend, with "≈ window %" from `per_dollar`.
2. **Blast 2, the same slice or the next: split chat and conductor turns by subagent.**
   - A function in `Claude.rakumod`, `spend-by-agent(@lines)`: count each `message.id` once, walk up to the top `agent_id`, price from `modelUsage`. The main thread counts as the stage's performer.
   - The same function can fix the token undercount in `exec-totals`.
   - Storing the split in `block-finished` (blast 4) is not needed: stream files are kept.
3. **Conservative: change nothing beyond the ask.** Per-run cost already exists. A list of runs sorted by cost answers "which project" but not "which agent" in Just Claude chats, where most of the work is subagents.

## Only the maintainer knows

1. **How much of the window goes outside Tako (VS Code, terminal)?** If it's a lot, a view of Tako's own spend shows only part of the window. Covering the rest means reading `~/.claude` transcripts, which is a separate decision.
2. **Which unit do you tune by: dollars, or window %?** Dollars are exact relative to each other. Window % adds the `per_dollar` estimate, which may be off between Opus and haiku.
3. **Which period: this week's window, or all time?** The week matches the limit you hit. All time ranks agents with more data.

Dropped: 3 findings (calls outside runs, folded into 4; nested subagent attribution, folded into 1; multi-repo runs crediting one project or several, a design choice for the architect).
