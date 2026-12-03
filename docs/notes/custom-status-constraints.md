# Your own status for runs and chats: which limits are real

Constraint challenger, 2026-12-03. Checks the limits behind ADR-041 / [api.md](../api.md) §42 (own status per run or chat). Claude probes used Claude Code 2.1.332 with a scratch `HOME`, `ANTHROPIC_BASE_URL=http://127.0.0.1:9` and an invalid key, so no call reached a model: $0. Nothing under the real `~/.claude` or `~/.tako` was read.

**PROBLEM.** "Resume after 5 weeks in review" fails for two reasons, and only one of them is Claude's. (1) Claude Code deletes a transcript once it has had no activity for `cleanupPeriodDays` (default 30). The cleanup is run by the maintainer's own Claude Code sessions, never by Tako's. (2) After a merge, Tako refuses to continue the chat. That is our code: `--resume` finds a session from any folder (measured).
**SOLUTION.** Raise `cleanupPeriodDays` (one setting, which Claude's own help text suggests). Tako shows "resumable until" from the transcript's age. The status event copies the `run-renamed` pattern. It must also keep a run with a status out of History, and the runner must be released after the write.
**NEXT.** The maintainer answers the three questions at the end. Then the architect fixes §42.

## Findings

1. **Claude Code deletes sessions that have been idle for 30 days. Tako's own calls never delete them. The maintainer's other Claude Code sessions do.** *Platform property, measured.*
   - Help text in the binary: "`cleanupPeriodDays`: Days to keep transcripts on this computer before automatic cleanup (default: 30; minimum 1)". It also says "To keep transcripts for a long time, set a large number (e.g. 3650 for ~10 years)".
   - The cleanup scans *every* folder under `~/.claude/projects/` and compares each file's mtime with now − N days.
   - Probe: two transcripts went into `projects/-tmp-other/`, one with its mtime set to 2026-10-20. Then `claude -p hi` ran from another folder:
     - with `--setting-sources project,local` (Tako's flags, ADR-006, Claude.rakumod:235), both files stayed;
     - with default settings, the old file was deleted and the fresh one stayed.
   - The binary says why: "Skipping retention cleanup: userSettings source is disabled (--setting-sources) and no enabled source provides cleanupPeriodDays."
   - A resumed turn appends to the same file (probe: it grew from 292 B to 109 KB and its mtime moved). So any turn restarts the 30-day clock. Only a run that sits idle is at risk.
   - Tako degrades openly when a session is gone. It writes `block-continued` with reason `session-lost`, then starts fresh with a recap: the first message and the last reply, each cut to 1,800 characters (Runner.rakumod:2207-2240). The work survives, but the conversation does not.
   - Tako already reads `~/.claude/settings.json` for `model` (Claude.rakumod:114-118). Reading `cleanupPeriodDays` the same way gives the expiry date.
2. **After a merge, the end of "make more changes" is our code. Claude does not stop it.** *Our code today; the probe contradicts a platform limit we assumed.*
   - E16 refuses a merged or discarded worktree: "The worktree of this run is gone" (Runner.rakumod:1947-1949, api.md:893-897). It also refuses a `stopped` run (Runner.rakumod:1951-1952).
   - Probe: a session stored under `projects/-tmp-other/` was resumed with `--resume <id>` from a different cwd. The `init` line came back with that `session_id`, and new turns went to the original file. An unknown id fails at once ("No conversation found with session ID").
   - So a removed worktree does not stop `--resume`. What is real is what the conversation remembers: it names paths under `~/.tako/worktrees/<p>/<id>/`, which are gone.
   - Before a merge, a run in review keeps its worktree and `tako/<id>` (api.md:1038). That blocks nothing: E21 needs only an idle main tree (api.md:1058), and the git panel works on the main folder only (ADR-029). Disk shows only as a folder count (api.md:1202-1206).
3. **An event can be written to a finished, stopped or archived run today. The cost is a runner that stays open.** *Law (one writer) plus our code.*
   - `archive`, `ticket` and `rename` take `runner.lock` and call `$!log.append` directly. That skips `!emit`, which drops every event after `run-stopped` (Runner.rakumod:245-249, 432-454). A status event is the same three lines.
   - `!with-runner` caches a runner for any started run (Server.rakumod:2813-2820). The lock then stays held: the QA note at ideas.md:22. Marking twenty finished runs would leave twenty runners open.
   - A `ready` run already gets a runner for one call only, with `LEAVE .release` (Server.rakumod:2816-2819). Using that path for ended runs is the fix.
   - The status event must join `@NOT-A-START` (State.rakumod:62, fold.ts:269), or a status on a `ready` run makes recovery start it. It must also be skipped when `updated` is set, as `run-renamed` is (State.rakumod:355, fold.ts:283). Otherwise a status change counts as activity.
4. **"Keeps the run listed under its status" breaks against auto-History.** *Our code, decided (ADR-018).*
   - Rule 2 sends a run to History by itself when its worktree is `merged`, or when a main-tree run is `finished`, as Just Claude is after Done (api.md:2227-2233).
   - So both "Merged to dev" runs and finished chats leave the list with no click.
   - `run-restored` already beats rule 2 ("a restore stays", api.md:2240). A status that is not the last one ("Done") needs the same rank in the History fold, on both sides (State.rakumod, fold.ts).
5. **Part of this exists already. Reality hooks are possible later.** *Information.*
   - Today: E42 rename takes up to 80 characters of free text (Server.rakumod:1800-1806). A name like "In review · login fix" is a $0 stopgap. "Done may archive" is E31. ADR-032 shows that a browser-only choice is an option, but it would not travel with the run.
   - Claude Code keeps its own `custom-title`, `tag` and `pr-link` records (`prNumber`, `prUrl`, `prRepository`) in the transcript. It also has `--from-pr` ("Resume a session linked to a PR"). These come from `claude --help` and the strings in the binary. Tako does not see them today.
   - Later options, not designed here:
     - git: after E50's 5-minute fetch, `merge-base --is-ancestor <end> origin/dev`. Squash merges defeat this check; E20's tree-equality `applied` is the existing answer for that case.
     - a PR's state via `pr-link` plus `gh`. `gh` is **not installed** on this machine (`which gh`: not found).

## Ledger

| # | Limit | Bucket | Evidence |
|---|---|---|---|
| 1 | Transcripts are deleted after `cleanupPeriodDays` (default 30) with no activity | Platform, measured | binary help text; scratch-HOME probe (finding 1) |
| 2 | Tako's own calls never run that cleanup; the user's sessions do | Platform + our choice (ADR-006) | probe with `--setting-sources project,local`; Claude.rakumod:235 |
| 3 | `--resume` needs the session's original cwd | **Not real** (measured on 2.1.332) | probe (finding 2); runner.md:516 says only where the file is stored |
| 4 | No chat after merge, discard or stop | Our code | Runner.rakumod:1947-1952, api.md:893-897 |
| 5 | One writer per run log | Law (decided) | Runner.rakumod `self!lock`; Server.rakumod:2813 |
| 6 | Side events need a runner that stays open | Our code (QA bug) | Server.rakumod:2813-2820, ideas.md:22 |
| 7 | Merged runs and finished main-tree runs go to History by themselves | Our code (decided, ADR-018) | api.md:2227-2233 |
| 8 | Status is derived, never an event | Decided for *derived* status only (ADR-016 "no status event"); a status the user sets is a user fact, like `run-renamed` (ADR-027) | ADR-016 Consequences |

## Candidates by blast radius

1. **A setting:** `cleanupPeriodDays: 3650` in the maintainer's `~/.claude/settings.json`. This removes risk #1 for his own machine today.
2. **A function in an existing module:** read `cleanupPeriodDays` next to `user-model` and show "resumable until <transcript mtime + N>" on a run with a status. Release the runner after a side write on an ended run (ideas.md:22).
3. **A new event type:** `run-status`, written like `run-renamed`. It joins `@NOT-A-START`, does not set `updated`, and a status that is not the last one keeps the run out of History. E16 after a merge (resume with cwd = the main tree) is a separate choice for §42.

The conservative option is still open: rename is a $0 stopgap that works today (finding 5).

## Only the maintainer knows

1. **Have you set `cleanupPeriodDays`, and how long does a run really sit in review?** Not read, by rule. Over 30 days with the default, the conversation is lost and only the recap remains.
2. **How does a pipeline run become a PR today?** Is it Tako's Merge (E21) and then a push from the main folder, or a push of `tako/<id>`? With E21, the worktree is gone and E16 refuses, so "more changes after feedback" needs E16 to work after a merge.
3. **After feedback, do you need the same conversation, or is a fresh chat with the PR comments and the recap enough?** If a fresh chat is enough, findings 1 and 2 shrink to showing the expiry date.

Dropped: 3 findings. A branch checked out in Tako's worktree cannot be checked out in the main folder (git, unverified here). Tabs are addresses only, so closing one changes nothing on the server (ADR-019:31-44). An imported run cannot be continued (api.md:893).
