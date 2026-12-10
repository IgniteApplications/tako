# Files panel: which limits are real

Constraint challenger, 2026-12-10. Maintainer ask: "view per run / pile, highlight modified files, show which agent modified if possible". Research idea #2 ([ideas.md](../ideas.md) line 43). Measured on this machine: git 2.54.0, Rakudo 2026.11, Claude Code 2.1.332.

**PROBLEM.** "Which agent modified" looks like it needs new recording. It doesn't. Every stage and every chat turn already leaves a diff file and a git tree in the log. The stream adds the subagent. Only shell-command writes and the user's own edits during a turn cannot be told apart.
**SOLUTION.** A read-only Files panel: new GET endpoints only, no new event. The tree comes from `git ls-files`, search from `git grep`, and "changed by" is folded from the diffs and streams that already exist.
**NEXT.** The maintainer answers the three questions at the end.

## Ledger

| # | Limit | Bucket | Verdict |
|---|---|---|---|
| 1 | Two writers on one file overwrite each other. An edit the user makes during a turn lands in that turn's diff | problem law | real. A snapshot diff (runner.md §7) cannot say who typed |
| 2 | Files written by a shell command (`sed -i`, formatter, `npm install`) have no file list | problem law | real. The stream holds only the command text. The stage or turn diff still catches them |
| 3 | Attribution needs a new record | our code today | false. `block-finished.files` plus `blocks/<id>.<exec>.diff` (Runner.rakumod:1495-1513). `turn-N.diff` (Runner.rakumod:2594). Trees in `block-started`, `block-continued` and `block-waiting` `turn` (api.md:806-807) |
| 4 | A snapshot diff cannot split subagents, so a conducted run (ADR-033, every stage a subagent of one chat) has one author | our code today | half. Stream `tool_use` Edit/Write/MultiEdit/NotebookEdit carry `file_path` and `parent_tool_use_id` (read today at Projects.rakumod:585,633; web chat.ts:46) |
| 5 | Changes to ignored files (`.env`, `dist/`) never appear | our code, decided | real by choice. The snapshot is `add -A` and honours `.gitignore` (Git.rakumod:144-148) |
| 6 | Live updates need a recursive file watch | platform | false need. Raku `IO::Path.watch` is not recursive on macOS: it caught 1 of 3 writes (top level only). Polling is cheap: `git status --porcelain=v2 -z` takes 10-30 ms, `git ls-files --cached --others --exclude-standard` takes 27 ms for 1,712 files and skips 46,650 in node_modules |
| 7 | Find-in-files needs ripgrep | our environment | false. `rg` is not on PATH for Tako (`/bin/sh -c 'command -v rg'` → none; in zsh it is a shell function that runs the claude binary). `git grep -n -I --untracked` takes 48 ms here and honours `.gitignore` |
| 8 | A run's files can be browsed after the run | our code, decided (ADR-012 clean-up) | only while the worktree exists. After merge or discard only the `.diff` files remain, plus the end commit. A discarded end commit is unreferenced and `git gc` prunes it after `gc.pruneExpire` (2 weeks by default) |

## Findings

1. **"Who changed it" is already on disk.** A stage's or turn's file list is in `block-finished.files` or in the diff headers. No new event. A worktree run gets it per stage. A main-folder chat gets it per turn.
2. **Subagent level comes from the stream, Bash level from the diff.** Name the subagent when a stream Edit/Write `tool_use` names it. A file in the diff with no such call is shown as "changed by a command in <stage>". This is the only attribution a conducted run has.
3. **Main folder and "pipeline".** In the main folder a turn's diff includes your own IDE edits made during that turn (law). Label these files "changed during Claude's turn", not "by Claude". A pipeline has no worktree. Its only tree is the project's main folder, where `git status` shows every uncommitted change, not one run's changes.
4. **Performance and search need nothing new.** List the tree lazily, one folder at a time, from `git ls-files`. Show ignored folders such as node_modules collapsed and greyed (`--others --ignored --directory`, 16 ms). Refresh on run events, on window focus, and on a poll while the panel is visible. Detect binary files with git's rule (a NUL byte in the first 8 KB) and cap the size shown. Search with `git grep`.
5. **Raw serving is a cross-site-scripting hole; traversal is easy to block.** The server already checks Host and Origin (Server.rakumod:607-615). But a repository's `.html` or `.svg` served raw at Tako's origin runs its script with Tako's power to POST runs. E18 already serves attachments that way (`%TYPES` at Server.rakumod:120-125, used at :3422). Send text only as JSON. Send images with `Content-Security-Policy: sandbox` and `nosniff`. Check every path with `.resolve` plus a root-prefix test: measured, it catches `../` and symlinks that point out of the tree. Git stores a symlink as mode 120000, so show it as "link → target".

## Candidates (lowest blast radius first)

1. **Conservative.** No panel. Add a per-stage file list to the existing Result and Changes views, folded from `files` and the diffs (a new function in an existing module).
2. **Recommended: a read-only Files panel.** GET tree, file and search endpoints for a run's worktree or a project's main folder, plus a "changed by" fold. Open files in the builder's CodeMirror, read-only. No event, no language change. New dependencies: `@codemirror/search` and the language packs (only `commands`, `language`, `lint`, `state` and `view` are installed today).
3. **Editing, next slice.** Save with a `version` (sha256, the E62 pattern). Refuse while a turn is working in that tree, the same rule as the Git panel (ADR-029). After the run ends, ADR-012's hand-edit commit already covers worktree edits.

## Maintainer questions

1. "pile" means pipeline? **Default:** a pipeline row opens its project's main folder and highlights uncommitted changes, without per-agent attribution.
2. Editing in v1? **Default:** no. Read-only plus "Open in editor", with editing as the next slice (candidate 3).
3. How detailed should "which agent" be? **Default:** always the stage or turn, and the subagent when the stream names one.
