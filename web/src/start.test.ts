import { describe, expect, it } from 'vitest';
import type { Graph, Start } from './contract';
import { recorded } from './fixtures.test-util';
import { errorField, missingParameter, optionalBlocks, startBody, startDraft } from './start';

const { graph } = recorded('bugfix-tkt-1288');
const start: Start = {
  pipeline: 'bugfix', line: 1, conductor: 'tako',
  values: [{ name: 'ticket', kind: 'text', value: 'TKT-1', line: 2 }],
  skip: [{ name: 'explain', line: 3 }],
};

describe('start panel logic', () => {
  it('offers the optional blocks of the pipeline, not those inside a use', () => {
    expect(optionalBlocks(graph).map((b) => b.id)).toEqual(['explain']);
    const used: Graph = {
      ...graph,
      blocks: [{ id: 'u', kind: 'use', name: 'u', line: 1, optional: false, pipeline: 'p', file: 'p.tako', inputs: [], when: null,
        children: [{ id: 'u/x', kind: 'gate', name: 'x', line: 1, optional: true, inputs: [], message: null, when: null }] }],
    };
    expect(optionalBlocks(used)).toEqual([]);
  });

  it('prefills from the run file: given values, else the default, else empty; skip switches off', () => {
    const withDefault: Graph = { ...graph, parameters: [...graph.parameters, { name: 'verify', kind: 'text', default: 'make verify', line: 1 }] };
    expect(startDraft(withDefault, start)).toEqual({
      values: { ticket: 'TKT-1', context: '', builder: '', verify: 'make verify' },
      skipped: ['explain'],
    });
  });

  it('an optional interactive stage starts switched off even when the run file does not skip it', () => {
    expect(startDraft(graph, { ...start, skip: [] }).skipped).toEqual(['explain']);
    expect(startDraft(graph, null).skipped).toEqual(['explain']);
    const plain: Graph = {
      ...graph,
      blocks: graph.blocks.map((b) => (b.kind === 'stage' && b.id === 'explain' ? { ...b, interactive: false } : b)),
    };
    expect(startDraft(plain, { ...start, skip: [] }).skipped).toEqual([]);
  });

  it('E4 body: blank fields are left out, the switches off are named', () => {
    expect(startBody(graph, { values: { ticket: 'TKT-1', context: '  ', builder: 'qa-engineer' }, skipped: ['explain'] }))
      .toEqual({ parameters: { ticket: 'TKT-1', builder: 'qa-engineer' }, skipped: ['explain'] });
  });

  it('E4 body: the budget fields as `budget` (api.md §23.4); empty, none', () => {
    const values = { ticket: 'TKT-1' };
    expect(startBody(graph, { values, skipped: [], budget: { percent: '70', dollars: '' } })).toEqual({ parameters: values, skipped: [], budget: { five_hour: 0.7 } });
    expect(startBody(graph, { values, skipped: [], budget: { percent: '', dollars: '' } })).toEqual({ parameters: values, skipped: [] });
  });

  it('finds the field a refusal names, never the pipeline', () => {
    const fields = ['ticket', 'context', 'builder', 'explain'];
    expect(errorField('Run has problems: line 1, start "bugfix": the parameter "ticket" has no default', fields, 'bugfix')).toBe('ticket');
    expect(errorField('line 3, start "bugfix": "explain" cannot be skipped', fields, 'bugfix')).toBe('explain');
    expect(errorField('Run is already running.', fields, 'bugfix')).toBeNull();
  });

  it('names a missing parameter in the words of check C12', () => {
    expect(missingParameter(graph, start, { parameters: { ticket: 'x', context: 'y' }, skipped: [] }))
      .toBe('Run has problems: line 1, start "bugfix": the parameter "builder" has no default and is not given — add a line builder agent-name.');
    expect(missingParameter(graph, start, { parameters: { ticket: 'x', context: 'y', builder: 'z' }, skipped: [] })).toBeNull();
  });
});
