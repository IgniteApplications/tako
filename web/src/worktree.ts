// events -> the run's worktree, exactly as docs/api.md §11.3 folds it. Pure; no React.
import type { Graph, TakoEvent, WorktreeFailedEvent, WorktreeState } from './contract';
import { runEnded } from './fold';

/** One worktree of the run (api.md §11.3, §19.11), plus `into` and `commit` of the merge, for "Merged into main as 0b6e95d". */
export interface Worktree {
  /** The handle of the other project it is in (api.md §19.11); null for the home worktree. */
  project: string | null;
  path: string;
  branch: string;
  base: string;
  /** The commit at the run's end, from the last worktree-committed; null before. */
  end: string | null;
  files: string[];
  state: WorktreeState;
  removed: boolean;
  failed: { step: WorktreeFailedEvent['step']; detail: string } | null;
  /** A worktree-committed with reason "hand edits": what the user changed in the worktree is part of the result. */
  handEdits: boolean;
  /** The last worktree-merged: the user's branch and the new commit on it. */
  merged: { into: string; commit: string } | null;
}

/** A block event: about a block, or a turn of one (api.md §6). */
const aboutBlock = (e: TakoEvent) => e.type.startsWith('block-') || e.type === 'human-answered' || e.type === 'loop-round';

/** The one "has the run ended" rule (api.md §30.1) lives in fold.ts. */
export { runEnded } from './fold';

/** The project a worktree event is about: its handle, '' for home. */
const keyOf = (e: TakoEvent): string => (e.type.startsWith('worktree-') && 'project' in e && typeof e.project === 'string' ? e.project : '');

/** The run's worktrees, one per worktree-created, home first (api.md §19.11); [] for a run in the main tree (Just Claude,
 *  imported, or older). Each is open until a worktree-committed of its project follows the last event of a block that
 *  works there (a block works where its block-started says: `project`, else home). */
export function foldWorktrees(events: readonly TakoEvent[]): Worktree[] {
  const trees = new Map<string, Worktree>();
  const phase = new Map<string, WorktreeState>();
  const committedAt = new Map<string, number>();
  const lastBlock = new Map<string, number>();
  const where = new Map<string, string>();
  events.forEach((e, i) => {
    if (aboutBlock(e) && e.block !== undefined) {
      if (e.type === 'block-started') where.set(e.block, e.project ?? '');
      lastBlock.set(where.get(e.block) ?? '', i);
    }
    // E54 counts as a block event (api.md §30.1 rule 4): the worktree is open until a new worktree-committed.
    if (e.type === 'run-rewound') for (const k of trees.keys()) lastBlock.set(k, i);
    const k = keyOf(e);
    const w = trees.get(k);
    switch (e.type) {
      case 'worktree-created':
        trees.set(k, {
          project: k === '' ? null : k, path: e.path, branch: e.branch, base: e.base,
          end: null, files: [], state: 'open', removed: false, failed: null, merged: null, handEdits: false,
        });
        phase.set(k, 'open');
        committedAt.set(k, -1);
        break;
      case 'worktree-committed':
        if (!w) break;
        w.end = e.commit; w.files = e.files; phase.set(k, 'committed'); committedAt.set(k, i);
        if (e.reason === 'hand edits') w.handEdits = true;
        break;
      case 'worktree-merged':
        if (!w) break;
        phase.set(k, 'merged'); w.merged = { into: e.into, commit: e.commit }; w.failed = null;
        break;
      case 'worktree-discarded':
        if (!w) break;
        phase.set(k, 'discarded'); w.failed = null;
        break;
      case 'worktree-removed':
        if (w) w.removed = true;
        break;
      case 'worktree-failed':
        if (!w) break;
        w.failed = { step: e.step, detail: e.detail };
        // Git refused the merge after its event: nothing changed, the result is as it was.
        if (e.step === 'merge') { phase.set(k, 'committed'); w.merged = null; }
        break;
    }
  });
  // Open while the run goes on, or until its end is committed after the last block event in its project (E16 opens it again).
  const ended = runEnded(events);
  for (const [k, w] of trees) {
    w.state = !ended || (committedAt.get(k) ?? -1) < (lastBlock.get(k) ?? -1) ? 'open' : phase.get(k) ?? 'open';
  }
  return [...trees.values()].sort((a, b) => Number(a.project !== null) - Number(b.project !== null));
}

/** The run's home worktree (api.md §11.3); null for a run in the main tree. */
export function foldWorktree(events: readonly TakoEvent[]): Worktree | null {
  return foldWorktrees(events).find((w) => w.project === null) ?? null;
}

/** E21 is under way: worktree-merged is written before git moves the user's branch (runner.md §12), so the merge is done
 *  only at worktree-removed; a worktree-failed with `merge` puts it back to committed. */
export function merging(w: Worktree): boolean {
  return w.state === 'merged' && !w.removed && w.failed === null;
}

/** Nothing more will be written until the user acts: the live stream can close (api.md §3). A run with worktrees waits
 *  for each worktree-committed after run-stopped, and for worktree-removed or -failed after a merge or discard. */
export function quiet(events: readonly TakoEvent[]): boolean {
  if (!runEnded(events)) return false;
  return foldWorktrees(events).every((w) => {
    if (w.state === 'open') return false;
    const k = w.project ?? '';
    const last = events.findLast((e) => e.type.startsWith('worktree-') && keyOf(e) === k);
    // E21 commits the hand edits, then merges: the stream waits for the merge.
    const handEdits = last?.type === 'worktree-committed' && last.reason === 'hand edits';
    return !handEdits && last?.type !== 'worktree-merged' && last?.type !== 'worktree-discarded';
  });
}

/** api.md §11.1: a pipeline that is one interactive stage and nothing else (Just Claude) works in the main tree;
 *  every other run Tako starts gets its own worktree. */
export function worksInMainTree(graph: Graph): boolean {
  const [only, ...rest] = graph.blocks;
  return rest.length === 0 && only?.kind === 'stage' && only.interactive;
}

/** "0b6e95d": a commit as git shows it short. */
export function shortCommit(commit: string): string {
  return commit.slice(0, 7);
}
