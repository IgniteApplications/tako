import { describe, expect, it } from 'vitest';
import { fold } from './fold';
import { findBlock } from './graph';
import { ageWords, blockProject, blockWorker, folderWords, loopRounds, parameterValues, problemText, statusWords, withoutProject } from './labels';
import { parseStart } from './parse';
import { recorded } from './fixtures.test-util';

const bugfix = recorded('bugfix-tkt-1234');
const quick = recorded('quick-readme-typo');
const get = (id: string, g = bugfix.graph) => {
  const b = findBlock(g.blocks, id);
  if (!b) throw new Error(id);
  return b;
};

describe('labels', () => {
  it('the verdict next to done, the reason next to waiting', () => {
    const run = fold(bugfix.graph, bugfix.events);
    const v = (id: string) => run.blocks.get(id)!;
    expect(statusWords(v('qa'))).toBe('done · clean');
    expect(statusWords(v('fix'))).toBe('done');
    expect(statusWords(v('approve'))).toBe('waiting · approval');
  });

  it('a loop header names the round and what ended the one before', () => {
    const run = fold(bugfix.graph, bugfix.events);
    expect(loopRounds(get('loop:1'), run.blocks.get('loop:1')!)).toBe('round 2 of 3 · round 1: qa blocking');
    expect(loopRounds(get('loop:1'), fold(bugfix.graph, []).blocks.get('loop:1')!)).toBe('max 3');
  });

  it('a parameter shows the agent: block-started first, then the start value, then the default', () => {
    const start = parseStart({ pipeline: 'bugfix', line: 1, values: [{ name: 'builder', kind: 'name', value: 'backend-engineer', line: 6 }], skip: [], conductor: 'tako' });
    const values = parameterValues(bugfix.graph, start);
    expect(blockWorker(get('fix'), null, values)).toBe('backend-engineer');
    expect(blockWorker(get('fix'), 'kotlin-engineer', values)).toBe('kotlin-engineer');
    expect(blockWorker(get('fix'), null, new Map())).toBe('builder');
    expect(blockWorker(get('qa'), null, values)).toBe('qa-engineer');
    expect(blockWorker(get('check', quick.graph), null, parameterValues(quick.graph, null))).toBe('make verify');
  });
});

describe('problemText', () => {
  it('names the file and the line once, even when the server message starts with the line', () => {
    const p = { check: 'C12', file: '.tako/runs/x/run.tako', line: 3, block: null, message: 'line 3, start "bugfix": the parameter "ticket" has no default' };
    expect(problemText(p)).toBe('run.tako line 3: start "bugfix": the parameter "ticket" has no default');
    expect(problemText({ ...p, message: 'unknown agent' })).toBe('run.tako line 3: unknown agent');
    expect(problemText({ ...p, line: null, message: 'run.tako has no start' })).toBe('run.tako: run.tako has no start');
  });
});

describe('folderWords', () => {
  it('says "main folder" where the server says "main tree" or "your tree"; leaves other words alone', () => {
    expect(folderWords("Claude is working in shop's main tree (r1). Wait for its turn to end, or press Stop."))
      .toBe("Claude is working in shop's main folder (r1). Wait for its turn to end, or press Stop.");
    expect(folderWords('These files have uncommitted changes in your tree, and the run changed them too: a.'))
      .toBe('These files have uncommitted changes in your main folder, and the run changed them too: a.');
    expect(folderWords('error: Your local changes to the following files would be overwritten')).toBe('error: Your local changes to the following files would be overwritten');
  });
});

describe('ageWords: how long ago a row last changed', () => {
  const now = Date.parse('2026-11-27T12:00:00+01:00');
  it('minutes, hours, then days; under a minute, a future or an unreadable time is "now"', () => {
    expect(ageWords('2026-11-27T11:59:30+01:00', now)).toBe('now');
    expect(ageWords('2026-11-27T11:56:00+01:00', now)).toBe('4m');
    expect(ageWords('2026-11-27T09:30:00+01:00', now)).toBe('2h');
    expect(ageWords('2026-11-24T12:00:00+01:00', now)).toBe('3d');
    expect(ageWords('2026-11-27T13:00:00+01:00', now)).toBe('now');
    expect(ageWords('yesterday', now)).toBe('now');
  });
});

describe('blockProject (api.md §19.9, §19.11)', () => {
  const multi = recorded('2026-11-27-fullstack-discount');
  const none = { performer: null, project: null };

  it('before it starts, the graph says; once started, its block-started does', () => {
    const run = fold(multi.graph, multi.events);
    expect(blockProject(get('ui', multi.graph), none, new Map())).toBe('shop-web');
    expect(blockProject(get('build', multi.graph), none, new Map())).toBeNull();
    expect(blockProject(get('ui', multi.graph), run.blocks.get('ui')!, new Map())).toBe('shop-web');
    expect(blockProject(get('build', multi.graph), run.blocks.get('build')!, new Map())).toBeNull();
  });

  it('a parameter standing for another project\'s agent: the prefix of its value', () => {
    expect(blockProject(get('fix'), none, new Map([['builder', 'shop-web/frontend-engineer']]))).toBe('shop-web');
    expect(blockProject(get('fix'), none, new Map([['builder', 'backend-engineer']]))).toBeNull();
    expect(withoutProject('shop-web/frontend-engineer', 'shop-web')).toBe('frontend-engineer');
    expect(withoutProject('backend-engineer', null)).toBe('backend-engineer');
  });
});
