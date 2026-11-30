# ADR-030: A run can run again from a stage, in the same log, by one `run-rewound` event; stopped is no longer final

Status: accepted 2026-11-29. Decided by the maintainer the same day: the
same run plus one new event, not a copy; allowed on stopped runs too. He
answered [api.md](../api.md) §30.6 the same day: all five defaults. Facts:
[constraint check](../notes/rerun-constraints.md).

## Context

A stage often goes wrong because of something the human could have said
earlier ("tighter spec"). Today the only fix is a new run, which repeats
and pays for every earlier stage. A gate rejected outside a loop stops the
run (R1), and runner.md §4 says a stopped run is final. That rule is in our
docs only, not in an ADR. Every stage already records its tree before it
starts (`block-started.tree`), and exec numbers already model a redo.

## Decision

- **One endpoint, one event.** E54 `POST /api/runs/{id}/rerun {block, text?, force?}`
  writes `run-rewound` (`from`, `blocks`, `tree`, `text`), then puts the
  worktree back, then the run goes on. Write first, then act; recovery
  redoes the restore.
- **The server computes `blocks`**: the containers around the stage, the
  stage, and every later block in source order. The folds only apply the
  list, the same way they apply `loop-round`. Exec numbers and cost keep
  counting.
- **Stopped is final until E54.** "Has the run ended" is the last of
  `run-finished`, `run-stopped`, `run-rewound`. E54 holds `runner.lock`, so
  no event of an ended process can land after the run reopens.
- **The worktree is put back** with `read-tree -m -u NOW <tree>` on a
  copied index, then the setup again. Ignored files stay. Hand edits get
  `409 dirty_worktree` unless `force`. Each stage's tree is pinned by
  `refs/tako/<id>/<block>.<exec>`.
- **The note is the stage's last input**, not a task suffix. The rerun
  starts a fresh session. Only runs in one worktree, only when finished or
  stopped, never a run archived by hand (restore first).

## Consequences

- Amends runner.md §4 ("stopped is final") and §2, §3, §6, §12 (done 2026-11-29).
- Two folds and eight "has the run ended" helpers must agree. One rule per
  language and one shared fixture (`web/fixtures/bugfix-rerun/`) pin them.
- Tako writes refs under `refs/tako/` in the user's repository, as it
  already writes `refs/heads/tako/<id>`. They are removed with the worktree.
- Just Claude, imported, pre-worktree and multi-repo runs answer 409.
- Old executions stay readable (E9, E10). A run's cost includes the abandoned ones.

## Revisit when

Users want to rerun a run that works in the main folder or in several
repositories. Or the fork session proves better than fresh. Or loops are
written around stage and gate often enough that reruns are rare.
