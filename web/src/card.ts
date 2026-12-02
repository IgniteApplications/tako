// What a leaf card on the canvas says, and how tall that makes it. Pure; no React.
// The card draws exactly these lines; layout.ts sizes the card from them, so nothing is cut off.
import { CHOICE_LABEL, formatDuration, formatTotals, limitWaiting } from './labels';
import type { BlockView } from './fold';
import { cardModel } from './models';

export interface CardText {
  /** The agent or command doing the work. */
  worker: string | null;
  /** The other project a stage works in (api.md §19.9): its badge goes before the worker, and a line names its worktree. */
  repo: string | null;
  /** Finished: duration, tokens, cost. Running: the time since its block-started; none in a limit wait. */
  time: string | null;
  /** The first line of the question the block waits on; the panel shows it in full. */
  question: string | null;
  /** "answered: Approve" while the runner has not moved the block yet. */
  answered: string | null;
  /** A chat at work (api.md §10.6): "Claude is working". */
  chat: string | null;
  /** Model and effort (api.md §24.6): "sonnet · high" as asked, "opus 5.5 · high" once done; null when not recorded. */
  model: string | null;
}

/** What a chat at work is doing, in plain words; null otherwise. Its waits ("your turn", "asks to run Bash")
 *  are its status line (labels.ts `statusWords`). */
export function chatWords(view: BlockView): string | null {
  if (view.status === 'running' && view.chat) return view.interrupted ? 'Stopping Claude' : 'Claude is working';
  return null;
}

/** The first line with words in it, and "…" when more follow. One card line; CSS cuts it if wide. */
export function firstLine(text: string): string | null {
  const lines = text.trim().split('\n');
  if (!lines[0]) return null;
  return lines.length > 1 ? `${lines[0].trimEnd()} …` : lines[0];
}

/** Seconds from an event time to `nowMs`; never negative. */
export function elapsedSeconds(fromIso: string, nowMs: number): number {
  const from = Date.parse(fromIso);
  return Number.isNaN(from) ? 0 : Math.max(0, (nowMs - from) / 1000);
}

export function cardText(view: BlockView, worker: string | null, nowMs: number, repo: string | null = null): CardText {
  const time =
    view.status === 'done' ? formatTotals(view.totals) || null
    : view.status === 'running' && view.startedAt !== null && !limitWaiting(view) && !view.held ? formatDuration(elapsedSeconds(view.startedAt, nowMs))
    : null;
  return {
    worker,
    repo,
    time,
    question: view.wait?.reason === 'question' ? firstLine(view.wait.text ?? '') : null,
    answered: !view.wait && view.answered ? `answered: ${CHOICE_LABEL[view.answered.choice]}` : null,
    chat: chatWords(view),
    model: cardModel(view),
  };
}

// These match the line heights, padding and widest border in Canvas.module.css.
const STATUS = 16;
const TITLE = 20;
const META = 16;
const QUESTION = 18;
const GAP = 2;
const EDGE = 2 * (8 + 5); // padding + the waiting card's 5px border, top and bottom

export function cardHeight(t: CardText): number {
  const rows = [
    STATUS,
    TITLE,
    t.worker !== null ? META : 0,
    t.repo !== null ? META : 0,
    t.time !== null ? META : 0,
    t.model !== null ? META : 0,
    t.question !== null ? QUESTION : 0,
    t.answered !== null ? META : 0,
    t.chat !== null ? QUESTION : 0,
  ].filter((h) => h > 0);
  return EDGE + rows.reduce((a, b) => a + b, 0) + GAP * (rows.length - 1);
}
