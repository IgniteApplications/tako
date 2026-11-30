import { describe, expect, it } from 'vitest';
import { blockHistory } from './history';
import { findBlock, loopsAround } from './graph';
import { parseGraph } from './parse';
import { ev, recorded } from './fixtures.test-util';

const bugfix = recorded('bugfix-tkt-1234');
const block = (id: string) => {
  const b = findBlock(bugfix.graph.blocks, id);
  if (!b) throw new Error(id);
  return b;
};
const texts = (id: string, events = bugfix.events) =>
  blockHistory(block(id), events, loopsAround(bugfix.graph, id)).map((g) => [g.label, g.lines.map((l) => l.text)]);

describe('blockHistory', () => {
  it('tells fix in plain lines, grouped by round: no seq, exec, session id or JSON', () => {
    expect(texts('fix')).toEqual([
      ['round 1', [
        'started · backend-engineer',
        'asked: Should the reminder also go out for notes without a REMINDER_AT time?',
        'you answered: No. Only notes that have a REMINDER_AT time.',
        'finished 7m 29s · $1.12',
      ]],
      ['round 2', ['started · backend-engineer', 'hit turn limit, continued', 'finished 9m 55s · $0.94']],
    ]);
  });

  it('puts the verdict in the finished line', () => {
    expect(texts('qa')[0][1]).toEqual(['started · qa-engineer', 'finished: blocking · 5m 42s · $0.58']);
  });

  it('a loop says why each round began', () => {
    expect(texts('loop:1')).toEqual([[null, ['began: qa said blocking']]]);
  });

  it('one group has no label; a gate waiting, then approved', () => {
    const approved = [
      ...bugfix.events,
      ev({ seq: 23, type: 'human-answered', block: 'approve', exec: 1, waiting: 22, choice: 'approve', text: 'Looks right.' }),
      ev({ seq: 24, type: 'block-finished', block: 'approve', exec: 1, verdict: 'approved' }),
    ];
    expect(texts('approve', approved)).toEqual([
      [null, ['started', 'waiting for approval', 'you approved: Looks right.', 'finished: approved']],
    ]);
    expect(texts('explain')).toEqual([[null, ['skipped: switched off']]]);
  });

  it('a skip by `when` in round 2 starts round 2, not a line under round 1', () => {
    const skipped = [...bugfix.events.slice(0, 12), ev({ seq: 13, type: 'block-skipped', block: 'review', reason: 'when' })];
    expect(texts('review', skipped)).toEqual([
      ['round 1', ['started · /code-review', 'finished: pass · 1m 39s · $0.31']],
      ['round 2', ['skipped: when']],
    ]);
  });

  it('nested loops: the same inner round in two outer rounds stays two groups', () => {
    const stage = { id: 'a', kind: 'stage', name: 'a', line: 3, optional: false, interactive: false,
      performer: { kind: 'agent', name: 'x', project: null }, inputs: [], task: null, when: null };
    const until = { block: 'a', not: false, value: 'clean' };
    const graph = parseGraph({ pipeline: 'p', file: 'run.tako', line: 1, parameters: [], blocks: [
      { id: 'loop:1', kind: 'loop', name: null, line: 1, optional: false, until, max: 3, children: [
        { id: 'loop:2', kind: 'loop', name: null, line: 2, optional: false, until, max: 3, children: [stage] }] }] });
    const a = findBlock(graph.blocks, 'a');
    if (!a) throw new Error('a');
    const events = [
      ev({ seq: 1, type: 'block-started', block: 'a', exec: 1, round: 1 }),
      ev({ seq: 2, type: 'block-finished', block: 'a', exec: 1 }),
      ev({ seq: 3, type: 'loop-round', block: 'loop:1', round: 2 }),
      ev({ seq: 4, type: 'block-started', block: 'a', exec: 2, round: 1 }),
    ];
    expect(blockHistory(a, events, loopsAround(graph, 'a')).map((g) => g.lines.map((l) => l.seq))).toEqual([[1, 2], [4]]);
  });
});
