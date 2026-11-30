# Conductor session and "Draw what happened": which limits are real (2026-11-30)

Constraint check for [api.md](../api.md) §34 (proposed), [ideas.md](../ideas.md)
"Draw what happened" and "Conductor session". No real `claude` was run.
Platform facts come from the recorded probe
([subagent-linear-probe.md](../decisions/notes/subagent-linear-probe.md)), and from
the strings of the installed 2.1.332 binary, read and not run:
`strings -n 6 ~/.local/share/claude/versions/2.1.332 | tr ';' '\n'`.
The binary's schema text is the tool's own contract, but these fields
were not seen in a live stream. Each is marked that way below.

**First line:** "mapping a call to a stage is guessed" is not a real limit.
If each stage gets its own inline agent, named after the stage,
`subagent_type` *is* the stage id. Tako already does this for multi-repo
agents. No prefix convention is needed, and no MCP server.

## Findings (5)

### 1. Nesting is on by default and the stream names the parent. Platform property, from the binary
- `task_started` has `spawn_depth` ("1 for a top-level spawn, N+1 when spawned from inside a depth-N agent") and `parent_task_id`: the "task_id of the subagent task whose agent launched this subagent". It is absent when the main thread launched it.
- The depth cap is 3 by default. A GrowthBook flag sets it (`var n=3 … tengu_hazel_trellis`), and `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` overrides it. At the cap, the model gets "Subagent nesting limit reached (depth X of Y)".
- `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` also exists and caps how many run in parallel.
- **Our code today:** `subagent-status` drops both fields (Projects.rakumod:433-438). So §34.3's plan, which finds the parent through a subagent's own `Agent` part, takes the long way. Passing `parent` and `depth` through in `started` gives the tree directly. That is blast radius 2.
- **Unverified:** that a depth-2 `task_started` reaches the top stream under `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`. This is the narrowed V26. A recorded stream of one nested call settles it.

### 2. A stage can be mapped exactly, by construction. Our code today, not a platform limit
- `task_started.subagent_type` is the `Agent` call's `subagent_type`, verbatim (probe finding 1).
- Tako already passes inline agents in a chat: `with-agents` (Claude.rakumod:657-666) merges extra agents into the one `--agents` JSON. Multi-repo runs name them `<handle>-<name>` (:636-654).
- **The candidate:** one inline agent per stage, named after the stage (for example `stage-review`), with the stage's agent prompt. A skill stage gets an agent whose prompt runs the skill.
  - Two stages with the same agent get two names.
  - The orchestrator prompt says "delegate stage review to `stage-review`".
  - A call to any other type is plainly outside the pipeline, not a guess.
- **Description prefix `review:` (§34.5):** it depends on the model following the prompt (V27). It cannot tell a typo from a call outside the pipeline.
- **Tako MCP tool `tako_stage_start/finish`:** it is still a choice the model makes, so it is no more reliable.
  - It needs a new stdio JSON-RPC server process. The temp-config plumbing already exists (Claude.rakumod:705-716).
  - Each call becomes a `tool` wait, unless an allow rule names `mcp__tako__*`.
  - It tempts a second writer into the run's state.
  - Its one plus: it can refuse an unknown stage id back to the model.
- **Unverified:** whether a session can be limited to the listed types. 2.1.332 has `allowedAgentTypes` (binary), but the rule syntax (`Agent(a,b)`) was not checked.

### 3. Claude Code 2.1.332 has its own deterministic conductor: the `Workflow` tool. Platform property, unverified for this account
- The binary's input schema says the script "must begin with `export const meta = { name, description, phases }` … using agent()/parallel()/pipeline()/phase()".
- Named scripts are loaded from `.claude/workflows/<name>.js`.
- `resumeFromRunId` uses a positional cache: finished `agent()` calls are not run again.
- The stream reports it as `task_started` `task_type: "local_workflow"` with `workflow_name`. `task_progress` carries `workflow_progress`.
- **What this changes:** building-blocks.md §1 says "Order, loops, gates: instructions the model is expected to follow" when a session conducts. That is a property of a *prompt* conductor, not of "one session". If Tako compiled `.tako` to a workflow script, the order would be fixed inside one Claude Code session.
- **Unverified, and blocking:**
  - Whether it is switched on for the maintainer's account. Strings mention GrowthBook flags. `--workflow` says "server-launched sessions only".
  - Whether it runs under `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`. Its launch status is `async_launched`, which means a background task.
  - **Settle:** read the `tools` list of one `system/init` line from the maintainer's `claude -p` (costs $0, init only). Look for `"Workflow"`.
- This is not a recommendation to build it now. It is the option the proposal's option set is missing.

### 4. "One conductor per run" is a decision. The law underneath is one writer per log
- **Decided** 2026-11-18 (building-blocks.md:9-12, :323; overview.md:107). It is not a law.
- **The real law:** `events.jsonl` has one writer, and resume acts only on what it says (runner.lock, ADR-009:45; runner.md:14-16).
- **Nesting already exists:** any Tako-conducted stage may conduct subagents, and ADR-025 draws them. An AI stage that runs `/build-prompt` and conducts a sub-pipeline is legal today, and nothing breaks, because subagents write no events (§25.1).
- **It breaks only if** the inner stages become blocks or events of the outer run. Then there are two writers, and resume acts on guesses. §34.7 already avoids that. A child run with its own log would need a parent link, which is not built.
- **Our docs contradict each other:** syntax.md:128 puts `conductor tako | session` in the `start` block. building-blocks.md:25 says the conductor "is not an item of the language". §34.4 reads it from the run file.

### 5. Long sessions: the slow part is the server's re-read, not the web fold. Our code today, measured
- For every file-watch event, `live-pull` slurps and splits the whole stream file (Server.rakumod:348-369, `complete-lines` :315-319). It skips sent lines only after the split. It also re-reads `events.jsonl` each time.
- Measured on a synthetic stream: test lines from t/43, text deltas, and one 8 KB tool result in ten. Command: `raku -I. bench.raku` (scratchpad), calling `live-message` from Projects.rakumod.

  | Lines | Size | Slurp and split | `live-message` on every line |
  |---|---|---|---|
  | 10,000 | 10 MB | 0.07 s | 0.30 s |
  | 50,000 | 50 MB | 0.27 s | 1.42 s |

- A first read pays the full parse once, which is fine. A live stream pays the slurp on *every* written line. That is quadratic over a session: at 50 MB, one core is busy while deltas arrive.
- **Fix:** keep a byte offset and read only from it (`$fh.seek`). That is blast radius 2. No server fold is needed.
- **Unmeasured:** the web refolds every message on each update (chat.ts:118, subagents.ts:75-131). That is linear per update, which is fine for thousands of messages.

## Constraint ledger

| Limit the design leans on | Bucket | Evidence |
|---|---|---|
| Parallel calls are visible: one assistant message holds both `Agent` calls (shared `request_id`), and their lines interleave, each keyed | platform, real | probe finding 4 |
| Order and overlap follow from stream line order. Times exist: `task_updated.patch.end_time` (epoch ms), and `duration_ms` = now − start (binary `gge`) | platform, real; E12 drops `task_updated` (§25.2), which is our code | probe finding 3 |
| Nested calls stream with `parent_task_id`, `spawn_depth`, cap 3 | platform (binary), unverified live | finding 1 |
| A call to stage mapping must be guessed | our code: per-stage inline agents make it exact | finding 2 |
| Order and loops are not guaranteed when a session conducts | true for a prompt; the `Workflow` tool may remove it (unverified) | finding 3 |
| Gates: `AskUserQuestion` arrives as a `tool` wait with answers | platform, verified (V19, §10.7). Enough for approve or reject | runner.md V19 |
| One wait per block: a gate question queues behind subagents' tool requests in a `manual` conductor chat | our code (Runner.rakumod:1821-1823, :2071); decided 25.11 #4 | §34.4 example `"mode":"manual"` |
| One conductor per run | decided 2026-11-18; the law is one log writer | finding 4 |

## Candidates by blast radius (3)

1. **Leave the mapping and the conductor as §34 has them** (prefix, prompt conductor). This is the conservative option and it works if V27 passes.
2. **New functions in existing modules:**
   - per-stage inline agents through `with-agents`, so `subagent_type` is the stage;
   - `started` gains `parent` and `depth`;
   - `live-pull` reads from a byte offset.

   Together these make the mapping exact, give the nesting tree, and keep long sessions cheap. **Recommended.**
3. **Compile `.tako` to a `Workflow` script.** This is a change to how a run starts (blast radius 4). Only after the init check shows the tool exists, and runs under the env var.

## What only the maintainer knows (3)

- Must a conducted run stay free to call agents outside the pipeline, or should only the stage agents be callable? The answer decides whether the session is limited to the listed types.
- Does "Claude conducts" mean the model picks the route, or is a fixed order run inside one Claude session enough? If the second, the `Workflow` tool is worth one $0 init check.
- How long do your biggest Just Claude chats get (turns, or stream file MB)? The answer decides whether the byte-offset fix ships with this feature or later.

Dropped: 3 lesser points (hooks `SubagentStart`/`SubagentStop` add nothing the stream lacks; the `--workflow` flag is server-only; `task_progress.workflow_agent_tool_calls`).
