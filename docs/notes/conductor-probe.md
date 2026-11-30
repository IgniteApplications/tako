# Conductor session: nested calls and the gate question (2026-11-30)

Probes V26 and V27 of [api.md](../api.md) §34.10, with the real `claude`
2.1.332, haiku, in throwaway git repositories in the session scratchpad.
Each run was launched as Tako launches a chat (`chat-args` of
Claude.rakumod: stream-json both ways, `--permission-prompt-tool stdio`,
`--setting-sources project,local`, `--forward-subagent-text`,
`acceptEdits`), plus `--strict-mcp-config` and `--max-budget-usd 0.09`,
with `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`. A small driver allowed every
tool request and answered AskUserQuestion with Approve. No config file or
credential was read.

**Cost:** $0.049 in all (V26 $0.012; V27 four runs, $0.032; inline
`effort` $0.005). Each run's
`total_cost_usd` includes its subagents (their cache reads are in
`modelUsage`).

**Answer:** both hold. A nested call reaches the top stream and names its
parent. The conductor asks the gate exactly as §34.5 says, and every stage
call names its `stage-<id>` agent verbatim. The order of the stages is the
model's: it sent review and qa in one message every time.

## V26: a nested call

The scratch repository had no agent files. Two inline agents: `outer`
("call the Agent tool once with subagent_type inner") and `inner` ("reply
PONG"). The main thread was asked to call `outer`.

1. **The depth-2 `task_started` is in the top stream, with its parent.**

   ```json
   {"type":"system","subtype":"task_started","task_id":"a4c1ab28661eabaf8","tool_use_id":"toolu_014YufQcc6dP26GUfKtVLafr","description":"Outer call","subagent_type":"outer","spawn_depth":1,"task_type":"local_agent","prompt":"go"}
   {"type":"system","subtype":"task_started","task_id":"add47a0420b10c045","tool_use_id":"toolu_01GTSwssjHForPcX443KbSbJ","description":"Inner ping","subagent_type":"inner","spawn_depth":2,"parent_task_id":"a4c1ab28661eabaf8","task_type":"local_agent","prompt":"ping"}
   ```

   - `parent_task_id` is the outer call's `task_id`; it is absent at depth 1.
2. **The lines of each level are keyed to their own call.**
   - The outer agent's `Agent` tool_use line: `parent_tool_use_id` = the
     outer call, `agent_id` = the outer task.
   - The inner agent's lines: `parent_tool_use_id` = the inner call,
     `agent_id` = the inner task.
   - Each level ends with its own `task_updated`, `task_notification` and
     `tool_result`, inner first.
3. **`result.subagent_stats` was not read for nesting here;** the stream
   alone gives the tree.
4. `system/init` `tools` lists `Workflow` (notes/conductor-constraints.md
   finding 3: the tool exists for this account under `-p`; not tried).

## V27: a conducted bugfix

The scratch repository had a one-line bug (`greet.sh` prints "Helo") and
three agent files: `fixer`, `checker` (contract `clean | blocking`) and
`reviewer`. The pipeline was the shipped `bugfix` with one change: the
`review` stage ran the agent `reviewer`, not the skill `/code-review`, to
keep the cost down. `explain` was switched off, as §34.4 says.

The first message was `conductor.md` as Tako::Conductor writes it now;
`--agents` held `stage-fix`, `stage-review` and `stage-qa`.

| Run | Stage calls (in stream order) | One message | Gate question |
|---|---|---|---|
| 1 | stage-fix, stage-review, stage-qa | review + qa | `approve: Approve the BUG-7 fix?` and the diff, QA's verdict, a note |
| 2 | stage-fix, stage-review, stage-qa | review + qa | `approve: Approve?` |
| 3 | stage-fix, stage-review, stage-qa, stage-qa | review + qa | `approve: Approve?` |
| 4 | stage-fix, stage-review, stage-qa, stage-qa | review + qa | `approve: Approve?` |

- **Gate, 4 of 4:** one AskUserQuestion from the main thread (no
  `agent_id`), header `Gate`, a question beginning `approve: `, options
  Approve and Reject (the model added descriptions). It arrived as
  `can_use_tool`, so in Tako it is a `tool` wait.
- **Stage names, 4 of 4:** `task_started.subagent_type` was `stage-fix`,
  `stage-review`, `stage-qa`, verbatim. No other agent was called.
- **Order is the model's, 4 of 4:** review and qa went out in one
  assistant message, although qa takes review's result. Runs 1 and 2 said
  so in their last reply. Runs 3 and 4 then called qa again with review's
  result. Run 4 had a new line in `<boundaries>` ("Run the phases one after
  another …"); it did not change this. §34.6 already marks every stage
  state "inferred"; this is why.
- Every run ended "press Done" and committed nothing.

## Does an inline agent take `effort`? (api.md §34.4)

Asked by the run-level `model` and `effort` of a conducted run.

- **The `--agents` format reads `effort`.** One inline agent with
  `"effort": "bogus"` made the process exit 1 before any stream line:
  `Error: Invalid --agents configuration: ebad.effort: Invalid input`. An
  integer (`7`) passed that check. The binary's schema text says the same:
  "Reasoning effort level for this agent. Either a named level or an
  integer".
- **An agent with `"effort": "low", "model": "haiku"` loaded and ran** (in
  `system/init` `agents`; one call, `task_started` as usual, $0.005).
- **Not seen:** the effort the subagent ran at. The stream does not report a
  subagent's effort, so "takes it" means "accepted and loaded", not
  "measured".
- **What Tako does:** each stage agent gets `effort` from its agent file
  when that is a known level, else the run's. Any other value is left out,
  because one bad value would refuse the whole `--agents` and so the
  conductor.

## Fixtures

Recorded, cut and scrubbed with `TakoFixtures::scrub` (no partial-text or
rate-limit lines, an init line cut to `agents`, `tools`, `model`, no
thinking signatures, no machine path, no user name):

- `t/fixtures/conductor/v26-nested.jsonl`: V26.
- `t/fixtures/conductor/v27-bugfix.jsonl`: V27 run 3.

t/50-conductor.rakutest reads both through E12's `live-message`.
