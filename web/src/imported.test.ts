import { describe, expect, it } from 'vitest';
import type { RunSummary } from './contract';
import { ev } from './fixtures.test-util';
import { importedOf, readyAgain } from './imported';

const imported = { session: '5d0c2e91', file: '~/x.jsonl', at: '2026-11-25T15:40:00+01:00' };
const row = (id: string, over: Partial<RunSummary> = {}): RunSummary => ({
  id, pipeline: 'rate-limiter', state: 'ready', waits: [], started: null, updated: null, cost: 0, problems: 0, imported: null, worktrees: [], archived: null, projects: [], pause: null, ticket: null, name: null, status: null, resume: null, schedule: null, account: null, priority: null, todos: null, ...over,
});

describe('readyAgain', () => {
  it('takes only a ready run Tako conducts with the same pipeline', () => {
    const runs = [
      row('other-pipeline', { pipeline: 'bugfix' }),
      row('already-ran', { state: 'finished' }),
      row('no-pipeline', { pipeline: null }),
      row('the-import', { imported }),
      row('ready-one'),
    ];
    expect(readyAgain(runs, 'rate-limiter')?.id).toBe('ready-one');
    expect(readyAgain(runs.slice(0, 4), 'rate-limiter')).toBeNull();
    expect(readyAgain(runs, null)).toBeNull();
  });
});

describe('importedOf', () => {
  it('is null for an empty log and for a run Tako conducted', () => {
    expect(importedOf([])).toBeNull();
    expect(importedOf([ev({ seq: 1, type: 'run-started' })])).toBeNull();
    expect(importedOf([ev({ seq: 1, type: 'run-started', imported })])).toEqual(imported);
  });
});
