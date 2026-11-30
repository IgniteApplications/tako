# Worktree probe (2026-11-26)

Claude Code 2.1.332, git 2.54.0, macOS (APFS). Scratch repos, plus local clones of two real repositories (a Kotlin backend and a web frontend). The maintainer's real repos were only read. API cost: $0.126, over the $0.05 cap (one Bash-tool call cost $0.12).

**The limit that isn't real:** "one editing run per **project**" (ADR-009:24, api.md §9.3 step 2). The law is one working turn per **working tree** (ADR-011:59). The Runner already keeps the run folder apart from the tree it changes (`Runner.rakumod:23-24`, `dir` and `repo`). A worktree per pipeline run keeps the rule as it is. Only its key changes.

## Constraints I am treating as fixed

| Constraint | Bucket | Evidence |
|---|---|---|
| Two agents editing one tree mix their diffs | Law of the problem | R2, runner.md:304 |
| One branch can be checked out in only one worktree, so each run needs its own branch | Platform (git) | `git worktree add ../x main` → `fatal: 'main' is already used by worktree` |
| A worktree holds only what a commit holds. Ignored files never come along | Platform (git) | A fresh worktree lacked `.env`, `node_modules`, `.claude/settings.local.json`, the uncommitted edit and the untracked files |
| Claude Code reads `.claude/settings.json` only from the cwd. It reads `settings.local.json` from the main repo root | Platform (Claude Code) | `--debug-file`, offline (`ANTHROPIC_BASE_URL=127.0.0.1:9`, $0): in the worktree, the main repo's `settings.local.json` model was used. Its `settings.json` was "missing file … shop-wt/.claude/settings.json" |
| A session file stays under the cwd it was created in. `--resume` finds it from any cwd | Platform (Claude Code) | A session made in `shop-wt2` resumed from `shop`, and from an unrelated dir after `git worktree remove`. Its lines were appended to the original file, each with the new `cwd` |
| One editing run per project (`409`) | Merely our code/docs today | ADR-009:24, api.md:158, :588. Change the key to "per working tree" |
| Plan and attachment paths are relative to the repo | Merely our code today | `Runner.rakumod:914` (`plansDirectory`), `Server.rakumod:743`. In a worktree, the plans would land in the worktree and the attachments would not be found |
| `tako sessions` reads one Claude project folder | Merely our code today | `Session.rakumod:19-27`. It misses `<repo>--claude-worktrees-<name>` |

## Findings

1. **The user's uncommitted work can come along.** Make Tako's snapshot tree (`Git.rakumod` `snapshot`), then `git commit-tree <tree> -p HEAD`, then `git worktree add -b tako/<id> <path> <commit>`. Measured: the worktree had the edit and the untracked files. The main tree, its index and the stash list were unchanged. Per-stage diffs work inside the worktree: `--git-path index` gives that worktree's own index.
2. **What breaks at once.**
   - Untracked `.claude/settings.json` in two real repos (a Kotlin backend with 288 allow rules, another service with 147). Stages run with `--permission-prompts none` (`Claude.rakumod:194`), so every `mvn`/`gradle` call would be denied. Fix: copy that file into the worktree.
   - `node_modules` is missing, so npm stages fail. Maven and Gradle keep their caches in `~/.m2`/`~/.gradle`; `target/` and `build/` are rebuilt. The cost of a cold build is **unverified**.
   - None of the 28 worktrees of the Kotlin backend has a `.env`.
   - The MCP lookup in `~/.claude.json` is keyed by the main path (`Claude.rakumod:443`), so pass the main path there.
3. **Copy, symlink, or Claude Code's own support.** `cp -cR node_modules` (an APFS clone): 6.8 s for 51,728 entries, free space unchanged. A symlink is instant, but `npm install` in the worktree would write into the main tree's copy. The maintainer's own frontend worktrees: 7 hold real `node_modules`, 4 hold symlinks.
   Claude Code has `-w [name]`: it creates `.claude/worktrees/<name>` on branch `worktree-<name>` and locks it. Its base is `worktree.baseRef`, default `fresh` = origin/<default-branch>, not HEAD. It is made per process, and Tako needs the path before the process exists. Not the tool, but Tako can read its settings: `worktree.symlinkDirectories`, `.worktreeinclude`.
4. **Location.** A worktree inside the main tree that is not ignored gets added as a gitlink (`160000`) to the main tree's snapshot. So a chat in the main tree would see it as a change. Fix: add `worktrees/` to the `.tako/.gitignore` that Tako already writes (`Runner.rakumod:71`). The maintainer already keeps 28 + 12 worktrees nested in `.claude/worktrees/`.
5. **Merging back, disk and time.** `git merge-tree --write-tree <branch> tako/<id>` names the conflicting files without touching any tree (exit 1). `git apply --3way` into a dirty tree refuses: "does not match index". It is safe, but it does not help. `git worktree add`: 0.20 s for 1,865 files (21 MB), 0.36 s for 2,300 files (62 MB). The worktree's `.git` is a 4 KB file, and objects are shared. The disk is 94 % full (28 GiB free).

**Chat stays in the main tree.** The user chats about the code open in their IDE. Only pipeline runs get a worktree. A stage continued as a chat (E16) stays in its run's worktree. A resume must start with cwd = that worktree. If the worktree is gone, Tako recreates it from the branch or refuses.

## Questions only the maintainer can answer

| Question | Recommended default | What the answer changes |
|---|---|---|
| Should a run start from your last commit, or from your tree as it is now? | Now, uncommitted work included (finding 1) | With "now", your WIP becomes the base commit. Merging back must then bring only the run's own change (base → end) |
| How do you get the result? | Tako commits the end on `tako/<run-id>` and shows the diff. "Merge into <branch>" only when `merge-tree` finds no conflict; otherwise the conflicting files are listed and you merge yourself. No PR | Whether Tako needs a merge or conflict view now |
| When is a worktree removed? | Keep it until merged or discarded. Then `git worktree remove`, and delete the branch after the merge. `node_modules` is copied with `cp -c` | Disk use (28 GiB free), and whether E16 can still continue a merged run |

## V13 and V14 (2026-11-26)

Claude Code 2.1.332, a scratch repo `shop` with the worktree `shop/.tako/worktrees/r1` (cwd) and the run folder `shop/.tako/runs/r1/` in the main tree. Cost: $0.004 (one real haiku call). Everything else ran offline for $0: `ANTHROPIC_BASE_URL` pointed at a small local fake of the Messages API that logs each request and answers with scripted tool calls (Read, Write). The permission checks and the plan path are decided inside the CLI, so a scripted model tests them exactly.

**V13 — refuted.** `--settings '{"plansDirectory":"<main tree>/.tako/runs/r1/plans"}'` from the worktree:

- The debug file: `[ERROR] plansDirectory must be within project root, with no backslash in its path off Windows: …/shop/.tako/runs/r1/plans`.
- The request then says `create your plan at /Users/you/.claude/plans/make-a-plan-floating-thunder.md`. The setting is dropped without any sign in the stream.
- A symlink `.tako/runs/r2/plans` inside the worktree, pointing to the main tree: the same error, and the Write went to `~/.claude/plans/`.
- Relative `.tako/runs/r1/plans` from the worktree: the plan was written to `…/worktrees/r1/.tako/runs/r1/plans/make-a-plan-functional-waterfall.md`. `git status --ignored` in the worktree: `!! .tako/runs/`.
- An absolute path inside the cwd (main tree): written there.

Fallback: `plansDirectory` is `<repo>/.tako/runs/<id>/plans`, the tree the run works in. Tako copies the plans into the project's run folder before it removes the worktree.

**V14 — refuted.** A stage with `-p --permission-mode acceptEdits --permission-prompts none --setting-sources project,local`, cwd = the worktree, reading `…/shop/.tako/runs/r1/attachments/note.txt` and `x.png`:

| Run | Read | Write into the attachments dir |
|---|---|---|
| Worktree, no extra flag | Denied: "Path is outside allowed working directories"; in `permission_denials` | — |
| Main tree, no extra flag (today) | Allowed | — |
| Worktree, `--add-dir <attachments dir>` | Allowed, text and image | **Allowed** (`acceptEdits` covers added directories) |
| Worktree, `--settings '{"permissions":{"allow":["Read(/<attachments dir>/**)"]}}'` | Allowed, text and image | Denied |
| Same rule, real haiku | Allowed, reply `SECRET-TXT-42`, $0.004 | — |

The flag Tako adds: the read-only rule `Read(//<absolute attachments dir>/**)` in the stage's `--settings` JSON (the same JSON as `plansDirectory`). `--add-dir` also works, but it lets a stage change the attachments. A chat in a worktree is unverified; there the denied read would become a `tool` wait.
