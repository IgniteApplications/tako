// Run again from a stage (api.md §30): which blocks go back, which tree is put back, E54's checks as the server makes
// them (the recorded server uses them), and when the panel offers it. Pure; no React.
import { isContainer, type Block, type Graph, type RunStatus, type TakoEvent } from './contract';
import { foldArchived } from './archive';
import { fold } from './fold';
import { findBlock, loopsAround, rejectRetries } from './graph';
import { foldWorktree, foldWorktrees, worksInMainTree } from './worktree';

/** The blocks switched off at the start: they stay skipped and are never named (api.md §30.2). */
export function switchedOff(events: readonly TakoEvent[]): Set<string> {
  return new Set(events.flatMap((e) => (e.type === 'block-skipped' && e.reason === 'switched off' ? [e.block] : [])));
}

const contains = (b: Block, id: string): boolean => isContainer(b) && b.children.some((c) => c.id === id || contains(c, id));

/** api.md §30.2: the containers around the stage, the stage, and every block after it in source order (depth first, nested
 *  ones too). Blocks switched off at the start are left out. */
export function rerunBlocks(graph: Graph, stage: string, off: ReadonlySet<string>): string[] {
  const out: string[] = [];
  let after = false;
  const all = (b: Block) => {
    if (off.has(b.id)) return;
    out.push(b.id);
    if (isContainer(b)) b.children.forEach(all);
  };
  const walk = (blocks: readonly Block[]) => {
    for (const b of blocks) {
      if (after) all(b);
      else if (b.id === stage) { after = true; all(b); }
      else if (contains(b, stage)) { out.push(b.id); walk(isContainer(b) ? b.children : []); }
    }
  };
  walk(graph.blocks);
  return out;
}

/** api.md §30.3: the `tree` of the stage's first `block-started` since it last went back to `pending` (the run's start, a
 *  `loop-round` of a loop around it, a `run-rewound` naming it). Not its latest: an `afresh` snapshots a failed attempt's
 *  leftovers. Null when it has not started since, or its start names no tree. */
export function treeBefore(graph: Graph, events: readonly TakoEvent[], stage: string): string | null {
  const loops = loopsAround(graph, stage);
  let tree: string | null = null;
  let started = false;
  for (const e of events) {
    const back = e.type === 'run-started'
      || (e.type === 'loop-round' && loops.includes(e.block))
      || (e.type === 'run-rewound' && e.blocks.includes(stage));
    if (back) { tree = null; started = false; continue; }
    if (e.type === 'block-started' && e.block === stage && !started) {
      started = true;
      tree = e.tree ?? null;
    }
  }
  return tree;
}

/** The run works in several repositories (`run-started.projects`): not in this slice (api.md §30.5). */
const severalRepos = (events: readonly TakoEvent[]): boolean => {
  const started = events.find((e) => e.type === 'run-started');
  return started?.type === 'run-started' && Object.keys(started.projects ?? {}).length > 0;
};

/** The run's worktree was merged or discarded: nothing to put back (api.md §30.5). */
const gone = (events: readonly TakoEvent[]): boolean => {
  const state = foldWorktree(events)?.state;
  return state === 'merged' || state === 'discarded';
};

/** The panel offers "Run again from here" on a stage of a pipeline run that is finished or stopped and has run that stage.
 *  Not on an imported run or Just Claude (no worktree of their own), a run in several repositories, or one put in History
 *  by hand, or one whose worktree was merged or discarded (api.md §30.5). Every other refusal is the server's. */
export function offersRunAgain(graph: Graph, events: readonly TakoEvent[], block: Block, status: RunStatus, imported: boolean): boolean {
  return (status === 'finished' || status === 'stopped') && block.kind === 'stage' && !imported && !worksInMainTree(graph)
    && !severalRepos(events) && foldArchived(events)?.by !== 'user' && !gone(events)
    && events.some((e) => e.type === 'block-started' && e.block === block.id);
}

/** An E54 refusal that clears by itself (api.md §30.5): another process holds `runner.lock`, or the stop is still ending
 *  (the worktree not committed yet). The user may try again at once. The server says so with `code: "busy"`; a server
 *  without the code is read by its words. */
export function clearsByItself(code: string | null, message: string): boolean {
  if (code !== null) return code === 'busy';
  return /runner\.lock|another process|tako run in a terminal|not committed yet|still ending/i.test(message);
}

/** What the recorded server cannot read from the log: git's side (api.md §30.5). */
export interface GitFacts {
  /** `git status --porcelain` of the worktree: files changed by hand after the run ended. */
  handEdits: readonly string[];
  /** `git cat-file -e <tree>` fails. */
  treeGone: boolean;
}

export interface RerunRefusal { status: 400 | 409; error: string; dirtyWorktree?: string[]; code?: 'busy' }

/** E54's checks in their order (api.md §30.5), or null when it may write `run-rewound`. Each refusal writes nothing. */
export function rerunRefusal(
  graph: Graph, events: readonly TakoEvent[], body: { block?: unknown; text?: unknown; force?: unknown }, git: GitFacts,
): RerunRefusal | null {
  const no = (error: string, status: 400 | 409 = 409): RerunRefusal => ({ status, error });
  const stage = typeof body.block === 'string' ? findBlock(graph.blocks, body.block) : null;
  if ((body.text !== undefined && typeof body.text !== 'string') || (body.force !== undefined && typeof body.force !== 'boolean')) {
    return no('Body: block (a stage id), text and force optional.', 400);
  }
  if (stage?.kind !== 'stage') return no(`${String(body.block)} is not a stage of ${graph.pipeline}.`, 400);
  const run = fold(graph, events);
  if (run.status !== 'finished' && run.status !== 'stopped') {
    return no(`Run is ${run.status}. Stop it first, then run again from a stage.`);
  }
  const trees = foldWorktrees(events);
  if (trees.length === 0) return no("Run again needs the run's own worktree; this run worked in your main folder.");
  if (severalRepos(events)) return no('This run works in several repositories. Run again works only in a run with one.');
  const home = trees.find((w) => w.project === null) ?? trees[0];
  if (home.state === 'merged' || home.state === 'discarded') return no(`The worktree of this run is gone: it was ${home.state}.`);
  if (home.state !== 'committed') {
    return { ...no('The worktree of this run is not committed yet. Wait for the stop to end, then run again.'), code: 'busy' };
  }
  if (foldArchived(events)?.by === 'user') return no('Restore it from History first.');
  const name = stage.name ?? stage.id;
  const tree = treeBefore(graph, events, stage.id);
  if (tree === null) return no(`The stage ${name} never started here. Run again from a stage that ran.`);
  if (git.treeGone) return no(`The snapshot from before ${name} is gone (git removed it). Start a new run instead.`);
  const blocks = new Set(rerunBlocks(graph, stage.id, switchedOff(events)));
  for (const [b, v] of run.blocks) {
    if (blocks.has(b) || v.status === 'done' || v.status === 'skipped') continue;
    return no(`Block ${b} did not finish. Run again from it, or from a stage before it.`);
  }
  for (const [b, v] of run.blocks) {
    if (blocks.has(b) || findBlock(graph.blocks, b)?.kind !== 'gate' || v.verdict !== 'rejected' || rejectRetries(graph, b)) continue;
    return no(`The gate ${b} was rejected. Run again from a stage before it.`);
  }
  if (git.handEdits.length > 0 && body.force !== true) {
    return {
      status: 409,
      error: `You changed files in the worktree after the run ended: ${git.handEdits.join(', ')}. They are lost if you run again. Merge to keep them, or run again anyway.`,
      dirtyWorktree: [...git.handEdits],
    };
  }
  return null;
}
