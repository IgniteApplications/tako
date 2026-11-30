// Draw what happened (api.md §34.1): the flow of an execution's agent calls, on the recorded solo-flow chat.
import { describe, expect, it } from 'vitest';
import type { LiveMessage } from './contract';
import { parseRecordedLive } from './parse';
import { subagentsOf, type ExecState, type SubagentCard } from './subagents';
import { flowNodes, flowOf, placeFlow, type FlowColumn } from './flow';
import recordedFlow from '../fixtures/solo-flow/blocks/work.1.live.jsonl?raw';
import recordedConducted from '../fixtures/bugfix-conducted/blocks/conductor.1.live.jsonl?raw';
import { recorded } from './fixtures.test-util';
import { hasStageAgents, inPipeline } from './conduct';

const messages: LiveMessage[] = recordedFlow.split('\n').filter((l) => l.trim()).map((l) => parseRecordedLive(JSON.parse(l)));
const OVER: ExecState = { working: false, endedTurns: new Set([1, 2]), wait: null };
const LIVE: ExecState = { working: true, endedTurns: new Set([1]), wait: null };
const cards = (m: readonly LiveMessage[] = messages, state = OVER) => subagentsOf(m, state);
/** What `?only=subagents` sends: the `started` and `ended` messages, the same ids. */
const onlySubagents = messages.filter((m) => 'started' in m || 'ended' in m);

/** Each column as "label: agent, agent r2"; nested calls in brackets. */
const shape = (cols: readonly FlowColumn[]): string[] => cols.map((c) => `${c.label ?? ''}: ${c.nodes.map((n) =>
  `${n.card.agent}${n.round >= 2 ? ` r${n.round}` : ''}${n.extra ? ' (extra)' : ''}${n.columns.length > 0 ? ` [${shape(n.columns).join(' | ')}]` : ''}`).join(', ')}`);

/** Each call's column, by node id, top level. */
const columnOf = (cols: readonly FlowColumn[]) => new Map(cols.flatMap((c, i) => c.nodes.map((n) => [n.id, i] as const)));

describe('flowOf (api.md §34.1)', () => {
  it('columns in stream order: overlapping calls side by side, one after another in turn; "turn N" over a turn\'s first column', () => {
    expect(shape(flowOf(cards()))).toEqual([
      'turn 1: explorer',
      'turn 2: software-architect, constraint-challenger',
      ': react-engineer [: explorer]',
      ': frontend-qa',
      ': react-engineer r2',
      ': frontend-qa r2',
    ]);
  });

  it('a call nested under another (started.parent) is drawn inside it, with its depth; never at the top', () => {
    const flow = flowOf(cards());
    const builder = flow[2].nodes[0];
    expect(builder.columns[0].nodes.map((n) => [n.card.agent, n.card.depth, n.card.parent])).toEqual([['explorer', 2, builder.card.key]]);
    expect(flow.flatMap((c) => c.nodes).filter((n) => n.card.depth > 1)).toEqual([]);
    expect(flowNodes(flow)).toHaveLength(8);
  });

  it('a node is keyed by its tool_use_id; without one, by its agent_id', () => {
    const flow = flowOf(cards());
    expect(flow[0].nodes[0].id).toBe('toolu_01Fexpl');
    const noCall = cards().map((c): SubagentCard => (c.agent === 'explorer' && c.depth === 1 ? { ...c, call: null } : c));
    expect(flowOf(noCall)[0].nodes[0].id).toBe('a1e0f1c2d3b4a5960');
  });

  it('a call joins the column while one there has no ended, or ended after it began; else it opens the next', () => {
    const at = (key: string, started: number, ended: number | null): SubagentCard => ({
      ...cards()[0], key, call: `toolu_${key}`, agent: key, startedAt: started, first: started, endedAt: ended, turn: undefined, order: started,
    });
    expect(shape(flowOf([at('a', 1, 5), at('b', 3, 9), at('c', 6, 8), at('d', 10, null)]))).toEqual([': a, b, c', ': d']);
    expect(shape(flowOf([at('a', 1, 2), at('b', 3, 4)]))).toEqual([': a', ': b']);
  });

  it('a reload draws the same: from the full stream or from ?only=subagents, every call in the same column', () => {
    expect(shape(flowOf(cards(onlySubagents)))).toEqual(shape(flowOf(cards())));
    expect(columnOf(flowOf(cards(onlySubagents)))).toEqual(columnOf(flowOf(cards())));
  });

  it('live, nothing drawn moves: once a call is drawn its column and its place stay, line by line to the end', () => {
    const final = flowOf(cards());
    const finalColumns = columnOf(final);
    const finalPlace = new Map(placeFlow(final).nodes.map((p) => [p.node.id, [p.x, p.y]]));
    for (let k = 1; k <= messages.length; k++) {
      const flow = flowOf(cards(messages.slice(0, k), LIVE));
      for (const [id, column] of columnOf(flow)) expect([id, column]).toEqual([id, finalColumns.get(id)]);
      for (const p of placeFlow(flow).nodes) expect([p.node.id, p.x, p.y]).toEqual([p.node.id, ...(finalPlace.get(p.node.id) ?? [])]);
    }
  });

  it('a conducted run marks its top-level calls to agents not in the pipeline; nested ones never', () => {
    const inPipeline = (agent: string | null) => agent === 'react-engineer' || agent === 'frontend-qa';
    expect(shape(flowOf(cards(), inPipeline))).toEqual([
      'turn 1: explorer (extra)',
      'turn 2: software-architect (extra), constraint-challenger (extra)',
      ': react-engineer [: explorer]',
      ': frontend-qa',
      ': react-engineer r2',
      ': frontend-qa r2',
    ]);
  });
});

describe('flowOf under pressure', () => {
  /** A call as the fold gives it: started at `first`, ended at `ended` (null: never). */
  const call = (key: string, first: number, ended: number | null, more: Partial<SubagentCard> = {}): SubagentCard => ({
    ...cards()[0], key, call: `toolu_${key}`, agent: key, first, startedAt: first, endedAt: ended, turn: 1, order: first, parent: null, depth: 1, ...more,
  });

  it('nests to depth 3, each level inside its parent', () => {
    const flow = flowOf([
      call('a', 1, 20), call('b', 2, 19, { parent: 'a', depth: 2 }), call('c', 3, 18, { parent: 'b', depth: 3 }),
    ]);
    expect(shape(flow)).toEqual(['turn 1: a [: b [: c]]']);
  });

  it('a call whose parent was never read is drawn at the top; a bad line naming itself or a later call as parent neither loops nor is lost', () => {
    expect(shape(flowOf([call('a', 1, 4), call('b', 5, 6, { parent: 'gone', depth: 2 })]))).toEqual(['turn 1: a', ': b']);
    const self = flowOf([call('a', 1, 4, { parent: 'a' })]);
    expect(flowNodes(self).map((n) => n.id)).toEqual(['toolu_a']);
    const loop = flowOf([call('a', 1, 9, { parent: 'b' }), call('b', 2, 8, { parent: 'a' })]);
    expect(shape(loop)).toEqual(['turn 1: a [: b]']);
  });

  it('two calls in one message (one first id) stand side by side in call order; a call not started yet counts no round', () => {
    expect(shape(flowOf([call('b', 5, null, { order: 2 }), call('a', 5, null, { order: 1 })]))).toEqual(['turn 1: a, b']);
    const starting = (key: string, order: number) => call(key, 5, null, { agent: null, order });
    expect(flowOf([starting('x', 1), starting('y', 2)])[0].nodes.map((n) => n.round)).toEqual([1, 1]);
  });

  it('rounds count per caller: the same agent twice by one caller is round 2; a nested call starts its own count', () => {
    const flow = flowOf([
      call('a', 1, 9), call('x', 2, 3, { agent: 'explorer', parent: 'a' }), call('y', 10, 11, { agent: 'explorer' }),
      call('z', 12, 13, { agent: 'explorer' }),
    ]);
    expect(shape(flow)).toEqual(['turn 1: a [: explorer]', ': explorer', ': explorer r2']);
  });

  it('a call that never ended (a stopped run) keeps its column; the next turn opens its own', () => {
    const flow = flowOf([call('a', 1, null), call('b', 5, 6), call('c', 8, 9, { turn: 2 })]);
    expect(shape(flow)).toEqual(['turn 1: a, b', 'turn 2: c']);
  });

  it('a conducted run, live: no call moves column and none changes whether it is in the pipeline', () => {
    const stream: LiveMessage[] = recordedConducted.split('\n').filter((l) => l.trim()).map((l) => parseRecordedLive(JSON.parse(l)));
    const { graph, events } = recorded('bugfix-conducted');
    const values = new Map([['builder', 'backend-engineer'], ['tester', 'qa-engineer']]);
    const live: ExecState = { working: true, endedTurns: new Set(), wait: null };
    const flowAt = (k: number) => {
      const c = subagentsOf(stream.slice(0, k), live);
      return flowOf(c, inPipeline(graph, values, hasStageAgents(events)));
    };
    const final = flowAt(stream.length);
    const extra = new Map(flowNodes(final).map((n) => [n.id, n.extra]));
    for (let k = 1; k <= stream.length; k++) {
      const flow = flowAt(k);
      for (const [id, column] of columnOf(flow)) expect([id, column]).toEqual([id, columnOf(final).get(id)]);
      for (const n of flowNodes(flow)) if (n.card.agent !== null) expect([n.id, n.extra]).toEqual([n.id, extra.get(n.id)]);
    }
  });
});

describe('placeFlow: where each call is drawn', () => {
  it('columns left to right, side by side calls top to bottom, a nested call inside its parent; one edge per column pair', () => {
    const placed = placeFlow(flowOf(cards()));
    const at = new Map(placed.nodes.map((p) => [`${p.node.card.agent}${p.node.round}`, p]));
    const architect = at.get('software-architect1')!;
    const challenger = at.get('constraint-challenger1')!;
    expect(challenger.x).toBe(architect.x);
    expect(challenger.y).toBeGreaterThan(architect.y + architect.height - 1);
    const builder = at.get('react-engineer1')!;
    expect(builder.x).toBeGreaterThan(architect.x + architect.width);
    expect(builder.inner?.nodes.map((p) => p.node.card.agent)).toEqual(['explorer']);
    expect(builder.height).toBeGreaterThan(architect.height);
    expect(placed.edges).toHaveLength(5);
    expect(placed.labels.map((l) => l.text)).toEqual(['turn 1', 'turn 2']);
    expect(placed.width).toBe(Math.max(...placed.nodes.map((p) => p.x + p.width)));
  });

  it('no calls, nothing drawn', () => {
    expect(placeFlow(flowOf([]))).toEqual({ width: 0, height: 0, nodes: [], labels: [], edges: [] });
  });
});
