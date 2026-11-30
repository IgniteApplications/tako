// Lookups on the stage graph (api.md §4). Pure; no React.
import { isContainer, type Block, type BlockFileKind, type GateBlock, type Graph, type TakoEvent } from './contract';

export function findBlock(blocks: readonly Block[], id: string): Block | null {
  for (const b of blocks) {
    if (b.id === id) return b;
    const inner = isContainer(b) ? findBlock(b.children, id) : null;
    if (inner) return inner;
  }
  return null;
}

/** The file a block's `line` refers to: the nearest enclosing `use`'s file, else the pipeline's. */
export function lineFile(graph: Graph, id: string): string {
  const walk = (blocks: readonly Block[], file: string): string | null => {
    for (const b of blocks) {
      if (b.id === id) return file;
      if (isContainer(b)) {
        const found = walk(b.children, b.kind === 'use' ? b.file : file);
        if (found !== null) return found;
      }
    }
    return null;
  };
  return walk(graph.blocks, graph.file) ?? graph.file;
}

/** The loops around a block, outermost first. */
export function loopsAround(graph: Graph, id: string): string[] {
  const walk = (blocks: readonly Block[], loops: string[]): string[] | null => {
    for (const b of blocks) {
      if (b.id === id) return loops;
      if (isContainer(b)) {
        const found = walk(b.children, b.kind === 'loop' ? [...loops, b.id] : loops);
        if (found !== null) return found;
      }
    }
    return null;
  };
  return walk(graph.blocks, []) ?? [];
}

/** The execution of a block whose results are on disk: its latest block-finished. */
export function latestFinishedExec(id: string, events: readonly TakoEvent[]): number | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === 'block-finished' && e.block === id && e.exec !== undefined) return e.exec;
  }
  return null;
}

/** The id prefix a block's refs are read with: inside a `use`, a ref names a block of the same used
 *  pipeline, so `review` in `fix/ok` is `fix/review`. */
function resolve(graph: Graph, from: string, ref: string): string | null {
  const slash = from.lastIndexOf('/');
  const prefixed = slash === -1 ? ref : from.slice(0, slash + 1) + ref;
  if (findBlock(graph.blocks, prefixed)) return prefixed;
  return findBlock(graph.blocks, ref) ? ref : null;
}

export interface GateInput { block: string; kind: BlockFileKind }

/** What a gate shows: each input that names a block, its diff for `<- x.diff`, else its output
 *  (`<- qa` is `qa.output`, syntax.md). Inputs that name a parameter have nothing to show. */
export function gateInputs(graph: Graph, gate: GateBlock): GateInput[] {
  return gate.inputs.flatMap((i) => {
    const block = resolve(graph, gate.id, i.ref);
    return block === null ? [] : [{ block, kind: i.result === 'diff' ? 'diff' : 'output' }];
  });
}

/** runner.md R1: a rejected gate starts another round when a loop around it tests that gate; otherwise the run stops. */
export function rejectRetries(graph: Graph, gateId: string): boolean {
  return loopsAround(graph, gateId).some((id) => {
    const loop = findBlock(graph.blocks, id);
    return loop?.kind === 'loop' && resolve(graph, loop.id, loop.until.block) === gateId;
  });
}

/** The execution of a block that has started and not finished: its live text is worth showing (api.md §9.4).
 *  A `block-continued` after its finish is a stage continued as a chat (E16): unfinished again. */
export function unfinishedExec(id: string, events: readonly TakoEvent[]): number | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.block !== id || e.exec === undefined) continue;
    if (e.type === 'block-finished' || e.type === 'block-skipped') return null;
    if (e.type === 'block-started' || e.type === 'block-continued') return e.exec;
  }
  return null;
}

/** A `run-rewound` naming the block came after its last execution (api.md §30): it is pending again, and its last
 *  execution is no longer current. It stays readable in the history (`review.2`). */
export function rewoundSince(id: string, events: readonly TakoEvent[]): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === 'run-rewound' && e.blocks.includes(id)) return true;
    if (e.block === id && e.exec !== undefined) return false;
  }
  return false;
}

/** The execution of a stage worth showing as a conversation: the one at work, else the latest finished one. */
export function shownExec(id: string, events: readonly TakoEvent[]): number | null {
  return unfinishedExec(id, events) ?? latestFinishedExec(id, events);
}

/** Each event that may leave text in an execution's stream file unsent: a turn begins (`block-continued`), or ends
 *  (a wait, Stop, Done). E12 is opened again on each, after the last line held: a stream that ended early (a run
 *  reopened by E16 whose server stream ended at once) still delivers the turn's text once the turn is over. */
export function liveReopens(id: string, exec: number, events: readonly TakoEvent[]): number {
  return events.filter((e) => e.block === id && e.exec === exec && (
    e.type === 'block-continued' || e.type === 'block-waiting' || e.type === 'block-interrupted' || e.type === 'block-finished'
  )).length;
}
