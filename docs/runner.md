# Tako runner (design draft 1)

Status: design for the runner. The decisions in section 9 are taken
([ADR-002](decisions/ADR-002-runner-decisions-r1-r7.md)). Exact fields the
API relies on are in [api.md](api.md) §5. Facts marked "verified" were observed in test runs
with Claude Code 2.1.327 on 2026-11-18 and 19, and 2.1.332 on 2026-11-25 (section 10).

The runner takes a checked pipeline and a run file and executes them. It is
the part that must not lose track: of which block is running, of what each
one returned, and of what to do when something goes wrong.

## 1. Principles

1. **The event log is the only truth.** Every state the runner or the UI
   shows is computed from it. Nothing else is stored that the log could not
   rebuild.
2. **Write first, then act.** The runner writes "block started" before it
   starts the process, and "block finished" only after the result is safely
   on disk. A crash between the two is then always visible as a started
   block without an end.
3. **When in doubt, pause and ask.** An unclear situation becomes a
   question to the human, never a guess. This is the same rule the agents
   follow.
4. **A session is never thrown away while it can be continued.** Continuing
   keeps the work an agent has already done; starting again repeats it and
   pays for it twice.

## 2. What a run stores

One folder per run, inside the project (the main tree), also for a run that
works in a worktree (§12). `/build-prompt`
creates it with a `run.tako` holding the `start`; starting the run copies
the pipeline, and every pipeline it `use`s, into that file
([ADR-007](decisions/ADR-007-one-folder-per-run.md)).

```
.tako/runs/2026-11-19-bugfix-tkt-1234/
  run.tako              the pipeline and the start block, frozen at start
  events.jsonl          the event log
  framework.md          the framework's prompt, frozen at start (api.md §12.3)
  attachments/          files the user attached to chat messages (1-login-error.png)
  plans/                plans from plan mode (§7)
  result.diff           the whole run, base → end, for a run in a worktree (§12)
  blocks/
    fix.1.stream.jsonl  everything Claude Code printed, first try of `fix`
    fix.1.output.md     the block's output
    fix.1.diff          the block's diff
    work.1.turn-2.diff  a chat's diff for one turn
    qa.1.stream.jsonl
    ...
```

- **`run.tako`** is a full copy. A later change to the template cannot
  affect this run.
- **`events.jsonl`** stays small: one line per thing that happened to a
  block, not one per message an agent wrote.
- **The stream files** hold the raw output. The chat panel reads them. They
  are large and are never needed to work out the state of the run.
  Subagent cards, and their child cards on the canvas, are folded from
  them too, through E12 ([api.md](api.md) §25); a subagent gets no event.
- **Blocks inside a `use`** have the id's slash written as `--` in file
  names: `blocks/fix--review.1.output.md`. The API serves these files
  (api.md E9, E10) under the block id (`fix%2Freview`).
- **Numbering.** `fix.1` is the first execution of the block `fix`. A
  second loop round, a restart or a run again from a stage
  ([api.md](api.md) §30) makes `fix.2`. A continued session keeps
  its number and appends to the same stream file.

## 3. The event log

One JSON object per line. Every event has these fields:

| Field | Content |
|---|---|
| `seq` | Counts up from 1 without gaps |
| `time` | When it was written, with time zone |
| `type` | One of the types below |
| `block` | The block's name; absent for events about the whole run |
| `exec` | Which execution of the block (the number from section 2) |

The types, with the extra fields each carries:

| Type | Written when | Extra fields |
|---|---|---|
| `run-started` | The human starts the run | pipeline, parameters, skipped blocks, conductor; `framework` ([api.md](api.md) §12.3); `budget` (§14); `stages`: per-block model and effort for this run ([api.md](api.md) §24.2); `ticket` ([api.md](api.md) §26.5); `rules`: the switches, the musts and the sandbox switch, the configured rules and the settings files' hashes ([api.md](api.md) §40.4, §41.2) |
| `block-started` | Just before the process is started | performer, session id, inputs handed over, loop round; `tree`: the git tree of the working tree before a stage (the diff's start, also after a crash); `model_requested`, `effort_requested` ([api.md](api.md) §24) |
| `block-continued` | A session is continued after a pause or a failure, or a chat turn begins (reason `answer`, `chat`) or goes on after a tool answer (reason `allow`, `always`, `deny`) | reason, the message sent; chat fields in [api.md](api.md) §10.1; a chat turn's `model_requested`, `effort_requested` (§24) |
| `block-finished` | The result is on disk; for a loop id, the human accepted at the loop limit (no other fields) | verdict, usage, cost, duration, files written; `model`: what Claude really ran ([api.md](api.md) §24) |
| `block-skipped` | An `optional` block is switched off, a `when` is false, or the human skips a failed block | reason: `switched off`, `when`, `human` |
| `block-failed` | An execution ended without a usable result | failure class (section 5), detail |
| `block-waiting` | The block needs the human | reason: `gate`, `question`, `failure`, `permission`, `loop-limit`, `turn` (a chat's turn ended; `model` as on `block-finished`), `tool` (a chat asks to use a tool; `subagent`, `subagent_type` when a subagent asks, [api.md](api.md) §25.4); `text` shown; `choices` allowed |
| `human-answered` | The human responds to a waiting block | `waiting` (the seq it answers), the choice, any text |
| `block-interrupted` | The human pressed Stop in a chat | |
| `loop-round` | A loop begins another round | round number, the verdict that caused it |
| `limit-wait` | The usage limit is reached | when it resets |
| `run-paused` | The human pauses the run, or a budget is reached (§14) | after a budget: `reason: "budget"`, budget, reached, next, resumes_at |
| `run-resumed` | The human resumes a paused run, or Tako after the 5-hour reset (§14) | `budget` when changed; `reason: "window reset"` when Tako resumed it |
| `run-stopped` | The human stops the run; a gate rejected outside a loop (R1); a failed rewind | `reason` when not the human: `gate rejected`, `rewind failed` (with `detail`) |
| `run-finished` | The last block is done | totals: duration, usage, cost (every execution, rerun ones included) |
| `run-rewound` | The human runs a finished or stopped run again from a stage (E54, [api.md](api.md) §30); written before the worktree is put back | `from` (the stage), `blocks` (the ids set back to `pending`, computed by the server), `tree` (the tree put back), `text` (the note; absent when none) |
| `worktree-created`, `worktree-committed`, `worktree-merged`, `worktree-discarded`, `worktree-removed`, `worktree-failed` | The run's worktree is made, its result committed, merged or discarded, removed; a merge or removal failed (§12) | [api.md](api.md) §11.3 |
| `run-ticket` | The user pins, changes or unpins a started run's ticket, Linear or Jira ([api.md](api.md) §26.6, §28) | `ticket`, or `null` to unpin. Changes no block or run state |
| `run-archived`, `run-restored` | The user puts a stopped, finished or ready run in History, or takes it back ([api.md](api.md) §17) | none. They change no block or run state: a `ready` run stays `ready` |
| `run-status` | The user sets or clears the run's own status (E71, [api.md](api.md) §42.2); written like `run-renamed`, after `run-stopped` too | `status` (an id, or `null`), `label` and `end` as they were when set, `note`. Changes no block or run state, not activity (`updated`), not a start; a status other than the last keeps the run out of History ([api.md](api.md) §42.3) |
| `recovered` | The runner restarts and takes a run up again | `found`: per running or waiting block its `block`, `state`, `exec`, and for a running stage `process` (`alive` or `gone`); `action`: what it does, as text for the human |

Loops and parallels have no name; their events use the ids `loop:N` and
`parallel:N` from the stage graph ([api.md](api.md) §4). Blocks switched off
by `skip` get their `block-skipped` right after `run-started`.

An example, shortened:

```json
{"seq":1,"time":"2026-11-19T10:02:11+01:00","type":"run-started","pipeline":"bugfix","conductor":"tako"}
{"seq":2,"time":"2026-11-19T10:02:11+01:00","type":"block-started","block":"fix","exec":1,"performer":"backend-engineer","session":"6f1c...","round":1}
{"seq":3,"time":"2026-11-19T10:06:23+01:00","type":"block-finished","block":"fix","exec":1,"cost":0.84,"duration":252}
{"seq":4,"time":"2026-11-19T10:06:23+01:00","type":"block-started","block":"review","exec":1,"performer":"/code-review","session":"a290...","round":1}
{"seq":5,"time":"2026-11-19T10:08:02+01:00","type":"block-finished","block":"review","exec":1,"verdict":"blocking","cost":0.31,"duration":99}
```

## 4. States

### A block

| State | Meaning | Entered by |
|---|---|---|
| `pending` | Not reached yet | start of the run |
| `running` | Its process is working | `block-started`, `block-continued` |
| `waiting` | Needs the human | `block-waiting` |
| `done` | Has a result | `block-finished` |
| `skipped` | Will not run | `block-skipped` |

There is no `failed` state. A failure is either retried, which returns the
block to `running`, or handed to the human, which makes it `waiting` with
the reason `failure`.

Allowed changes:

| From | To | Cause |
|---|---|---|
| `pending` | `running` | its turn has come |
| `pending` | `skipped` | switched off, or its `when` is false |
| `running` | `done` | a usable result |
| `running` | `running` | an automatic retry |
| `running` | `waiting` | a gate, a question, a refused permission, a failure that is out of retries, the end of a chat turn, a chat's tool request |
| `waiting` | `running` | the human answers and the session continues |
| `waiting` | `done` | the human approves a gate, accepts a result, or presses Done in a chat |
| `waiting` | `skipped` | the human chooses to skip a failed block |
| `done` | `pending` | a loop begins another round |
| `done` | `running` | the human continues the stage as a chat (api.md E16) |
| `done`, `skipped`, `running`, `waiting`, `pending` | `pending` | the block is named in `run-rewound` (api.md §30); a block switched off at the start is never named |

### A run

| State | Meaning |
|---|---|
| `ready` | The run file exists; not started |
| `running` | At least one block is `running` |
| `waiting` | No block is `running` and at least one is `waiting` |
| `paused` | The human paused it, or its budget was reached before a stage (§14); running blocks finish, their automatic retries included, no new one starts. Ends with `run-resumed` |
| `finished` | All blocks are `done` or `skipped`. Continuing a stage as a chat (api.md E16) opens it again; Done writes a new `run-finished`. Running it again from a stage (E54) opens it too |
| `stopped` | The human stopped it. Final until E54: `run-stopped` is written, then the Claude processes of running stages are ended (POSIX), and no block event is written after it; an ended process is not continued. Worktree events (§12) may follow, as after `run-finished`. E54 opens it again with `run-rewound` ([api.md](api.md) §30, ADR-030); it holds `runner.lock`, so no event of an ended process lands after that |

**Has the run ended** is one rule, the same in every place that asks: the
last of `run-finished`, `run-stopped` and `run-rewound` decides, and a
`block-continued` after `run-finished` opens the run again (E16).

## 5. Failures

What "an execution ended without a usable result" means, and what the
runner does. The signals come from Claude Code's output stream.

| Class | Signal | What the runner does |
|---|---|---|
| Turn limit | The result line says `error_max_turns` (verified) | Continue the same session once with "continue". If it happens again, ask the human |
| Missing verdict | The block needs a verdict and the result line's `structured_output` is null or has no `verdict` (even with subtype `success`), or a value not among the declared ones | Continue the same session once, asking only for the verdict. Then ask the human |
| Usage limit | A `rate_limit_event` whose `rate_limit_info.status` does not start with `allowed`: `allowed_warning` (seen 2026-11-28, a window past `surpassedThreshold`) is not a limit (the field is verified; the value at the limit is not, V3) | Not a failure. Write `limit-wait`, wait until the reset time, continue the session. After three `limit-wait`s in a row for one execution, or a reset time already past, ask the human instead (no `block-failed`); never wait with zero time |
| Service trouble | The result line reports an error from the API (overloaded, network) | Wait and continue the session, up to three times with growing pauses. Then ask the human |
| Process died | The process ends without a result line | Continue the session by its id, once. If `--resume` says "No conversation found", start fresh with `--session-id` and the same id. Then ask the human. In a chat: never by itself (§7) |
| No progress | No line in the stream for longer than the time limit | End the process, then as "process died" |
| Cannot start | The agent or skill does not exist, Claude Code does not know the model (`unrecognized_model`, [api.md](api.md) §24.4), the repository is missing, the run's worktree cannot be made or set up (§12), Claude Code is not installed | Ask the human at once. Retrying cannot help |
| Refused permission | The stream reports a refused tool call (verified) | Let the block finish. If it finishes with refusals on record, it becomes `waiting` with the reason `permission` |

"Ask the human" always means the same three choices: try again (continue
the session), start the block afresh (a new session, a new execution
number), or skip the block. Stopping the run is always available as well.

Two facts that make this workable:

- **The session id is chosen by Tako.** Claude Code accepts
  `--session-id <uuid>`, so the id is written into `block-started` before
  the process exists. Whatever happens to the process, the session can be
  found again.
- **`--session-id` only for a new session, `--resume` only for an existing
  one** (verified, V2). `--session-id` on an existing id exits 1 with plain
  text and no result line, which would look like "process died".
  `--resume` on an id with no conversation exits 1 with "No conversation
  found".
- **Continuing works across separate calls** (verified): the same session
  was continued twice with `--resume` and kept its context and the active
  skill.

## 6. After a crash of Tako itself

On start, the runner reads the event log of every run that is not
`finished` or `stopped`, and of every run whose worktree has an open step
(§12, "Recovery"). For each block:

| Last event for the block | What it means | What the runner does |
|---|---|---|
| `block-finished`, `block-skipped` | Complete | Nothing |
| `block-waiting` | Was waiting for the human | Still waiting; show it again |
| `block-started` or `block-continued` with nothing after | Was working when Tako stopped | Look for its process by the session id. Write `recovered`, then end the process if it is still alive (POSIX only; on Windows it is left running). Then treat as "process died": continue the session |
| none | Not reached | Nothing |

A `run-rewound` with no `block-started` and no `run-stopped` after it: the
worktree is put back again ([api.md](api.md) §30.3, steps 1 to 4), then
the run goes on.

It writes one `recovered` event saying what it found before it ends any
process, and carries on. Because of principle 2 there is no fourth case.

**A chat** is never continued by itself. A chat that was working, or
waiting on a tool request, gets `block-waiting` (`turn`) right after
`recovered`, its `text` saying what was lost ("Tako restarted while Claude
asked to run `npm test`. That request was not run."; for an
`AskUserQuestion`: "Tako restarted while Claude asked you: Which set?
(Full / Minimal). Answer in your next message."). An open tool request
counts as denied. The user's next message resumes the session (`--resume`).
A chat on a turn wait needs nothing: it is still the user's turn.

Where processes cannot be listed (Windows, or `ps` fails), a running
stage's `process` is `unknown`. Continuing could put two processes on one
session, so right after `recovered` the runner writes `block-failed`
(`process-died`) and asks the human (`waiting`, reason `failure`), naming
the session that may still run.

**One runner per run.** A runner holds an exclusive, non-blocking lock on
`<run>/runner.lock` from its first writing command until it ends. A second
runner, in this process or another, is refused with a plain message. The
lock is a separate file so that readers of `events.jsonl` are never
blocked (Windows file locks are mandatory). The operating system releases
it when the runner dies, so recovery can always take it.

One limit to state plainly: an agent that was in the middle of editing
files when its process died leaves those edits in the working tree. The
continued session is told that it was interrupted and should check the
state of its own work before going on.

## 7. How each block behaves

| Block | Behaviour |
|---|---|
| Stage | One Claude Code process, cwd = the run's tree (§12): `claude -p MESSAGE --output-format stream-json --verbose --session-id ID --json-schema … --permission-mode acceptEdits --permission-prompts none [--max-turns N] --agents '{…}' --agent NAME`, with the task, the inputs and how to end as the message. `--json-schema` on every stage: `verdict` (only if the contract declares verdicts) and `question` (below). The agent is passed inline ([ADR-005](decisions/ADR-005-agents-passed-inline-for-verdicts.md)). Every call also gets `--setting-sources project,local` ([ADR-006](decisions/ADR-006-agents-run-without-user-settings.md)), the framework flags (below the table), `--mcp-config` with the user's MCP servers when they have any ([ADR-011](decisions/ADR-011-chat-stage.md)) and `--model`: the agent file's `model:`, else the `model` key of `~/.claude/settings.json` (only that key is read), else Tako's default `sonnet` (a Runner setting). Model and effort ([api.md](api.md) §24, ADR-024): the run's `stages` choice overrides the agent file; `--effort` when one is chosen, else none; the main agent's inline JSON without `model`. For a skill, the message starts with the skill's name; with `--agent` set, the skill runs as that agent, with its prompt and tool limits (V5) |
| Interactive stage (a chat) | One process for the whole chat, input kept open ([ADR-011](decisions/ADR-011-chat-stage.md)): `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --session-id ID --permission-mode MODE --permission-prompt-tool stdio`, plus `--setting-sources`, the framework flags, `--model` and the agent as for a stage, R2's `--disallowedTools` where it applies. No `--json-schema`, `--permission-prompts` or `--max-turns`. Each message is one `user` line on stdin; each `result` line ends a turn: the turn's diff file, then `block-waiting` (`turn`). A `can_use_tool` request becomes `block-waiting` (`tool`), unless an `always` answer of this chat covers it; the answer is a `control_response`. Tako starts a chat with `--permission-mode manual`; the CLI reports this mode back as `default` (V9), and Tako reads both as `manual`. A mode change is sent as `control_request` `set_permission_mode` before the message (V10). Plans stay in the run folder of the tree the chat works in: `--settings '{"plansDirectory":"<working tree>/.tako/runs/<id>/plans"}'`. The path must sit inside the cwd (V13); in a worktree they are copied to the main tree's run folder before the worktree is removed (else Claude Code writes them to `~/.claude/plans/`; V11). Done closes stdin, writes the output (the last turn's reply) and the diff, then `block-finished`. A turn that fails in any class is not retried: `block-failed`, then `block-waiting` (`turn`) with the detail. `--resume` with the same flags only when the process is gone (crash, restart, idle close). Idle close: after 30 minutes on a `turn` wait the process is ended, with no event; never on a `tool` wait. A chat holds the working tree only while a turn works (api.md §10.1). No-progress (R5) counts only while no wait is open |
| `run` | The shell command, with a time limit. Exit code 0 gives the verdict `ok`, anything else `failed`. A `failed` verdict is a result, not a failure of the block: a later `when` can react to it |
| Gate | Becomes `waiting` at once. Approve gives the verdict `approved`, reject gives `rejected` |
| Loop | Runs its blocks in order, then tests the condition. If it does not hold and rounds are left, writes `loop-round` and sets its blocks back to `pending`. At the limit it becomes `waiting` with the reason `loop-limit`: one more round, accept as it is, or stop |
| Parallel | Starts all its blocks together and is `done` when all are `done` or `skipped`. A block that is `waiting` does not stop the others. Its stages get `--disallowedTools Edit,Write,NotebookEdit` (R2) |
| `use` | Runs the named pipeline's blocks as if they were written in place; their names get the block's name in front (`fix/review`) |

**Framework flags** ([ADR-013](decisions/ADR-013-frameworks.md), api.md §12). Every Claude Code
process of a run, stage or chat, fresh or `--resume`, gets them from the
`framework` of its `run-started`; without one, from `legacy`.

| Field | Value | Flag |
|---|---|---|
| `prompt_file` | set | `--append-system-prompt-file <project>/.tako/runs/<id>/framework.md`, absolute, the frozen copy (V16, V17) |
| `user_claude_md` | `false` | `"claudeMdExcludes": ["<HOME>/.claude/CLAUDE.md"]` in `--settings`, plus its resolved real path when that differs (a symlinked `~/.claude` or HOME) |
| `auto_memory` | `false` | `"autoMemoryEnabled": false` in `--settings` |
| `user_skills` | `true` | `--plugin-dir ~/.tako/plugins/tako-user` (route A, V6); left out when `false` |

- **One `--settings` JSON** per process, merged from: `plansDirectory`
  (chats), the V14 read rule (`permissions.allow`), and the two keys above.
  A stage passes `--settings` only when that object is not empty, as today
  (`Claude.rakumod:206`, `:433`).
- **`legacy`** adds no prompt, no exclude, no memory key, and the plugin:
  exactly the flags before frameworks.
- **Resume** needs no extra flag. Tako passes the same flags and never
  `--system-prompt-snapshot off`, so a session keeps the prompt it began with.
- **`framework.md` missing** when a process starts: the block fails with
  `cannot-start` ("framework.md is missing from the run folder") and waits.
  Tako checks this before launching, because the CLI itself exits 1 with
  "Append system prompt file not found" before any stream line, which
  would read as "process died". The file must exist at **every** launch,
  `--resume` included (measured, V16), so Tako never deletes it: it lives
  in the run folder for the life of the run.

**A question from an agent.** Any stage may end with a question instead of
a result: it fills `question` in its structured output. The schema
describes the field ("never put a report here"); without that description
a model put its report into it. The block becomes `waiting` with the reason
`question`; the answer continues the session.

**What a loop round hands over.** In a new round each block starts a fresh
session and receives its inputs again, now including the results marked
with `?` that exist since the last round. Reviewers therefore never carry
over what they concluded before. (Verified as a real risk: a continued
session reported a file as missing because it had looked before the file
existed.)

**The diff.** Before a stage starts, the runner records the state of the
working tree; after it finishes, it records it again, and the diff is the
difference between the two. This works without commits and also captures
new files. The commands (verified, V4):

1. Copy the real index to a temp file `$T`.
2. `GIT_INDEX_FILE=$T git add -A && GIT_INDEX_FILE=$T git write-tree`, before and after.
3. `git diff -M <before> <after>`.

68 ms on 20k files; the real index is never touched.

**Usage and cost.** Each call's result line carries the tokens for that
call. The cost and the per-model totals in it are running totals for the
whole session (verified: $0.47, $1.19, $1.25 over three calls of one
session while the per-call tokens stayed small). The cost of one call is
the difference from the previous total.

## 8. Starting agents from Raku

Pointers, not code:

- `Proc::Async` starts the process; `.stdout.lines` gives one line per
  message, each a JSON object.
- Write each line to the stream file as it arrives, then look at its `type`
  to see whether it matters to the runner: `system` with `init`, `result`,
  `rate_limit_event`, `system` with `permission_denied`. Everything else
  only goes to the stream file.
- A `react` block with one `whenever` for the lines, one for the process
  ending and one for a timer covers "no progress".
- An unattended stage: close the process's input right after starting it,
  so it cannot wait for input that never comes. This needs
  `Proc::Async.new(:w, …)`; without `:w` there is no input to close.
- A chat: keep the input open and write one JSON line per message, tool
  answer or interrupt. Close it at Done; the process then exits.
- Unattended stages get `--permission-prompts none`. Chats get
  `--permission-prompt-tool stdio` instead.
- `--max-turns N` works, though `claude --help` does not list it.
- On Windows, a `claude` that does not start is tried once more as
  `claude.cmd` (npm install). Not yet run on Windows.
- Tako's user plugin is made when missing:
  `.claude-plugin/plugin.json` = `{"name":"tako-user","version":"0.0.1"}`
  and `skills`, one link to `~/.claude/skills` (a symlink; on Windows a
  directory junction if that fails). If neither works, stages run without
  the user's skills and the reason is in `skills-not-linked.txt` there.

## 9. Decisions (decided 2026-11-25)

All seven recommendations are taken, as recorded in
[ADR-002](decisions/ADR-002-runner-decisions-r1-r7.md).

| # | Question | Recommendation |
|---|---|---|
| R1 | A gate is rejected. What happens to the run? | It stops, unless the gate sits in a loop whose condition tests that gate; then the loop begins another round. "Spec rejected, analyst tries again" is then a loop around the stage and its gate, with no new block. The runner records the stop as `run-stopped` with `reason: "gate rejected"` (2026-11-25) |
| R2 | May blocks inside `parallel` change files? | No. Two agents editing one working tree at once cannot be told apart in the diff and can overwrite each other. Tako starts them with the editing tools switched off. Your `analysis` and review shapes only read anyway |
| R3 | A block finishes but had permissions refused | It becomes `waiting`: allow those commands and continue the session, or accept the result as it is |
| R4 | Which permissions does an unattended stage start with? | The tools named in the agent's own file, with file edits accepted without asking, plus a list of allowed shell commands per repository in `.tako/` |
| R5 | Time limits | No line for 10 minutes counts as no progress. No limit on a block's total time. One setting for all blocks |
| R6 | Where runs are stored | In `.tako/runs/` inside the repository, ignored by git. As built (2026-11-25): `.tako/.gitignore` holds `runs/` only, so `.tako/agents.tako` and the repository's templates stay committable; an old `*` is replaced, other content is kept |
| R7 | Should the human be able to pause a single block? | Not in version 1. Pausing applies to the run |

## 10. Assumptions checked (2026-11-25, Claude Code 2.1.332)

| # | Assumption | Result |
|---|---|---|
| V1 | `--json-schema` with `--agent` returns the verdict | Verified, only with `StructuredOutput` in the agent's tools; Tako passes the agent inline (ADR-005) |
| V2 | `--session-id` with a new id, then `--resume` with the same id | Verified. `--resume` on an id with no conversation: exit 1, "No conversation found"; start fresh with `--session-id` and the same id. `--session-id` on an existing id: exit 1, plain text, no result line |
| V3 | What the stream looks like when the usage limit is reached | Not verified. The field is `rate_limit_event.rate_limit_info.status`, normally `allowed`; `allowed_warning` (seen 2026-11-28, [usage probe](decisions/notes/usage-probe.md)) is not a limit either, so the code tests `starts-with('allowed')`. Until seen at the limit, an unknown ending is "process died". Every event also carries `unifiedWindows` (both windows' `utilization` and `resetsAt`): Tako keeps the newest in `~/.tako/usage.json` (api.md §20) |
| V4 | The git commands for the diff | Verified: temp copy of the index, `git add -A` and `git write-tree` before and after, `git diff -M`. 68 ms on 20k files, real index untouched (section 7) |
| V5 | A skill runs with `--agent` set | Verified: the agent's prompt and tool limits apply |
| V6 | User-level skills still load with `--setting-sources project,local` (the condition of ADR-006) | Not by the flag alone: `/walkthrough` from `~/.claude/skills/` was missing. **Met with route A**: `--plugin-dir` to Tako's plugin whose `skills` links to `~/.claude/skills`. Smoke run through `tako run` (2026-11-25, 2.1.332, agent with a `tools:` line, `--max-turns 2`): init line lists `tako-user:walkthrough` in `skills` and `slash_commands`, 0 extra directories, model from the agent file; the reply says "How to talk to me" is not in its context; verdict returned; $0.0014 (haiku). The agent sees the skill only if its `tools:` include `Skill` |
| V7 | One process carries a multi-turn chat over stdin (2026-11-26) | Verified: `--input-format stream-json`, one `result` per turn, same session; still usable after 15 minutes idle, cache warm. With `--json-schema` every turn is forced to a verdict, so chats get none. [Probe](decisions/notes/chat-transport-probe.md) |
| V8 | Images and PDFs in a message | Verified: `image` and `document` blocks (base64); a path works too (Read) |
| V9 | Permission prompts over stdio | Verified: `--permission-prompt-tool stdio` (not in `--help`) sends `control_request` `can_use_tool`; `control_response` `allow` or `deny` with a message answers it. The mode Tako starts as `manual` is reported as `default` (measured) |
| V10 | Mode change, plan, interrupt, resume | Verified: `set_permission_mode` mid-chat; a plan arrives as `can_use_tool` `ExitPlanMode` (allow: mode `default`, Claude implements; deny: stays in plan); `interrupt` ends the turn with `error_during_execution`, the process lives on; `--resume` continues a session this transport wrote, images included |
| V11 | Plan mode side effects | Verified: plans go to `~/.claude/plans/` unless `plansDirectory` is set inside the project; planning ran on Sonnet although `--model haiku` (higher cost) |
| V12 | Typed commands and MCP in a chat | Verified: custom commands, skills, `/cost`, `/model`, `/mcp`, `/compact` run as plain messages. Project `.mcp.json` servers load under `--setting-sources project,local`; user-scope servers do not by themselves, so Tako passes them with `--mcp-config` (decided 2026-11-26, ADR-011), which loads them |
| V13 | `plansDirectory` may be an absolute path outside the cwd (a worktree's plans land in the main tree's run folder) | **Refuted** (2026-11-26, offline, $0). A path outside the cwd is dropped: the debug log says `plansDirectory must be within project root`, and the plan goes to `~/.claude/plans/` with no other sign. A symlink inside the cwd that points out is resolved and dropped the same way. A path inside the cwd works, relative or absolute. Fallback: `plansDirectory` = `<repo>/.tako/runs/<id>/plans`, the run's own tree (ignored there by the base's `.tako/.gitignore` `runs/`); in the main tree that is today's path. Tako copies the plans to the project's run folder before the worktree is removed; the plan text is in the `tool` wait's event anyway. [Probe](decisions/notes/worktree-probe.md) |
| V14 | An unattended stage in a worktree reads an attachment by absolute path outside its cwd, under `--permission-prompts none` | **Refuted** (2026-11-26, offline, plus one real haiku call, $0.004). The Read is denied: "Path is outside allowed working directories", one `permission_denials` entry. The same read from the main tree works. `--add-dir <attachments dir>` fixes it, but under `acceptEdits` it also lets the stage write there (a Write was allowed). A read-only rule fixes it without that: `--settings '{"permissions":{"allow":["Read(/<absolute attachments dir>/**)"]}}'` (the absolute path makes it `Read(//…)`); the Write stays denied. It applies under `--setting-sources project,local`. Tako adds that rule, in the same `--settings` JSON as `plansDirectory`. In a chat, unverified: the same read would become a `tool` wait. [Probe](decisions/notes/worktree-probe.md) |
| V15 | Snapshot commit as base, merge of base → end into a dirty tree (2026-11-26, git 2.54) | Verified: `git merge-tree --write-tree --merge-base=<base> HEAD <end>` brings only the run's change; `git merge --ff-only` to the new commit keeps unrelated staged, unstaged and untracked work, and refuses, naming them, when a run file is modified, staged, or untracked in the tree. [Probe](decisions/notes/worktree-probe.md) |
| V16 | `--append-system-prompt-file` reads an absolute path outside the cwd (a worktree stage or chat reading `<project>/.tako/runs/<id>/framework.md`) | **Verified** (2026-11-26, offline, $0). With cwd = a git worktree, a file in the main tree's `.tako/runs/<id>/` and one in an unrelated folder are both read; the text sits at the end of the request's system prompt. Same in Tako's stage form (`--session-id`, `--json-schema`, `--permission-prompts none`, `--settings`) and in a chat process (stream-json in, both turns). After `--resume` the recorded prompt is replayed: a changed file is not re-read. But the file must exist at every launch, `--resume` included: a missing one is exit 1, `Error: Append system prompt file not found: <path>`, before any stream line. No fallback needed; keep the frozen copy while the session can resume. [Probe](decisions/notes/framework-probe.md) |
| V17 | The appended prompt reaches the model when `--agents … --agent NAME` is set (a stage or chat with a named agent) | **Verified** (2026-11-26, offline, $0). With `--agents '{inline}' --agent NAME`, the agent's `prompt` replaces Claude Code's default prompt and the appended text follows it, in the same system block; in a stage, in both chat turns and after `--resume`. `--settings '{"claudeMdExcludes":[…],"autoMemoryEnabled":false}'` with `--agent` still drops the excluded CLAUDE.md and `MEMORY.md`; the repo's own CLAUDE.md stays. No fallback needed. [Probe](decisions/notes/framework-probe.md) |
| V18 | A chat's turn ends at its `result` line, also when Claude starts subagents (`Agent`) | **Refuted by default, met with an env var** (2026-11-26, offline, $0). In 2.1.332 subagents run in the background by default: the turn's `result` comes first, then the subagents' `can_use_tool` lines, then `result` lines no message started. Tako ends a turn at the first `result` (`Runner.rakumod:1339`), so those approvals sit unread, and the 30-minute idle close (`:1478`) can kill running subagents. With `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` in the process's environment they run inside the turn, still in parallel, with one `result`. The settings key `disableBackgroundAgentLaunch` has no effect. **Every chat process gets the variable** (api.md §10.1). A subagent's `can_use_tool` reaches stdio with `agent_id`. [Probe](decisions/notes/framework-ready-probe.md) |
| V19 | `AskUserQuestion` in a chat | **Arrives as `can_use_tool`** with `requires_user_interaction: true`, in every mode and under an allow rule (2026-11-26, offline, $0). A plain allow gives Claude "The user did not answer the questions." Allow with `updatedInput` = the input plus `answers: {"<question>": "<label>"}` works. Deny works as for any tool. Answer format measured (round 2): `multiSelect` labels joined by `, `, or an array when a label contains `, `; "Other" is the typed text; a question left out is allowed (api.md 10.7). [Probe](decisions/notes/framework-ready-probe.md) |
| V20 | Writes into `.claude/` and `~/.claude/agents` under `--setting-sources project,local` | (2026-11-26, offline, $0.) Every write into the repository's `.claude/` (Write, Edit, Bash redirect) asks, also under `acceptEdits` and with allow rules in `--settings`: a Claude Code safety check (`decision_reason_type: "safetyCheck"`). `CLAUDE.md` and `docs/` do not. `~/.claude/agents` is **not** loaded as `Agent` subagent types in a chat; stages still get a home agent, because Tako inlines its file. [Probe](decisions/notes/framework-ready-probe.md) |
| V23 | A `-p` stage stream (no `--input-format stream-json`) carries `task_*` lines and subagent lines tagged `agent_id` ([api.md](api.md) §25.5) | **Verified** 2026-11-29 (probe follow-up): the same `task_started`, `task_progress`, `task_updated`, `task_notification` lines and the same `parent_tool_use_id` + `agent_id` lines as a chat, fresh and on `--resume` |
| V24 | The `type` of a line `--forward-subagent-text` adds, and that the flag works on `--resume` and under `-p` without stream input ([api.md](api.md) §25.6) | **Verified** 2026-11-29: plain `type: "assistant"` lines whose text belongs to the subagent, tagged `parent_tool_use_id`, `agent_id`, `subagent_type`, `task_description`. Works on `-p`, on `--resume` and in chats |
| V25 | Linear's `issue(id: "ABC-123") { identifier title url state { name } }` and `viewer { name }` answer with a personal key ([api.md](api.md) §26.3) | **Field names verified** 2026-11-29 from Linear's public schema: `issue(id:)` takes a UUID or identifier; `identifier`, `title`, `url`, `state { name type }` exist; `identifier` changes when the issue moves team. **A real call with a personal key is still unverified** |
| V26 | A nested call (a subagent that calls an agent) reaches the top stream under `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, naming its parent ([api.md](api.md) §34.3) | **Verified** 2026-11-30 (real call, haiku, $0.012): the depth-2 `task_started` is in the top stream with `spawn_depth: 2` and `parent_task_id` = the outer call's `task_id`; the inner call's own lines carry `parent_tool_use_id` = the inner `Agent` call and `agent_id` = the inner task; the outer's `Agent` line carries the outer's. [Probe](notes/conductor-probe.md) |
| V27 | A conducted `bugfix` asks the gate as the `G: ` AskUserQuestion with Approve and Reject, and `subagent_type` carries the inline `stage-<id>` names verbatim ([api.md](api.md) §34.5) | **Verified** 2026-11-30 (4 real runs, haiku, $0.032): gate as `approve: …`, header `Gate`, options Approve and Reject, asked by the main thread, 4 of 4; every stage call is `stage-fix`, `stage-review`, `stage-qa`, verbatim, 4 of 4. **Order is the model's:** review and qa went out in one message 4 of 4 (run 4 with "one after another" in `<boundaries>`); 2 of 4 called qa again after. [Probe](notes/conductor-probe.md) |
| V28 | What a chat under `--setting-sources project,local` lists as `slash_commands` ([api.md](api.md) §39.3, §39.7) | **Verified** 2026-12-02 (2.1.332, haiku, $0: the init line comes before the login check; scratch HOME with fake files). A project command in a subfolder, `.claude/commands/sub/deep.md`, is listed as `sub:deep`; `.claude/commands/top.md` as `top`. A project skill is listed; one with `user-invocable: false` is in neither `slash_commands` nor `skills`. `~/.claude/commands/homex.md` is **not** listed: user commands do not load. A user skill loads as `tako-user:myskill` through Tako's plugin (V6) |
| V29 | Tako's two hooks (`resources/hooks/tako-hook`) in its `--settings` next to a project's own PreToolUse hook; the guard against a project `allow Bash(git:*)`; `InstructionsLoaded` from a worktree; on `--resume` ([api.md](api.md) §40.9) | **Verified** 2026-12-02 (2.1.332, fake API, $0; scratch HOME, scratch repo with a worktree). **Both PreToolUse hooks run**: the project's `.claude/settings.json` Bash hook ran once per call next to Tako's, for `echo hi` (ran) and `git commit` (refused). **The guard beats `allow Bash(git:*)`**, also with `disableAllHooks: true` in `settings.local.json` (Tako's `false` wins, the project hook ran too): a stage gets "Permission for this tool use was denied…" and nothing is committed (control without Tako's hooks: committed); a chat gets `can_use_tool` with the whole `git -C <repo> commit -am c1`, deny stops it. **`InstructionsLoaded` from a worktree** (cwd the worktree) appends to the main tree's `.tako/runs/<id>/instructions.jsonl`: `file_path` is the worktree's `CLAUDE.md`, `memory_type: "Project"`, `load_reason: "session_start"`. **On `--resume` it fires again**, same session, same file, `session_start`: the file holds one line per launch, E66 keeps one row per file |
| V30 | A real stage still works with Claude Code's sandbox in Tako's `--settings` (`"enabled": true, "allowUnsandboxedCommands": false`) and an `Edit(prod/**)` deny ([ADR-040](decisions/ADR-040-make-it-a-must.md), [api.md](api.md) §41) | **Verified on macOS** 2026-12-03 (2.1.332, fake API, $0; scratch HOME, cwd a worktree at `~/.tako/worktrees/p/r` whose `.git` points into the main repo; 33 cases, one tool call per process, stage flags `-p --permission-mode acceptEdits --permission-prompts none --setting-sources project,local`; verdict on disk or in the printed output). Control without sandbox: all work, except two shell redirects into the main `.git` (they need approval with or without the sandbox). **With the bare sandbox these work**: the Edit and Write tools, shell edits, `git add`, `git diff`, `git status`, even `git commit` in the worktree (Claude Code lets the worktree's own git files be written; the main `.git/config` stays `Operation not permitted`), a commit in a scratch repo inside the tree or in `$TMPDIR`, `npm test`, `raku -Ilib` with `lib/.precomp`, reading `~`. **These fail**: (1) `npm install`: "403 user denied - GET https://registry.npmjs.org/…" (any host: "deny network-outbound example.com:443"); (2) with the host allowed, `npm install` still fails writing `~/.npm` (npm's "chown -R … ~/.npm" error; `npm test` ignores its failed log write); (3) `raku -I. -e 'use Test'` when `~/.raku` does not exist: "Failed to create directory '~/.raku/short'" (works when it exists, as on a used machine); (4) `git init` inside the tree: the sandbox write-protects every `.git/hooks` and `.git/config` ("cannot copy … hooks/…sample", or `--template=`: "could not lock config file"); in `$TMPDIR` it works; (5) a commit in a scratch repo outside the tree and `$TMPDIR`. **Fix by allow lists**: `"filesystem": {"allowWrite": ["~/.npm", "~/.raku"]}` and `"network": {"allowedDomains": ["registry.npmjs.org"]}` made 1 to 3 work (`~` is expanded); an `allow WebFetch(domain:registry.npmjs.org)` rule opens the host the same way. 4 and 5 need no fix: use `$TMPDIR`. **`excludedCommands` is the worse fix**: an entry applies only when every command of the call matches (`npm install … \| tail` stayed sandboxed, plain `npm install` ran), and an excluded command escapes the must: `npm run w` wrote into `prod/`. **The `Edit(prod/**)` deny still holds with the allow lists**: `python3 -c "open('prod/x','w')"`, `node` via `npm run` and a `git -c alias.w='!python3 …'` all "Operation not permitted". **Shell commands still need an allow rule**: `autoAllowBashIfSandboxed` defaults to false, so a stage with no project allow rule (Tako's default) is refused `npm test`, as without the sandbox. With `"autoAllowBashIfSandboxed": true` (honoured only from `--settings` or user settings) every case above ran with no allow rule; Tako's commit guard (`tako-hook commit-guard`) still refused both commits, without it the worktree commit went through. A stage needs: `"sandbox": {"enabled": true, "allowUnsandboxedCommands": false, "filesystem": {"allowWrite": ["~/.npm", "~/.raku"]}, "network": {"allowedDomains": ["registry.npmjs.org"]}}`, one host per registry or API the project fetches. *Inferred*: other caches (`~/.cache`, `~/.gradle`, `~/.m2`, `~/.cargo`, pip) fail the same way and need their own `allowWrite`. **Not measured**: Linux, Windows, ssh remotes (`git push`), the real `~` (here scratch; tools under the real home folder were readable and ran) |
| V31 | Tako's `sandbox` lists in `--settings` next to a project's own `sandbox` key; `deniedDomains` next to `allowedDomains` ([api.md](api.md) §41.10) | **Verified on macOS** 2026-12-03 (2.1.332, fake API, $0; scratch HOME and repo, stage flags as V30, project allow `Bash` in `settings.local.json`; 16 setups x up to 11 cases; writes by `python3`, verdict on disk; network by `curl`). **(a) Tako's block wins; a project can only add denies.** With Tako's `allowUnsandboxedCommands: false`, a project `sandbox` in `settings.local.json` or `settings.json` that sets `allowWrite: ["~/projw"]`, `allowedDomains: ["example.com"]`, `excludedCommands: ["npm:*", "python3:*"]`, `allowUnsandboxedCommands: true`, `enabled: false` or `filesystem.disabled: true` changed nothing: `~/projw` and `example.com` stayed closed, `npm run w` and a `dangerouslyDisableSandbox` call could not write into `prod/`, the sandbox stayed on. Its `denyWrite: ["dev/**"]` **was added** (resolved from the project root). Control without Tako's `allowUnsandboxedCommands: false`: the project's `allowWrite`, `allowedDomains` and `excludedCommands` applied (an excluded `npm run w` wrote into `prod/`). This is 2.1.332's schema text: with `allowUnsandboxedCommands: false` in `--settings`, project values of the allow lists and `excludedCommands` are ignored; deny lists merge from all sources. **(b) `deniedDomains` beats `allowedDomains`**: a host in both is refused ("host is on the deny list"), also the built-in `registry.npmjs.org`; `*.npmjs.org` in `deniedDomains` refuses `registry.npmjs.org` and leaves an allowed `example.com` open; a project's `deniedDomains` adds to Tako's. **New: a relative `sandbox.filesystem.denyWrite` from `--settings` does nothing.** `prod/**`, `./prod/**` and `prod` alone let `python3` write into `prod/`; an absolute `<tree>/prod/**` or `<tree>/prod` blocks it. The `Edit(prod/**)` deny in the same `--settings` does reach the sandbox (relative to the cwd) and blocks `python3`, `npm run` and `dangerouslyDisableSandbox` writes, so §41.1's path musts hold through their `permissions` rule; the `denyWrite`/`denyRead` entry Tako adds is redundant. **Verified for reads too** (same rig, `Read(secrets/**)` deny only, no `denyRead`): with the sandbox on, `python3 -c "print(open('secrets/x').read())"` and `sh ./r.sh` (a script that cats the file) get "Operation not permitted", `cat secrets/x` is refused by the rule; `cat a.txt` still works. Controls: without the sandbox the same deny refuses `cat` but lets `python3` and `sh ./r.sh` read the file; the sandbox without the deny lets all three read. So a `no-read` must with the sandbox on needs no `denyRead` and no limit (rig `v31c.py`). Side facts: `--json-schema` with `--tools ''` still offers `StructuredOutput` (E68's call shape); `sandbox.failIfUnavailable` defaults to false: where the sandbox cannot start, commands run unsandboxed with a warning. Rig: session scratchpad `v31/v31.py`, `v31b.py` |
| V32 | launchd kills the process group of a LaunchAgent job when the job exits, unless the plist has `AbandonProcessGroup` true; with it, the server `tako fire` starts survives `tako fire` ([api.md](api.md) §44.2, §44.13) | **Verified on macOS** 2026-12-04 (macOS 27.0.1). Two scratch LaunchAgents, labels `local.scratch.tako-v32-with` and `local.scratch.tako-v32-without`, plists in the session scratchpad (never `~/Library/LaunchAgents`), loaded with `launchctl bootstrap gui/501 <plist>`, `RunAtLoad` true, `ProcessType` Standard. The job is a `/bin/sh` script that starts `sleep 120 &` (same process group) and exits 0. **With `AbandonProcessGroup` true**: the job ended (`runs = 1`, `last exit code = 0`) and the child lived on, reparented to launchd (`ps`: same pgid as the dead job, ppid 1). **Without it**: same job, same exit; the child was gone 4 s later (`ps -p` empty). So §44.2's `AbandonProcessGroup` `true` is needed and works. Both labels booted out (exit 0), the surviving `sleep` stopped, both plists deleted. Not measured: a child that calls `setsid` (Tako's `start-detached` uses `nohup`, which keeps the group) |

## 11. Not yet built (2026-11-25)

| What | What the runner does instead |
|---|---|
| `parallel` running blocks together | Runs them one after another, editing tools off (R2) |
| `use` input mapping | Runs the used pipeline's blocks in place; the `use` block's inputs are not handed to them |
| `conductor session` from the command line | `tako run` exits 1: "Claude conducts from the UI only (`tako serve`)." Built for E4 and E11 (api.md §34) |
| R4's allowed-commands file in `.tako/` | No format yet; a shell command not allowed by the Claude Code settings in force is refused and the block waits (R3) |
| Worktree setup on Windows | `node_modules` is neither cloned nor linked; a stage that needs it installs it |
| Merge and discard from the command line | Only from the UI (api.md E21, E22) |

## 12. Worktrees (2026-11-26)

Every run Tako starts, except one that is a single chat, works in its own git worktree
([ADR-012](decisions/ADR-012-worktree-per-run.md)); which run works where,
the events and the endpoints are in [api.md](api.md) §11. This section is
the git side. Facts from the [probe](decisions/notes/worktree-probe.md) and V15.

**Two paths.** A runner keeps `project`, the main tree (agent files,
`.tako/`, the run folder, attachments, plans, the MCP lookup in
`~/.claude.json` and `.mcp.json`), and `repo`, the tree the stages change
(cwd, snapshots, diffs, `run` commands, `--resume`). For a run in the main
tree both are the same. `repo` comes from the fold: the `path` of
`worktree-created`.

**One working turn per working tree.** R2's reason, applied across runs:
two agents editing one tree mix their diffs. A worktree belongs to one run;
only the main tree is shared (api.md §11.2).

### Making it

In `start`, right after `run-started` and its `block-skipped`:

1. The worktree lives outside the project, at
   `~/.tako/worktrees/<project-id>/<run-id>` (`<project-id>` as in api.md
   E13), so IDE search, `tsc`, jest and the like in the main folder never
   see it, and no snapshot holds another run's worktree as a gitlink.
   `.tako/.gitignore` needs no `worktrees/` line (one left by an earlier
   Tako is harmless).
2. `base`: the snapshot tree of the main tree (§7), then `git commit-tree
   <tree> -p HEAD -m "Tako base for <id>"` (no `-p` on an unborn branch).
   Objects only: the user's tree, index and stash are not touched.
3. Plan the setup (below), write `worktree-created`.
4. `git worktree add -b tako/<id> ~/.tako/worktrees/<project-id>/<id> <base>`.
   An existing branch of that name makes it fail.
5. The setup.

As built, steps 1 and 2 run before `run-started`: a project where the base cannot be made refuses the start (`409`) with nothing written, and the base is an unreferenced object until `worktree-created` names it (a crash before that leaves only garbage for `git gc`; the next block makes a new base).

**Before every stage and `run` block** the tree must exist. If its folder
is gone: `git worktree prune`, then `git worktree add <path> tako/<id>`, or,
when the branch is gone too, step 4; then the setup again. Edits that were
never committed in the lost folder are lost. Any failure in 4, 5 or here:
the block fails with `cannot-start` and git's or cp's message as `detail`,
and waits (`failure`). `retry` tries again.

### Setup: what the base lacks

A worktree holds only what `base` holds; ignored files never come. Each
item only when it is absent from the worktree:

| What | How |
|---|---|
| Claude Code's project files: `.claude/` (all but `worktrees/` and `settings.local.json`), `.mcp.json`, `CLAUDE.local.md` | Copy (`cp -c`). The whole `.claude/`, because some repositories ignore `.claude/*`: their agents, skills and the allow rules of `settings.json` would be missing, and every build-tool call (`mvn`, `gradle`) refused. Claude Code reads `settings.local.json` from the main root anyway (probe) |
| Every ignored path the main tree's `.worktreeinclude` names (Claude Code's file, gitignore syntax), such as `.env` | Copy |
| Each `node_modules` next to a tracked `package.json` | Clone. macOS: `cp -cR` (APFS clone; 6.8 s for 51,728 entries, no space used; only within one volume: a project on another volume than `~` gets no `node_modules`, the `worktree-created` event says so in `setup_notes` ("node_modules not cloned: other volume"), and a stage installs it if it needs it; the rest of the setup must still succeed). Linux: `cp -R --reflink=auto` (shared blocks on btrfs and XFS, a full copy on ext4). Windows: not done (§11) |
| Each folder in `worktree.symlinkDirectories` of the main tree's `.claude/settings.json` or `settings.local.json` | Link, instead of a clone: a symlink to the main tree's folder. Only when the user set it; an `npm install` in the run then changes the main tree's copy |

- Everything copied or cloned is ignored in the worktree as it was in the
  main tree. It never enters a diff, the end commit, or a merge.
- A link may not be ignored (`node_modules/` does not match a symlink).
  Every snapshot in a worktree therefore excludes the linked paths
  (pathspec `:(exclude)<path>`).
- `setup` in `worktree-created` lists the plan, top-level paths only.

### The end

When no process of the run can change the tree any more: before
`run-finished`, or after `run-stopped` once its processes are gone.

1. The snapshot tree of the worktree, then `end` = `git commit-tree <tree>
   -p <base> -m "<task's first line>"`. Always on `base`: the branch holds
   one commit over `base`, so `git cherry-pick tako/<id>` is the manual
   merge.
2. `<run>/result.diff` = `git diff -M <base> <end>`.
3. Write `worktree-committed`: `commit`, and `files` = `git diff
   --name-only --no-renames <base> <end>`.
4. `git update-ref refs/heads/tako/<id> <end>`, then `git -C <worktree>
   reset -q`, so its index follows and `git status` there is clean.

A chat reopened by E16 commits again at its Done, again on `base`.

### Merge (E21) and discard (E22)

1. Check as E20 does (api.md §11.4). Any reason: `409`, nothing written.
2. `T` = `git merge-tree --write-tree --merge-base=<base> HEAD <end>`;
   `C` = `git commit-tree T -p HEAD -m "<task's first line>\n\nTako run <id>"`
   (author: the user's git config). Objects only.
3. Write `worktree-merged` (`into`, `onto` = HEAD, `commit` = `C`).
4. In the main tree: `git merge --ff-only C`. Git moves the branch and
   writes the index and the files of the run, nothing else; it refuses if
   one of them changed since step 1. Refused: `worktree-failed`
   (`merge`, git's message), nothing changed.
5. Clean-up: `git worktree remove --force <path>` (all that counts is in
   `end`), `git branch -D tako/<id>`, then `worktree-removed`. A failure:
   `worktree-failed` (`remove`); the next `tako serve` tries again.

**After a merge** (since 2026-12-03, [api.md](api.md) §42.7): E16 starts a
new round. It writes a second `worktree-created` with the same path and
branch and a new `base`, makes the worktree again, then resumes the chat
there. The round ends, commits and merges as above.

**Hand edits.** The user may edit the worktree after the end commit
(they can open it in their IDE). Step 1 of a merge is preceded by: if
`git -C <worktree> status --porcelain` (linked paths excluded) is not
empty, make a new end exactly as "The end", steps 1 to 4, on `base`, with
`reason: "hand edits"` in its `worktree-committed`. Then the merge checks
run against that end. A check that refuses leaves the new end committed.

Discard (E22, also the UI's Clean up): if the same status is not empty and
the body lacks `force: true`, `409` with `dirty_worktree`, nothing written.
Else write `worktree-discarded`, then step 5.

### Recovery

| Last worktree event | Found | Action |
|---|---|---|
| `worktree-created`, run not ended | Folder missing | Made again before the next block |
| The last `run-stopped` with no `worktree-committed` after it | | The end, steps 1 to 4 |
| `run-rewound` with no `block-started` and no `run-stopped` after it | | Put the tree back again ([api.md](api.md) §30.3) |
| `worktree-committed` | The branch is not at `commit` | `git update-ref` again |
| `worktree-merged`, nothing after | `C` is in `into` (`git merge-base --is-ancestor`) | Clean-up, `worktree-removed` |
| `worktree-merged`, nothing after | `C` is not in `into` | `worktree-failed` (`merge`, "Tako stopped during the merge; nothing was merged.") |
| `worktree-discarded`, or `worktree-failed` with `remove` | | Clean-up again, `worktree-removed` |

A limit stated plainly: a crash while git writes the files in step 4 can
leave some of the run's files changed in the main tree with the branch
unmoved. E20 then lists them as `dirty`.

**Orphans.** At `tako serve` start, in each project with a `.tako/` or a `~/.tako/worktrees/<project-id>/`: `git worktree prune`, then one log line naming the folders in `~/.tako/worktrees/<project-id>/` and the `tako/*` branches with no run folder (E13 `orphans`). Nothing is removed; the user decides. Only exception: Tako's own `refs/tako/<id>/` pins of a gone run with no folder or branch left are deleted (api.md §30.3, "Leftover pins").

### Sessions

Claude Code keeps a session under the folder of its cwd, every
non-alphanumeric character as `-`: for `~/.tako/worktrees/<project-id>/<id>`
that is `~/.claude/projects/<encoded ~/.tako/worktrees/<project-id>>-<id>/`.
`--resume` finds it from any cwd (probe), but Tako always resumes with cwd
= the run's tree. `tako sessions` and `tako import` read the project's
folder plus every folder whose name starts with the encoded
`~/.tako/worktrees/<project-id>/`, and every `<project-dir>--claude-worktrees-*`
(Claude Code's own `-w` worktrees).

### Where the code changes (from the probe)

| Place | Change |
|---|---|
| `Runner.rakumod:23-24` | `repo` stays the changed tree; add `project` |
| Worktree path | `~/.tako/worktrees/<project-id>/<run-id>`, not inside the project |
| `Claude.rakumod:52`, `:443`, `:448` | Agent files, the `~/.claude.json` key and `.mcp.json` from `project` |
| `Claude.rakumod:411-420` | `plansDirectory` = `<working tree>/.tako/runs/<id>/plans` (must sit inside the cwd, V13); copied to the main tree's run folder before the worktree is removed |
| `Git.rakumod:18` | `snapshot` takes paths to exclude |
| `Server.rakumod:618` | `!busy` keyed by tree, not project |
| `Server.rakumod:743` | Attachment paths absolute, readable via `permissions.allow` `Read(//<attachments dir>/**)` in the same `--settings` JSON (V14); not `--add-dir`, which would also allow writes |
| `Session.rakumod:19-27` | The worktree folders |

## 13. Multi-repo runs (accepted 2026-11-27)

[ADR-020](decisions/ADR-020-multi-repo-runs.md); the contract is
[api.md](api.md) §19. Facts from the [probe](decisions/notes/multi-repo-probe.md).

**Phase 1, a chat in several main trees.** The chat's cwd stays the home
main tree. At start, before `run-started`, Tako writes `<run>/append.md`
(the framework's prompt plus one section per project) and passes it as the
one `--append-system-prompt-file`, on every launch and `--resume`. Per
project: `--add-dir <path>`, and its agents inline in `--agents` as
`<handle>-<name>`. Before and after each turn the snapshot (§7) is taken
in every held tree; the diffs go to `<block>.<exec>[.turn-N].<handle>.diff`.

**Phase 2, a stage in another project.** The runner keeps one `project`
(home) and, per handle in `run-started.projects`, that project's main
tree and worktree. A stage's tree is the worktree of its performer's
project; every other block works in the home tree.

| Step | Home | Another project P |
|---|---|---|
| Make the worktree | At start, as §12 | Right before P's first block: base, `worktree-created` (`project`), `git worktree add`, setup from P's main tree, `ignore-runs(P)` (P's `.tako/.gitignore`, for plans) |
| Before each block in it | §12 "Before every stage" | The same, in P |
| The end | §12 "The end", `result.diff` | The same per worktree, `result.<handle>.diff`, one `worktree-committed` each |
| Merge, discard, recovery | §12 | The same, per `project`; each worktree's events are folded on their own |

**Where the code changes.**

| Place | Change |
|---|---|
| `Grammar.rakumod:22, 37, 53` | `agent-ref` (syntax.md §10) |
| `Actions.rakumod:150-155` | `performer` gains `project` |
| `Check.rakumod:358-375` (C10), `:462` (C12) | Resolve the prefix against the project list; contracts of P from P's `.tako/agents.tako` (`Parse.rakumod:64-67`) |
| `Runner.rakumod:74-80` | `repo` and `worktree` per project; the fold's `worktrees` |
| `Runner.rakumod:210-225, 255-270` | Home worktree at start; P's lazily |
| `Runner.rakumod:600-615` | `agent-args`, `stage-model`, MCP lookup with `repo => P` |
| `Runner.rakumod:656-668` | A diff input from another project names its repository |
| `Claude.rakumod:450-462` | Chat: `--add-dir`, `--agents` for the other projects, `append.md` |
| `State.rakumod:195-220` | `worktrees`, `projects`; needs-you and History over every entry |
| `Server.rakumod:929-939` | `!busy` also counts chats of any project that hold this main tree (run memo) |
| `Worktree.rakumod:59` | Orphans: ids named by another project's run are not orphans |
| `Projects.rakumod:117-125` | E13 `handle` |

**Assumptions to check before building.**

| # | Assumption | State |
|---|---|---|
| V21 | Agents passed inline as `<handle>-<name>` reach the Agent tool next to same-named ones that `--add-dir` loads, and the inline one is used when asked for by that name | Verified (probe follow-up): inline beats a same-named folder agent, and the cwd's beats the added dir's; the prefixed inline name loads and is used |
| V22 | `--add-dir` keeps working on `--resume` when given again, and a chat's subagent edits the added tree under `acceptEdits` | Verified (probe follow-up): it is not kept, so it must be given on every launch and `--resume`; given again, the added dir's agents load and edit the added tree |

## 14. Budget (accepted 2026-11-28)

[ADR-023](decisions/ADR-023-usage-estimate-and-budget.md); the contract is
[api.md](api.md) §23.4.

1. **Check before a stage starts.** In `step`, before a stage's
   `block-started` (Runner.rakumod:643). The planner stays pure
   (Plan.rakumod:25): the check reads account state, so it lives in the
   runner. Gates, `run` blocks, retries, answers and chat turns are not
   checked.
2. **The values.** `cost`: the fold's run total. `five_hour`: `usage.json`,
   refreshed by one E35 call first when older than 10 minutes. A reading
   whose `resets_at` has passed does not count as reached.
3. **Write first.** Reached: write `run-paused` with `reason: "budget"`,
   then start nothing. The run is `paused`; no block waits.
4. **Resume.** E7 with a new `budget` (or `null`). For a `five_hour` pause
   the server writes `run-resumed` (`reason: "window reset"`) at
   `resumes_at`, then starts the next block; the recovery (§6) arms that
   again after a restart, or resumes at once when the time has passed.
5. **Limit stated plainly.** A stream's reading comes during its call, so
   the window can pass the budget by up to one stage.
