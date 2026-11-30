# ADR-012: Every pipeline run works in its own git worktree; Tako commits the result and merges it only on request

Status: accepted 2026-11-26. Points 1 to 4 decided by the maintainer; the
location and the hand-edit rules after the PO review of the same day.

## Context

The maintainer wants to work only from Tako. A second session in a busy repository
gets a `409` today (ADR-009: one editing run per project), so they go back
to VS Code. The real law is one working turn per working tree (ADR-011).
The probe ([notes/worktree-probe.md](notes/worktree-probe.md)) measured a
route that gives each run its own tree without touching the user's.

## Decision

- **Who** (maintainer). A pipeline run works in its own worktree on branch
  `tako/<run-id>`. A run that is one `interactive stage` and nothing else
  ("Just Claude") stays in the main tree, next to the user's IDE.
- **Where.** `~/.tako/worktrees/<project-id>/<run-id>`, outside the
  project: IDE search, `tsc` and jest scan the main folder and would pick
  up worktrees inside it (PO risk 2).
- **Base** (maintainer). A snapshot commit of the user's tree as it is now, uncommitted
  and untracked work included (`commit-tree` on `HEAD`). Their tree, index and
  stash are untouched.
- **Result** (maintainer). At the run's end Tako commits the end state on the
  branch, as one commit over the base, and shows the whole-run diff.
  "Merge into <branch>" appears only when `merge-tree` finds no conflict;
  otherwise the UI lists the files and the user merges by hand (`git cherry-pick`).
  No PRs.
- **Merge rule.** Only the run's change (base → end) is applied, as one
  commit on the user's current branch, through `git merge --ff-only`. If any file
  the run changed is modified, staged, or untracked in their tree: `409`
  naming the files. Their other uncommitted files stay as they are. For
  those files and for conflicts, "Ask Claude to merge it" opens a Just
  Claude chat in the main folder.
- **Hand edits.** Edits the user made in the worktree after the end are
  committed as a new end (`reason: "hand edits"`) before a merge. Discard
  and Clean up refuse while such edits exist (`dirty_worktree`) unless
  the user confirms (`force`).
- **Clean-up** (maintainer). The worktree stays until merged or discarded. Both
  remove the worktree and delete the branch. Discard keeps the end commit
  id in the log.
- **Setup.** Copy what the base lacks: `.claude/`, `.mcp.json`,
  `CLAUDE.local.md`, `.worktreeinclude` paths. Clone `node_modules`
  (`cp -c`; Linux `--reflink=auto`). Symlink only what
  `worktree.symlinkDirectories` names. A failure is `cannot-start` on the
  block that needs the tree.
- **One working turn per working tree** replaces one editing run per
  project. Six events: `worktree-created`, `-committed`, `-merged`,
  `-discarded`, `-removed`, `-failed`. Endpoints E19 to E22.

Contract: [api.md](../api.md) §11, [runner.md](../runner.md) §12.

## Consequences

- The log stays the only truth. Every ref or folder change follows its
  event; git objects made before it are invisible. E20's merge check is a
  live git query, never stored.
- Two pipeline runs and a chat can edit one project at once. Inside one
  run, R2 still holds.
- Agent files, `.tako/`, plans and attachments are read from the main tree
  by absolute path. V13 and V14 (runner.md §10) are not verified yet.
- Disk: clones are free on APFS, a full copy on ext4. E13 shows a count of
  worktrees, not their size. `tako run` leaves its result on the branch.
- Tako writes worktrees only under `~/.tako/`, which it owns. `.tako/.gitignore`
  needs no `worktrees/` line. A clone needs the project and `~` on one volume.

## Revisit when

The maintainer wants a run to start from the last commit instead, a merge needs a
conflict view in Tako, or `cp -c` on `node_modules` proves too slow.
