// Words and signs the screen uses. Status is always icon + word, never colour alone.
import type { Block, BlockStatus, Choice, Graph, Problem, RunStatus, Start } from './contract';
import type { BlockView, RunView, Totals } from './fold';
import { QUESTION_TOOL } from './questions';

export const BLOCK_ICON: Record<BlockStatus, string> = {
  pending: '○',
  running: '◐',
  waiting: '!',
  done: '✓',
  skipped: '–',
  stopped: '■',
};

export const RUN_ICON: Record<RunStatus, string> = {
  ready: '○',
  running: '◐',
  waiting: '!',
  paused: '‖',
  finished: '✓',
  stopped: '■',
};

/** The run's state as words: a run nobody started yet reads "ready to start". */
export function runWords(status: RunStatus): string {
  return status === 'ready' ? 'ready to start' : status;
}

export const CHOICE_LABEL: Record<Choice, string> = {
  approve: 'Approve',
  reject: 'Reject',
  answer: 'Answer',
  accept: 'Accept',
  retry: 'Retry',
  afresh: 'Start afresh',
  skip: 'Skip',
  'another-round': 'Another round',
  allow: 'Allow',
  always: 'Always',
  deny: 'Deny',
};

/** "stage fix", "approval · approve", "loop until qa is clean", "parallel", "use review". A gate is an approval step in
 *  the UI's words (api.md §21.6), on both canvases; the file, Text and the server's messages keep `gate`. */
export function blockTitle(block: Block): string {
  switch (block.kind) {
    case 'loop':
      return `loop until ${block.until.block} is ${block.until.not ? 'not ' : ''}${block.until.value}`;
    case 'parallel':
      return 'parallel';
    case 'use':
      return `use ${block.pipeline}`;
    default:
      // An interactive stage is a chat (api.md §10): "chat · work"; a gate an approval: "approval · approve".
      return block.kind === 'stage' && block.interactive
        ? `${block.optional ? 'optional ' : ''}chat · ${block.name ?? block.id}`
        : block.kind === 'gate'
          ? `${block.optional ? 'optional ' : ''}approval · ${block.name ?? block.id}`
          : `${block.optional ? 'optional ' : ''}${block.kind} ${block.name ?? block.id}`;
  }
}

/** Parameter name -> its value for this run: the `start` value, else the pipeline's default. */
export function parameterValues(graph: Graph, start: Start | null): ReadonlyMap<string, string> {
  const values = new Map<string, string>();
  for (const p of graph.parameters) if (p.default !== null) values.set(p.name, p.default);
  for (const v of start?.values ?? []) values.set(v.name, v.value);
  return values;
}

/** Who or what does the work: the agent of a stage, the command of a run. What block-started names wins
 *  (`started`); before that a parameter shows its value for this run, never its name, when the value is known. */
export function blockWorker(block: Block, started: string | null, values: ReadonlyMap<string, string>): string | null {
  if (block.kind === 'stage') {
    const p = block.performer;
    return started ?? (p.kind === 'parameter' ? values.get(p.name) ?? p.name : p.name);
  }
  if (block.kind === 'run') {
    const c = block.command;
    return started ?? (c.kind === 'text' ? c.value : values.get(c.name) ?? c.name);
  }
  return null;
}

/** The other project a block works in (api.md §19.9, §19.11): once started, its block-started's `project`; before, the
 *  graph performer's, or the prefix of the value an `agent` parameter stands for (`shop-web/frontend-engineer`). Null for
 *  home, and for every block but a stage. */
export function blockProject(block: Block, view: Pick<BlockView, 'performer' | 'project'>, values: ReadonlyMap<string, string>): string | null {
  if (block.kind !== 'stage') return null;
  if (view.performer !== null) return view.project;
  const p = block.performer;
  if (p.kind === 'agent') return p.project;
  const value = p.kind === 'parameter' ? values.get(p.name) ?? '' : '';
  const slash = value.indexOf('/');
  return slash > 0 ? value.slice(0, slash) : null;
}

/** An agent's name without its project's prefix, when its badge already names the project: `frontend-engineer`. */
export function withoutProject(worker: string | null, project: string | null): string | null {
  return worker !== null && project !== null && worker.startsWith(`${project}/`) ? worker.slice(project.length + 1) : worker;
}

/** A running block waiting for the usage limit to reset (api.md §6: display only, over `running`). */
export function limitWaiting(view: BlockView): boolean {
  return view.status === 'running' && view.limitWait !== null;
}

/** "14:00": the local clock time of an event time, to the minute; null if it is not a time. */
export function localClock(iso: string): string | null {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
}

/** A running block or run while Tako is stopped (api.md §37.5): nothing works until Tako starts again, and then it goes
 *  on (runner.md §6). Display only. */
export const ON_HOLD = { icon: '‖', words: 'on hold' } as const;

/** The run as shown while Tako is stopped: every running block `held` (no "running", no ticking clock). The fold is
 *  not changed; the same run when nothing runs. */
export function onHold(run: RunView): RunView {
  if (![...run.blocks.values()].some((v) => v.status === 'running')) return run;
  return { ...run, blocks: new Map([...run.blocks].map(([id, v]) => [id, v.status === 'running' ? { ...v, held: true } : v])) };
}

/** The state's sign: a limit wait shows ⏸, not the running sign; on hold ‖. */
export function statusIcon(view: BlockView): string {
  return view.held ? ON_HOLD.icon : limitWaiting(view) ? '⏸' : BLOCK_ICON[view.status];
}

/** A chat's waits in plain words (api.md §10.6): "your turn", "asks to run Bash", "plan ready for approval". */
function chatWaitWords(view: BlockView): string | null {
  const wait = view.status === 'waiting' ? view.wait : null;
  if (wait?.reason === 'turn') return 'your turn';
  if (wait?.reason === 'tool' && wait.tool === QUESTION_TOOL) return 'asks you';
  if (wait?.reason === 'tool') return wait.tool === 'ExitPlanMode' ? 'plan ready for approval' : `asks to run ${wait.tool ?? 'a tool'}`;
  return null;
}

/** The state as words: "done · clean", "waiting · question", "waiting · approval", "your turn", "pending",
 *  "limit wait · resets 14:00". */
export function statusWords(view: BlockView): string {
  if (view.held) return ON_HOLD.words;
  const chat = chatWaitWords(view);
  if (chat !== null) return chat;
  if (limitWaiting(view)) {
    const at = view.limitWait?.until === undefined ? null : localClock(view.limitWait.until);
    return at === null ? 'limit wait' : `limit wait · resets ${at}`;
  }
  const reason = view.wait?.reason === 'gate' ? 'approval' : view.wait?.reason;
  const extra = view.status === 'waiting' ? reason : view.status === 'done' ? view.verdict : null;
  return extra ? `${view.status} · ${extra}` : view.status;
}

/** A loop's header: "round 2 of 3 · round 1: qa blocking", or "max 3" before it began. After a run again from a stage
 *  in it (api.md §30), as the history says it: "run again 1 · round 1 of 3". */
export function loopRounds(block: Block, view: BlockView): string | null {
  if (block.kind !== 'loop') return null;
  const again = view.again > 0 ? `run again ${view.again} · ` : '';
  if (view.round === null) return `${again}max ${block.max}`;
  const last = view.lastRound;
  const before = last && last.verdict !== null ? ` · round ${last.round}: ${block.until.block} ${last.verdict}` : '';
  return `${again}round ${view.round} of ${block.max}${before}`;
}

export function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** How long ago a run last changed, as a list shows it: "now", "4m", "2h", "3d". Unreadable or future times read "now". */
export function ageWords(iso: string, nowMs: number): string {
  const then = Date.parse(iso);
  const minutes = Number.isNaN(then) ? 0 : Math.floor((nowMs - then) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

export function formatTokens(n: number): string {
  return n < 1000 ? `${n} tokens` : `${(n / 1000).toFixed(1)}k tokens`;
}

export function formatCost(dollars: number): string {
  return `$${dollars.toFixed(2)}`;
}

/** "7m 29s · 52.3k tokens · $1.12"; parts that are zero are left out. */
export function formatTotals(t: Totals): string {
  return [
    t.duration > 0 ? formatDuration(t.duration) : null,
    t.tokens > 0 ? formatTokens(t.tokens) : null,
    t.cost > 0 ? formatCost(t.cost) : null,
  ]
    .filter((x) => x !== null)
    .join(' · ');
}

/** "09:44:30" from an event time. */
export function clockTime(iso: string): string {
  const m = /T(\d\d:\d\d:\d\d)/.exec(iso);
  return m ? m[1] : iso;
}

/** "run.tako line 4: cannot read …": the file, the line once (the server's message may already start with it). */
export function problemText(p: Problem): string {
  const file = p.file.split('/').pop() ?? p.file;
  if (p.line === null) return `${file}: ${p.message}`;
  const message = p.message.replace(new RegExp(`^line ${p.line}\\s*[:,]\\s*`), '');
  return `${file} line ${p.line}: ${message}`;
}

/** The server's words for the folder the user works in, in the UI's: "main folder" (api.md §11 says "main tree").
 *  Applied to Tako's own refusals; git's own messages are shown as git wrote them. */
export function folderWords(text: string): string {
  return text.replace(/\byour tree\b/g, 'your main folder').replace(/\bmain tree\b/g, 'main folder');
}
