# Framework-ready probe (2026-11-26)

Input for "Make framework ready": a Just Claude chat (`solo`, main tree, `full`) whose first message is `/create-agents`.

Claude Code 2.1.332. **All offline, $0.** `ANTHROPIC_BASE_URL` pointed at a local fake Messages API that logs each request and answers with scripted tool calls. `ANTHROPIC_AUTH_TOKEN=fake`, `CLAUDE_CONFIG_DIR=<scratch>/cfg`: no login, no keychain, nothing written to `~/.claude`. Flags: Tako's `chat-args` (`lib/Tako/Claude.rakumod:426-438`), `--plugin-dir` = a scratch plugin `tako-user` holding a stand-in `skills/create-agents/SKILL.md` (canary `SKILL-CANARY-CA`). The real skill text was not read. A driver answers each `control_request` the way the case says.

**The limit that isn't real:** "the chat's turn ends at its `result` line" holds only while no subagent runs in the background. Subagents run in the background **by default** in 2.1.332. `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` in the chat process's environment brings them back inside the turn, still in parallel.

## Results

| # | Question | Verdict | Evidence |
|---|---|---|---|
| 1 | Typed `/create-agents` runs the user skill | **Verified** | The plugin skill is `tako-user:create-agents` in `init` `skills`/`slash_commands`. The unprefixed `/create-agents` still resolves. The request carries `<command-name>/tako-user:create-agents</command-name>`, then a user block "Base directory for this skill: … SKILL-CANARY-CA". No model call is needed to expand it. |
| 1b | The same without the plugin (`default`, `user_skills: false`) | **Silent miss** | The model gets the reminder "no command with that name is available in this session, so it did not run". It is a paid turn, with no error line in the stream. |
| 1c | Tako's first message starts with the typed text | **Verified (code)** | `!chat-message` (`Runner.rakumod:1224-1235`): `%p<task>` is `Nil` for `claude` because `run-contracts` keeps only verdicts for known contracts (`Parse.rakumod:113`). Measured: `run-contracts(...)<claude>` = `{verdicts => []}`. So the message is the `task` text, plus the context after a blank line. |
| 2 | `AskUserQuestion` | **Arrives as `can_use_tool`** | `{"subtype":"can_use_tool","tool_name":"AskUserQuestion","input":{"questions":[…]},"tool_use_id":…,"requires_user_interaction":true}`. It asks in `manual` and in `acceptEdits`, and also under an allow rule `AskUserQuestion`. |
| 2a | Tako's Allow today (`{"behavior":"allow"}`, `Claude.rakumod:543`) | **Wrong answer** | The tool result is "The user did not answer the questions." |
| 2b | Allow with `updatedInput` = input + `answers: {"<question>": "<label>"}` | **Works** | "Your questions have been answered: \"Which agent set should I write?\"=\"Full set\"." |
| 2c | Tako's Deny | Works as for any tool | `is_error`, the user's message |
| 3 | Subagents (`Agent`), default | **Background** | The tool result is "Async agent launched successfully … You will be notified". The schema says "Agents run in the background by default" (`run_in_background`). The main turn's `result` comes **first**. Then the subagents' `can_use_tool` lines arrive, then `task_notification`, then **two more `system/init` + `result` pairs that no user message started**. |
| 3a | The same with `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` | **In the turn, still parallel** | Both `task_started` lines come before any subagent tool call. The approvals arrive inside the turn. The tool results are the agents' reports. There is **one** `result`. `run_in_background` is gone from the schema. |
| 3b | A subagent's permission request | **Reaches stdio** | The same `can_use_tool` line, plus `agent_id` (= `task_id`). Its `tool_use_id` matches an `assistant` line whose `parent_tool_use_id` is the `Agent` call. |
| 3c | The settings key `disableBackgroundAgentLaunch: true` (a binary string) | No effect | Still "Async agent launched" |
| 4 | Writes into `.claude/` under `acceptEdits` | **Always ask** | `Write .claude/agents/foo.md`, `.claude/skills/s1/SKILL.md`, `.claude/settings.json`, and Bash `… > .claude/agents/bar.md` each send `can_use_tool` with `decision_reason_type: "safetyCheck"` and `permission_suggestions: []`. `docs/agent-roles/foo.md` and `CLAUDE.md` do not ask. The allow rules `Edit(//<repo>/.claude/**)`, `Edit(.claude/agents/**)` and `Write` in `--settings` do **not** skip the check. |
| 5 | Recon Bash in `manual` | Mostly silent | `ls`, `git log`, `find`, `cat \| head`, `wc`, `grep -rn`, `test -d` in the repo: no ask. `ls ~/.claude/agents` (outside the cwd) and `npm test`: ask. |
| 6 | `~/.claude/agents` under `--setting-sources project,local` | **Not loaded** (closes the framework-probe gap) | `init` `agents` without `homeagent`. With `user,project,local`, `homeagent` is listed. Tako's stages still get these agents, because `agent-args` inlines the file (`Claude.rakumod:51-55`). The `Agent` tool in a chat does not. |

## Readiness, cheap to compute (all exist or are about 10 lines)

- Agents: `agent-names` (`Projects.rakumod:182`) and `agent-details` (`Builder.rakumod:533`) already read the repo's and `~`'s `.claude/agents/*.md`.
- Templates with missing default agents: C10 is not the check. A default agent is C12, and only at start (`Check.rakumod:463-467`). E15 parses templates with `known => %()` (`Runs.rakumod:57`). Instead use `template-infos` plus `agent-path` on each `agent` parameter's default. Measured, 0.3 s:
  - Tako: `bugfix.tester=qa-engineer`, `feature.analyst=business-analyst`, `feature.tester`, `feature.reviewer=code-reviewer`, `feature.test-planner=test-plan-author`.
  - A Kotlin backend: `feature.reviewer`.
  - Another service: `feature.analyst`, `.reviewer`, `.test-planner`.
- Skills: `~/.claude/skills/create-agents` is a folder (existence only). `~/.tako/plugins/tako-user/skills` is a symlink. `known-contracts` lists `~/.claude/skills/*` as known whatever the framework (`Parse.rakumod:57`). So C10 passes `/walkthrough` even under `default`, where it will not load (1b).

## Limits

| Limit | Bucket |
|---|---|
| `.claude/` writes ask, and allow rules don't help | Platform (Claude Code safety check) |
| Subagents run in the background by default | Platform default; switchable by an env var |
| User agents don't load as `Agent` subagent types under `project,local` | Platform |
| A turn ends at the first `result` (`Runner.rakumod:1339`); later `control_request`s and `result`s wait in the channel until the next message, and the 30-min idle reap (`:1478`) can kill running subagents | Our code |
| AskUserQuestion is answered as a plain Allow without `answers` (`Runner.rakumod:1329`, `Claude.rakumod:543`) | Our code |
| "Always" is keyed by tool name, so one "Always" on Write covers every `.claude/` write of the chat (`Runner.rakumod:1403`) | Our code (it helps here) |

Scripts and logs: in the probe session's scratchpad, `fready/`, not kept (`run.sh`, `tools/fakeapi.py`, `tools/drive.py`, `a`–`e` scenarios, `log-*`).

## Round 2 (2026-11-26, offline, $0)

### (a) Unattended stage (`cli-args` form, `-p`, no stdin chat) with subagents

Scripted: the main loop calls `Agent` twice. Each subagent waits 4 s, runs `touch`, then answers. Then the main loop returns `StructuredOutput` `{"note":"main done"}` and says "done". The `--json-schema` requires `note`. `--agents '{"scout":…}'`, no `--agent`.

| Env | Lines after the subagents launch | Requests |
|---|---|---|
| default | `-p` **waits** for the background agents. Then come **three** `result` lines at 8.3 s: (1) `structured_output {"note":"main done"}`, (2) empty, (3) `result: "done"` with **no** `structured_output`. The two extra lines are turns started by `task_notification` | 8 (2 extra main calls, paid) |
| `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` | One `result` with `structured_output`, exit at 8.5 s | 6 |

- The process does not exit early, so nothing is lost on disk. `sub-made.txt` was written in both runs.
- But `outcome-of` keeps the **last** `result` (`Claude.rakumod:240`). By default that is (3), so `classify` sees no `structured_output`. A stage with verdicts fails `missing-verdict` (`Claude.rakumod:272-276`), and its cost counts the two extra turns.
- So the variable is needed for stages too. This affects stages whose performer has the `Agent` tool: `claude`, or an agent file with no `tools:` line.

### (b) `AskUserQuestion` answers: `multiSelect` and "Other"

The schema says `answers: {string: string}`. Two questions were asked (a `multiSelect` with the labels `Backend`, `Frontend`, `QA, tests`, and a single choice). The tool result Claude gets:

| `answers` value | Claude is told |
|---|---|
| `["Backend","Frontend"]` (array, outside the schema) | "Your questions have been answered: …=\"Backend,Frontend\"" |
| `"Backend, Frontend"` | answered |
| `"Backend,Frontend"` (no space) | "The user answered: … Read the answers carefully …" (read as free text) |
| `"Backend, QA, tests"` (a label holding `, `) | free text |
| `["Backend","QA, tests"]` | answered |
| free text `"Medium, with a docs agent"` ("Other") | "The user answered: … Read the answers carefully …", no error |
| a question left out | answered (only the given ones are listed) |

- Labels joined by `, ` (api.md §10.7) work, except when a label holds `, `.
- An array of labels always works in 2.1.332, but the published schema says a string.
- "Other" is the typed text as it is.

### (c) Does `/create-agents` write outside the repository?

Reasoning only:
- Nothing in the repo says it does. Its footprint in Tako (commit `aed9df4`) is `.claude/agents/*.md` (11), `docs/agent-roles/` (README, 2 primers, 2 skill guides) and the `CLAUDE.md` pointer. `docs/ideas.md:15` (the maintainer's own description) lists only repo writes.
- The skill guides do mention copying a skill into `~/.claude/skills/`, but as an instruction to a person, for another machine (`USING-THE-BUILD-PROMPT-SKILL.md:10`, `USING-THE-WALKTHROUGH-SKILL.md:13`).
- Unverified. To settle it, the maintainer runs `grep -n '~/.claude\|\$HOME' ~/.claude/skills/create-agents/SKILL.md`.
- Measured: if it does write there, the write is visible. A Write into the user config dir (`CLAUDE_CONFIG_DIR`) asks under `acceptEdits` (`decision_reason_type: workingDir`, "Path is outside allowed working directories"). So does a Bash `cp` into it (`subcommandResults`).
