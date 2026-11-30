import { describe, expect, it } from 'vitest';
import type { LiveMessage } from './contract';
import { parseEvent, parseLiveMessage } from './parse';
import { sseMessages } from './data';
import { childLines, execState, subagentNumbers, subagentSign, subagentsOf, type ExecState, type SubagentCard } from './subagents';
import { ev, recorded } from './fixtures.test-util';

const live = (data: Record<string, unknown>): LiveMessage => parseLiveMessage(data, Number(data.id));
const WORKING: ExecState = { working: true, endedTurns: new Set(), wait: null };
const OVER: ExecState = { working: false, endedTurns: new Set(), wait: null };

const started = (id: number, subagent: string, call: string, agent: string) =>
  live({ id, turn: 1, subagent, started: { call, agent, job: `${agent} job`, prompt: `Do the ${agent} work.` } });
const ended = (id: number, subagent: string, status = 'completed') =>
  live({ id, turn: 1, subagent, ended: { status, summary: `${subagent} summary`, tokens: 33125, tools: 1, ms: 2685 } });

describe('E12 subagent messages (api.md §25.2)', () => {
  it('reads started, parts, progress and ended, each keyed by subagent; an Agent part keeps its call', () => {
    expect(live({ id: 41, turn: 2, parts: [{ tool: 'Agent', about: 'echoer — Echo alpha', call: 'toolu_01' }] }))
      .toEqual({ id: 41, turn: 2, parts: [{ tool: 'Agent', about: 'echoer — Echo alpha', call: 'toolu_01' }] });
    expect(live({ id: 42, subagent: 'a8', started: { call: 'toolu_01', agent: 'echoer', job: 'Echo alpha', prompt: 'alpha' } }))
      .toEqual({ id: 42, subagent: 'a8', started: { call: 'toolu_01', agent: 'echoer', job: 'Echo alpha', prompt: 'alpha', parent: null, depth: 1 } });
    expect(live({ id: 44, subagent: 'a8', parts: [{ tool: 'Bash', about: 'echo alpha' }] }))
      .toEqual({ id: 44, subagent: 'a8', parts: [{ tool: 'Bash', about: 'echo alpha' }] });
    expect(live({ id: 46, subagent: 'a8', progress: { doing: 'Running', tokens: 26413, tools: 1, ms: 1251 } }))
      .toEqual({ id: 46, subagent: 'a8', progress: { doing: 'Running', tokens: 26413, tools: 1, ms: 1251 } });
    expect(live({ id: 51, subagent: 'a8', ended: { status: 'completed', summary: 'ALPHA', tokens: 33125, tools: 1, ms: 2685 } }))
      .toEqual({ id: 51, subagent: 'a8', ended: { status: 'completed', summary: 'ALPHA', tokens: 33125, tools: 1, ms: 2685 } });
  });

  it('a tool wait from inside a subagent carries subagent and subagent_type; the main thread\'s has neither', () => {
    const w = parseEvent({
      seq: 14, time: 't', type: 'block-waiting', block: 'work', exec: 1, reason: 'tool', tool: 'Write', choices: ['allow'],
      subagent: 'abb9', subagent_type: 'echoer',
    });
    expect(w.type === 'block-waiting' && [w.subagent, w.subagentType]).toEqual(['abb9', 'echoer']);
    const main = parseEvent({ seq: 15, time: 't', type: 'block-waiting', block: 'work', exec: 1, reason: 'tool', tool: 'Bash', choices: ['allow'] });
    expect(main.type === 'block-waiting' && 'subagent' in main).toBe(false);
  });

  it('an E12 response read to its end (?only=subagents) gives its messages with their ids', () => {
    const text = 'id: 42\ndata: {"subagent":"a8","started":{"call":"t","agent":"echoer","job":"Echo","prompt":"x"}}\n\n'
      + ': a comment\n\nid: 51\ndata: {"subagent":"a8","ended":{"status":"completed","summary":"A","tokens":1,"tools":1,"ms":1}}\n\n';
    expect(sseMessages(text).map((m) => [m.id, 'started' in m ? 'started' : 'ended' in m ? 'ended' : '?'])).toEqual([[42, 'started'], [51, 'ended']]);
  });
});

describe('subagentsOf: one card per subagent (api.md §25.3)', () => {
  it('starting from the Agent part, running from started, done or failed from ended; in start order', () => {
    const msgs = [
      live({ id: 3, turn: 1, parts: [{ text: 'Two agents.' }, { tool: 'Agent', about: 'a — A', call: 'cA' }, { tool: 'Agent', about: 'b — B', call: 'cB' }] }),
      started(5, 'sB', 'cB', 'b'),
    ];
    expect(subagentsOf(msgs, WORKING).map((c) => [c.agent ?? c.job, c.status])).toEqual([['a — A', 'starting'], ['b', 'running']]);
    const more = [...msgs, started(6, 'sA', 'cA', 'a'), ended(7, 'sA', 'error'), ended(8, 'sB')];
    const cards = subagentsOf(more, WORKING);
    expect(cards.map((c) => [c.agent, c.status, c.endedAs])).toEqual([['a', 'failed', 'error'], ['b', 'done', null]]);
    expect(subagentSign(cards[0])).toEqual({ sign: '✕', word: 'failed · error' });
    expect(subagentNumbers(cards[1])).toBe('33.1k tokens · 1 tool use · 3s');
  });

  it('its own parts go in the card in order; progress gives doing and the numbers until ended', () => {
    const cards = subagentsOf([
      started(4, 's', 'c', 'echoer'),
      live({ id: 5, subagent: 's', parts: [{ tool: 'Bash', about: 'echo alpha' }] }),
      live({ id: 6, subagent: 's', parts: [{ text: 'I wrote alpha.txt.' }] }),
      live({ id: 7, subagent: 's', progress: { doing: 'Running Echo', tokens: 26413, tools: 1, ms: 1251 } }),
    ], WORKING);
    expect(cards[0]).toMatchObject({ status: 'running', doing: 'Running Echo', tokens: 26413, tools: 1, ms: 1251, prompt: 'Do the echoer work.' });
    expect(cards[0].parts).toEqual([{ tool: 'Bash', about: 'echo alpha' }, { text: 'I wrote alpha.txt.' }]);
  });

  it('two at once, the same agent: their lines interleave, each goes to its own card by subagent id', () => {
    const cards = subagentsOf([
      started(4, 's1', 'c1', 'echoer'),
      started(5, 's2', 'c2', 'echoer'),
      live({ id: 6, subagent: 's2', parts: [{ tool: 'Bash', about: 'echo two' }] }),
      live({ id: 7, subagent: 's1', parts: [{ tool: 'Bash', about: 'echo one' }] }),
      live({ id: 8, subagent: 's2', parts: [{ text: 'two done' }] }),
      ended(9, 's2'),
    ], WORKING);
    expect(cards.map((c) => [c.status, c.parts])).toEqual([
      ['running', [{ tool: 'Bash', about: 'echo one' }]],
      ['done', [{ tool: 'Bash', about: 'echo two' }, { text: 'two done' }]],
    ]);
  });

  it('asks you while an open tool wait names it; stopped when its turn or its execution is over without ended', () => {
    const msgs = [started(4, 's1', 'c1', 'one'), started(5, 's2', 'c2', 'two')];
    const wait = ev({ seq: 9, type: 'block-waiting', block: 'work', exec: 1, reason: 'tool', tool: 'Write', choices: ['allow'], subagent: 's2' });
    if (wait.type !== 'block-waiting') throw new Error('a wait');
    const asking = subagentsOf(msgs, { ...WORKING, wait });
    expect(asking.map((c) => c.status)).toEqual(['running', 'asks']);
    expect(asking[1].ask?.seq).toBe(9);
    expect(subagentsOf(msgs, OVER).map((c) => c.status)).toEqual(['stopped', 'stopped']);
    expect(subagentsOf(msgs, { ...WORKING, endedTurns: new Set([1]) }).map((c) => c.status)).toEqual(['stopped', 'stopped']);
  });

  it('old live text without call or subagent makes no card', () => {
    expect(subagentsOf([live({ id: 3, parts: [{ tool: 'Agent', about: 'old — job' }, { text: 'hi' }] })], WORKING)).toEqual([]);
  });

  it('?only=subagents (started and ended only) makes the same cards, without parts', () => {
    const cards = subagentsOf([started(4, 's', 'c', 'echoer'), ended(9, 's')], OVER);
    expect(cards.map((c) => [c.agent, c.status, c.summary])).toEqual([['echoer', 'done', 's summary']]);
  });
});

describe('subagentsOf on a long session (api.md §34.9)', () => {
  it('40,000 lines of one subagent fold in linear time, every part kept in order', () => {
    const LINES = 40_000;
    const lines: LiveMessage[] = [
      { id: 1, turn: 1, subagent: 'a1', started: { call: null, agent: 'explorer', job: null, prompt: null, parent: null, depth: 1 } },
      ...Array.from({ length: LINES }, (_, i): LiveMessage => ({ id: i + 2, turn: 1, subagent: 'a1', parts: [{ tool: 'Read', about: `f${i}` }] })),
    ];
    const t = performance.now();
    const [card] = subagentsOf(lines, { working: true, endedTurns: new Set(), wait: null });
    expect(performance.now() - t).toBeLessThan(1000); // copying the parts on every line took seconds here
    expect(card.parts).toHaveLength(LINES);
    expect([card.parts[0], card.parts.at(-1)]).toEqual([{ tool: 'Read', about: 'f0' }, { tool: 'Read', about: `f${LINES - 1}` }]);
  });
});

describe('execState (api.md §25.3, §25.7)', () => {
  it('a chat on a subagent\'s tool wait still works, and the wait is open; on its turn wait it does not', () => {
    const { events } = recorded('solo-subagents');
    const s = execState(events, 'work', 1);
    expect([s.working, s.wait?.subagentType]).toEqual([true, 'note-writer']);
    const after = [...events, ev({ seq: 4, type: 'block-waiting', block: 'work', exec: 1, reason: 'turn', turn: 1, choices: ['answer'] })];
    expect([execState(after, 'work', 1).working, execState(after, 'work', 1).wait]).toEqual([false, null]);
  });
});

describe('childLines: the canvas cap (api.md §25.7)', () => {
  const card = (key: string, status: SubagentCard['status'], first: number, last = first): SubagentCard => ({
    key, call: null, agent: key, job: null, prompt: null, status, endedAs: null, doing: null, parts: [], summary: null,
    tokens: null, tools: null, ms: null, ask: null, first, last, order: first, turn: undefined,
    parent: null, depth: 1, startedAt: first, endedAt: null,
  });

  it('asks you first, then running, then the latest finished, each group in start order; at most 3 and +N more', () => {
    const cards = [card('a', 'done', 1, 20), card('b', 'running', 2), card('c', 'done', 3, 30), card('d', 'asks', 4), card('e', 'failed', 5, 25)];
    expect(childLines(cards)).toMatchObject({ more: 2 });
    expect(childLines(cards).shown.map((c) => c.key)).toEqual(['d', 'b', 'c']);
  });

  it('three or fewer show all, in the same order, and no more', () => {
    const cards = [card('a', 'done', 1, 9), card('b', 'stopped', 2, 5), card('c', 'running', 3)];
    expect(childLines(cards)).toEqual({ shown: [cards[2], cards[0], cards[1]], more: 0 });
  });
});
