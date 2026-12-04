# Decisions

| ADR | Title | Status |
|---|---|---|
| [001](ADR-001-frontend-prototype-stack.md) | The frontend prototype uses Vite, React, strict TypeScript, @xyflow/react and CSS modules | Accepted 2026-11-25 |
| [002](ADR-002-runner-decisions-r1-r7.md) | The runner takes the recommendations for R1 to R7 | Accepted 2026-11-25 |
| [003](ADR-003-agents-write-all-code.md) | Agents write all code, the grammar and the runner included | Accepted 2026-11-25 |
| [004](ADR-004-local-http-api-with-sse.md) | Backend and frontend meet at a local HTTP API with live events over SSE | Accepted 2026-11-25, amended 2026-11-25 (plain Raku, no Cro) |
| [005](ADR-005-agents-passed-inline-for-verdicts.md) | Tako passes each agent inline, with StructuredOutput added, to get its verdict | Accepted 2026-11-25 |
| [006](ADR-006-agents-run-without-user-settings.md) | Tako's agents run without the user-level CLAUDE.md and extra directories | In force via route A (a plugin linking `~/.claude/skills`), 2026-11-25 |
| [007](ADR-007-one-folder-per-run.md) | `/build-prompt` writes one folder per run; starting the run freezes the pipeline into it | Accepted 2026-11-25 |
| [008](ADR-008-session-import.md) | `tako import` turns a past Claude Code session into a finished run and a template | Accepted 2026-11-25 |
| [009](ADR-009-start-from-tako.md) | Tako starts work itself: one server for many projects, one call to create and start a run, a built-in `claude` agent, live text | Proposed 2026-11-26, 409 rule replaced by ADR-012 |
| [010](ADR-010-inferred-verdicts.md) | An agent with no declared verdicts gets them from how the pipeline tests it; switched-off blocks are not checked | Accepted 2026-11-26 |
| [011](ADR-011-chat-stage.md) | A chat is a stage: one long-lived `claude -p` per open chat, every message and permission answer an event first | Proposed 2026-11-26, 409 rule amended by ADR-012 |
| [012](ADR-012-worktree-per-run.md) | Every pipeline run works in its own git worktree; Tako commits the result and merges it only on request | Accepted 2026-11-26 |
| [013](ADR-013-frameworks.md) | Each run picks a framework (prompt, CLAUDE.md, skills, memory, templates) and freezes it at start | Proposed 2026-11-26 |
| [014](ADR-014-pipeline-builder.md) | The builder edits the `.tako` text through graph edits; the server splices, checks and returns the graph | Accepted 2026-11-26 |
| [015](ADR-015-framework-ready.md) | "Make framework ready" is a Just Claude chat running /create-agents plus E23; E13 reports readiness, Tako never writes agents or skills | Accepted 2026-11-26 |
| [016](ADR-016-status-across-projects.md) | Run status comes from the fold as facts; a new E29 lists waits across projects, served from in-memory memos | Accepted 2026-11-27 |
| [017](ADR-017-builder-text-editing.md) | The builder edits the whole file as text in CodeMirror 6 (E30) and a block's text (`set-text`); parameters stay in the text | Accepted 2026-11-27 |
| [018](ADR-018-archive-to-history.md) | Runs and pipelines go to History, never deleted: runs by a fold rule or `run-archived`, pipelines by a move to `.tako/archive/` | Accepted 2026-11-27 |
| [019](ADR-019-all-projects-one-list-runs-as-tabs.md) | All projects in one left list from one new call (E33); open runs are tabs the browser remembers | Accepted 2026-11-27, amended by ADR-027 (2026-11-29) |
| [020](ADR-020-multi-repo-runs.md) | A run can work in several of the user's projects: a chat first, then a stage named `project/agent`; one result per repository | Accepted 2026-11-27 |
| [021](ADR-021-spec-pipeline.md) | A shipped `spec` template: the spec is a file committed with the code, and the product owner verifies the result against it; `feature` stays | Accepted 2026-11-27 |
| [022](ADR-022-builder-v2.md) | The canvas moves, duplicates and repeats blocks through five more E28 ops; parallels stay in Text; the language does not change | Accepted 2026-11-28 |
| [023](ADR-023-usage-estimate-and-budget.md) | New run shows a rough usage estimate from past runs; an optional budget pauses the run between stages | Accepted 2026-11-28 |
| [024](ADR-024-model-and-effort.md) | Model and effort are shown everywhere and chosen per chat turn, per stage for a run, or in the agent file | Accepted 2026-11-29 |
| [025](ADR-025-subagent-cards.md) | A subagent is a card, in the chat and under its stage on the canvas, folded from the stream file, not a block and not an event | Accepted 2026-11-29 |
| [026](ADR-026-linear-ticket.md) | A run can start from a Linear ticket and pin it; an optional local key shows its title and state | Accepted 2026-11-29 |
| [027](ADR-027-rename-runs-and-pipelines.md) | A run's name is a `run-renamed` event, never a folder; a pipeline rename changes its `pipeline` line and its file together | Accepted 2026-11-29 |
| [028](ADR-028-jira-ticket.md) | Linear and Jira share one ticket seam (`tracker` on `ticket`); a Jira URL gives a link, an optional token per site gives title and state | Accepted 2026-11-29 |
| [029](ADR-029-git-panel.md) | A git panel per project reads and writes the main folder through git alone; no events, no history rewriting | Accepted 2026-11-29 |
| [030](ADR-030-run-again-from-a-stage.md) | A run can run again from a stage, in the same log, by one `run-rewound` event; stopped is no longer final | Accepted 2026-11-29 |
| [031](ADR-031-usage-polling-and-daily-budget.md) | Usage numbers come free from `/usage`, polled while the page is visible; a pace line shows the week against a daily share | Accepted 2026-11-30 |
| [032](ADR-032-own-order-in-the-browser.md) | Your own order of tabs, runs, pipelines and projects lives in the browser's saved workspace; needs-you still comes first | Accepted 2026-11-30 |
| [033](ADR-033-conductor-session-and-flow.md) | A chat's agent calls are drawn as a flow folded from its stream; a run Claude conducts is one chat with one inline agent per stage, stage states inferred, never events | Accepted 2026-11-30 |
| [034](ADR-034-add-projects.md) | "Add project" is one panel behind three doors; E56 lists one folder for path completion and sibling repos; E14 takes several paths | Accepted 2026-12-01 |
| [035](ADR-035-desktop-app.md) | `tako app install` generates a thin Tako.app; it starts `tako serve` once, then only opens the page; Quit Tako.app (`tako app stop`) ends it | Accepted 2026-12-01 |
| [036](ADR-036-stop-when-idle-and-quit.md) | An app-started Tako stops 1 minute after its last page closes (E58 presence, `--idle-stop`); every page says "Tako is stopped"; Quit Tako in the rail (E57); every POST checks `Origin` | Accepted 2026-12-02 |
| [037](ADR-037-stay-open-applet.md) | Tako.app is a stay-open AppleScript applet (`osacompile -s`, ad-hoc signed): a Dock dot while Tako runs, Dock Quit sends E57 ("Quit anyway?" on 409), it quits when the server stops; Quit Tako.app goes | Accepted 2026-12-02 |
| [038](ADR-038-text-snippets.md) | Text snippets are `.md` files in `~/.tako/snippets/` and the main folder's `.tako/snippets/`, reached by scope and name (E59 to E64); a Snippets rail view and `#` in the chat and New run boxes insert them; E65 lists the commands and skills a chat can run as `/name` | Accepted 2026-12-02 |
| [039](ADR-039-rules.md) | Two switches go to every Claude process through Tako's `--settings`: no co-author line (`attribution`) and a commit guard (Tako's PreToolUse hook asks before commit, merge, pull, cherry-pick, revert, rebase, am); per project over personal, both on; an `InstructionsLoaded` hook records what loaded; a Rules panel (E66) lists what is in force, Enforced first, then Advice only | Accepted 2026-12-02 |
| [040](ADR-040-make-it-a-must.md) | "Make it a must" turns an advice line into one of five templates (no command, ask before a command, no writes, no reads, no host), pre-picked by a cheap Claude call and confirmed in plain words; compiled to `--settings` rules plus `tako-hook must`; a per-project `sandbox` switch, default off, makes path and host musts hold against programs | Accepted 2026-12-02 |
| [041](ADR-041-own-statuses.md) | A run's own status is a `run-status` event from a personal list in `~/.tako/statuses.json`; a status keeps a run listed until the last one ("Done"); a merged run's chat goes on in a new round | Accepted 2026-12-03 |
| [042](ADR-042-spend-per-agent-and-project.md) | Spend per project and per agent is a fold over the run logs (E74), split by subagent from Tako's own stream files, shown as an estimated share of the weekly window with list-price dollars muted; this week also shows the use outside Tako from the readings; no new event or file | Accepted 2026-12-04 |
| [043](ADR-043-scheduled-runs.md) | A schedule (`~/.tako/schedules.json`) starts a pipeline run through a LaunchAgent `local.tako.schedule.<id>` that runs `tako fire`: at the time or the first wake after, from the working folder as it is, with a required budget; skipped while its last run is open or the daily budget pauses new runs; `caffeinate -i` while it works; E75 to E79 | Accepted 2026-12-04 |
