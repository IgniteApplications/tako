import { describe, expect, it } from 'vitest';
import { fold } from './fold';
import { cardHeight, cardText, elapsedSeconds, firstLine } from './card';
import { ev } from './fixtures.test-util';
import { blockTitle, statusIcon, statusWords } from './labels';
import { layout } from './layout';
import { recorded } from './fixtures.test-util';

const bugfix = recorded('bugfix-tkt-1234');
const upTo = (seq: number) => fold(bugfix.graph, bugfix.events.filter((e) => e.seq <= seq));
const at = (iso: string) => Date.parse(iso);

describe('card text', () => {
  it('a running block shows the time since its block-started, on the line a finished block shows its totals', () => {
    const running = upTo(13).blocks.get('fix')!;
    expect(cardText(running, 'backend-engineer', at('2026-11-25T09:31:05+01:00')).time).toBe('2m 13s');
    const done = upTo(16).blocks.get('fix')!;
    expect(cardText(done, 'backend-engineer', 0).time).toBe('17m 24s · 95.5k tokens · $2.06');
  });

  it('a waiting gate has no time line; a one-line question shows as it is', () => {
    expect(cardText(upTo(22).blocks.get("approve")!, null, 0)).toEqual({ worker: null, repo: null, time: null, question: null, answered: null, chat: null, model: null });
    const asking = cardText(upTo(4).blocks.get('fix')!, 'backend-engineer', 0);
    expect(asking.question).toBe('Should the reminder also go out for notes without a REMINDER_AT time?');
  });

  it('a limit wait shows ⏸ and the local reset time instead of a ticking clock', () => {
    // The reset time is the event's `until`, shown on the viewer's clock.
    const until = new Date(2026, 10, 25, 14, 0, 0).toISOString();
    const events = [...bugfix.events.filter((e) => e.seq <= 13), ev({ seq: 14, type: 'limit-wait', block: 'fix', exec: 2, until })];
    const view = fold(bugfix.graph, events).blocks.get('fix')!;
    expect(view.status).toBe('running');
    expect(statusIcon(view)).toBe('⏸');
    expect(statusWords(view)).toBe('limit wait · resets 14:00');
    expect(cardText(view, 'backend-engineer', at('2026-11-25T09:31:05+01:00')).time).toBeNull();
    const after = [...events, ev({ seq: 15, type: 'block-continued', block: 'fix', exec: 2 })];
    expect(statusWords(fold(bugfix.graph, after).blocks.get('fix')!)).toBe('running');
  });

  it('elapsed time never goes below zero', () => {
    expect(elapsedSeconds('2026-11-25T09:00:00+01:00', at('2026-11-25T08:59:00+01:00'))).toBe(0);
  });

  it('a question of several lines shows its first line and an ellipsis; an empty one shows nothing', () => {
    expect(firstLine('\nWhich one?\nA) this\nB) that')).toBe('Which one? …');
    expect(firstLine('  ')).toBeNull();
  });
});

describe('card height', () => {
  it('a question adds one line to its card however long it is, and the loop around it grows with it', () => {
    const asking = upTo(4);
    const plain = layout(bugfix.graph, () => cardHeight({ worker: "x", repo: null, time: null, question: null, answered: null, chat: null, model: null }));
    const sized = layout(bugfix.graph, (b) => {
      const v = asking.blocks.get(b.id)!;
      return cardHeight(cardText(v, 'backend-engineer', 0));
    });
    const fix = (l: typeof plain) => l.nodes.find((n) => n.id === 'fix')!;
    const loop = (l: typeof plain) => l.nodes.find((n) => n.id === 'loop:1')!;
    expect(fix(sized).height).toBe(fix(plain).height + 18 + 2);
    expect(loop(sized).height - loop(plain).height).toBe(fix(sized).height - fix(plain).height);
  });
});

describe('card text of a chat (api.md §10.6)', () => {
  const solo = recorded('solo-chat');
  const work = (seq: number) => fold(solo.graph, solo.events.filter((e) => e.seq <= seq)).blocks.get('work')!;

  it('says in plain words whose move it is: the status for a wait, a line for Claude at work', () => {
    expect(statusWords(work(9))).toBe('your turn');
    expect(statusWords(work(6))).toBe('asks to run Bash');
    expect(cardText(work(9), 'claude', 0).chat).toBeNull(); // the status says it once
    expect(cardText(work(5), 'claude', 0).chat).toBe('Claude is working');
  });

  it('a plan to approve, and the title of a chat stage', () => {
    const plan = fold(solo.graph, [...solo.events.filter((e) => e.seq <= 5),
      ev({ seq: 6, type: 'block-waiting', block: 'work', exec: 1, reason: 'tool', tool: 'ExitPlanMode', choices: ['allow', 'deny'] })]).blocks.get('work')!;
    expect(statusWords(plan)).toBe('plan ready for approval');
    expect(blockTitle(solo.graph.blocks[0])).toBe('chat · work');
  });

  it('a block that is no chat says nothing of the kind', () => {
    expect(cardText(fold(bugfix.graph, bugfix.events).blocks.get('fix')!, 'x', 0).chat).toBeNull();
  });
});
