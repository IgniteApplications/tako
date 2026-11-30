import { afterEach, describe, expect, it, vi } from 'vitest';
import { changedBy, formatComments, loadDrafts, readDrafts, resultSendBlocked, saveDrafts, stageIds, stillShown, withHandles, type LineComment } from './comments';
import { diffLines } from './diff';
import { parseEvent } from './parse';
import type { Block } from './contract';

const c = (over: Partial<LineComment>): LineComment => ({
  id: 'x', where: 'w', path: 'src/a.ts', line: 1, deleted: false, code: 'code', text: 'note', ...over,
});

describe('formatComments', () => {
  it('one message: path:line: text, the line quoted, by file then line; a deleted line as path:~old-line (deleted)', () => {
    const text = formatComments([
      c({ path: 'src/b.ts', line: 3, code: 'const b = 2;', text: 'why?' }),
      c({ path: 'src/a.ts', line: 42, code: '  sendTwice();', text: ' rename this ' }),
      c({ path: 'src/a.ts', line: 7, deleted: true, code: 'old()', text: 'keep this' }),
      c({ path: 'src/a.ts', line: 50, code: '', text: 'blank line' }),
    ]);
    expect(text).toBe([
      'src/a.ts:~7 (deleted): keep this',
      '> old()',
      '',
      'src/a.ts:42: rename this',
      '>   sendTwice();',
      '',
      'src/a.ts:50: blank line',
      '>',
      '',
      'src/b.ts:3: why?',
      '> const b = 2;',
    ].join('\n'));
  });
});

describe('drafts in the browser', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('saved and read back per key; empty, the key goes', () => {
    const d = { comments: [c({})], targets: { 'src/a.ts': 'fix' } };
    saveDrafts('run/fix', d);
    expect(loadDrafts('run/fix')).toEqual(d);
    expect(loadDrafts('run/other')).toEqual({ comments: [], targets: {} });
    saveDrafts('run/fix', { comments: [], targets: {} });
    expect(window.localStorage.length).toBe(0);
  });

  it('storage that throws, or holds rubbish, gives no drafts and no error', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    expect(loadDrafts('k')).toEqual({ comments: [], targets: {} });
    expect(() => saveDrafts('k', { comments: [c({})], targets: {} })).not.toThrow();
  });

  it('reads at the edge: a comment with a wrong field is left out', () => {
    expect(readDrafts({ comments: [c({}), { ...c({}), line: '3' }, 5], targets: { a: 'fix', b: 2 } }))
      .toEqual({ comments: [c({})], targets: { a: 'fix' } });
    expect(readDrafts('nope')).toEqual({ comments: [], targets: {} });
  });
});

describe('which stage gets a file\'s comments in the whole-run diff', () => {
  const ev = (o: object, i: number) => parseEvent({ seq: i + 1, time: '2026-11-29T10:00:00+01:00', ...o });
  const events = [
    { type: 'block-started', block: 'fix', exec: 1 },
    { type: 'block-finished', block: 'fix', exec: 1, files: ['src/a.ts', 'src/b.ts'] },
    { type: 'block-started', block: 'review', exec: 1 },
    { type: 'block-finished', block: 'review', exec: 1, files: [] },
    { type: 'block-started', block: 'fix', exec: 2 },
    { type: 'block-finished', block: 'fix', exec: 2, files: ['src/a.ts'] },
    { type: 'block-started', block: 'ui', exec: 1, project: 'shop-web' },
    { type: 'block-finished', block: 'ui', exec: 1, files: ['src/Cart.tsx'] },
    { type: 'block-started', block: 'docs', exec: 1 },
    { type: 'block-finished', block: 'docs', exec: 1, files: ['README.md'], project_files: { 'shop-web': ['README.md'] } },
  ].map(ev);
  const stages = ['fix', 'review', 'ui', 'docs'];

  it('the last stage whose block-finished names the file', () => {
    expect(changedBy(events, 'src/a.ts', null, stages)).toBe('fix');
    expect(changedBy(events, 'README.md', null, stages)).toBe('docs');
  });

  it('in another project: a stage that worked there, or a chat\'s project_files', () => {
    expect(changedBy(events, 'src/Cart.tsx', 'shop-web', stages)).toBe('ui');
    expect(changedBy(events, 'README.md', 'shop-web', stages)).toBe('docs');
    expect(changedBy(events, 'src/Cart.tsx', null, stages)).toBe('docs'); // home has no Cart.tsx from ui: the last stage
  });

  it('no stage names it: the last stage that finished; none finished: null', () => {
    expect(changedBy(events, 'nowhere.ts', null, ['fix', 'review'])).toBe('fix');
    expect(changedBy(events, 'nowhere.ts', null, [])).toBeNull();
  });

  it('stageIds walks loops, groups and use blocks', () => {
    const stage = (id: string): Block => ({
      id, name: null, line: 1, optional: false, kind: 'stage', interactive: false, inputs: [], task: null, when: null,
      performer: { kind: 'agent', name: 'a', project: null },
    });
    const blocks: Block[] = [
      stage('plan'),
      { id: 'l', name: null, line: 1, optional: false, kind: 'loop', until: { block: 'g', not: false, value: 'approved' }, max: 3, children: [stage('fix'), { id: 'g', name: null, line: 1, optional: false, kind: 'gate', inputs: [], message: null, when: null }] },
      { id: 'p', name: null, line: 1, optional: false, kind: 'parallel', children: [stage('a'), stage('b')] },
    ];
    expect(stageIds(blocks)).toEqual(['plan', 'fix', 'a', 'b']);
  });
});

describe('withHandles: a gate\'s diffs from several repositories', () => {
  it('two repositories: each diff names its handle, home by its own; outputs never', () => {
    expect(withHandles([
      { block: 'build', kind: 'diff' as const, project: null },
      { block: 'ui', kind: 'diff' as const, project: 'shop-web' },
      { block: 'qa', kind: 'output' as const, project: null },
    ], 'shop')).toEqual([
      { block: 'build', kind: 'diff', handle: 'shop' },
      { block: 'ui', kind: 'diff', handle: 'shop-web' },
      { block: 'qa', kind: 'output' },
    ]);
  });

  it('one repository: no handle, also when it is not home', () => {
    expect(withHandles([{ block: 'ui', kind: 'diff' as const, project: 'shop-web' }], 'shop')).toEqual([{ block: 'ui', kind: 'diff' }]);
  });

  it('formatComments puts the repository before the path', () => {
    expect(formatComments([c({ repo: 'shop-web', path: 'src/Cart.tsx', line: 3, deleted: true, code: 'x', text: 'y' })]))
      .toBe('shop-web/src/Cart.tsx:~3 (deleted): y\n> x');
  });
});

describe('outdated drafts in the whole-run diff', () => {
  const diff = diffLines(['diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts', '@@ -5,2 +5,2 @@', ' keep', '-old', '+new'].join('\n'));

  it('still shown: same file, number, side and code', () => {
    expect(stillShown(c({ path: 'a.ts', line: 6, code: 'new' }), diff)).toBe(true);
    expect(stillShown(c({ path: 'a.ts', line: 6, deleted: true, code: 'old' }), diff)).toBe(true);
    expect(stillShown(c({ path: 'a.ts', line: 5, code: 'keep' }), diff)).toBe(true);
  });

  it('outdated: the line moved, its code changed, or the file left the diff', () => {
    expect(stillShown(c({ path: 'a.ts', line: 7, code: 'new' }), diff)).toBe(false);
    expect(stillShown(c({ path: 'a.ts', line: 6, code: 'newer' }), diff)).toBe(false);
    expect(stillShown(c({ path: 'b.ts', line: 6, code: 'new' }), diff)).toBe(false);
    expect(stillShown(c({ path: 'a.ts', line: 6, code: 'new' }), [])).toBe(false);
  });

  it('sent anyway, each is marked (outdated)', () => {
    expect(formatComments([c({ path: 'a.ts', line: 6, code: 'new', text: 'hm' })], true)).toBe('a.ts:6 (outdated): hm\n> new');
  });
});

describe('resultSendBlocked: E16 only while the run waits or has ended', () => {
  it('running, paused or not started: off, with the reason', () => {
    for (const s of ['running', 'paused', 'ready'] as const) {
      expect(resultSendBlocked(s, false, false)).toBe('The run is still running; comment when it waits or ends');
    }
    expect(resultSendBlocked(null, false, false)).toBe('The run is still running; comment when it waits or ends');
  });

  it('stopped, archived by hand, a chat working: off; waiting or finished: on', () => {
    expect(resultSendBlocked('stopped', false, false)).toContain('stopped');
    expect(resultSendBlocked('finished', true, false)).toContain('archived');
    expect(resultSendBlocked('waiting', false, true)).toContain('working as a chat');
    expect(resultSendBlocked('finished', false, false)).toBeNull();
    expect(resultSendBlocked('waiting', false, false)).toBeNull();
  });
});

