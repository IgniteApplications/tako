import { describe, expect, it } from 'vitest';
import { stillNamedItems, stillNamedLead } from './rename';

describe('what still names a renamed pipeline (api.md §27.4)', () => {
  it('says it will not start until changed, then each ready run and each template, runs first', () => {
    expect(stillNamedLead('rate-limiter')).toBe("Still named rate-limiter — won't start until changed: ");
    expect(stillNamedItems({ runs: ['bugfix-tkt-1288', 'b'], templates: ['feature-x'] })).toEqual([
      { kind: 'run', name: 'bugfix-tkt-1288' }, { kind: 'run', name: 'b' }, { kind: 'template', name: 'feature-x' },
    ]);
  });

  it('nothing left: nothing said', () => {
    expect(stillNamedItems({ runs: [], templates: [] })).toBeNull();
  });
});
