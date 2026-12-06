// A stage's conversation (api.md §10): the events of one execution and its live text (E12) -> the lines a chat
// shows, in order. Pure; no React. The user's messages come from the events, Claude's from E12, grouped by turn.
import type {
  BlockWaitingEvent, ChatMode, HumanAnsweredEvent, LiveMessage, TakoEvent,
} from './contract';
import { QUESTION_TOOL } from './questions';
import { execState, subagentsOf, type SubagentCard } from './subagents';

export type ChatItem =
  | { kind: 'you'; key: string; turn: number; text: string | null; attachments: string[] }
  /** Claude's text, as markdown. `draft`: still being written (from deltas). */
  | { kind: 'claude'; key: string; text: string; draft: boolean }
  /** A tool Claude used; `ask`: the permission prompt it needed, open (`answer` null) or answered. */
  | { kind: 'tool'; key: string; tool: string; about: string | null; ask: Ask | null }
  /** A subagent's card (api.md §25.3), on the line of the `Agent` call it answers. */
  | { kind: 'subagent'; key: string; card: SubagentCard }
  /** Claude's turn ended: its cost and time, and its diff (E10 `?turn=N`). `text` after a failure or a restart.
   *  `model`: what Claude really ran (api.md §24.3); null when not recorded. */
  /** `account`: the account id the turn ran on, once the chat has switched account (api.md §45.8); else null. */
  | { kind: 'turn-end'; key: string; turn: number; cost: number | null; duration: number | null; text: string | null; model: string | null; account: string | null }
  | { kind: 'note'; key: string; text: string }
  /** The conversation could not be copied to another account (api.md §45.8 step 6): the turn started fresh with a recap
   *  on `account` (an id; the view names it). */
  | { kind: 'not-moved'; key: string; account: string }
  /** Done (or a stage that finished): its verdict; the whole diff (E10). */
  | { kind: 'done'; key: string; verdict: string | null; duration: number | null };

export interface Ask { wait: BlockWaitingEvent; answer: HumanAnsweredEvent | null }

export interface Chat {
  items: ChatItem[];
  /** The chat's mode now: the `mode` of its latest block-started or block-continued (api.md §10.1). */
  mode: ChatMode;
  /** The turn Claude is on, or just ended. */
  turn: number;
  /** Claude wrote some text in this execution. */
  answered: boolean;
  /** When the turn Claude is on began (its block-started or block-continued); null before the first. */
  since: string | null;
}

/** The one short line E12 gives a tool (api.md §9.4), from a tool request's input, to find its line. */
export function toolAbout(tool: string, input: Readonly<Record<string, unknown>> | undefined): string | null {
  const field = (k: string) => (typeof input?.[k] === 'string' ? (input[k] as string) : null);
  switch (tool) {
    case 'Read': case 'Edit': case 'Write': return field('file_path');
    case 'Bash': return field('command')?.slice(0, 120) ?? null;
    case 'Grep': case 'Glob': return field('pattern');
    default: return null;
  }
}

const isTurnStart = (e: TakoEvent) =>
  e.type === 'block-started' || (e.type === 'block-continued' && (e.reason === 'answer' || e.reason === 'chat'));

/**
 * `firstMessage`: what turn 1 was sent when its block-started carries no `message` (a `solo` chat's task).
 * Live messages without `turn` belong to the turn whose `stream` they come after, else to turn 1.
 */
export function chatOf(
  events: readonly TakoEvent[], block: string, exec: number, messages: readonly LiveMessage[], firstMessage: string | null,
): Chat {
  const mine = events.filter((e) => e.block === block && e.exec === exec);
  /** Turn -> where its lines begin in the stream file. */
  const starts: { turn: number; stream: number }[] = [];
  /** Per turn: what the user sent, and the events after Claude's text. */
  const turns = new Map<number, { before: ChatItem[]; you: ChatItem | null; after: ChatItem[]; asks: Ask[] }>();
  const turnOf = (n: number) => {
    let t = turns.get(n);
    if (!t) turns.set(n, (t = { before: [], you: null, after: [], asks: [] }));
    return t;
  };
  /** Per turn: the detail of its failure, so the turn wait that follows does not say it twice. */
  const failed = new Map<number, string>();
  const answers = new Map<number, HumanAnsweredEvent>();
  for (const e of mine) if (e.type === 'human-answered') answers.set(e.waiting, e);

  let turn = 0;
  let since: string | null = null;
  let mode: ChatMode = 'manual';
  /** The account of the turn now, and whether the chat has switched account (api.md §45.4, §45.8). */
  let account: string | null = null;
  let switched = false;
  /** Turns whose copy to another account failed: their "starts fresh" words are said once, by the not-moved line. */
  const notMoved = new Set<number>();
  for (const e of mine) {
    if ((e.type === 'block-started' || e.type === 'block-continued') && e.mode) mode = e.mode;
    if (isTurnStart(e) && (e.type === 'block-started' || e.type === 'block-continued')) {
      if (e.account !== undefined) {
        if ((e.type === 'block-continued' && e.accountFrom !== undefined) || (account !== null && e.account !== account)) switched = true;
        account = e.account;
      }
      turn = e.type === 'block-started' ? e.turn ?? 1 : e.turn ?? turn + 1;
      since = e.time;
      if (e.stream !== undefined) starts.push({ turn, stream: e.stream });
      const text = e.message ?? (e.type === 'block-started' ? firstMessage : null);
      turnOf(turn).before = roundStart(events, e);
      turnOf(turn).you = { kind: 'you', key: `you${e.seq}`, turn, text, attachments: e.attachments ?? [] };
      continue;
    }
    const t = turnOf(Math.max(turn, 1));
    switch (e.type) {
      case 'block-waiting':
        if (e.reason === 'tool') t.asks.push({ wait: e, answer: answers.get(e.seq) ?? null });
        else if (e.reason === 'turn') {
          const text = e.text !== undefined && e.text !== failed.get(Math.max(turn, 1)) && !notMoved.has(Math.max(turn, 1)) ? e.text : null;
          t.after.push({
            kind: 'turn-end', key: `end${e.seq}`, turn: e.turn ?? turn, cost: e.cost ?? null, duration: e.duration ?? null, text,
            model: e.model ?? null, account: switched ? account : null,
          });
        }
        break;
      case 'block-interrupted':
        t.after.push({ kind: 'note', key: `note${e.seq}`, text: 'You stopped Claude.' });
        break;
      case 'block-failed':
        if (e.detail) failed.set(Math.max(turn, 1), e.detail);
        t.after.push({ kind: 'note', key: `note${e.seq}`, text: e.detail ? `This turn failed: ${e.detail}` : 'This turn failed.' });
        break;
      case 'block-finished':
        t.after.push({ kind: 'done', key: `done${e.seq}`, verdict: e.verdict ?? null, duration: e.duration ?? null });
        break;
      case 'block-continued':
        // A turn that moved account and lost its conversation on the way (api.md §45.8 step 6).
        if (e.reason === 'session-lost' && switched && account !== null) {
          notMoved.add(Math.max(turn, 1));
          t.after.push({ kind: 'not-moved', key: `moved${e.seq}`, account });
        }
        break;
    }
  }

  const turnOfLine = (m: LiveMessage) => {
    if (m.turn !== undefined) return m.turn;
    let found = 1;
    for (const s of starts) if (m.id > s.stream) found = s.turn;
    return found;
  };
  const cards = subagentsOf(messages, execState(events, block, exec));
  const cardOfCall = new Map(cards.flatMap((c) => (c.call === null ? [] : [[c.call, c]])));
  const placed = new Set<string>();
  /** A card and, under it in stream order, the calls it made itself (api.md §34.3): nested cards sit under their caller. */
  const keys = new Set(cards.map((c) => c.key));
  const nestedIn = (c: SubagentCard) => c.parent !== null && c.parent !== c.key && keys.has(c.parent);
  const withNested = (card: SubagentCard): ChatItem[] => {
    placed.add(card.key);
    const under = cards.filter((c) => c.parent === card.key && !placed.has(c.key)).sort((a, b) => a.first - b.first);
    return [{ kind: 'subagent', key: `sub:${card.key}`, card }, ...under.flatMap(withNested)];
  };
  const claude = new Map<number, ChatItem[]>();
  const drafts = new Map<number, string>();
  for (const m of messages) {
    if ('subagent' in m) continue; // a subagent's own line: in its card (api.md §25.3)
    const n = turnOfLine(m);
    turnOf(n);
    if ('delta' in m) {
      drafts.set(n, (drafts.get(n) ?? '') + m.delta);
      continue;
    }
    drafts.delete(n); // the full message replaces the draft (api.md §9.4)
    const list = claude.get(n) ?? [];
    m.parts.forEach((p, i) => {
      const key = `c${m.id}.${i}`;
      const card = 'tool' in p && p.call !== undefined ? cardOfCall.get(p.call) : undefined;
      if (card && !placed.has(card.key)) {
        list.push(...withNested(card));
        return;
      }
      list.push('text' in p
        ? { kind: 'claude', key, text: p.text, draft: false }
        : { kind: 'tool', key, tool: p.tool, about: p.about ?? null, ask: null });
    });
    claude.set(n, list);
  }
  // A card whose `Agent` line is not in the messages (E12 sent it before `after`) comes at the end of its turn's text.
  // A nested card goes under its caller, wherever that is placed.
  for (const card of cards) {
    if (placed.has(card.key) || nestedIn(card)) continue;
    const n = card.turn ?? turnOfLine({ id: card.first, parts: [] });
    turnOf(n);
    claude.set(n, [...(claude.get(n) ?? []), ...withNested(card)]);
  }
  // A nested card whose caller's line never came (a cycle in bad lines): at the end of its turn, never lost.
  for (const card of cards) {
    if (placed.has(card.key)) continue;
    const n = card.turn ?? turnOfLine({ id: card.first, parts: [] });
    turnOf(n);
    claude.set(n, [...(claude.get(n) ?? []), ...withNested(card)]);
  }

  const items: ChatItem[] = [];
  let answered = false;
  for (const n of [...turns.keys()].sort((a, b) => a - b)) {
    const t = turnOf(n);
    items.push(...t.before);
    if (t.you) items.push(t.you);
    const lines = claude.get(n) ?? [];
    const draft = drafts.get(n);
    if (draft) lines.push({ kind: 'claude', key: `draft${n}`, text: draft, draft: true });
    // Each permission prompt sits on the line of the tool it asks for; one without a line yet comes last.
    const loose: ChatItem[] = [];
    for (const ask of t.asks) {
      const tool = ask.wait.tool ?? '';
      const about = toolAbout(tool, ask.wait.input);
      // A subagent's request is never one of the main thread's tool lines: it is the chat's approval line, and its card
      // shows it too (api.md §25.4).
      if (ask.wait.subagent !== undefined) {
        loose.push({ kind: 'tool', key: `ask${ask.wait.seq}`, tool, about, ask });
        continue;
      }
      // A question's line is found by its tool alone: E12's short line for it is not derived from its input.
      const i = lines.findIndex((l) => l.kind === 'tool' && l.ask === null && l.tool === tool && (tool === QUESTION_TOOL || l.about === about));
      const line = lines[i];
      // Keyed by the request, so the prompt keeps its place in the page (and its focus) when its line arrives.
      if (line?.kind === 'tool') lines[i] = { ...line, key: `ask${ask.wait.seq}`, ask };
      else loose.push({ kind: 'tool', key: `ask${ask.wait.seq}`, tool, about, ask });
    }
    if (lines.some((l) => l.kind === 'claude')) answered = true;
    items.push(...lines, ...loose, ...t.after);
  }
  return { items, mode, turn: Math.max(turn, 1), answered, since };
}

/** The mode a stage goes on in when continued as a chat (E16) from outside its chat panel: its last execution's last
 *  mode, read as chatOf reads it, so it matches "Continue as chat"; manual when it never had one. */
export function stageMode(events: readonly TakoEvent[], block: string): ChatMode {
  let exec: number | undefined;
  let mode: ChatMode = 'manual';
  for (const e of events) {
    if (e.block !== block || (e.type !== 'block-started' && e.type !== 'block-continued')) continue;
    if (e.type === 'block-started' && e.exec !== exec) {
      exec = e.exec;
      mode = 'manual';
    }
    if (e.mode) mode = e.mode;
  }
  return mode;
}

/** The worktree event's project, null for home. */
const treeOf = (e: TakoEvent): string | null => ('project' in e && typeof e.project === 'string' ? e.project : null);

/** A chat turn that opened a new round after a merge (api.md §42.7: E16 writes worktree-created, then block-continued):
 *  "Round 1 · merged into main", then "Round 2", above the message. Nothing for any other turn. */
export function roundStart(events: readonly TakoEvent[], turn: TakoEvent): ChatItem[] {
  if (turn.type !== 'block-continued' || turn.reason !== 'chat') return [];
  const at = events.indexOf(turn);
  const created = events.findLastIndex((e, i) => i < at && e.type === 'worktree-created');
  if (created === -1) return [];
  const tree = treeOf(events[created]);
  // The round began here only if no turn of the block came between the new tree and this message.
  if (events.slice(created + 1, at).some((e) => e.block === turn.block && isTurnStart(e))) return [];
  const merges = events.slice(0, created).flatMap((e) => (e.type === 'worktree-merged' && treeOf(e) === tree ? [e] : []));
  const last = merges.at(-1);
  if (last === undefined) return [];
  const round = merges.length + 1;
  return [
    { kind: 'note', key: `merged${last.seq}`, text: `Round ${round - 1} · merged into ${last.into}` },
    { kind: 'note', key: `round${turn.seq}`, text: `Round ${round}` },
  ];
}
