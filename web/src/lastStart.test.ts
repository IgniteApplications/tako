import { describe, expect, it } from 'vitest';
import { parseTemplates } from './parse';
import { chosenIn, newRunDraft } from './newRun';
import { loadLastStarts, parseLastStarts, saveLastStarts, withStart } from './lastStart';
import templatesJson from '../fixtures/templates.json';

const { templates, agents } = parseTemplates(templatesJson);
const named = (n: string) => templates.find((t) => t.name === n)!;
const P = '-Users-you-dev-Tako';

describe('the last start, per project then pipe', () => {
  it('a Start keeps the pipe and its agent fields only: not the task, not the blanks; other pipes and projects stay', () => {
    const bugfix = named('bugfix');
    const draft = { values: { ticket: 'TKT-1', context: 'logs', builder: 'claude', tester: '' }, skipped: [] };
    const once = withStart({ other: { pipe: 'quick', agents: {} } }, P, bugfix, draft);
    expect(once).toEqual({ other: { pipe: 'quick', agents: {} }, [P]: { pipe: 'bugfix', agents: { bugfix: { builder: 'claude' } } } });
    const twice = withStart(once, P, named('solo'), { values: { task: 'x' }, skipped: [] });
    expect(twice[P]).toEqual({ pipe: 'solo', agents: { bugfix: { builder: 'claude' }, solo: {} } });
  });

  it('reads what is stored as far as it fits', () => {
    expect(parseLastStarts(null)).toEqual({});
    expect(parseLastStarts([1])).toEqual({});
    expect(parseLastStarts({ a: { pipe: 3 }, b: { pipe: 'quick', agents: { quick: { builder: 'claude', bad: 1 }, x: 'no' } } }))
      .toEqual({ b: { pipe: 'quick', agents: { quick: { builder: 'claude' }, x: {} } } });
  });

  it('works without storage: nothing read, nothing thrown', () => {
    const storage = window.localStorage;
    Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('blocked'); }, configurable: true });
    try {
      expect(loadLastStarts()).toEqual({});
      expect(() => saveLastStarts({ [P]: { pipe: 'bugfix', agents: {} } })).not.toThrow();
    } finally {
      Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
    }
    window.localStorage.setItem('tako.newRun.last', '{not json');
    expect(loadLastStarts()).toEqual({});
  });

  it('the draft takes a remembered agent only if it still exists', () => {
    expect(newRunDraft(named('bugfix'), agents, undefined, { builder: 'claude', tester: 'gone-agent' }).values)
      .toEqual({ ticket: '', context: '', builder: 'claude', tester: 'qa-engineer' });
  });

  it('chosenIn opens on the wanted pipe with its agent fields; a pipe no longer listed falls back to Just Claude', () => {
    const picked = (pipe: string): Record<string, string> => (pipe === 'bugfix' ? { builder: 'claude' } : {});
    const open = chosenIn(templates, agents, null, 'bugfix', picked);
    expect(open?.template.name).toBe('bugfix');
    expect(open?.draft.values.builder).toBe('claude');
    expect(chosenIn(templates, agents, null, 'gone', picked)?.template.name).toBe('solo');
  });
});
