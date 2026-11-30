# ADR-020: A run can work in several of the user's projects, a chat first, then a stage named `project/agent`

Status: accepted 2026-11-27. Direction and all five choices in
[api.md](../api.md) §19.15 by the maintainer (2026-11-27). V21 and V22
(runner.md §13) were verified 2026-11-27 (V22: `--add-dir` is passed again
on every resume); phase 1 is built.

## Context

The maintainer works in the backend repository and delegates part of a
feature to the frontend engineer of the frontend repository. Today that is
two runs, the spec carried by hand. The [probe](notes/multi-repo-probe.md)
found that Tako already passes agents apart from the cwd, that a subagent
always runs in the session's cwd, and that every frontend agent name also
exists, drifted, in the backend repository. `in` per block was deferred
until a pipeline spans two repositories (building-blocks.md:85): this is
that evidence.

## Decision

- **Handle.** A project is named by its folder name in `.tako` form
  (`shop-web`), from Tako's project list (E13 `handle`); a clash takes the
  parent folder in front. Resolved once and frozen in `run-started.projects`.
- **Phase 1, Just Claude with a second repository.** E11 `projects`. The
  chat stays in the home main tree; per project `--add-dir`, its agents
  inline as `<handle>-<name>` with a line naming their repository, and its
  path and `CLAUDE.md` in a frozen `append.md`. A working turn holds every
  main tree it can write. No new event, no language change.
- **Phase 2, a stage in another project.** The performer may be
  `PROJECT/AGENT` (also in agent defaults and `start` values). That stage
  works in the run's worktree of that project, made right before its first
  block. `block-started` and every `worktree-*` event gain `project`; the
  fold gives `worktrees`, one per repository.
- **One result per repository**, merged, discarded and cleaned up on its own
  (E19 to E22 take `project`). The run needs you until all are settled.
- **One row.** A run is listed under its home project only, with the
  other projects' badges.

## Consequences

- The log stays the only truth: every project path is frozen in
  `run-started` before any process starts; each worktree follows its event.
- The language keeps 12 items. The performer gains one form; the deferred
  `in` per block is replaced, not admitted.
- No atomic merge across repositories (git cannot): one may be merged while
  the other waits, and the run says so.
- A phase 1 chat edits the other project's main tree, as Just Claude edits
  its own; the busy check now reads other projects' runs (run memo).
- Two facts were verified 2026-11-27 (runner.md V21, V22): the home copy wins
  a same-named agent (the prefix keeps them apart), and `--add-dir` is passed
  again on every `--resume`.

## Revisit when

A chat needs to add a repository mid-conversation, a skill or a `run`
command must run in another project, or the maintainer needs both results
merged as one.
