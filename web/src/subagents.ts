// A stage's subagents (api.md §25): E12 messages and the events of one execution -> one card per subagent, in start
// order. Pure; no React. The chat view, the stage view and the canvas's child lines all fold with `subagentsOf`.
import type { BlockWaitingEvent, LiveMessage, LivePart, TakoEvent } from './contract';
import { formatDuration, formatTokens } from './labels';
import { runEnded } from './fold';

/** api.md §25.3. `asks`: an open `tool` wait from inside it (amber: needs you). `stopped`: no `ended`, and its turn or
 *  its execution is over (display only). */
export type SubagentStatus = 'starting' | 'running' | 'asks' | 'done' | 'failed' | 'stopped';

export interface SubagentCard {
  /** The `agent_id`; before its `started`, `call:` and the `Agent` call's id. */
  key: string;
  /** The main thread's `Agent` call it answers: the card sits on that call's line. */
  call: string | null;
  /** `subagent_type`; before its `started`, the `Agent` line's short text stands in as the job. */
  agent: string | null;
  job: string | null;
  prompt: string | null;
  status: SubagentStatus;
  /** `ended.status` when it is not `completed`: what "failed" says. */
  endedAs: string | null;
  /** `progress.doing`, while it runs. */
  doing: string | null;
  /** Its own tool calls and messages, in order (api.md §9.4 parts). */
  parts: LivePart[];
  summary: string | null;
  /** From `ended`, else from the last `progress`. */
  tokens: number | null;
  tools: number | null;
  ms: number | null;
  /** The open wait it asks with, if any (api.md §25.4). */
  ask: BlockWaitingEvent | null;
  /** The E12 id of its first message, and of its latest: which turn, and which finished last. */
  first: number;
  last: number;
  /** Start order: two cards from one message stack in call order. */
  order: number;
  /** The chat turn of its first message; undefined for a stage. */
  turn: number | undefined;
  /** api.md §34.3: the `agent_id` of the subagent that made the call (null: the main thread), and how deep it is. */
  parent: string | null;
  depth: number;
  /** The E12 ids of its `started` and its `ended`; null before either. The flow places calls by them (flow.ts). */
  startedAt: number | null;
  endedAt: number | null;
}

/** What the events say about one execution, for the cards: whether it still works (a turn or a tool wait is open),
 *  the turns that ended, and the open `tool` wait. */
export interface ExecState {
  working: boolean;
  endedTurns: ReadonlySet<number>;
  wait: BlockWaitingEvent | null;
}

const AGENT_TOOLS = new Set(['Agent', 'Task']);

export function execState(events: readonly TakoEvent[], block: string, exec: number): ExecState {
  const endedTurns = new Set<number>();
  let last: TakoEvent | null = null;
  let toolWait: BlockWaitingEvent | null = null;
  const runOver = runEnded(events); // api.md §30.1
  for (const e of events) {
    if (e.block !== block || e.exec !== exec) continue;
    if (e.type === 'block-waiting' && e.reason === 'turn' && e.turn !== undefined) endedTurns.add(e.turn);
    if (e.type === 'block-waiting' && e.reason === 'tool') toolWait = e;
    last = e;
  }
  const working = !runOver && last !== null && (
    last.type === 'block-started' || last.type === 'block-continued' || last.type === 'block-interrupted' || last.type === 'limit-wait'
    || (last.type === 'block-waiting' && last.reason === 'tool')
    || (last.type === 'human-answered' && toolWait !== null && last.waiting === toolWait.seq)
  );
  const wait = !runOver && last?.type === 'block-waiting' && last.reason === 'tool' ? last : null;
  return { working, endedTurns, wait };
}

/** One card per subagent, in start order. A card begins at the main thread's `Agent` part with a `call` (starting), or
 *  at its `started`; every later message names its `subagent`. Old messages with neither make no card. */
export function subagentsOf(messages: readonly LiveMessage[], state: ExecState): SubagentCard[] {
  const cards = new Map<string, SubagentCard>();
  const byCall = new Map<string, SubagentCard>();
  let order = 0;
  const fresh = (key: string, id: number, turn: number | undefined): SubagentCard => ({
    key, call: null, agent: null, job: null, prompt: null, status: 'starting', endedAs: null, doing: null, parts: [],
    summary: null, tokens: null, tools: null, ms: null, ask: null, first: id, last: id, order: order++, turn,
    parent: null, depth: 1, startedAt: null, endedAt: null,
  });
  for (const m of messages) {
    if (!('subagent' in m)) {
      if (!('parts' in m)) continue;
      for (const p of m.parts) {
        if (!('tool' in p) || p.call === undefined || !AGENT_TOOLS.has(p.tool) || byCall.has(p.call)) continue;
        const card = { ...fresh(`call:${p.call}`, m.id, m.turn), call: p.call, job: p.about ?? null };
        byCall.set(p.call, card);
        cards.set(card.key, card);
      }
      continue;
    }
    let card = cards.get(m.subagent);
    if ('started' in m) {
      const before = m.started.call === null ? undefined : byCall.get(m.started.call);
      if (before) cards.delete(before.key);
      card = {
        ...(card ?? before ?? fresh(m.subagent, m.id, m.turn)),
        key: m.subagent, call: m.started.call, agent: m.started.agent, job: m.started.job ?? before?.job ?? null,
        prompt: m.started.prompt, status: card?.status === 'done' || card?.status === 'failed' ? card.status : 'running',
        parent: m.started.parent, depth: m.started.depth, startedAt: m.id,
      };
      if (m.started.call !== null) byCall.set(m.started.call, card);
    } else {
      card ??= { ...fresh(m.subagent, m.id, m.turn), status: 'running' };
      // Appended in place: every card and its parts are this fold's own, and a copy per line is quadratic on a long session.
      if ('parts' in m) card.parts.push(...m.parts);
      else if ('progress' in m) {
        card = {
          ...card, doing: m.progress.doing ?? card.doing, tokens: m.progress.tokens ?? card.tokens,
          tools: m.progress.tools ?? card.tools, ms: m.progress.ms ?? card.ms,
        };
      } else {
        const e = m.ended;
        card = {
          ...card, status: e.status === 'completed' ? 'done' : 'failed', endedAs: e.status === 'completed' ? null : e.status,
          summary: e.summary, tokens: e.tokens ?? card.tokens, tools: e.tools ?? card.tools, ms: e.ms ?? card.ms, doing: null,
          endedAt: m.id,
        };
      }
    }
    card.last = m.id;
    cards.set(card.key, card);
  }
  return [...cards.values()]
    .map((c) => {
      if (state.wait?.subagent !== undefined && state.wait.subagent === c.key) return { ...c, status: 'asks' as const, ask: state.wait };
      const over = !state.working || (c.turn !== undefined && state.endedTurns.has(c.turn));
      return (c.status === 'running' || c.status === 'starting') && over ? { ...c, status: 'stopped' as const } : c;
    })
    .sort((a, b) => a.order - b.order);
}

/** The status as a sign and a word (style.md "Status language"); "failed" names the status Claude Code sent. */
export function subagentSign(card: Pick<SubagentCard, 'status' | 'endedAs'>): { sign: string; word: string } {
  switch (card.status) {
    case 'starting': return { sign: '○', word: 'starting' };
    case 'running': return { sign: '◐', word: 'running' };
    case 'asks': return { sign: '!', word: 'asks you' };
    case 'done': return { sign: '✓', word: 'done' };
    case 'failed': return { sign: '✕', word: card.endedAs ? `failed · ${card.endedAs}` : 'failed' };
    case 'stopped': return { sign: '■', word: 'stopped' };
  }
}

/** How many child lines a stage shows on the canvas at most, before "+N more" (api.md §25.7). */
export const CHILD_CAP = 3;

/** The children under a stage on the canvas (api.md §25.7): any that asks you, then running ones, then the latest
 *  finished, each group in start order; at most CHILD_CAP, and how many more there are. */
export function childLines(cards: readonly SubagentCard[]): { shown: SubagentCard[]; more: number } {
  const asks = cards.filter((c) => c.status === 'asks');
  const running = cards.filter((c) => c.status === 'running' || c.status === 'starting');
  const finished = cards.filter((c) => c.status === 'done' || c.status === 'failed' || c.status === 'stopped');
  const room = Math.max(0, CHILD_CAP - asks.length - running.length);
  const latest = new Set([...finished].sort((a, b) => b.last - a.last).slice(0, room));
  const shown = [...asks, ...running, ...finished.filter((c) => latest.has(c))].slice(0, CHILD_CAP);
  return { shown, more: cards.length - shown.length };
}

/** "33.1k tokens · 1 tool use · 3s": the numbers a card has; none known, empty. */
export function subagentNumbers(card: Pick<SubagentCard, 'tokens' | 'tools' | 'ms'>): string {
  return [
    card.tokens === null ? null : formatTokens(card.tokens),
    card.tools === null ? null : `${card.tools} ${card.tools === 1 ? 'tool use' : 'tool uses'}`,
    card.ms === null ? null : formatDuration(card.ms / 1000),
  ].filter((x) => x !== null).join(' · ');
}
