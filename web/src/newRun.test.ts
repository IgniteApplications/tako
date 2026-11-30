import { describe, expect, it } from 'vitest';
import { parseTemplates } from './parse';
import {
  agentChoices, carried, fieldLabel, missingFields, newRunBody, newRunDraft, optionChips, orderTemplates, otherParameters, runId, shownAgents, templateLabel,
  type OptionFacts,
} from './newRun';
import templatesJson from '../fixtures/templates.json';

const { templates, agents } = parseTemplates(templatesJson);
const named = (n: string) => templates.find((t) => t.name === n)!;

describe('new run', () => {
  it('calls solo "Just Claude", and every other template by its name', () => {
    expect(templateLabel(named('solo'))).toBe('Just Claude');
    expect(templateLabel(named('bugfix'))).toBe('bugfix');
  });

  it('orders the kinds: Just Claude, the shipped ones, then the project\'s own and imported ones', () => {
    expect(orderTemplates(templates).map((t) => t.name)).toEqual(['solo', 'analysis', 'bugfix', 'feature', 'quick', 'rate-limiter']);
  });

  it('labels a field from its parameter name', () => {
    expect(fieldLabel('builder')).toBe('Builder');
    expect(fieldLabel('test-plan')).toBe('Test plan');
  });

  it('offers only agents that exist, claude always, and presets a default only if it exists', () => {
    expect(agentChoices(['backend-engineer'])).toEqual(['claude', 'backend-engineer']);
    expect(agentChoices(['claude', 'qa-engineer'])).toEqual(['claude', 'qa-engineer']);
    expect(newRunDraft(named('bugfix'), ['claude', 'qa-engineer']).values.tester).toBe('qa-engineer');
    expect(newRunDraft(named('bugfix'), ['claude']).values.tester).toBe('');
    expect(newRunDraft(named('analysis'), agents).values.summarizer).toBe(''); // ai-engineer is not in this project
  });

  it('presets the defaults, switches interactive blocks off, leaves blanks out, and keeps only the template\'s optional blocks', () => {
    const t = named('bugfix');
    const draft = newRunDraft(t, agents);
    expect(draft.values).toEqual({ ticket: '', context: '', builder: '', tester: 'qa-engineer' });
    expect(draft.skipped).toEqual(['explain']); // interactive: switched off
    expect(newRunDraft(named('feature'), agents).skipped).toEqual(['explain']);
    expect(otherParameters(t).map((p) => p.name)).toEqual(['builder', 'tester']);
    const filled = { values: { ...draft.values, ticket: 'TKT-1: x', builder: 'claude' }, skipped: ['explain', 'gone'] };
    expect(newRunBody(t, filled)).toEqual({
      template: 'bugfix', parameters: { ticket: 'TKT-1: x', builder: 'claude', tester: 'qa-engineer' }, skipped: ['explain'],
    });
  });

  it('names what Start still needs: the task and every agent', () => {
    const t = named('bugfix');
    const draft = newRunDraft(t, ['claude']);
    expect(missingFields(t, draft)).toEqual(['Task', 'Builder', 'Tester']);
    expect(missingFields(t, { ...draft, values: { ...draft.values, ticket: 'x', builder: 'claude', tester: 'claude' } })).toEqual([]);
    expect(missingFields(named('quick'), { values: { task: 'x', builder: 'claude', verify: '' }, skipped: [] })).toEqual([]);
  });

  it('carries the task and more information over to another kind of task', () => {
    const bugfix = named('bugfix');
    const draft = { values: { ...newRunDraft(bugfix, agents).values, ticket: 'TKT-1', context: 'logs' }, skipped: [] };
    expect(newRunDraft(named('solo'), agents, carried(bugfix, draft)).values).toEqual({ task: 'TKT-1', context: 'logs' });
  });

  it('names a run as the server does: date, template, four words of the task, -2 on a clash', () => {
    expect(runId('2026-11-26', 'bugfix', 'TKT-1234: reminder mail sent twice', new Set())).toBe('2026-11-26-bugfix-tkt-1234-reminder-mail');
    expect(runId('2026-11-26', 'solo', 'Fix it', new Set(['2026-11-26-solo-fix-it']))).toBe('2026-11-26-solo-fix-it-2');
  });
});

describe('New run\'s face and Options (new-run-declutter.md)', () => {
  const facts = (name: string, over: Partial<OptionFacts> = {}): OptionFacts => {
    const t = named(name);
    const draft = newRunDraft(t, agents);
    return {
      template: t, draft, shown: shownAgents(t, draft), general: {}, choices: {}, single: name === 'solo', also: [], budget: null,
      framework: 'pipelines', projectFramework: 'pipelines', ...over,
    };
  };

  it('on its face only the agent fields Start waits for: empty when the pipe is chosen', () => {
    const bugfix = named('bugfix');
    expect(shownAgents(bugfix, newRunDraft(bugfix, agents))).toEqual(['builder']);
    expect(shownAgents(named('solo'), newRunDraft(named('solo'), agents))).toEqual([]);
  });

  it('no chip while everything is its default', () => {
    expect(optionChips(facts('bugfix'))).toEqual([]);
    expect(optionChips(facts('solo'))).toEqual([]);
  });

  it('a chip per setting that is not its default, in Options\' order, each naming where it leads', () => {
    const f = facts('bugfix');
    const chips = optionChips({
      ...f,
      draft: { ...f.draft, values: { ...f.draft.values, tester: 'claude', builder: 'claude' }, skipped: [] },
      general: { model: 'opus', effort: 'high' },
      choices: { fix: { effort: 'max' } },
      also: ['shop'],
      budget: { five_hour: 0.7 },
      framework: 'full',
    });
    expect(chips).toEqual([
      { target: 'model', text: 'Latest Opus · high' },
      { target: 'stages', text: '1 stage changed' },
      { target: 'optional:explain', text: 'explain on' },
      { target: 'param:tester', text: 'Tester: claude' },
      { target: 'also', text: '+shop' },
      { target: 'budget', text: 'pause 70%' },
      { target: 'framework', text: 'framework full' },
    ]);
  });

  it('Just Claude\'s one stage: its own choice is the model chip; a dollar budget, or both', () => {
    expect(optionChips(facts('solo', { choices: { work: { model: 'haiku' } }, budget: { five_hour: 0.5, cost: 2 } })))
      .toEqual([{ target: 'model', text: 'Latest Haiku' }, { target: 'budget', text: 'pause 50% or $2.00' }]);
  });
});
