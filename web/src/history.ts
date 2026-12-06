// A block's events -> plain lines for the detail panel, grouped by round. Pure; no React.
import type { Block, Choice, TakoEvent, WaitReason } from './contract';
import { CHOICE_LABEL, formatCost, formatDuration } from './labels';
import { QUESTION_TOOL } from './questions';
import { modelEffort } from './models';

export interface HistoryLine { seq: number; time: string; text: string }
/** `label` is null when the block has only one group: nothing to tell apart. `exec`: the execution whose block-finished
 *  the group holds last, null for none: its output and diff stay readable (E9, E10; api.md §30). */
export interface HistoryGroup { label: string | null; lines: HistoryLine[]; exec: number | null }

const FAILURE: Record<string, string> = {
  'turn-limit': 'hit turn limit',
  'missing-verdict': 'gave no verdict',
  service: 'service trouble',
  'process-died': 'process died',
  'no-progress': 'stopped making progress',
  'cannot-start': 'could not start',
};

const WAITING: Record<WaitReason, string> = {
  question: 'asked',
  gate: 'waiting for approval',
  turn: 'waiting for your reply',
  failure: 'failed, waiting for you',
  permission: 'permissions refused, waiting for you',
  'loop-limit': 'reached its round limit, waiting for you',
  tool: 'asked to use a tool',
};

const ANSWERED: Partial<Record<Choice, string>> = {
  answer: 'you answered',
  approve: 'you approved',
  reject: 'you rejected',
  accept: 'you accepted',
  allow: 'you allowed it',
  always: 'you allowed it always',
  deny: 'you denied it',
};

const withText = (head: string, text: string | undefined) => (text ? `${head}: ${text}` : head);

function line(block: Block, e: TakoEvent): string {
  switch (e.type) {
    case 'block-started': {
      const who = e.performer ?? e.command;
      // api.md §24.3: what this execution asked for; nothing on runs from before.
      const asked = e.modelRequested === undefined ? '' : ` · ${modelEffort(e.modelRequested, e.effortRequested ?? null)}`;
      return `${who ? `started · ${who}` : 'started'}${asked}`;
    }
    case 'block-continued':
      // api.md §45.8: a lost conversation started fresh; its detail names an account id, so it is not shown here.
      return e.reason === 'session-lost' ? 'started fresh with a recap' : 'continued';
    case 'block-interrupted':
      return 'you stopped Claude';
    case 'block-failed': {
      const known = e.class === undefined ? undefined : FAILURE[e.class];
      return known ?? withText('failed', e.detail);
    }
    case 'block-waiting':
      if (e.reason === 'tool' && e.tool === QUESTION_TOOL) return withText('asked you', e.text);
      return withText(e.reason === 'tool' && e.tool ? `asked to use ${e.tool}` : WAITING[e.reason], e.text);
    case 'human-answered':
      if (e.answers) return withText('you answered', Object.values(e.answers).map((a) => (Array.isArray(a) ? a.join(', ') : a)).join(' · '));
      return withText(ANSWERED[e.choice] ?? `you chose ${CHOICE_LABEL[e.choice].toLowerCase()}`, e.text);
    case 'block-finished': {
      const rest = [
        e.duration ? formatDuration(e.duration) : null,
        e.cost ? formatCost(e.cost) : null,
        e.model ?? null,
      ].filter((x) => x !== null).join(' · ');
      if (e.verdict) return `finished: ${e.verdict}${rest ? ` · ${rest}` : ''}`;
      return rest ? `finished ${rest}` : 'finished';
    }
    case 'block-skipped':
      return withText('skipped', e.reason);
    case 'run-rewound':
      return withText('you ran it again from here', e.text);
    case 'loop-round': {
      const why = e.verdict ? (block.kind === 'loop' ? `${block.until.block} said ${e.verdict}` : e.verdict) : null;
      return withText('began', why ?? undefined);
    }
    default:
      return e.type.replaceAll('-', ' ');
  }
}

/** Which group an event opens: a new round, or a new attempt outside a loop. Null keeps the current one. */
function opens(e: TakoEvent): string | null {
  if (e.type === 'loop-round') return `round ${e.round}`;
  if (e.type === 'block-started') {
    if (e.round !== undefined) return `round ${e.round}`;
    if (e.exec !== undefined) return `attempt ${e.exec}`;
  }
  return null;
}

/** `loops`: the loops around the block, outermost first (graph.ts `loopsAround`). Their loop-round
 *  starts a new group even when the block's first event in that round is not a block-started (a `when` skip).
 *  A `run-rewound` naming the block (api.md §30) starts "run again N"; inside a loop its rounds count from 1 again
 *  ("run again 1, round 1"). The stage it names gets the line with the note. */
export function blockHistory(block: Block, events: readonly TakoEvent[], loops: readonly string[]): HistoryGroup[] {
  const groups: HistoryGroup[] = [];
  let prev: TakoEvent | null = null;
  let round = 1; // the innermost loop's round; an outer loop-round starts it again
  let newRound = false;
  let again = 0;
  for (const e of events) {
    if (e.type === 'loop-round' && loops.includes(e.block)) {
      round = e.block === loops.at(-1) ? e.round : 1;
      newRound = true;
      continue;
    }
    if (e.type === 'run-rewound' && e.blocks.includes(block.id)) {
      again += 1;
      round = 1;
      newRound = true;
      if (e.from !== block.id) continue;
    } else if (e.block !== block.id) continue;
    const opened = e.type === 'run-rewound' ? null : opens(e);
    const raw = opened ?? (newRound && loops.length > 0 ? `round ${round}` : null);
    const label = again === 0 || (raw === null && !newRound) ? raw : raw?.startsWith('round ') ? `run again ${again}, ${raw}` : `run again ${again}`;
    let group = groups.at(-1);
    if (!group || newRound || (label !== null && label !== group.label)) {
      group = { label, lines: [], exec: null };
      groups.push(group);
    }
    if (e.type === 'block-finished' && e.exec !== undefined) group.exec = e.exec;
    newRound = false;
    const last = group.lines.at(-1);
    if (e.type === 'block-continued' && prev?.type === 'human-answered') {
      // "you answered: ..." already says it; the runner just carried on.
    } else if (e.type === 'block-continued' && prev?.type === 'block-failed' && last) {
      last.text += ', continued';
    } else {
      group.lines.push({ seq: e.seq, time: e.time, text: line(block, e) });
    }
    prev = e;
  }
  if (groups.length === 1) groups[0].label = null;
  return groups;
}
