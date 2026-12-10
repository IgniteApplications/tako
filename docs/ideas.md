# Ideas (parked, not decided)

Parked ideas. Built ones are at the bottom, one line each.

## Open

- **Security fix, do soon: E18 attachments serve repository .html/.svg raw at Tako's origin** (constraint check 2026-12-10, [files-panel-constraints.md](notes/files-panel-constraints.md) finding 5): `%TYPES` (Server.rakumod:120-125) sends `text/html` and `image/svg+xml` at :3422, so a script in an attached file runs with Tako's power to POST runs. Send them with `Content-Security-Policy: sandbox` + `X-Content-Type-Options: nosniff`, or as a download (`Content-Disposition: attachment`).
- **Rewind and @-mentions in chat** (maintainer, 2026-12-01; parked 2026-12-04, not needed yet): both in README "Not built yet". (1) Rewind: pick an earlier message, drop everything after it, optionally roll the worktree back (Claude Code: Esc Esc, `/rewind`). (2) `@` autocompletes files and folders (E56 can feed it) and `@agent-name`. Rewind is the bigger win; check how `claude -p --resume` forks from an earlier message; architect + challenger first.
- **Connectors for other AI providers** (maintainer, 2026-11-27; README says "coming soon"): today every chat and stage runs through Claude Code (lib/Tako/Claude.rakumod is the only performer). ACP checked 2026-12-01 (docs/notes/acp-constraints.md): keep Claude direct, add one ACP v1 performer. Wanted: Codex, Gemini CLI, GitHub Copilot (check an ACP adapter exists). Needs an ADR. Parked until he wants a non-Claude agent.
- **Real parallel running** (maintainer, 2026-11-28; parked from Builder v2, ADR-022): a `parallel` runs its blocks one after another, read-only (R2, runner.md:376), so the canvas offers no parallel. Run the blocks at once (own worktree each, or still read-only), then `wrap-parallel` and "Run in parallel with…" on the canvas.
- **Snippet variants** (maintainer, 2026-12-02): one snippet, several variants ("check all repos" → "check all <project> repos"). Likely a placeholder such as `{repos}` with saved values, picked on insert (ADR-038 "Revisit when"). Until then: one snippet per variant with a shared title start.
- **Desktop launcher on Linux and Windows** (maintainer, 2026-12-01; partly built): macOS is done (ADR-035 to ADR-037). Missing: a Linux `.desktop` file and a Windows shortcut.
- **Try a result before merging** (PO note, 2026-11-26; partly built): an "Open worktree" (in the IDE) or "Run the result" action in the result panel, since worktrees live in `~/.tako/worktrees/…`. Also still missing: undo a Discard. Leftover worktrees are listed (E13 `orphans`) but removed by hand. The "Open the result" slice from research #6 is parked here.
- **Pick the framework when starting an existing run** (PO note, 2026-11-26): imported and hand-written runs start with the project default; E4 already takes `framework`, the Start panel has no dropdown.
- **Keep the human review step small** (Air reception, 2026-11-25; partly built): a gate shows one diff, the stage's goal and approve/reject. Missing: a cap on how many gates can wait at once.
- **Open the whole `.tako` file from the run canvas** (UX review 2026-11-25; partly built): the builder's Text panel shows a pipeline's whole file (ADR-017); a run's stage panel still shows only the block's own line.
- **Builder: re-ticking an input keeps its place** (UX, 2026-11-27): E28 `connect` appends, so untick + tick moves `context` to the end of `<- …` and shows as a git diff. Insert run inputs in parameter order (Builder.rakumod).
- **A broken `~/.tako/NAME.tako` hides the shipped one too** (backend QA, 2026-11-27): only a broken project `.tako/` file blocks the shipped template of its name; a broken home file is skipped silently. Also: a mangled `pipeline` line claims only its file name (regex in Runs.rakumod).
- **Server builds a new run while holding its lock** (QA, 2026-11-28): `!create` (E11) parses, checks and makes the worktree under `$!lock`, so every other request waits. Do the slow parts outside the lock, re-check under it.
- **usage.jsonl grows forever** (QA, 2026-11-28): every reading and call cost is appended; Estimate.rakumod folds the whole file again whenever it changes. Fold from the last byte offset, or keep only the windows that count. Not urgent.
- **Per-stage "back to agent file" while a general model is set** (QA, 2026-11-29): one stage can't be reset to "from agent files" (needs "explicitly default" in `stages`). Also: switching tabs in the instant a wait auto-opens can leave its panel closed (unverified).
- **E43 `still_named` reads every run's `run.tako` by regex under the lock** (QA, 2026-11-29): a ready run whose run.tako defines its own pipeline of that name is listed by mistake (Server.rakumod `!still-named`). Use the fold's `pipeline` instead.
- **E42/E31 keep a runner open on a stopped run** (QA, 2026-11-29): `!with-runner` caches a runner for any started run, so `runner.lock` stays held after a rename or archive of a stopped run. Close the runner after writing.
- **A place to set up tracker tokens before the first ticket** (UX, 2026-11-29): Linear key and Jira tokens are only reachable from a run's Ticket menu or New run's hint. A small "Accounts" entry (rail foot or settings) listing Linear and Jira sites.
- **§29.14 rows out of date** (QA, 2026-11-29): `git-call` now has timeout/detach/absolute git, `invoke` takes `:input`; existing callers have no default timeout (decide). The E4/E11 busy refusal still says "main tree … or press Stop".
- **A subagent's tool request shows twice** (UX, 2026-11-30): §25.4 "shown twice, answered once" (card and chat approval line); with several agents the second copy sits below the fold. Consider showing it once, on the card (amends §25.4).
- **Windows CI is red** (2026-11-30): the `raku (windows-latest)` job fails in Run Tests (allowed by `continue-on-error`). Reproduce on a Windows machine or VM before claiming Windows support.
- **Keep the Mac awake while a run works** (QA, 2026-12-01): the Mac sleeps after 1 minute without input, even while agents run. `tako serve` could hold `caffeinate -i` only while a run or chat works. Today only the tests do (TakoTest.rakumod).
- **Personal commands in Tako chats** (probe V28, 2026-12-02): chats start with `--setting-sources project,local`, so `~/.claude/commands` don't load (personal skills do, as `/tako-user:<name>`). Load them through Tako's plugin so the `/` picker lists them.
- **Quit dialog: run names and chats** (react-engineer, 2026-12-02): E57's 409 rows carry the project name, not its id, and nothing marks a chat, so "Quit anyway?" shows the run id, not a renamed run's name, and general wording about chats. Add the project id and a chat flag (§37.4).
- **Answer waits from the phone** (Paperclip, 2026-12-04): approve a gate, answer a question or set a status from a phone on the same network; Tako listens on 127.0.0.1 only, so this needs a pairing token and a security review first.
- **Spend per agent and per project** (Paperclip, 2026-12-04; **queued 1st**, maintainer 2026-12-04): Tako's usage line and budgets count per run and per day; add a view of which agents and projects use the most of the window.
- **Spend ranges on a summer-time change day** (backend QA, 2026-12-04): `today`, `week` and `30d` use now's UTC offset (Rakudo's `$*TZ` is fixed), so today's midnight can be an hour off on a change day; `all` is fixed. Needs the offset at any instant (native `localtime`, Windows too), which touches all of Tako.
- **Spend of a cut-off turn** (backend QA, 2026-12-04): a killed turn's open messages are counted in the next turn's share. Drop them at `system/init` once a probe shows whether the resumed session's `total_cost_usd` includes the killed turn.
- **A hand-written schedule `days` value is listed but never counted** (UX, 2026-12-06): `days: "every day"` typed into schedules.json shows in the Schedules list but is neither fired, counted in `! N` nor announced. read-schedules should reject an unknown `days` with a 409, as it does for a missing `time` (ADR-045).
- **"unhandled Failure detected in DESTROY" noise in tests** (backend QA, 2026-12-10): t/39-builder-v2.rakutest:503 (test code) and Claude.rakumod:440 `exec-totals` print it; the runner lock one is fixed (`so $fh.lock(...)`).
- **Check runner.lock semantics in one process** (CI repro, 2026-12-10): t/63 showed a second Runner on a run whose lock the server holds behaving differently on macOS (symlinked TMPDIR) than on Linux, and its release possibly dropping the server's lock. Confirm whether `IO::Handle.lock` is flock- or fcntl-like on each OS and that no server path opens a second Runner on a held run.

## From the tool research (2026-11-29)

**Decided 2026-11-29** (maintainer, defaults in [research-deep-dive.md](notes/research-deep-dive.md)): queued after Jira in the order #1 → #4 → #8. #9 later (needs the unattended-command allowlist, runner R4, first). #6 click-to-annotate dropped (same-origin); a small "start the dev server, open it in a new tab" later.

Looked at JetBrains Air, n8n, Conductor, Cursor 3, GitHub Agent HQ and Imbue Sculptor. Ranked by "never open VS Code"; 11 ideas skipped because Tako has them or they are parked above. Sources in each line.

2. **Files panel: browse, search, open, edit** (Air [tools](https://www.jetbrains.com/help/air/tools.html); M): a tree, find-in-files and the builder's CodeMirror editor, per project and per run's worktree. Read-only v1 designed 2026-12-10 (ADR-048, api.md §49); editing is the next slice.
3. **Terminal tab in the main folder or a run's worktree** (Air, [Conductor](https://www.conductor.build/docs/guides/parallel-agents/run-multiple-claude-code-sessions); L): xterm.js plus a pty behind the server, 127.0.0.1 only; needs a security review.
5. **Push and open a PR from the result panel, with CI status** (Conductor, Cursor 3, GitHub Agent HQ; M): `gh pr create`, then checks and review comments, "Fix it" opens a chat.
7. **Reviewer findings as line comments you accept or dismiss** (Air [agentic review](https://www.jetbrains.com/help/air/agentic-review.html); S, builds on #1).
9. **Automations: start a pipeline on a git event or schedule** (**queued 2nd**, maintainer 2026-12-04: scheduled pipeline runs first) (Air Automations; M): rebase when behind main, update docs, keep CLAUDE.md current. Later: needs the R4 allow-list file first.

## Built

- Own `claude` CLI, never API keys — ADR-011 (hard rule, 2026-11-26)
- Transcript / chat view per block — ADR-011, stage shown as a conversation from E12 (2026-11-26)
- `tako import <session>` — ADR-008 (2026-11-25)
- Selectable framework per run or project — ADR-013 (2026-11-26)
- Build pipelines by drag and drop — ADR-014 (2026-11-26)
- Run each run in its own git worktree — ADR-012 (2026-11-26)
- Make framework ready — ADR-015 (2026-11-26)
- Edit task texts and parameters in the builder — ADR-017 (2026-11-27)
- Status in the run list, project in every header — ADR-016, ADR-019 (2026-11-27)
- UI styling pass — commits 89085e0, 2bff9c5 (2026-11-27)
- Multi-repo runs — ADR-020 (2026-11-28; limits in README "Not built yet")
- Shipped `spec` pipeline — ADR-021 (2026-11-28)
- Project list hygiene — commits 478be74, 490e8b1 (2026-11-28)
- Builder v2 — ADR-022 (2026-11-28)
- Usage estimate and budget per run — ADR-023 (2026-11-28)
- Import a Claude Code session from the UI — commit a2ad1f6 (2026-11-28)
- Model and effort per chat and stage — ADR-024 (2026-11-29)
- Subagents as their own cards — ADR-025 (2026-11-29)
- Start a run from a ticket — ADR-026 Linear, ADR-028 Jira (2026-11-29)
- Research #1 Comment on diff lines — commit 70c2091 (2026-11-29)
- Research #4 Git panel — ADR-029 (2026-11-29)
- Research #8 Run again from a stage — ADR-030 (2026-11-30)
- Poll the usage numbers automatically — ADR-031 (2026-11-30)
- Daily share of the weekly usage — ADR-031 (2026-11-30)
- Visible "Attach…" button — commit f9111ec (2026-11-30)
- Reorder by drag and drop — ADR-032 (2026-11-30)
- Draw what happened — ADR-033 (2026-11-30)
- Conductor session — ADR-033 (2026-11-30; from the UI, not `tako run`)
- Desktop icon (macOS) — ADR-035, ADR-036, ADR-037 (2026-12-01 to 2026-12-02)
- Text snippets — ADR-038 (2026-12-02)
- A failed schedule shows outside Pipelines — ADR-045, in the Runs `! N` and a line atop Runs (2026-12-06)
- Desktop notification and `(N) Tako` in the tab title when a run waits (research #10) — ADR-046 (2026-12-06 to 2026-12-08; with no page open, tako fire opens the page)
- A page tako fire opens shows a banner for what opened it (`new=1`); a dot on the tab icon; a bell hint in the Schedule panel — ADR-046 (2026-12-08)
- Priority and to-dos per run and pipeline — ADR-047 (2026-12-10)
- Files panel, read-only, with "changed by" per stage and subagent — ADR-048 (2026-12-10)

## Dropped

- Research #6 Browser preview with click-to-annotate — dropped 2026-11-29 (same-origin; research-deep-dive.md #6)
