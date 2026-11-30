// A run Claude conducts (api.md §34.4 to §34.6): its inferred stage states, on the recorded bugfix-conducted run.
import { describe, expect, it } from 'vitest';
import type { Block, Graph, LiveMessage, TakoEvent } from './contract';
import { parseEvent, parseLiveMessage, parseRecordedLive } from './parse';
import { fold } from './fold';
import { execState, subagentsOf, type SubagentCard } from './subagents';
import { parameterValues } from './labels';
import {
  CONDUCTOR, callsByStage, conductRefusal, hasStageAgents, inPipeline, inferStates, isConducted, stageAgent, withConductor, type Inferred,
} from './conduct';
import { startBody, startDraft } from './start';
import { ev, recorded } from './fixtures.test-util';
import recordedStream from '../fixtures/bugfix-conducted/blocks/conductor.1.live.jsonl?raw';

const { graph, events } = recorded('bugfix-conducted');
const messages: LiveMessage[] = recordedStream.split('\n').filter((l) => l.trim()).map((l) => parseRecordedLive(JSON.parse(l)));
const values = new Map([['builder', 'backend-engineer'], ['tester', 'qa-engineer']]);
const QUESTION = 'approve: Approve the fix? QA says clean after round 2.';

const infer = (log: readonly TakoEvent[] = events, stream: readonly LiveMessage[] = messages, g: Graph = graph) => {
  const run = fold(withConductor(g), log);
  const cards = subagentsOf(stream, execState(log, CONDUCTOR, 1));
  return inferStates({ graph: g, events: log, cards, messages: stream, values, wait: run.blocks.get(CONDUCTOR)?.wait ?? null });
};
const said = (s: Inferred | undefined) => s && `${s.sign} ${s.word}${s.round === null ? '' : ` · round ${s.round}`}${s.exact ? ' (exact)' : ''}`;

describe('a conducted run folds as one chat (api.md §34.4, §34.6)', () => {
  it('run-started says conductor session and names conductor.md; the run is the conductor chat\'s', () => {
    const started = events[0];
    expect(started.type === 'run-started' && [started.conductor, started.conductorPrompt]).toEqual(['session', { file: 'conductor.md', hash: 'sha256:4be1c0de' }]);
    expect(isConducted(events)).toBe(true);
    const run = fold(withConductor(graph), events);
    expect(run.status).toBe('waiting');
    expect(run.blocks.get(CONDUCTOR)?.wait?.tool).toBe('AskUserQuestion');
    // The pipeline's blocks stay as the events say: only the switched-off one has one.
    expect(['fix', 'review', 'qa', 'approve', 'explain'].map((id) => run.blocks.get(id)?.status)).toEqual(['pending', 'pending', 'pending', 'pending', 'skipped']);
  });

  it('an imported run says session too, but is drawn as recorded: not conducted', () => {
    expect(isConducted(recorded('2026-11-24-rate-limiter-imported').events)).toBe(false);
    expect(isConducted(recorded('bugfix-subagents').events)).toBe(false);
  });

  it('a stage\'s agent is stage-<id>, a used pipeline\'s / becoming -', () => {
    expect([stageAgent('fix'), stageAgent('fix/review')]).toEqual(['stage-fix', 'stage-fix-review']);
  });
});

describe('inferStates (api.md §34.6)', () => {
  it('each stage from its stage-<id> calls, rounds counted; the loop\'s round; the gate waits for you; a skip is exact', () => {
    const states = infer();
    expect(['loop:1', 'fix', 'review', 'qa', 'approve', 'explain'].map((id) => said(states.get(id)))).toEqual([
      '✓ done · inferred · round 2',
      '✓ done · inferred · round 2',
      '✓ done · inferred · round 2',
      '✓ done · inferred · round 2',
      '! waits for you · inferred',
      '– skipped (exact)',
    ]);
    expect(states.get('qa')?.card?.agent).toBe('stage-qa');
    // The waiting gate carries the conductor's open question: Approve and Reject on its card answer it.
    expect([states.get('approve')?.ask?.wait.seq, states.get('approve')?.ask?.question]).toEqual([5, QUESTION]);
    expect(states.get('fix')?.ask).toBeNull();
    expect(states.get('qa')?.card?.summary).toContain('VERDICT: clean');
  });

  it('before any call every block is pending; a running call is running', () => {
    const start = messages.filter((m) => m.id <= 9);
    const states = infer(events.filter((e) => e.seq <= 4), start);
    expect(['fix', 'review', 'approve'].map((id) => said(states.get(id)))).toEqual(['◐ running · inferred', '○ pending · inferred', '○ pending · inferred']);
    expect(states.get('loop:1')?.status).toBe('running');
  });

  it('the gate, answered: Approve is approved; anything else rejected', () => {
    const answered = (label: string) => [...events, ev({
      seq: 6, type: 'human-answered', block: CONDUCTOR, exec: 1, waiting: 5, choice: 'allow', answers: { [QUESTION]: label },
    }), ev({ seq: 7, type: 'block-continued', block: CONDUCTOR, exec: 1, reason: 'allow' })];
    expect(said(infer(answered('Approve')).get('approve'))).toBe('✓ approved (exact)');
    expect(said(infer(answered('Reject')).get('approve'))).toBe('✕ rejected (exact)');
    expect(said(infer(answered('Not yet: the old scheduler')).get('approve'))).toBe('✕ rejected (exact)');
  });

  it('the gate reads its own question\'s answer: Approve to another question in the same call is a reject', () => {
    const log = [...events, ev({
      seq: 6, type: 'human-answered', block: CONDUCTOR, exec: 1, waiting: 5, choice: 'allow', answers: { [QUESTION]: 'Reject', 'Run qa again?': 'Approve' },
    })];
    expect(said(infer(log).get('approve'))).toBe('✕ rejected (exact)');
  });

  it('a loop whose call was stopped is never done', () => {
    const stopped = messages.filter((m) => m.id <= 9); // stage-fix started, never ended
    const over = [...events.filter((e) => e.seq <= 4), ev({ seq: 5, type: 'run-stopped' })];
    const states = infer(over, stopped);
    expect(said(states.get('fix'))).toBe('■ stopped · inferred');
    expect(states.get('loop:1')?.status).toBe('stopped');
  });

  it('a run block ran when the main thread ran its command with Bash; no pass or fail', () => {
    const test: Block = { id: 'test', kind: 'run', name: 'test', line: 9, optional: false, command: { kind: 'text', value: 'npm test' }, when: null };
    const withRun: Graph = { ...graph, blocks: [...graph.blocks, test] };
    expect(said(infer(events, messages, withRun).get('test'))).toBe('○ pending · inferred');
    const bash = parseLiveMessage({ turn: 1, parts: [{ tool: 'Bash', about: 'npm test -- reminders' }] }, 99);
    expect(said(infer(events, [...messages, bash], withRun).get('test'))).toBe('• ran · inferred'); // a neutral sign: no pass or fail is known
    expect(infer(events, [...messages, bash], withRun).get('test')?.neutral).toBe(true); // no pass or fail: no done colour
  });

  it('calls to agents not in the pipeline are allowed and marked; the stage agents are the pipeline', () => {
    const cards = subagentsOf(messages, execState(events, CONDUCTOR, 1));
    expect(hasStageAgents(events)).toBe(true); // run-started names conductor.md
    const ours = inPipeline(graph, values, hasStageAgents(events));
    expect(cards.filter((c) => c.parent === null && !ours(c.agent)).map((c) => c.agent)).toEqual(['explorer']);
    expect(['stage-fix', 'stage-review', 'stage-qa'].every(ours)).toBe(true);
  });

  it('a call to a stage\'s own agent before any stage-<id> call is not the stage\'s, and stays not in the pipeline', () => {
    // The conductor asks qa-engineer (the tester's own agent) directly, before it calls stage-fix.
    const direct = [
      parseLiveMessage({ turn: 1, parts: [{ tool: 'Agent', about: 'qa-engineer', call: 'toolu_dq' }] }, 1),
      parseLiveMessage({ turn: 1, subagent: 'dq1', started: { call: 'toolu_dq', agent: 'qa-engineer', job: 'j', prompt: 'p' } }, 2),
      parseLiveMessage({ turn: 1, subagent: 'dq1', ended: { status: 'completed', summary: 's' } }, 3),
    ];
    for (const stream of [direct, [...direct, ...messages]]) {
      const cards = subagentsOf(stream, execState(events, CONDUCTOR, 1));
      expect(inPipeline(graph, values, hasStageAgents(events))('qa-engineer')).toBe(false);
      expect(callsByStage(graph, cards, values, hasStageAgents(events)).get('qa')?.map((c) => c.agent).filter((a) => a === 'qa-engineer')).toEqual([]);
    }
    expect(said(infer(events, direct).get('qa'))).toBe('○ pending · inferred');
    // A run without conductor.md (an older session): by the stage's own agent.
    expect(hasStageAgents(events.map((e) => (e.type === 'run-started' ? { ...e, conductorPrompt: undefined } : e)))).toBe(false);
  });

  it('older sessions without stage agents: each call of a stage\'s own agent to the first such stage with no call yet', () => {
    const card = (n: number, agent: string): SubagentCard => ({
      ...subagentsOf(messages, execState(events, CONDUCTOR, 1))[0], key: `k${n}`, call: `c${n}`, agent, first: n, order: n,
    });
    const both: Graph = {
      ...graph,
      blocks: [...graph.blocks, { ...(graph.blocks[0].kind === 'loop' ? graph.blocks[0].children[0] : graph.blocks[0]), id: 'fix2', name: 'fix2' } as Block],
    };
    const byStage = callsByStage(both, [card(1, 'backend-engineer'), card(2, 'qa-engineer'), card(3, 'backend-engineer'), card(4, 'backend-engineer')], values, false);
    expect([...byStage].map(([id, calls]) => `${id}:${calls.map((c) => c.key).join(',')}`)).toEqual(['fix:k1,k4', 'review:', 'qa:k2', 'explain:', 'fix2:k3']);
  });
});

describe('what a conducted start cannot take (api.md §34.4)', () => {
  it('in the server\'s words: Just Claude, a non-optional interactive stage, two stages with one agent name, stages, budget', () => {
    const none = { stages: false, budget: false };
    expect(conductRefusal(graph, none)).toBeNull();
    expect(conductRefusal({ ...graph, pipeline: 'solo' }, none)).toBe('Just Claude is already one session; there is nothing to conduct.');
    const chat = { ...graph, blocks: graph.blocks.map((b) => (b.id === 'explain' ? { ...b, optional: false } : b)) };
    expect(conductRefusal(chat, none)).toBe('interactive stage explain needs Tako as conductor. In a conducted run you talk to the conductor instead.');
    const stage = graph.blocks.find((b) => b.id === 'explain')!;
    const twice = { ...graph, blocks: [{ ...stage, id: 'a/b', interactive: false }, { ...stage, id: 'a-b', interactive: false }] as Block[] };
    expect(conductRefusal(twice, none)).toBe('Stages a/b and a-b both become agent stage-a-b; rename one.');
    expect(conductRefusal(graph, { stages: true, budget: false })).toBe('Claude conducts one session: pick one model and effort for the run.');
    expect(conductRefusal(graph, { stages: false, budget: true })).toBe('A budget needs Tako as conductor; the session\'s cost shows live.');
  });

  it('the start panel\'s E4 body: conductor as chosen, the optional interactive stages switched off', () => {
    const ready = recorded('bugfix-tkt-1288').graph;
    const draft = { ...startDraft(ready, null), skipped: [] };
    expect(startBody(ready, draft)).not.toHaveProperty('conductor');
    expect(startBody(ready, { ...draft, conductor: 'session' })).toMatchObject({ conductor: 'session', skipped: ['explain'] });
    expect(startBody(ready, { ...draft, conductor: 'tako' })).toMatchObject({ conductor: 'tako', skipped: [] });
    // One session, one model (api.md §34.4): the general choice is the run's `model` and `effort`, never `stages`.
    const general = { ...draft, conductor: 'session' as const, general: { model: 'opus', effort: 'high' } };
    expect(startBody(ready, general)).toMatchObject({ model: 'opus', effort: 'high' });
    expect(startBody(ready, general)).not.toHaveProperty('stages');
    expect(startBody(ready, { ...draft, general: { model: 'opus' } }).stages).toEqual({ fix: { model: 'opus' }, review: { model: 'opus' }, qa: { model: 'opus' }, explain: { model: 'opus' } });
    // A choice per stage stays in `stages`, which a conducted start refuses.
    expect(startBody(ready, { ...general, stages: { fix: { model: 'haiku' } } }).stages).toEqual({ fix: { model: 'haiku' } });
  });
});

describe('E12 started gains parent and depth (api.md §34.3)', () => {
  it('reads them; a line without them is the main thread\'s, depth 1', () => {
    const nested = parseLiveMessage({ subagent: 'e5', started: { call: 't', agent: 'explorer', job: 'j', prompt: 'p', parent: 'd4', depth: 2 } }, 26);
    expect('started' in nested && [nested.started.parent, nested.started.depth]).toEqual(['d4', 2]);
    const plain = parseLiveMessage({ subagent: 'a1', started: { call: 't', agent: 'explorer', job: 'j', prompt: 'p' } }, 4);
    expect('started' in plain && [plain.started.parent, plain.started.depth]).toEqual([null, 1]);
    expect(parameterValues(graph, null).get('tester')).toBe('qa-engineer');
    expect(parseEvent({ seq: 1, time: 't', type: 'run-started', conductor: 'tako' }).type).toBe('run-started');
  });
});
