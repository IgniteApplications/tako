# Tako: overview

The entry point to the design. Details are in the linked documents; this
page says what Tako is, what it consists of, what is decided and what is
still open.

## The problem

A developer runs software work through pipelines of specialist agents (analyst,
builder, QA, reviewer, product owner). Today a pipeline is a long text
prompt, produced by the `/build-prompt` skill and followed by an AI session
that acts as conductor. That has four costs:

- **Repetition.** The same handovers and gate texts are written again for
  every task.
- **No view of the state.** While a pipeline runs it is not visible which
  agent is working, which has finished, and what each one used.
- **No picture.** The pipeline exists only as prose; its shape cannot be
  seen or edited as a drawing.
- **Fragile runs.** If an agent fails or the conducting session loses its
  context, the run cannot be resumed reliably.

## What Tako is

Tako is a tool that defines, runs and shows agent pipelines.

- A pipeline is put together from a small, fixed set of building blocks,
  either as text in Tako's own notation or in a visual editor. Both are
  views of the same thing.
- Tako runs the pipeline itself: it starts each agent, hands results from
  one block to the next, stops at human gates and keeps a record of
  everything that happens.
- A web interface shows the pipeline as a drawing with the live state of
  every block, and lets the human approve gates and talk to agents.

It is a hobby project. The backend is written in Raku, whose built-in
grammar support is the reason for the choice.

## How it is used

1. In a Claude session, describe the task (a bug from a ticket, a feature).
2. `/build-prompt bugfix` writes a short **run file**: which pipeline
   template to use and the values for its parameters.
3. Tako shows the run as a drawing. Parameters, optional blocks or the
   structure can be changed before starting.
4. Start it. Tako runs the blocks, pauses at gates and when an agent asks a
   question, and shows status and usage per block.

Six templates ship: `quick`, `bugfix`, `feature`, `spec`, `analysis`, and
`solo` (a chat with plain Claude Code). Or start in Tako itself: pick a project
and a template, write the task, start (api.md section 9).

## The parts

| Part | Does | Built with | Built by |
|---|---|---|---|
| Grammar | Reads pipeline text and checks it | Raku grammar | Agents |
| Runner | Executes a pipeline block by block; handles failures, retries, pauses and resuming | Raku | Agents |
| Agent execution | One Claude Code process per block (`claude -p`), read as a stream of JSON messages | Claude Code CLI | Agents |
| Run record | Stores everything that happens in a run | An event log, see below | Agents |
| API | Lets the frontend read runs, follow them live and send approvals and answers | Local HTTP with SSE, see [api.md](api.md) | Agents |
| Frontend | Pipeline drawing, live state, chat panel, pipeline editor | React, see ADR-001 | Agents |
| Templates and contracts | The four pipelines; what each agent and skill returns | `.tako` files | The maintainer and agents |

The backend and the frontend meet only at the API. Once the API and the
event format are written down, the frontend can be built against recorded
runs without a working runner.

### The event log (decided 2026-11-19)

A file per run to which the runner only ever adds lines, one per thing that
happens:

```
run started          bugfix, ticket TKT-1234
block started        fix (backend-engineer)
block finished       fix, 4m 12s, 38k tokens
block started        review (/code-review)
block finished       review, verdict blocking
gate waiting         approve
human approved       approve
```

Lines are never changed or removed. The current state of a run is whatever
reading the file from the top produces. This gives four things from one
mechanism:

- **Resuming after a crash:** read the file, see which block was running,
  continue there.
- **Live display:** the frontend receives each new line as it is written.
- **History:** every run can be replayed and inspected later.
- **Usage per agent:** add up the lines for that agent.

The alternative is a table holding only the current state of each block,
overwritten on every change. It is simpler to query but loses the history,
and a crash in the middle of an update can leave it wrong.

## Decided

| Decision | Detail in |
|---|---|
| Fixed building blocks; no user-defined syntax; one fixed grammar | [building-blocks.md](building-blocks.md) |
| Not a programming language; every block passes an admission test | [building-blocks.md](building-blocks.md), sections 1 to 3 |
| 12 items in the language: 6 blocks, 5 settings, parameters | [building-blocks.md](building-blocks.md), section 3 |
| A stage runs an agent or a skill | [building-blocks.md](building-blocks.md), section 5 |
| Templates plus run files; `/build-prompt` stays the entry point | [building-blocks.md](building-blocks.md), section 5 |
| Two conductors, chosen per run: Tako (default) or an AI session. Never mixed in one run | [building-blocks.md](building-blocks.md), section 1 |
| Interaction through a chat panel on sessions that can be continued | [building-blocks.md](building-blocks.md), section 3 |
| Agent and skill contracts in Tako's own files, per user and per repository | [building-blocks.md](building-blocks.md), section 7 |
| Syntax version 1 | [syntax.md](syntax.md), with pipelines in [examples.md](examples.md) |
| Frontend in React, backend in Raku; agents write all code (2026-11-25) | [ADR-003](decisions/ADR-003-agents-write-all-code.md) |
| The run record is an event log | this page; format in [runner.md](runner.md) |
| Frontend prototype stack: Vite, React, strict TypeScript, @xyflow/react, CSS modules (2026-11-25) | [ADR-001](decisions/ADR-001-frontend-prototype-stack.md) |
| Runner decisions R1 to R7 take the recommendations (2026-11-25) | [ADR-002](decisions/ADR-002-runner-decisions-r1-r7.md) |
| API: local HTTP on 127.0.0.1, live events over SSE, resume by `seq`; server in plain Raku, no Cro (2026-11-25) | [ADR-004](decisions/ADR-004-local-http-api-with-sse.md), [api.md](api.md) |
| Agents are passed inline with `StructuredOutput` added, so verdicts work; no agent file is edited (2026-11-25) | [ADR-005](decisions/ADR-005-agents-passed-inline-for-verdicts.md) |
| One folder per run, `.tako/runs/<id>/run.tako`; start freezes the pipeline into it (2026-11-25) | [ADR-007](decisions/ADR-007-one-folder-per-run.md) |
| `skip` takes a comma-separated list; text escapes only `\"` and `\\`; C12 checks defaults against their kind (2026-11-25) | [syntax.md](syntax.md) |
| `tako import`: a past Claude Code session becomes a finished, imported run plus an editable template; existing events only (2026-11-25) | [ADR-008](decisions/ADR-008-session-import.md), [api.md](api.md) section 8 |
| Start work from Tako: one server, many projects (`/api/projects/{p}/runs…`); create-and-start in one call (E11); built-in agent `claude` and template `solo`; live text as a view of the stream file (E12) (proposed 2026-11-26) | [ADR-009](decisions/ADR-009-start-from-tako.md), [api.md](api.md) section 9 |
| An agent without declared verdicts gets the values the pipeline tests on it, plus `other`; switched-off blocks are not checked (2026-11-26) | [ADR-010](decisions/ADR-010-inferred-verdicts.md), [syntax.md](syntax.md) section 7 |
| A chat is a stage: one long-lived `claude -p` per open chat (stream-json in and out, permissions over stdio); `solo` is a chat; any finished stage can be continued as one; attachments as files, never in the log; Allow / Always / Deny, Stop, Done, a diff per turn (proposed 2026-11-26) | [ADR-011](decisions/ADR-011-chat-stage.md), [api.md](api.md) section 10 |
| The user's MCP servers load in every stage: the `mcpServers` of `~/.claude.json` (user scope plus the repository's entry) via `--mcp-config`, a 0600 temp file outside the repository, deleted on exit and swept at the next serve (2026-11-26) | [ADR-011](decisions/ADR-011-chat-stage.md) |
| Tako respects the user's own allow rules: an MCP tool their `.claude/settings*.json` allows runs without asking; no `permissions.ask` for `mcp__*` (2026-11-26) | [ADR-011](decisions/ADR-011-chat-stage.md) |
| A worktree per pipeline run (`~/.tako/worktrees/<project-id>/<id>`, branch `tako/<id>`), based on the user's tree as it is now; "Just Claude" stays in the main tree; one working turn per working tree; the end is committed (hand edits too), merged into their branch only on request and without conflicts or dirty run files, or discarded (2026-11-26) | [ADR-012](decisions/ADR-012-worktree-per-run.md), [api.md](api.md) section 11 |
| Frameworks: a run picks `default`, `pipelines`, `full` or the user's own (`~/.tako/frameworks/<name>/framework.json`: prompt, user CLAUDE.md, skills, auto memory, templates); per-project default in `projects.json`; frozen into `run-started` and `framework.md`; runs from before run as `legacy`; an unset project uses `full` (accepted 2026-11-26) | [ADR-013](decisions/ADR-013-frameworks.md), [api.md](api.md) section 12 |
| Pipeline builder: the UI sends graph edits, the server splices only the touched blocks into the `.tako` file (comments kept), checks it and returns the graph; version precondition; repository `.tako/` only, shipped ones copied first; file order is the layout, no positions stored (accepted 2026-11-26) | [ADR-014](decisions/ADR-014-pipeline-builder.md), [api.md](api.md) section 13, [syntax.md](syntax.md) section 9 |
| Make framework ready: E13 reports `readiness` (own agents, the skills `build-prompt`, `walkthrough`, `create-agents`, framework `full`, what each template misses); the action is E11 (`solo`, always `full`, task `/create-agents`) then E23; a missing skill is reported, never installed; every chat runs with `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` and answers `AskUserQuestion` with `answers` (accepted 2026-11-26) | [ADR-015](decisions/ADR-015-framework-ready.md), [api.md](api.md) sections 10 and 14 |
| Status in the run list: the server sends facts (E1 `waits`), the UI says "running", "waiting for you · gate approve", "done"; open waits (not a chat's "your turn") and results to merge are marked and first; E29 lists them across projects (replaced by E33, ADR-019), polled every 5 s from two in-memory memos checked by stat; every header names its project (accepted 2026-11-27) | [ADR-016](decisions/ADR-016-status-across-projects.md), [api.md](api.md) section 15 |
| Builder text editing: the whole file in a CodeMirror 6 editor in the builder (E30, same version; line numbers, `.tako` colours, problems on their lines; a file that does not parse can be saved and fixed there, and E15 still lists it), then `set-text` for a block's task, message or command; save on blur and after 1 s; parameters and purpose only in the text (accepted 2026-11-27) | [ADR-017](decisions/ADR-017-builder-text-editing.md), [api.md](api.md) section 16 |
| History instead of delete: a run goes there by a fold rule once nothing is left to do (merged, discarded, done with no changes), or by Archive (`run-archived`; `run-restored` brings it back for good); a pipeline's file moves to `.tako/archive/`, which the lookup never reads; E1 and E29 leave archived runs out; nothing is deleted (accepted 2026-11-27) | [ADR-018](decisions/ADR-018-archive-to-history.md), [api.md](api.md) section 17 |
| One left list for every project, grouped under letter badges, from one new call (E33, the E29 memo widened to E1 rows, History left out); open runs and pipelines as editor tabs (preview, kept; × and middle click, Alt+W outside text fields) kept in `localStorage`, the URL naming the active one; only the active tab streams; a rail for Runs, Pipelines, History; readiness and framework move into New run; E29 goes once `web/` reads E33 (accepted 2026-11-27) | [ADR-019](decisions/ADR-019-all-projects-one-list-runs-as-tabs.md), [api.md](api.md) section 18, [style.md](design/style.md) "Structure" |
| Multi-repo runs: phase 1, Just Claude with second repositories picked in New run (E11 `projects`, `--add-dir`, their agents inline as `<handle>-<name>`, every main tree it writes held during a turn); phase 2, a stage named `project/agent` (a form of the performer, still 12 items) works in that project's worktree, made before its first block; `project` on `block-started` and `worktree-*`; one result per repository, merged on its own; listed under the home project only (accepted 2026-11-27; V21, V22 open) | [ADR-020](decisions/ADR-020-multi-repo-runs.md), [api.md](api.md) section 19, [syntax.md](syntax.md) section 10 |
| A shipped `spec` template next to `feature`: spec → plan → tasks → build → verify; the spec is `specs/<feature>.md`, written in the worktree and committed with the code; the PO checks the result against it; plan in `parallel`, read-only; build, optional review and QA until clean inside a loop until verify passes; merge from the result panel; any role can be `claude`; no new item (accepted 2026-11-27) | [ADR-021](decisions/ADR-021-spec-pipeline.md), [examples.md](examples.md) section 7, [method.md](method.md) section 1 |
| Builder v2: five more E28 ops (`move`, `duplicate`, `wrap-loop`, `set-loop`, `unwrap`); ops may name `loop:N`, `parallel:N`; moves and wraps refuse what would break an input, never carry; loops get their test and feedback in the gesture; undo is a version-checked E30 from tab memory; "approval" in the UI, `gate` in the file; parallels stay off the canvas (they run one after another, read-only); language unchanged (accepted 2026-11-28) | [ADR-022](decisions/ADR-022-builder-v2.md), [api.md](api.md) section 21, [syntax.md](syntax.md) section 9 |
| Usage estimate and budget: New run shows a range in dollars and 5-hour-window % from past stage costs × loop rounds (E38, computed on read); dollars to % learned from an append-only `~/.tako/usage.jsonl`; an optional budget (`five_hour` level or `cost`) on E11/E4 and `run-started`, checked before each stage; reached: `run-paused` `reason: "budget"`, needs you, resumes after the 5-hour reset (accepted 2026-11-28) | [ADR-023](decisions/ADR-023-usage-estimate-and-budget.md), [api.md](api.md) section 23, [runner.md](runner.md) section 14 |
| Model and effort: shown on every stage and chat (`model_requested`, `effort_requested`, the real `model`); a chat changes them for the next turn and the choice holds (E5 `answer`, E16); a stage takes `model:` and `effort:` from its agent file unless New run or E4 overrides it for this run (`stages`, frozen in `run-started`, Just Claude included); a change closes the chat's process and resumes it with the new flags; `unrecognized_model` is `cannot-start` (accepted 2026-11-29) | [ADR-024](decisions/ADR-024-model-and-effort.md), [api.md](api.md) section 24 |
| Subagents as cards: a chat's or stage's subagents show as cards folded from the stream file through E12 (agent, job, status, tool calls, messages with `--forward-subagent-text`, summary, tokens); no event or block state per subagent; a subagent's permission request is the existing `tool` wait plus `subagent`; up to 3 child cards plus "+N" under their stage on the canvas, live for a running stage, from E12 `?only=subagents` (accepted 2026-11-29) | [ADR-025](decisions/ADR-025-subagent-cards.md), [api.md](api.md) section 25 |
| Linear ticket: New run starts from a pasted URL or id, `ticket` frozen in `run-started`, `run-ticket` to change it (E41); an optional key in `~/.tako/linear.json` (0600, sent only to Linear via `curl` on stdin) shows title and state from a 5-minute memo (E39, E40); agents read the ticket through the claude.ai connector; the key form in New run and the run header, no rail item (accepted 2026-11-29) | [ADR-026](decisions/ADR-026-linear-ticket.md), [api.md](api.md) section 26 |
| Rename: a run's name is a `run-renamed` event (E42; every run, `ready` and imported too; 1–80 characters, not unique, empty resets), never its folder, id or branch; a pipeline rename (E43) changes its `pipeline` line and its file together, repository files only, and leaves `ready` runs and `use` lines that name it with a problem, listed in `still_named`; Sessions (import) is a fourth rail item; readiness and framework move into New run's Options (amends ADR-019) (accepted 2026-11-29) | [ADR-027](decisions/ADR-027-rename-runs-and-pipelines.md), [api.md](api.md) section 27 |
| Jira ticket: one ticket seam with Linear, `ticket` gains `tracker` (absent = linear; E39, E40, `run-ticket`, E41 unchanged); E44 `GET /api/ticket` resolves a pasted ref (a URL picks tracker and site; a bare id only when one tracker and site are set up); a Jira URL always gives a link; optional tokens for several Jira Cloud sites in `~/.tako/jira.json` (0600, E45, each token sent only to its own site via `curl` on stdin) show title and state; Tako never reads the description, agents use the Atlassian tools; "From a ticket…" in New run (accepted 2026-11-29) | [ADR-028](decisions/ADR-028-jira-ticket.md), [api.md](api.md) section 28 |
| Run again from a stage: E54 on a finished or stopped run in one worktree writes `run-rewound` (`from`, `blocks`, `tree`, `text`) in the same log, then puts the worktree back (`read-tree -m -u` on a copied index, setup again; hand edits 409 unless `force`); the stage and every later block go back to `pending`, exec numbers and cost keep counting, loops in the list restart at round 1; stopped is final until E54; every stage's tree pinned by `refs/tako/<id>/<block>.<exec>`; the note is the stage's last input, fresh session; waiting runs and runs archived by hand get 409 (accepted 2026-11-29) | [ADR-030](decisions/ADR-030-run-again-from-a-stage.md), [api.md](api.md) section 30 |
| Git panel: "Changes" on each project group opens a tab on the main folder (E46 to E53: status and last commits, file diff, stage whole files in the real index, commit with hooks and signing, fetch, pull ff-only, push, never forced; `push -u` only with one remote); git is the truth, no events; Stage and Commit allowed during a Claude turn but files changed since it began wait for "your turn", Pull and E21 keep the 409; git detached from the terminal (`setsid` via perl), `GIT_TERMINAL_PROMPT=0`, ssh batch mode, `GIT_OPTIONAL_LOCKS=0` on every Tako git call; fetch every 5 min while visible; the message drafted on a button press by one Haiku call, cost shown (accepted 2026-11-29) | [ADR-029](decisions/ADR-029-git-panel.md), [api.md](api.md) section 29 |
| Usage, free and polled: E35 reads `claude -p "/usage"` (`usage_report`, 0 tokens; Haiku only as the button's fallback); the browser polls it with `max_age: 300` while visible, the server skips fresh readings and backs off; a pace row compares the weekly `used` with the working days elapsed since the window's fixed start (default Mon–Fri, 20% a day, carry-over) in `~/.tako/daily-budget.json` via E55; warning by default, optional `pause` (`run-paused` reason `daily-budget`, new runs 409 unless `daily_budget: false`, chats never) (accepted 2026-11-30) | [ADR-031](decisions/ADR-031-usage-polling-and-daily-budget.md), [api.md](api.md) sections 31, 32 |
| Own order: drag (pointer events, no library) or Alt+Shift+arrows to reorder tabs, runs and pipelines per project, and project groups; kept in the browser (`tako.workspace` `order`, ids only, no endpoint); needs-you rows and groups still come first; new items on top, gone ones drop out, activity and rename never move a row; "Sort by activity" resets (accepted 2026-11-30) | [ADR-032](decisions/ADR-032-own-order-in-the-browser.md), [api.md](api.md) section 33 |
| Draw what happened and Claude conducts: a chat's agent calls drawn as a flow inside its node, folded in the web from E12 (line ids, `tool_use_id`, nested by `parent`); a conducted run is one chat block `conductor` in a worktree, first message `conductor.md` generated from the frozen `.tako`, one inline agent `stage-<id>` per stage, other agents allowed; stage states inferred from the stream and marked, never events (one writer per `events.jsonl`); budget, per-stage models, pause and E54 refused; E12 reads from a byte offset (accepted 2026-11-30) | [ADR-033](decisions/ADR-033-conductor-session-and-flow.md), [api.md](api.md) section 34 |
| Add projects: one panel behind three doors (side head, New run's project list, "Also work in…"); E56 lists one folder's subfolders (git and listed marked, cap 200, no recursion) for path completion and siblings by name prefix; E14 takes several paths, all or nothing (accepted 2026-12-01) | [ADR-034](decisions/ADR-034-add-projects.md), [api.md](api.md) section 35 |
| Desktop icon (macOS): `tako app install` writes `~/Applications/Tako.app` and `Quit Tako.app` (generated, nothing shipped; `LSUIElement true` keeps the server alive); the launcher records the install shell's `PATH` and `LANG` and runs `tako app open`: E13 answers → open `http://127.0.0.1:8256`, nothing listens → start `tako serve` detached (log `~/.tako/serve.log`, pid `~/.tako/serve.pid`), another program → alert; the server runs until Quit Tako (`tako app stop`, SIGINT); icon from a committed 1024 px PNG via `sips` + `iconutil`; Linux and Windows later (accepted 2026-12-01) | [ADR-035](decisions/ADR-035-desktop-app.md), [api.md](api.md) section 36 |
| Stop when idle and Quit Tako: E58 `GET /api/presence` (pings only, one per browser via `navigator.locks`) counts open pages; `tako serve --idle-stop 60`, passed only by `tako app open`, stops at the 12th 5 s check with no page and nothing working (active driver, armed budget reset, git action; checks, so sleep is never idle); E57 `POST /api/quit` (`202`, `409` naming the work unless `force`) from the rail's foot; every page says "Tako is stopped" and reconnects by itself; every POST refuses a foreign `Origin` (accepted 2026-12-02) | [ADR-036](decisions/ADR-036-stop-when-idle-and-quit.md), [api.md](api.md) section 37 |
| Tako.app stays open (maintainer 2026-12-02): generated at install as an AppleScript applet (`osacompile -s`, id `local.tako.app`, ad-hoc signed, no `LSUIElement`); runs `tako app open` (`owner <pid>` / `opener` / nothing); Dock dot while Tako runs; quits itself when the server stops (5 s check); `on quit` stops Tako through E57, "Quit anyway?" on 409 (30 s, then force); Dock Quit with a terminal Tako closes only the applet; second click opens the page; Quit Tako.app removed (accepted 2026-12-02) | [ADR-037](decisions/ADR-037-stay-open-applet.md), [api.md](api.md) section 38 |
| Text snippets (maintainer 2026-12-02): one `.md` per snippet, first line the title; personal in `~/.tako/snippets/`, per project in the main folder's `.tako/snippets/` (committed, never a worktree); the API takes scope plus name, never a path (shared file-name check, case-free, 64 KB, server lock); E59 list and search, E60 read, E61 create, E62 update by `version`, E63 rename, E64 delete; a Snippets rail view (search, click inserts at the cursor, drag as `text/plain`); `#` + a letter at a word start opens a picker in the chat and New run boxes, not the builder; E65 lists the commands and skills a chat can run, inserted as `/name` at the start, apart from snippets; no placeholders, no event (accepted 2026-12-02) | [ADR-038](decisions/ADR-038-text-snippets.md), [api.md](api.md) section 39 |
| Rules (maintainer 2026-12-02): two switches, both on unless set, read from `<main folder>/.tako/rules.json`, then `~/.tako/rules.json`; Tako passes them in `--settings` on every stage and chat: `no_coauthor` (`attribution` commit and PR empty, also E53's draft; removes the instruction, blocks nothing) and `commit_guard` (Tako's PreToolUse hook answers `ask` for git commit, merge, pull, cherry-pick, revert, rebase, am in any form, plus `disableAllHooks: false`; a chat shows the command, a stage refuses it); an `InstructionsLoaded` hook appends what Claude Code loaded to `<run>/instructions.jsonl`; switches, configured rules and settings hashes frozen in `run-started` `rules`; E66 lists every rule labelled Enforced or Advice only, Enforced first, with Tako's overrides and changed files shown; E67 sets a switch, personal or per project; no new event, no language item (accepted 2026-12-02) | [ADR-039](decisions/ADR-039-rules.md), [api.md](api.md) section 40 |
| Make it a must (maintainer 2026-12-02): on an Advice only row, a cheap Claude call (E68, haiku, `--json-schema`) pre-picks one of five templates, no command, ask before a command, no writes in a path, no reads in a path, no network host, or says "Cannot be enforced"; the user confirms plain words, exact rules and what stages do ("ask before" = never there) (E69 `dry_run`), scope this project (preselected) or all my projects; musts live in the `.tako/rules.json` files, both lists apply, frozen in `run-started.rules`, removable (E70); compiled to `permissions` rules plus `tako-hook must` (deny/ask); a per-project `sandbox` switch, default off, adds Claude Code's sandbox (`allowUnsandboxedCommands: false`) with the path and host musts; without it path and host musts are labelled with their limit, never plain Enforced; no new event, no language item (accepted 2026-12-02) | [ADR-040](decisions/ADR-040-make-it-a-must.md), [api.md](api.md) section 41 |
| Own statuses (maintainer 2026-12-03): a `run-status` event (`status` id, `label` and `end` frozen when set, `note`; E71, written like `run-renamed`, not activity, not a start) from a personal list in `~/.tako/statuses.json` (default plus per project, at most 12, the last ends the work; E72, E73); a status other than the last keeps a run or chat out of History's rule 2; a label per row, a filter by status, on the tab, a header picker with note and history; "Can resume until" from `cleanupPeriodDays`, never written by Tako; E16 after a merge starts a new round at the same worktree path, merged again; a runner opened for a write to an ended run is released (accepted 2026-12-03) | [ADR-041](decisions/ADR-041-own-statuses.md), [api.md](api.md) section 42 |
| Spend per project and per agent (maintainer 2026-12-04): E74 `GET /api/spend?range=` folds the run logs (cost and time from `block-finished` and `turn` waits, performer, the run's home project), no new event or file; each event's cost split by subagent from Tako's own stream files (each `message.id` once, nested subagents to the top one, priced by `modelUsage`; unsplit to the performer); the main number is an estimated share of the weekly window (dollars × `per_dollar` × `k`, 5-hour to weekly points from the readings; "≈", "rough" when the factor is shaky), list-price dollars muted; this week by default, today, 30 days, all time; this week shows "outside Tako" (the reading minus Tako's share, never below zero); a Spend rail item and the usage line's week row; memos by size and modified time, streams read only for the range; no `~/.claude` transcripts (accepted 2026-12-04) | [ADR-042](decisions/ADR-042-spend-per-agent-and-project.md), [api.md](api.md) section 43 |
| Scheduled runs (maintainer 2026-12-04): schedules in `~/.tako/schedules.json` (project, pipeline, parameters, `weekdays` or `daily`, `HH:MM`, a required budget, on/off); one LaunchAgent `~/Library/LaunchAgents/local.tako.schedule.<id>.plist` per schedule that is on, with the recorded environment, `AbandonProcessGroup`, loaded in `gui/<uid>`, never root, never `pmset`; it fires at the time or once at the first wake after; it runs `tako fire`, which starts or reuses a Tako without a page (`--idle-stop 60`), calls E79 and holds `caffeinate -i` while the run works; E79 skips while the schedule's last run is open (running, paused, waiting, or a result to merge) or the daily budget pauses new runs, else starts the run as E11 does from the working folder as it is, uncommitted changes included; `run-started.schedule` marks the run, skips and failures go to `~/.tako/schedule-log.jsonl`; E75 to E78 list, save, switch and delete; Schedule… on a pipeline row, a Schedules group in Pipelines, a mark on scheduled runs; second exception to "Tako writes only its own folders" after Tako.app; no language item (accepted 2026-12-04) | [ADR-043](decisions/ADR-043-scheduled-runs.md), [api.md](api.md) section 44 |
| Claude accounts (maintainer 2026-12-06): `~/.tako/accounts.json` (id, name, folder, and email, org, plan from `claude auth status --json`, $0); `default` is Claude Code's own login and runs with `CLAUDE_CONFIG_DIR` unset, another account gets `~/.tako/accounts/<id>/` and one terminal command `CLAUDE_CONFIG_DIR=<dir> claude auth login`; Tako never reads credentials; each pipeline remembers its account (`~/.tako/projects.json` `pipeline_accounts`, E84, set on the pipeline row; its runs and schedules use it); a launch uses the stage's account, then the choice at Start or in the chat, then the pipeline's, then the project's (E83), then `default`, frozen in `run-started.account` and `stages`, named on every turn-starting event; usage files, the read lock, the factor, the daily budget, the estimate, the budget pause, spend and schedules are per account (`default` keeps today's files); a chat switches by writing the event, closing, copying its transcript into the other account's `projects/`, then resuming, with the recap as fallback; never moved by itself; a Team or Enterprise account's managed settings shown in the Rules panel and New run; skills stay shared; no language item (accepted 2026-12-06) | [ADR-044](decisions/ADR-044-claude-account-per-run.md), [api.md](api.md) section 45 |
| A schedule that needs you shows from anywhere (maintainer 2026-12-06): a schedule that is on and not installed, whose last fire failed, or whose last fire the daily budget skipped counts in the rail's `! N` on Runs and gets one line atop the Runs list, a click opens its row in Pipelines; a broken `schedules.json` counts once; missed fires and `open` or `off` skips do not count; E33 gains `schedules` (facts) and `schedules_error`, one fold for `last` with E75, the rule in status.ts; it clears only when the facts change (a newer fire that neither failed nor was budget-skipped, Install again, Off, Delete), no Dismiss; nothing new stored (accepted 2026-12-06) | [ADR-045](decisions/ADR-045-schedule-needs-you.md), [api.md](api.md) section 46 |
| Tell me when something needs me (maintainer 2026-12-06): everything the rail's `! N` counts shows as `(N) Tako` in the tab title and notifies once when new (a fact key absent from the page's previous E33 answer; a reload only sets the baseline; nothing stored); a page notifies through the browser (opt-in bell, per browser, presence holder only, quiet when focused, E33 polled in hidden tabs too); with no page open `tako fire` opens Tako's page in the background (failed fire, daily-budget skip, a run that stops needing you) only when E13's new `pages` is 0, because the probe of a macOS notification failed 2026-12-08; no off switch in Tako (accepted 2026-12-06) | [ADR-046](decisions/ADR-046-notify-when-needed.md), [api.md](api.md) section 47 |
| Priority and to-dos per run and per pipeline (maintainer 2026-12-10): fixed levels High, Medium, Low or none, each its own colour outside amber, blue, red and green, always with the word; runs keep both in their log (`run-priority`, one `run-todo` per change, E86 and E87 as E71), pipelines in `~/.tako/pipelines.json` (E88, E89; rename moves the entry, archive keeps it); rows show the word, a Priority filter per view, the drag order stays, "Sort by priority" is one opt-in menu choice, needs-you on top either way; a run copies its pipeline's priority once at start, never its to-dos (accepted 2026-12-10) | [ADR-047](decisions/ADR-047-priority-and-todos.md), [api.md](api.md) section 48 |
| Files tab, read-only (maintainer 2026-12-10): a run's Files shows its worktree, or the main folder for a main-folder run or chat; a pipeline's shows the project's main folder with uncommitted changes marked, no "changed by"; browse (`git ls-files`), search (`git grep -I --untracked`), read in CodeMirror read-only, "Open in editor"; E90 to E94, GET only, no event; "changed by" is the stage or turn, plus the subagent when a stream Edit/Write call names the file, else "a command in <stage>", and "during Claude's turn" in the main folder; text only as JSON, images with CSP sandbox; after merge or discard only the diffs remain; editing is the next slice (accepted 2026-12-10) | [ADR-048](decisions/ADR-048-files-panel-read-only.md), [api.md](api.md) section 49 |
| Serve user files safely (constraint check 2026-12-10): E18 shows an attachment as an image only when its first bytes are PNG, JPEG, GIF or WebP; HTML, SVG, XML, PDF, text and unknown files go out as `application/octet-stream` with `Content-Disposition: attachment`; every answer with a user's or repository's bytes (E9, E10, E18, E19, E47, and E90 to E94 already) has `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox`, so no file runs a script at Tako's origin (accepted 2026-12-10) | [ADR-049](decisions/ADR-049-serve-user-files-safely.md), [api.md](api.md) section 10.6 |

## Open

| Topic | State |
|---|---|
| The runner's design: block states, what counts as a failure, retries, resuming | Drafted in [runner.md](runner.md); R1 to R7 decided in ADR-002 |
| The API between backend and frontend | Built: `tako serve` ([api.md](api.md), ADR-004) |
| Permissions for unattended stages | Rules decided (R3, R4 in ADR-002); file format for allowed commands not written |
| Six assumptions about Claude Code | V1, V2, V4, V5 verified; V6 met via route A; V3 (usage limit reached) can only be observed when it happens. [runner.md](runner.md), section 10 |
| Keeping the user-level `CLAUDE.md` out of stages | It still loads for repositories under the home folder (ADR-006 correction); the run's framework decides ([ADR-013](decisions/ADR-013-frameworks.md), built 2026-11-26) |
| The frontend's design | Prototype built in `web/` (ADR-001); one canvas, panel opens on what waits |

## Order of building

| Step | What | State |
|---|---|---|
| 1 | Grammar | Built |
| 2 | Actions and checks: text becomes a checked stage graph | Built (C1–C12) |
| 3 | Runner design: event format, block states, failure rules | Decided ([runner.md](runner.md), ADR-002) |
| 4 | Runner: one stage, then gates and loops, then the rest | Built, chat stages included (ADR-011); not yet: real `parallel`, `use` inputs |
| 5 | API | Built (`tako serve`) |
| 6 | Frontend | Prototype built, with the chat view |
| 7 | The AI-conducted mode | After the runner works |

## Documents

| Document | Content |
|---|---|
| [building-blocks.md](building-blocks.md) | The language: principles, each item's verdict, templates, decisions, open points |
| [syntax.md](syntax.md) | The notation, the grammar's rules, the checks after parsing |
| [examples.md](examples.md) | Six worked examples |
| [runner.md](runner.md) | The runner: stored files, event format, states, failures, recovery |
| [api.md](api.md) | The API between backend and frontend, the stage graph JSON, live events |
| [decisions/](decisions/README.md) | Architecture decision records |
| [grammar-training.md](grammar-training.md) | Five lessons for writing the grammar, with tests in `xt/grammar/` |
