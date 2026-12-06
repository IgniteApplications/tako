// Model and effort (api.md §24): the new fields read at the edge, folded per block, and worded for cards, details and
// New run's choice per stage. Old runs and older servers carry none of it.
import { describe, expect, it } from 'vitest';
import { fold } from './fold';
import { chatOf } from './chat';
import { blockHistory } from './history';
import { parseAgents, parseEstimate, parseEvent } from './parse';
import { cardText } from './card';
import {
  cardModel, changedWords, chooseStage, detailModel, fromAgentFile, runChoice, shortModel, stageRows, stagesField, unknownModel,
} from './models';
import { ev, recorded } from './fixtures.test-util';
import type { EstimateStage } from './contract';

const row = (block: string, model: string | null = 'sonnet', effort: string | null = 'high'): EstimateStage =>
  ({ block, performer: 'backend-engineer', low: 0, high: 1, from: 'guess', chat: false, model, effort, account: null });

describe('the contract (api.md §24.2, §24.3)', () => {
  it('reads the asked and the real model, and keeps an effort of null apart from none sent', () => {
    const started = parseEvent({ seq: 2, time: 't', type: 'block-started', block: 'work', model_requested: 'haiku', effort_requested: null });
    expect(started).toMatchObject({ modelRequested: 'haiku', effortRequested: null });
    const wait = parseEvent({ seq: 3, time: 't', type: 'block-waiting', block: 'work', reason: 'turn', choices: ['answer'], model: 'claude-haiku-5-5' });
    expect(wait).toMatchObject({ model: 'claude-haiku-5-5' });
    const answered = parseEvent({ seq: 4, time: 't', type: 'human-answered', block: 'work', waiting: 3, choice: 'answer', model: 'opus', effort: null });
    expect(answered).toMatchObject({ model: 'opus', effort: null });
    const run = parseEvent({ seq: 1, time: 't', type: 'run-started', stages: { fix: { model: 'opus', effort: 'high' }, review: { effort: null } } });
    expect(run.type === 'run-started' && run.stages).toEqual({ fix: { model: 'opus', effort: 'high' }, review: { effort: null } });
  });

  it('old data has none of it: no field, nothing made up', () => {
    const started = parseEvent({ seq: 2, time: 't', type: 'block-started', block: 'work' });
    expect('modelRequested' in started).toBe(false);
    const finished = parseEvent({ seq: 3, time: 't', type: 'block-finished', block: 'work' });
    expect('model' in finished).toBe(false);
    const answered = parseEvent({ seq: 4, time: 't', type: 'human-answered', block: 'work', waiting: 3, choice: 'answer' });
    expect(answered.type === 'human-answered' && answered.model).toBeUndefined();
    expect('effort' in answered).toBe(false);
    const agents = parseAgents({ agents: [{ name: 'a', source: 'builtin', file: null, description: null, tools: null, model: null, task: null, verdicts: [], prompt: null, problem: null }] });
    expect(agents.agents[0].effort).toBeNull();
    const estimate = parseEstimate({
      cost: { low: 1, high: 2 }, five_hour: null, per_dollar: null, basis: 'guess', loops: [],
      stages: [{ block: 'fix', performer: 'x', low: 1, high: 2, from: 'guess' }],
    });
    expect(estimate.stages[0]).toMatchObject({ model: null, effort: null });
  });
});

describe('the fold (api.md §24.5)', () => {
  it('a chat: the asked values of its last turn start, the real model of its last turn wait', () => {
    const { graph, events } = recorded('solo-model-switch');
    const turn1 = fold(graph, events.slice(0, 3)).blocks.get('work')!;
    expect(turn1.asked).toEqual({ model: 'haiku', effort: 'low', chat: false });
    expect(turn1.model).toBe('claude-haiku-5-5');
    const working = fold(graph, events.slice(0, 5)).blocks.get('work')!;
    expect(working.asked).toEqual({ model: 'opus', effort: 'max', chat: true });
    expect(working.model).toBeNull(); // cleared by the turn start
    expect(fold(graph, events).blocks.get('work')!.model).toBe('claude-opus-5-5');
  });

  it('a stage retry keeps the execution\'s values; an old run has none', () => {
    const { graph, events } = recorded('bugfix-stage-models');
    const retried = [...events.slice(0, 4), ev({ seq: 5, type: 'block-continued', block: 'fix', exec: 1, reason: 'retry' })];
    expect(fold(graph, retried).blocks.get('fix')!.asked).toEqual({ model: 'opus', effort: 'high', chat: false });
    const old = recorded('bugfix-tkt-1234');
    const fix = fold(old.graph, old.events).blocks.get('fix')!;
    expect(fix.asked).toBeNull();
    expect(fix.model).toBeNull();
    expect(cardText(fix, 'backend-engineer', 0).model).toBeNull();
  });
});

describe('cards and details (api.md §24.6)', () => {
  it('a card: what was asked while it runs, the real model\'s short name after; no effort, the model alone', () => {
    const { graph, events } = recorded('bugfix-stage-models');
    const run = fold(graph, events);
    expect(cardModel(run.blocks.get('fix')!)).toBe('opus 5.5 · high');
    expect(cardModel(run.blocks.get('review')!)).toBe('sonnet');
    expect(cardModel(run.blocks.get('qa')!)).toBeNull();
    expect(shortModel('claude-sonnet-4-5-20250929')).toBe('sonnet 4.5');
    expect(shortModel('my-proxy-model')).toBe('my-proxy-model');
  });

  it('the details: the real model with what was asked, the effort as asked, and in a run with stages where each came from', () => {
    const { graph, events } = recorded('bugfix-stage-models');
    const run = fold(graph, events);
    const fix = run.blocks.get('fix')!;
    expect(detailModel(fix.asked, fix.model, runChoice(events, 'fix'))).toBe('Model: claude-opus-5-5 (asked: opus, this run) · Effort: high (asked, this run)');
    const review = run.blocks.get('review')!;
    expect(detailModel(review.asked, review.model, runChoice(events, 'review'))).toBe('Model: sonnet (agent file) · Effort: default (this run)');
    expect(detailModel({ model: 'opus', effort: 'high', chat: false }, 'claude-opus-5-5', null)).toBe('Model: claude-opus-5-5 (asked: opus) · Effort: high (asked)');
    expect(detailModel(null, null, null)).toBeNull();
  });

  it('a chat turn line carries the real model; a stage\'s history names what each execution asked and ran', () => {
    const { events } = recorded('solo-model-switch');
    const ends = chatOf(events, 'work', 1, [], 'Why?').items.filter((i) => i.kind === 'turn-end');
    expect(ends.map((i) => i.kind === 'turn-end' && i.model)).toEqual(['claude-haiku-5-5', 'claude-opus-5-5']);
    const stage = recorded('bugfix-stage-models');
    const fix = stage.graph.blocks.flatMap((b) => (b.kind === 'loop' ? b.children : [b])).find((b) => b.id === 'fix')!;
    const lines = blockHistory(fix, stage.events, ['loop:1']).flatMap((g) => g.lines.map((l) => l.text));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('started · backend-engineer · opus · high');
    expect(lines[1]).toMatch(/^finished( .+ ·)? claude-opus-5-5$/); // its time and cost are the recording's
  });

  it('an unknown model: the turn failed cannot-start naming it; the failure is said once', () => {
    const { events } = recorded('solo-model-switch');
    const detail = 'Claude Code does not know the model "opsu". Pick another model.';
    const failed = [
      ...events,
      ev({ seq: 7, type: 'human-answered', block: 'work', exec: 1, waiting: 6, choice: 'answer', text: 'Again', model: 'opsu' }),
      ev({ seq: 8, type: 'block-continued', block: 'work', exec: 1, reason: 'answer', turn: 3, model_requested: 'opsu', effort_requested: 'max', message: 'Again' }),
      ev({ seq: 9, type: 'block-failed', block: 'work', exec: 1, class: 'cannot-start', detail }),
      ev({ seq: 10, type: 'block-waiting', block: 'work', exec: 1, reason: 'turn', turn: 3, text: detail, model: null, choices: ['answer', 'accept'] }),
    ];
    expect(unknownModel(failed, 'work', 1, 'opsu')).toBe(true);
    expect(unknownModel(events, 'work', 1, 'opus')).toBe(false);
    const said = chatOf(failed, 'work', 1, [], null).items.filter((i) => (i.kind === 'note' || i.kind === 'turn-end') && i.text?.includes('opsu'));
    expect(said).toHaveLength(1);
  });
});

describe('New run and Start: model and effort per stage (api.md §24.6)', () => {
  it('the picker defaults name the agent file\'s values', () => {
    expect(fromAgentFile(row('fix'), 'model')).toBe('from agent file (sonnet)');
    expect(fromAgentFile(row('fix'), 'effort')).toBe('from agent file (high)');
    expect(fromAgentFile(row('fix', 'opus', null), 'effort')).toBe('from agent file (default)');
    expect(fromAgentFile(row('fix'))).toBe('from agent file (sonnet · high)');
    expect(fromAgentFile(row('fix', null, null), 'model')).toBe('from agent file');
  });

  it('only what differs from the agent file is kept; "none" sends null; back to the agent file drops it', () => {
    let c = chooseStage({}, row('fix'), 'model', 'opus');
    c = chooseStage(c, row('review', 'sonnet', null), 'effort', 'high');
    c = chooseStage(c, row('qa', 'sonnet', 'high'), 'effort', null);
    expect(c).toEqual({ fix: { model: 'opus' }, review: { effort: 'high' }, qa: { effort: null } });
    expect(changedWords(c)).toBe('3 stages changed');
    c = chooseStage(c, row('fix'), 'model', 'sonnet'); // what the agent file says: no change
    c = chooseStage(c, row('review', 'sonnet', null), 'effort', undefined);
    expect(stagesField(c)).toEqual({ stages: { qa: { effort: null } } });
    expect(changedWords(c)).toBe('1 stage changed');
    expect(stagesField({})).toEqual({});
    expect(stagesField({ fix: { model: '9 bad' } })).toEqual({});
  });

  it('a stage switched off keeps its row where it was; one gone for another reason goes', () => {
    const before = stageRows([], [row('fix'), row('review'), row('explain')], []);
    const off = stageRows(before, [row('fix'), row('review')], ['explain']);
    expect(off.map((r) => `${r.stage.block}${r.off ? ' off' : ''}`)).toEqual(['fix', 'review', 'explain off']);
    expect(stageRows(off, [row('build')], []).map((r) => r.stage.block)).toEqual(['build']);
  });
});

// ---- The model list, the general choice, the run header's words (maintainer's feedback on ADR-024) ----
import { MODEL_CHOICES, chatWords, choiceSummary, chooseGeneral, modelName, runModelWords, withGeneral } from './models';

describe('the model list: specific models by full id, then the aliases', () => {
  it('lists them in order, with their labels', () => {
    expect(MODEL_CHOICES.map((c) => `${c.value}=${c.label}`)).toEqual([
      'claude-opus-5-5=Opus 5.5 (claude-opus-5-5)', 'claude-sonnet-5-5=Sonnet 5.5 (claude-sonnet-5-5)',
      'claude-haiku-5-5=Haiku 5.5 (claude-haiku-5-5)', 'claude-fable-5-2=Fable 5.2 (claude-fable-5-2)',
      'opus=Latest Opus (alias)', 'sonnet=Latest Sonnet (alias)', 'haiku=Latest Haiku (alias)',
    ]);
  });

  it('names a model for the header', () => {
    expect(modelName('claude-opus-5-5')).toBe('Opus 5.5');
    expect(modelName('sonnet')).toBe('Latest Sonnet');
    expect(modelName('my-proxy-model')).toBe('my-proxy-model');
  });
});

describe('the general choice: it fills every stage; a per-stage choice overrides it', () => {
  it('fills every block, field by field under the per-stage ones', () => {
    const general = chooseGeneral(chooseGeneral({}, 'model', 'claude-opus-5-5'), 'effort', 'high');
    expect(withGeneral(general, { review: { model: 'haiku' } }, ['fix', 'review'])).toEqual({
      fix: { model: 'claude-opus-5-5', effort: 'high' }, review: { model: 'haiku', effort: 'high' },
    });
    expect(withGeneral({}, { review: { model: 'haiku' } }, ['fix', 'review'])).toEqual({ review: { model: 'haiku' } });
    expect(chooseGeneral(general, 'model', undefined)).toEqual({ effort: 'high' });
  });

  it('a stage set back to its agent file\'s value still overrides a general choice', () => {
    const fix = { block: 'fix', model: 'sonnet', effort: null };
    expect(chooseStage({}, fix, 'model', 'sonnet')).toEqual({});
    expect(chooseStage({}, fix, 'model', 'sonnet', { model: 'claude-opus-5-5' })).toEqual({ fix: { model: 'sonnet' } });
  });
});

describe('the run header\'s model words', () => {
  it('a pipeline: one shared choice, "mixed" with the stages in the tooltip, or "from agent files"', () => {
    expect(choiceSummary(['fix', 'qa'], undefined)).toEqual({ text: 'from agent files', title: null });
    expect(choiceSummary(['fix', 'qa'], { fix: { model: 'claude-opus-5-5', effort: 'high' }, qa: { model: 'claude-opus-5-5', effort: 'high' } }))
      .toEqual({ text: 'Opus 5.5 · high', title: null });
    expect(choiceSummary(['fix', 'qa'], { fix: { model: 'opus' } })).toEqual({ text: 'mixed', title: 'fix: Latest Opus\nqa: from agent files' });
  });

  it('a chat: the real model of its last turn, saying what was asked when the name differs', () => {
    expect(chatWords({ model: 'opus', effort: 'max', chat: true }, 'claude-opus-5-5'))
      .toEqual({ text: 'Opus 5.5 · max', title: 'Asked for opus; the last turn ran claude-opus-5-5.' });
    expect(chatWords({ model: 'claude-haiku-5-5', effort: null, chat: true }, null)).toEqual({ text: 'Haiku 5.5', title: null });
  });

  it('the recorded runs: a chat that switched model, a pipeline with stages', () => {
    const chat = recorded('solo-model-switch');
    expect(runModelWords(chat.graph, fold(chat.graph, chat.events), chat.events, null)).toMatchObject({ text: 'Opus 5.5 · max', chat: 'work' });
    const pipe = recorded('bugfix-stage-models');
    const words = runModelWords(pipe.graph, fold(pipe.graph, pipe.events), pipe.events, null);
    expect(words.text).toBe('mixed');
    expect(words.title?.split('\n')[0]).toBe('fix: Latest Opus · high');
    expect(words.chat).toBeNull();
  });
});
