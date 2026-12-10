// events -> state, exactly as docs/api.md §6 and docs/runner.md §4 define it. Pure; no React.
import {
  isContainer,
  type Block, type BlockStatus, type BlockWaitingEvent, type Graph, type HumanAnsweredEvent,
  type LimitWaitEvent, type OwnStatus, type RunStatus, type RunStatusEvent, type TakoEvent,
} from './contract';

export interface Totals { cost: number; duration: number; tokens: number }

export interface BlockView {
  status: BlockStatus;
  /** The block-waiting event the human still has to answer. */
  wait: BlockWaitingEvent | null;
  /** The answer already written, while the runner has not moved the block yet. */
  answered: HumanAnsweredEvent | null;
  /** Sums over the block's block-finished events; `cost` also over a chat's turn waits (api.md §6). */
  totals: Totals;
  /** A chat is open on the block (api.md §10): from a turn-carrying block-started or block-continued until it is done. */
  chat: boolean;
  /** The user pressed Stop; Claude's turn has not ended yet (display only). */
  interrupted: boolean;
  /** The latest execution's number (runner.md §2), 0 before any; never reset, so the next is `exec + 1` (api.md §30.1). */
  exec: number;
  /** How many `run-rewound` named the block (api.md §30): "run again 1" on a loop's header and in the history. */
  again: number;
  /** Loops only: the current round, null before the loop has begun. */
  round: number | null;
  /** Loops only: the round before the current one and the verdict that ended it. */
  lastRound: { round: number; verdict: string | null } | null;
  /** The verdict of the block's latest block-finished in this round. */
  verdict: string | null;
  /** Who actually works: `performer` (or a run's `command`) of the latest block-started. */
  performer: string | null;
  /** The handle of the other project its latest block-started worked in (api.md §19.11); null for home. */
  project: string | null;
  /** The time of the latest block-started: a running block counts its elapsed time from it. */
  startedAt: string | null;
  /** The block's latest event was a limit-wait: it is still `running`, but waits for the usage limit to reset.
   *  Display only (api.md §6); cleared by the block's next event. */
  limitWait: LimitWaitEvent | null;
  /** Tako is stopped while the block runs: on hold, its clock still. Display only (api.md §37.5): set by `onHold` over a
   *  fold, never by the fold itself. */
  held?: boolean;
  /** What the latest launch of the current execution asked for (api.md §24.5): its block-started, or a chat turn's
   *  block-continued (`chat` true). Null on runs from before, which record none. */
  asked: Asked | null;
  /** What Claude really ran, from the latest block-finished or turn wait; null before, or when the stream named none.
   *  Cleared by the next turn start. */
  model: string | null;
}

/** A launch's `model_requested` and `effort_requested` (api.md §24.3); `effort` null: none, Claude Code picks. */
export interface Asked { model: string; effort: string | null; chat: boolean }

export interface RunView {
  status: RunStatus;
  blocks: ReadonlyMap<string, BlockView>;
}

interface Index {
  all: Block[];
  byId: Map<string, Block>;
  /** Loop id -> every block inside it, nested ones too. */
  inside: Map<string, Block[]>;
  /** Block id -> the loops that contain it. */
  loopsOf: Map<string, string[]>;
}

function descendants(block: Block): Block[] {
  return isContainer(block) ? block.children.flatMap((c) => [c, ...descendants(c)]) : [];
}

function index(graph: Graph): Index {
  const all: Block[] = [];
  const loopsOf = new Map<string, string[]>();
  const walk = (blocks: Block[], loops: string[]) => {
    for (const b of blocks) {
      all.push(b);
      loopsOf.set(b.id, loops);
      if (isContainer(b)) walk(b.children, b.kind === 'loop' ? [...loops, b.id] : loops);
    }
  };
  walk(graph.blocks, []);
  const inside = new Map(all.filter((b) => b.kind === 'loop').map((b) => [b.id, descendants(b)]));
  return { all, byId: new Map(all.map((b) => [b.id, b])), inside, loopsOf };
}

type Own = BlockView;

export function fold(graph: Graph, events: readonly TakoEvent[]): RunView {
  const ix = index(graph);
  const own = new Map<string, Own>(
    ix.all.map((b) => [b.id, {
      status: 'pending', wait: null, answered: null, totals: { cost: 0, duration: 0, tokens: 0 },
      round: null, lastRound: null, verdict: null, performer: null, project: null, startedAt: null, limitWait: null,
      chat: false, interrupted: false, asked: null, model: null, exec: 0, again: 0,
    }]),
  );

  const ending = runEnding(events);
  let paused = false;
  /** What `loop-round` gives a block inside its loop, and `run-rewound` each block it names (api.md §30.1 rule 1):
   *  exec and cost kept; a loop starts its rounds again. */
  const reset = (id: string) => {
    const c = own.get(id);
    if (!c) return;
    c.status = 'pending'; c.wait = null; c.answered = null; c.verdict = null; c.limitWait = null;
    c.chat = false; c.interrupted = false; c.asked = null; c.model = null;
    if (ix.byId.get(id)?.kind === 'loop') { c.round = null; c.lastRound = null; }
  };

  for (const e of events) {
    switch (e.type) {
      case 'run-finished': case 'run-stopped': continue; // runEnding decides
      // E54 (api.md §30.1): the run opens again, a pause is over, the named blocks go back to pending.
      case 'run-rewound':
        paused = false;
        for (const id of e.blocks) {
          reset(id);
          const c = own.get(id);
          if (c) c.again += 1;
        }
        continue;
      case 'run-paused': paused = true; continue;
      case 'run-resumed': paused = false; continue;
      case 'run-started': case 'recovered': continue;
      // History (api.md §17.1): they change no block and no state; src/archive.ts folds them.
      case 'run-archived': case 'run-restored': continue;
      // The ticket changes no block and no state (api.md §26.6); src/linear.ts folds it.
      case 'run-ticket': continue;
      // The name changes no block and no state (api.md §27.1); foldName below folds it.
      case 'run-renamed': continue;
      // Your own status changes no block and no state (api.md §42.2); foldStatus below folds it.
      case 'run-status': continue;
      // Priority and to-dos change no block and no state (api.md §48.2); src/priority.ts folds them.
      case 'run-priority': case 'run-todo': continue;
      // The worktree never changes a block or the run (api.md §6); src/worktree.ts folds it.
      case 'worktree-created': case 'worktree-committed': case 'worktree-merged':
      case 'worktree-discarded': case 'worktree-removed': case 'worktree-failed': continue;
      case 'limit-wait': {
        const w = e.block === undefined ? undefined : own.get(e.block);
        if (w) w.limitWait = e;
        continue;
      }
    }
    const b = own.get(e.block);
    if (!b) continue; // A block the graph does not know: kept in the log, not drawn.
    b.limitWait = null; // any next event of the block ends its limit wait
    if (e.type === 'block-interrupted') {
      b.interrupted = true; // stays running until the turn's block-waiting
      continue;
    }
    b.interrupted = false;

    if (e.type === 'human-answered') {
      // Stays waiting until the runner's next event for the block.
      if (b.wait && b.wait.seq === e.waiting) { b.wait = null; b.answered = e; }
      continue;
    }
    b.answered = null;
    switch (e.type) {
      case 'block-started':
        for (const loop of ix.loopsOf.get(e.block) ?? []) {
          const l = own.get(loop);
          if (l && l.round === null) l.round = 1;
        }
        b.status = 'running'; b.wait = null; b.verdict = null; b.startedAt = e.time; b.exec = e.exec ?? b.exec + 1;
        b.performer = e.performer ?? e.command ?? b.performer;
        b.project = e.project ?? null;
        b.chat = e.turn !== undefined;
        b.asked = e.modelRequested === undefined ? null : { model: e.modelRequested, effort: e.effortRequested ?? null, chat: false };
        b.model = null;
        break;
      case 'block-continued':
        b.status = 'running'; b.wait = null;
        if (e.turn !== undefined) b.chat = true;
        // A chat turn relaunches with its own values; a stage's retry keeps the execution's (api.md §24.3).
        if (e.reason === 'answer' || e.reason === 'chat') {
          if (e.modelRequested !== undefined) b.asked = { model: e.modelRequested, effort: e.effortRequested ?? null, chat: true };
          b.model = null;
        }
        break;
      case 'block-failed':
        break; // stays running: a retry or a block-waiting follows
      case 'block-waiting':
        b.status = 'waiting'; b.wait = e;
        if (e.reason === 'turn') b.totals.cost += e.cost ?? 0;
        if (e.reason === 'turn' && e.model !== undefined) b.model = e.model;
        break;
      case 'block-finished':
        b.status = 'done'; b.wait = null; b.verdict = e.verdict ?? null; b.chat = false;
        b.totals.cost += e.cost ?? 0;
        b.totals.duration += e.duration ?? 0;
        b.totals.tokens += e.usage ? e.usage.input + e.usage.output : 0;
        if (e.model !== undefined) b.model = e.model;
        break;
      case 'block-skipped':
        b.status = 'skipped'; b.wait = null; b.chat = false;
        break;
      case 'loop-round':
        b.round = e.round;
        b.lastRound = { round: e.round - 1, verdict: e.verdict ?? null };
        if (b.status === 'waiting') b.status = 'pending'; // the loop-limit wait is over
        b.wait = null;
        for (const inner of ix.inside.get(e.block) ?? []) reset(inner.id);
        break;
    }
  }

  const blocks = new Map<string, BlockView>();
  const view = (block: Block): BlockView => {
    const done = blocks.get(block.id);
    if (done) return done;
    const o = own.get(block.id);
    if (!o) throw new Error(`unknown block ${block.id}`);
    const status = isContainer(block) ? containerStatus(o.status, block.children.map((c) => view(c).status)) : o.status;
    const v: BlockView = { ...o, status };
    blocks.set(block.id, v);
    return v;
  };
  ix.all.forEach(view);

  const status = runStatus(events.some(movesRun), ending, paused, [...blocks.values()]);
  if (ending === 'stopped') {
    // Display only: what was still running or waiting is stopped now, and nothing can be answered.
    for (const [id, v] of blocks) {
      if (v.status === 'running' || v.status === 'waiting') {
        blocks.set(id, { ...v, status: 'stopped', wait: null, answered: null, limitWait: null, chat: false, interrupted: false });
      }
    }
  }
  return { status, blocks };
}

/** How the run has ended, or null while it is open (api.md §30.1, one rule on both sides): the last of `run-finished`,
 *  `run-stopped` and `run-rewound` decides, and a `block-continued` after `run-finished` (E16) opens it again. */
export function runEnding(events: readonly TakoEvent[]): 'finished' | 'stopped' | null {
  let ending: 'finished' | 'stopped' | null = null;
  for (const e of events) {
    if (e.type === 'run-finished') ending = 'finished';
    else if (e.type === 'run-stopped') ending = 'stopped';
    else if (e.type === 'run-rewound') ending = null;
    else if (e.type === 'block-continued' && ending === 'finished') ending = null;
  }
  return ending;
}

/** The run has ended: nothing more is written until the user acts (E16, E54). */
export const runEnded = (events: readonly TakoEvent[]): boolean => runEnding(events) !== null;

/** The blocks that need the human themselves: a waiting leaf, or a container with its own wait (a loop limit).
 *  A container that only waits because a child does is not named; the child is. */
export function waitingBlocks(graph: Graph, run: RunView): Block[] {
  return index(graph).all.filter((b) => {
    const v = run.blocks.get(b.id);
    if (!v || v.status !== 'waiting') return false;
    return !isContainer(b) || v.wait !== null || v.answered !== null;
  });
}

/** A loop, parallel or use: waiting if it or any child waits, else running if any child runs,
 *  done if all children are done or skipped, else pending. Its own skip wins. */
function containerStatus(own: BlockStatus, children: BlockStatus[]): BlockStatus {
  if (own === 'skipped') return 'skipped';
  if (own === 'waiting' || children.includes('waiting')) return 'waiting';
  if (children.includes('running')) return 'running';
  if (children.length > 0 && children.every((s) => s === 'done' || s === 'skipped')) return 'done';
  return own === 'done' ? 'done' : 'pending';
}

/** The events that never start a run: a `ready` run stays `ready` (api.md §17.1, §27.1). One list on this side; the
 *  server keeps its own (State.rakumod), both tested on the same cases. */
export const NOT_A_START: readonly TakoEvent['type'][] = ['run-archived', 'run-restored', 'run-renamed', 'run-status', 'run-priority', 'run-todo'];

/** Every other event moves a run out of `ready` (api.md §6). */
export const movesRun = (e: TakoEvent): boolean => !NOT_A_START.includes(e.type);

/** The run's own name (api.md §27.1): the last `run-renamed`'s, null resets; none, null. The UI then shows `runName(id)`. */
export function foldName(events: readonly TakoEvent[]): string | null {
  const last = events.findLast((e) => e.type === 'run-renamed');
  return last?.type === 'run-renamed' ? last.name : null;
}

/** Not activity (api.md §27.1, §42.2, §48.2): a rename, a status, a priority or a to-do leaves the row's age and the
 *  list order as they were. */
const NOT_ACTIVITY: readonly TakoEvent['type'][] = ['run-renamed', 'run-status', 'run-priority', 'run-todo'];

/** The run's last activity, E1's `updated`: the last event's time, NOT_ACTIVITY's not counted; none, null. */
export function foldUpdated(events: readonly TakoEvent[]): string | null {
  return events.findLast((e) => !NOT_ACTIVITY.includes(e.type))?.time ?? null;
}

/** Your own status (api.md §42.2): the last `run-status`, its label and `end` as frozen then; null when none, or when the
 *  last one cleared it. Never reads a list. */
export function foldStatus(events: readonly TakoEvent[]): OwnStatus | null {
  const last = events.findLast((e) => e.type === 'run-status');
  if (last?.type !== 'run-status' || last.status === null) return null;
  return { id: last.status, label: last.label ?? last.status, end: last.end, note: last.note, at: last.time };
}

/** Every `run-status` of the run, newest first (api.md §42.8 "Status history"); a cleared one has `status` null. */
export function statusHistory(events: readonly TakoEvent[]): RunStatusEvent[] {
  return events.filter((e): e is RunStatusEvent => e.type === 'run-status').reverse();
}

function runStatus(started: boolean, ending: 'finished' | 'stopped' | null, paused: boolean, blocks: BlockView[]): RunStatus {
  if (!started) return 'ready';
  if (ending) return ending;
  if (paused) return 'paused';
  const waits = blocks.some((b) => b.status === 'waiting');
  const runs = blocks.some((b) => b.status === 'running');
  return waits && !runs ? 'waiting' : 'running';
}

/** Adds live events to the list: ignores any seq already held (api.md §3). */
export function appendEvents(have: readonly TakoEvent[], incoming: readonly TakoEvent[]): TakoEvent[] {
  let last = have.length ? have[have.length - 1].seq : 0;
  const out = [...have];
  for (const e of incoming) {
    if (e.seq <= last) continue;
    out.push(e);
    last = e.seq;
  }
  return out;
}
