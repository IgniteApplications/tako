# Research deep dive: five ideas to queue

Architect, 2026-11-29. Ideas #1, #4, #6, #8, #9 from [ideas.md](../ideas.md) "From the tool research". Each gets enough to say build / later / no. Constraint classes: **law** (a Tako rule from the docs), **platform** (git, browser, Claude Code), **code** (how we built it; can change).

## #1 Comment on diff lines, send them to the agent — M, frontend only. **Build it.**

- **Click path.** In any diff (a stage's, a chat turn's, the run's result), click a line and type a comment. Repeat. "Send 3 comments" sends them as one message, `src/a.ts:42: rename this` with the line quoted. At a gate the comments fill Reject's text instead.
- **Exists.** `DiffText.tsx:5` and `diff.ts:6` render every diff, but with no line numbers yet (the hunk header has them). Diffs show in `DetailPanel.tsx:109`, `ChatView.tsx:133` and `ResultPanel.tsx:269`. The ways to send already exist: E5 `answer` on a turn wait, E16 `continue-chat` (`Runner.rakumod:1625`), and gate Reject, whose text becomes the gate's output and the next round's `gate?` input (`Runner.rakumod:1307`, examples.md §7).
- **Contract and log.** No new endpoint, event or language. The sent text lands in `human-answered.text` or `block-continued.message`. Unsent comments are UI drafts, like the chat's `unsent`, never in the log.
- **Real constraints.** E16 is refused once the worktree is merged or discarded (code, api.md §10.4). Rejecting a gate outside a loop stops the run (law, R1), so the comments reach no agent.
- **Risk.** In the run-level result diff, "which agent gets it". Default: the last stage whose `block-finished.files` names the file.
- **Choices.** (a) The target for the whole-run diff. **Default:** the last stage that changed the file, shown and changeable before Send. (b) Comments on deleted lines. **Default:** allowed, sent as `path:~old-line (deleted): text`.

## #4 Git panel for the main folder — M. **Build it, after #1.**

- **Click path.** In the left list, the project's group header gets "Changes". It opens a tab with the branch, ahead/behind, the changed files with their diffs, a commit box ("Draft message" fills it), Commit, Pull, Push and the last 10 commits.
- **Exists.** `Git.rakumod:8` `git-call`. `Worktree.rakumod:75` `busy-git` and `:359` `dirty-files` do the status parsing. E20 is the precedent for git state that is computed on every call and never stored. `ResultPanel.tsx:373` "Ask Claude" is the way out when git refuses. Tabs come from ADR-019 (`workspace.ts`).
- **Contract and log.** New project endpoints, about five: `GET …/git` (status, log), `GET …/git/diff?path=`, `POST …/git/commit {message, files}`, `POST …/git/pull` (`--ff-only` only), `POST …/git/push`. Optionally `POST …/git/draft`. No events: these are project actions, not run actions, and git is the truth for git. No language change.
- **Real constraints.** While a turn works in the main tree, a commit or pull answers 409 (law, api.md §11.2; also git's `index.lock`). Git can prompt for credentials, a GPG pinentry or a hook with no tty (platform), so it runs with `GIT_TERMINAL_PROMPT=0` and shows git's or the hook's output as text. Committing in the user's repo goes beyond `.tako/`, but only on a click, as E21 already does (law, ADR-012).
- **Risk.** Pre-commit hooks (husky, lint) that are slow or fail, plus push auth failures. The UI must show their output and never hang.
- **Choices.** (a) The drafted message. **Default:** on a button press only, a one-shot `claude -p --model haiku` with the staged diff on stdin, cost shown. (b) Staging. **Default:** per-file checkboxes (`git commit -- <paths>`), no hunk staging.

## #6 Browser preview with click-to-annotate — L. **No (as specified). Later: a small "Open the result" slice.**

- **Click path.** In the result panel, "Preview" starts the app's dev server in the run's worktree and shows it in Tako. Click an element, type a note, and it goes to the agent with a selector and a screenshot.
- **Exists.** Chat attachments: paste or drop images (`ChatView.tsx:487`), sent to Claude as `image` blocks (api.md §10.2). So "screenshot plus note" already works by hand. The Host check is at `Server.rakumod:435`.
- **Contract and log.** The notes go as chat messages with attachments, which exist. The dev server is a new kind of long-lived process with no block and no event, so it is a new seam. It also needs a dev command per project, not in the language.
- **Real constraints.** Tako is a page in the user's browser, not a browser (Cursor ships its own Chromium). The app runs on another origin, so Tako cannot read its DOM or pixels (platform, same-origin policy). Serving the app through Tako's origin to get around this would give the app's scripts (npm dependencies included) Tako's API, and E11 starts Claude with any task (law, local-first security, api.md §1). The ways that remain: a snippet inside the user's app, or Tako driving a headless Chrome over CDP. Both are big.
- **Risk.** The security hole above, or a heavy browser-automation dependency.
- **Choices.** (a) Build click-to-annotate at all. **Default:** no. (b) The small slice: "Run the result" starts the project's dev command in the worktree and opens it in a new browser tab. Notes go back as a pasted screenshot. **Default:** yes, later, with the dev command in `~/.tako/projects.json`.

## #8 Run again from a stage, earlier outputs kept — M. **Build it, after #4.**

- **Click path.** On a finished or stopped pipeline run, click a stage and press "Run again from here", with an optional note ("tighter spec"). Earlier blocks keep their results. The stage and everything after it run again as new executions (`spec.2`), in a worktree put back to how it was before that stage.
- **Exists.** `block-started.tree`, the snapshot before each stage (`Runner.rakumod:941`). The loop-round fold that sets blocks back to `pending` (`State.rakumod:243`). Exec numbering keeps old files (runner.md §2). E16 reopening a finished run, with the worktree state reopening by the fold rule (api.md §11.3).
- **Contract and log.** One endpoint, `POST /api/runs/{id}/rerun {block, text?}`. One new event, `run-rewound` (`from`, `blocks`, `tree`, `text`), written before the worktree is put back (write first, then act; recovery redoes the restore). No language change. Every fold learns the rule: blocks named in `run-rewound` go back to `pending`, and cost still counts everything. That means `State.rakumod`, `web/src/fold.ts`, Attention and History.
- **Real constraints.** "Stopped is final" (law as written, runner.md §4) must be amended. A merged or discarded worktree is gone, so 409 (code). The snapshot trees are not referenced by any ref, so `git gc` may prune them after about 2 weeks (platform). Check with `git cat-file -e` and answer 409 if missing. Hand edits in the worktree get a 409 with `dirty_worktree` unless `force`, as E22 does.
- **Risk.** The Raku fold and the TypeScript fold disagreeing after a rewind. Pin both with one shared fixture.
- **Choices.** (a) Same run with one new event, or a new run copied from the old one. **Default:** same run (one log, exec numbers already model a redo). (b) Allowed on stopped runs. **Default:** yes. A gate rejected outside a loop stops the run (R1), and that is the main case for a rerun.

## #9 Automations: start a pipeline on a git event or a schedule — M. **Later (after an R4 allow-list file).**

- **Click path.** In Pipelines, "Automate…" on a template. Pick a trigger: daily at 09:00, a new commit on `main`, or the branch falls behind `origin/main`. Fill in the parameters and a budget. Each trigger starts a normal run in a worktree, and its result waits in the list for Merge.
- **Exists.** E11 create-and-start (`Server.rakumod:1539`). The server already starts actions by itself from the log: `!arm-reset` (`Server.rakumod:1979`). Budgets on E11 (ADR-023). Worktree results that merge only on request (ADR-012). `IO::Path.watch` (`Server.rakumod:254`) can watch `.git/refs`.
- **Contract and log.** A config file `~/.tako/automations.json` (Tako-owned) and two endpoints (list, save). `run-started` gains an optional `trigger {automation, why}`. "Last fired" is folded from those runs, so no second state store. No language change: an automation is a saved run file plus a "when", outside `.tako`.
- **Real constraints.** It fires only while `tako serve` runs and the machine is awake (law, local-first; no cloud, no launchd). Git hooks would write `.git/hooks` (law, Tako writes only its own files), so it watches refs and runs `git fetch` on a timer (platform: network, `GIT_TERMINAL_PROMPT=0`). "Rebase my branch" acts on the main tree, which conflicts with ADR-012 (law). Automations are therefore worktree templates only, never `solo`. The unattended allow-list file of R4 is still unwritten (overview "Open"), so refused permissions pile up as waits.
- **Risk.** Unattended spending, and a list full of runs nobody asked for today.
- **Choices.** (a) Budget required on every automation. **Default:** yes, `five_hour` 20%. At most one open run per automation. (b) Triggers missed while Tako was down. **Default:** skip and show "missed 2", never catch up.

## Recommended order

1. **#1** now: no contract change, and the research idea #7 (reviewer findings as line comments) builds on it.
2. **#4** next: the biggest remaining reason to open VS Code. Its draft-message call can be reused by the research idea #5 (PR).
3. **#8** after that: one event and one endpoint. ADR first, because it amends "stopped is final".
4. **#9** later: needs the R4 allow-list file first. **#6** no; the "Open the result" slice is parked with "Try a result before merging".
