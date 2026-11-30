# Run again from a stage: which limits are real

Constraint challenger, 2026-11-29. Checks the limits behind research idea #8 ([research-deep-dive.md](research-deep-dive.md) "#8"). Git probes ran in scratch repos under the session scratchpad, git 2.54.0 (Apple Git-157). The Claude probe used Claude Code 2.1.332 with haiku, $0.02 in total.

**PROBLEM.** "Stopped is final" is only in our docs (runner.md:158, api.md:248, api.md:420). It is in no ADR and not in overview "Decided". The real rule underneath is smaller: events from a process that was ended must not land after the run opens again. Today one guard enforces it, `!emit` (`Runner.rakumod:225-228`). That guard drops every non-worktree event once the log holds any `run-stopped`, so a rerun as sketched would write nothing.
**SOLUTION.** Keep the sketch, with three fixes. (1) A rerun takes `runner.lock`, so the runner that stopped is gone. (2) Pin each `block-started.tree` with a ref under `refs/tako/` (measured: this survives `git gc --prune=now`). (3) Put the worktree back with a two-tree `read-tree` on a temporary index (measured: it keeps `.env` and `node_modules`). The sketch names 4 places that read the log to decide state. There are 2 folds plus 8 "has the run ended" helpers.
**NEXT.** The maintainer answers the three questions at the end. Then the architect writes the ADR.

## Ledger

| # | Limit | Bucket | Verdict |
|---|---|---|---|
| 1 | A stopped run never opens again | Our docs today (runner.md:158, api.md:248, :420) | Candidate. E16 already reopens a finished run (`State.rakumod:213`, `fold.ts:118`) |
| 2 | Events of an ended execution must not change the reopened run | Problem law | Real. Neither fold checks `exec` (`State.rakumod:163-237`, `fold.ts`), so a late `block-finished` of `spec.1` would mark `spec.2` done |
| 3 | Snapshot trees can be pruned | Platform property | Real, measured. Removed by a cheap ref |
| 4 | A gc in the MAIN repo prunes a worktree's trees | Platform property | Real, measured (one shared object store) |
| 5 | `git notes` can pin a tree | Folklore | False, measured |
| 6 | Restoring a tree loses ignored files | Depends on the command | Lost with `git clean -fdx`. Kept with a two-tree `read-tree`. Measured |
| 7 | A rerun must resume the old session | Our assumption | False. A new exec always gets a fresh session today (`Runner.rakumod:930`). A fork with an id Tako chooses also works (measured) |
| 8 | The main case is "a gate rejected outside a loop stops the run" | Our docs (R1, runner.md:342) | Partly. R1 already names the fix in the language: a loop around the stage and its gate |

## Findings

### 1. "Stopped is final": our docs. Six things depend on it (our code today)

- **The guard.** `!emit` (`Runner.rakumod:225-228`) uses `.first({ .<type> eq 'run-stopped' })`. It must become "the last `run-stopped` comes after the last `run-rewound`". The law in ledger row 2 is then kept by the lock: E-rerun takes `runner.lock` (runner.md §6), which the stopping runner holds until its processes are gone.
- **Recovery.** `Runner.rakumod:612` skips runs whose fold is `stopped`. This works once the fold clears `final` on `run-rewound`. But `recover-worktree` (`Runner.rakumod:1567`) takes the *first* `run-stopped`. A run stopped again after a rerun would never get its end commit made by recovery. It must take the last one.
- **Live view.** E3 answers 204 when `run-over` is true (`Server.rakumod:1286`). `run-over` returns True at the first `run-stopped` (`Server.rakumod:387`). An `EventSource` that gets 204 never reconnects, so the open tab freezes after a rerun. The client also stops following at `endsRun` (`data.ts:265`, `App.tsx:419`).
- **E21 merge and the worktree state.** A worktree is open while a block event follows its last commit (`State.rakumod:143`, `:368-370`; `worktree.ts:24`). Unless `run-rewound` counts as a block event, the run shows `committed`, ready to merge, between the rewind and the first `block-started`.
- **Auto-archive.** A stopped run whose worktree is merged or discarded goes to History by itself. A rerun refuses it anyway, because the worktree is gone. A stopped run the user archived by hand needs a rule: does a rerun restore it?
- **Budget auto-resume.** Not affected. `pauseOf` (`budget.ts:15`) and `!arm-reset` act only on paused runs.

### 2. Snapshot trees: prunable, and a gc in the main repo prunes them (platform property, measured)

- `git rev-parse --git-common-dir` in the worktree prints `main/.git`, so there is one object store. After `git gc --prune=now` in the MAIN repo, the worktree's tree is gone: `T2 PRUNED by main-repo gc`.
- A plain `git gc` keeps a fresh tree (`default gc: fresh T survives`). After the objects were dated 3 weeks back: `aged T3 PRUNED by default gc (2 weeks)`.
- What starts a gc: `git commit`, `git fetch` and `git merge` run `gc --auto` / `maintenance run --auto` (`maintenance.auto` defaults to true, `gc.auto` to 6700 loose objects, `man git-config`). That includes Tako's own E21 `merge --ff-only` and the ADR-029 auto-fetch. Every snapshot adds loose objects, which brings that threshold closer.
- **`git notes` does not pin**: `notes: T4 PRUNED`.
- **A ref pins**: `git update-ref refs/tako/r1/s2.1 <tree>` gives `T5 survives gc --prune=now`. `refs/heads/` refuses it (`trying to write non-commit object … to branch`). `git log --all` ignores a ref that points at a tree, and `git branch -a` does not show it.
- **Cost:** one `update-ref` per stage. The precedent exists: Tako already writes `refs/heads/tako/<id>` (`Worktree.rakumod:316`). **Clean-up:** delete `refs/tako/<id>/` with one `git update-ref --stdin` at `worktree-removed`. The orphan scan (`Worktree.rakumod:56`) also lists the `refs/tako/<id>` of deleted run folders.
- **No rebuild from the diffs.** `blocks/*.diff` are written without `--binary` (`Git.rakumod:122`), so they cannot bring back binary files.
- Without a pin, the sketch's fallback (`cat-file -e`, then 409) holds for about 2 weeks. That makes the pin a choice, not a must (question 3).

### 3. Putting the worktree back (measured, 7 ways)

Setup: tracked `a.txt`. Stage 1 adds `s1.txt`. `T2` is the snapshot taken before stage 2. Stage 2 changes `a.txt`, removes `s1.txt`, adds `s2.txt` and builds `dist/out.js`. `.env` and `node_modules/` are ignored.

| Way | Result |
|---|---|
| `read-tree -u --reset T2` (real index) | Does not match T2: `s2.txt` stays, because the real index never knew it |
| `checkout T2 -- .` | Does not match. Stages `s1.txt` in the real index |
| `read-tree` of NOW into an empty temporary index, then `-m -u NOW T2` | Fails: `Entry 'a.txt' not uptodate` (the index has no stat info) |
| `checkout` + `git clean -fdx` | Matches, but **deletes `.env` and `node_modules`** |
| **Temporary index = copy of the real index + `add -A` (as `snapshot` does), then `read-tree -m -u NOW T2`** | **Matches.** `.env`, `node_modules` and `dist/` are kept. The real index is untouched. Git refuses if the tree changed between the two steps |
| The same, with a hand edit made after the last commit | Matches, and the **hand edit is lost without a word**. Use E22's `dirty_worktree` check first |
| The same, after stage 2 removed `.env` from `.gitignore` | `.env` is **deleted**, because it was in NOW. Fix: run the worktree setup again after the restore. It copies only what is missing (runner.md §12) |

Kept on purpose, but surprising: ignored output of later stages (`dist/`, packages that `npm install` added) stays after the rewind. In multi-repo runs, `block-started.trees` must be put back the same way.

### 4. Sessions: fresh is today's rule; a fork is possible (our code today, measured)

- Every new execution gets `new-session-id()` (`Runner.rakumod:930`). That covers loop rounds and the `afresh` choice (`Runner.rakumod:1325`). A rerun as `spec.2` with a fresh session is the same path. The note goes into the first message, like the recovery text (`Runner.rakumod:1294-1296`).
- Measured: `claude -p --resume A --fork-session --session-id B` answers with `session_id` B. A later `--resume B` answered `'PELICAN'`, the word told to A. So a fork keeps the context, and Tako still picks the id before the process starts.
- A fork has a downside. The old session remembers edits that the rewind took away, so the agent believes in files that are no longer there. **Default: fresh.**

### 5. Folds: 2 full folds and 8 "has the run ended" helpers (our code today)

- **Full folds:** `State.rakumod` `fold`. It is also used by `Runs.rakumod:261` and Attention (`Attention.rakumod:71`), so those three agree. Then `web/src/fold.ts`.
- **Helpers that read raw events for `run-stopped`:** Raku `Runner.rakumod:227`, `:1567`, `Server.rakumod:383`. TS `archive.ts:9-13`, `worktree.ts:27-29`, `subagents.ts:58`, `data.ts:265`, and `status.ts:109` through the state. `history.ts:99-102` labels executions by loop round and must also name a rerun.
- `Estimate.rakumod:32` decides no state. Rerun executions just count as more samples. The orphan scan reads no events.
- Lower risk: one "run is open" rule per language, used by every helper, plus one shared fixture log, as the sketch proposes.

## Candidates by blast radius

1. **Language as it is (no change).** For the main case (R1), write the loop around the stage and its gate. Then "spec rejected, try again" is already a new round with the reason as input. It does not help a run that is already stopped.
2. **New function plus a ref (needed by every option):** `snapshot` also writes `refs/tako/<id>/<block>.<exec>`, and the restore from finding 3 goes in `Git.rakumod`.
3. **New event `run-rewound` on the same run (the sketch).** Changes the `!emit` guard, the lock, 2 folds and 8 helpers.
   **Missing from the option set:** a *new run* from `{run, block}`. Its base would be `commit-tree <block-started.tree> -p <old base>`. The worktree branch then references that tree, so no `refs/tako` is needed after the start. "Stopped is final" and all 10 places stay as they are. The cost: copying the earlier outputs, and two rows in the list.

## Only the maintainer knows

1. Does "run again with a note" keep the agent's old conversation (a fork), or start clean with the note? Clean is today's rule and the default.
2. Same run (one log, `spec.2`), or a new run linked to the old one? Same run touches 10 places. A new run touches none, but shows two rows.
3. How long after a run do you rerun: the same day, or weeks later? Within about 2 weeks, the `cat-file -e` → 409 fallback is enough and `refs/tako` can wait.

Dropped: 3 findings (old end commits become unreferenced after a rerun; rerunning a stopped run must wait for its end commit; the semantics of `git push --mirror` for `refs/tako`).
