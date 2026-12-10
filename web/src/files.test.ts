// The Files tab's pure logic (api.md §49.6, §49.7, §49.8) and its parsers, on the recorded answers of web/fixtures/files/.
import { describe, expect, it } from 'vitest';
import type { ChangedBy, FileFolder, GitFile } from './contract';
import {
  WORKING_TIP, byHasDiff, byWords, changeMark, diffTarget, editorHref, entryOf, fileMoved, gitChanged, languageOf, matchColumn,
  matchGroups, matchSnippet, refreshesFiles, runHandles, searchable, setupLinks, shortTarget, treeKey, visibleRows,
} from './files';
import { filesRecording } from './fixtureFiles';
import { ev } from './fixtures.test-util';
import { FilesGoneError, Refused, liveFiles } from './data';
import { parseFileChanges, parseFileContent, parseFileFolder, parseFileSearch, parseFilesGone } from './parse';
import { tabFromUrl, tabHref } from './url';
import { EMPTY_WORKSPACE, openTab, parseWorkspace, sameTab, tabKey } from './workspace';

const by = (over: Partial<ChangedBy>): ChangedBy => ({ kind: 'stage', block: 'build', exec: 1, turn: null, stage: 'build', agent: null, ...over });
const json = (name: string) => filesRecording.json(name);

describe('"changed by" in words (api.md §49.6)', () => {
  it('names the stage and its performer, a subagent, a command, a turn, after, working and unknown', () => {
    expect(byWords(by({ agent: 'raku-engineer' }))).toBe('changed by build (raku-engineer)');
    expect(byWords(by({ kind: 'subagent', agent: 'explore' }))).toBe('changed by explore in build');
    expect(byWords(by({ kind: 'subagent', agent: 'explore, docs-writer' }))).toBe('changed by explore, docs-writer in build');
    // No Claude edit names the file: a command wrote it, or you did (api.md §49.6, ledger 1-2).
    expect(byWords(by({ kind: 'command' }))).toBe('changed in build, not by a Claude edit (a command or you)');
    expect(byWords(by({ kind: 'command', block: 'conductor', stage: null, turn: 2 })))
      .toBe("changed in the conductor's turn 2, not by a Claude edit (a command or you)");
    expect(byWords(by({ kind: 'turn', block: 'work', stage: null, turn: 3 }))).toBe("changed during Claude's turn 3");
    expect(byWords(by({ kind: 'turn', block: 'work', stage: null, turn: 3, agent: 'explore' }))).toBe("changed during Claude's turn 3 (explore edited it)");
    expect(byWords(by({ kind: 'after', block: null, exec: null, stage: null }))).toBe('changed after the run ended');
    expect(byWords(by({ kind: 'working', exec: null }))).toBe('changing now in build');
    expect(byWords(by({ kind: 'unknown', block: null, exec: null, stage: null }))).toBe("changed in this run; no stage's diff names it");
  });

  it('in the main folder, a change no diff of the run names is "uncommitted, not from this run"', () => {
    const c = parseFileChanges({ tree: 'main', gone: null, project: null, files: [
      { path: 'package.json', now: 'modified', by: [{ kind: 'uncommitted', block: null, exec: null, turn: null, stage: null, agent: null }] }] });
    expect(byWords(c.files[0].by[0])).toBe('uncommitted, not from this run');
    expect(byHasDiff(c.files[0].by[0])).toBe(false);
  });

  it('a line names a kept diff for a stage, subagent, command or turn; after, unknown, working and uncommitted have none', () => {
    for (const kind of ['stage', 'subagent', 'command', 'turn'] as const) expect(byHasDiff(by({ kind }))).toBe(true);
    expect(byHasDiff(by({ kind: 'turn', exec: null }))).toBe(false);
    // Even with a block and an execution named, these have no diff behind them.
    for (const kind of ['working', 'after', 'unknown', 'uncommitted'] as const) expect(byHasDiff(by({ kind }))).toBe(false);
  });

  it('a line with a diff opens that execution or turn of the tree, scrolled to the file; one without opens nothing', () => {
    expect(diffTarget(by({ kind: 'turn', block: 'work', turn: 2 }), null, 'notes.md', 7))
      .toEqual({ block: 'work', exec: 1, turn: 2, project: null, path: 'notes.md', at: 7 });
    expect(diffTarget(by({}), 'shop-web', 'src/Cart.tsx', 1)).toEqual({ block: 'build', exec: 1, turn: null, project: 'shop-web', path: 'src/Cart.tsx', at: 1 });
    expect(diffTarget(by({ kind: 'after', block: null, exec: null }), null, 'x', 1)).toBeNull();
  });

  it('every recorded E94 answer reads, and each of its lines has words', () => {
    for (const name of ['worktree-run/changes.json', 'worktree-run/changes.working.json', 'worktree-run/changes.after.json', 'conducted-run/changes.json', 'main-chat/changes.json']) {
      const c = parseFileChanges(json(name), name);
      expect(c.files.length).toBeGreaterThan(0);
      for (const f of c.files) for (const b of f.by) expect(byWords(b)).toMatch(/^chang/);
    }
  });
});

describe('marks, links and search (api.md §49.8)', () => {
  it('a result starts a few characters before the match, so a narrow column never hides it', () => {
    const long = `${' '.repeat(8)}const total = someVeryLongFunctionName(items).reduce((a, b) => a + b, 0) + applyCoupon(total, code);`;
    const s = matchSnippet(long, 'APPLYCOUPON', false);
    expect(s).toEqual({ cut: true, pre: long.slice(long.indexOf('applyCoupon') - 12, long.indexOf('applyCoupon')), hit: 'applyCoupon', post: '(total, code);' });
    expect(matchSnippet('  return applyCoupon(total);', 'applyCoupon', true)).toEqual({ cut: false, pre: 'return ', hit: 'applyCoupon', post: '(total);' });
    expect(matchSnippet('no match here', 'APPLY', true)).toEqual({ cut: false, pre: 'no match here', hit: '', post: '' });
  });

  it('a folder Tako linked into the worktree is known by worktree-created\'s setup; another tree\'s by its handle', () => {
    const made = (project: string | undefined, setup: { path: string; how: 'copy' | 'clone' | 'link' }[], seq: number) =>
      ev({ seq, type: 'worktree-created', ...(project === undefined ? {} : { project }), path: '/w', branch: 'b', base: 'x', head: null, setup });
    const events = [
      made(undefined, [{ path: 'node_modules', how: 'link' }, { path: '.claude', how: 'copy' }], 1),
      made('shop-web', [{ path: 'vendor', how: 'link' }], 2),
    ];
    expect([...setupLinks(events, null)]).toEqual(['node_modules']);
    expect([...setupLinks(events, 'shop-web')]).toEqual(['vendor']);
    expect([...setupLinks([], null)]).toEqual([]);
  });

  it('a link\'s target: relative as stored, inside the tree relative to its folder, outside its last two names', () => {
    const root = '/Users/you/.tako/worktrees/-Users-you-dev-shop/2026-12-10-feature-cart';
    expect(shortTarget('../../shared', root, 'src')).toBe('../../shared');
    expect(shortTarget(`${root}/src/cart.ts`, root, 'src/app')).toBe('../cart.ts');
    expect(shortTarget(`${root}/docs`, root, '')).toBe('docs');
    expect(shortTarget('/Users/you/dev/shop/node_modules', root, '')).toBe('…/shop/node_modules');
    expect(shortTarget('/opt', root, '')).toBe('/opt');
  });

  it('a changed file is one letter with its word; deleted is D', () => {
    expect(changeMark('modified')).toEqual({ letter: 'M', word: 'modified' });
    expect(changeMark('new')).toEqual({ letter: 'A', word: 'new' });
    expect(changeMark('deleted')).toEqual({ letter: 'D', word: 'deleted' });
    expect(changeMark('conflict')).toEqual({ letter: 'C', word: 'conflict' });
  });

  it('"Open in editor" is VS Code\'s link at the line, each name encoded', () => {
    expect(editorHref('/Users/you/dev/shop', 'src/cart.ts', 88)).toBe('vscode://file/Users/you/dev/shop/src/cart.ts:88');
    expect(editorHref('/Users/you/my shop/', 'a#b.ts')).toBe('vscode://file/Users/you/my%20shop/a%23b.ts');
    // True for a worktree stage and a main-folder turn alike: your edits land in the diff of what works there.
    expect(WORKING_TIP).toBe('Claude is working here; what you change now lands in its diff.');
  });

  it('groups matches by file in git\'s order and finds the match in its line', () => {
    const s = parseFileSearch(json('search.json'));
    expect(matchGroups(s.matches).map((g) => [g.path, g.matches.map((m) => m.line)])).toEqual([['src/cart.ts', [5]], ['src/coupon.ts', [1]]]);
    // The recorded query has a bracket: git grep took it literally, and so does the column.
    expect(s.q).toBe('applyCoupon(total');
    expect(matchColumn(s.matches[0].text, s.q, s.caseSensitive)).toBe(20);
    expect(matchColumn('  return applyCoupon(total);', 'applycoupon', false)).toBe(9);
    expect(matchColumn('  return applyCoupon(total);', 'applycoupon', true)).toBe(-1);
    expect(parseFileSearch(json('search.limit.json')).truncated).toBe('limit');
  });

  it('searches 1 to 200 characters on one line', () => {
    expect(searchable('')).toBe(false);
    expect(searchable('a')).toBe(true);
    expect(searchable('a'.repeat(200))).toBe(true);
    expect(searchable('a'.repeat(201))).toBe(false);
    expect(searchable('a\nb')).toBe(false);
  });

  it('a language by extension; others plain', () => {
    expect(languageOf('src/cart.ts')).toBe('typescript');
    expect(languageOf('x/App.tsx')).toBe('tsx');
    expect(languageOf('.tako/feature.tako')).toBe('tako');
    expect(languageOf('README.md')).toBe('markdown');
    expect(languageOf('logo.svg')).toBe('html');
    expect(languageOf('Makefile')).toBe(null);
    expect(languageOf('.gitignore')).toBe(null);
  });
});

describe('the tree (api.md §49.3, §49.8)', () => {
  const root = parseFileFolder(json('worktree-run/tree.root.json'));
  const src = parseFileFolder(json('worktree-run/tree.src.json'));
  const folders = new Map<string, FileFolder>([['', root], ['src', src]]);

  it('shows an open folder\'s children below it, once read; never inside an ignored one or a link', () => {
    expect(visibleRows(folders, new Set()).map((r) => r.path)).toEqual([
      '.claude', 'docs', 'fixtures', 'src', 'vendor', '.env', '.gitignore', 'node_modules', 'package-lock.json', 'package.json', 'README.md',
    ]);
    const open = visibleRows(folders, new Set(['src', 'node_modules', 'src/generated']));
    expect(open.map((r) => `${r.depth}:${r.path}`)).toContain('1:src/cart.ts');
    expect(open.some((r) => r.path.startsWith('node_modules/') || r.path.startsWith('src/generated/'))).toBe(false);
    expect(visibleRows(folders, new Set(['vendor'])).some((r) => r.path.startsWith('vendor/'))).toBe(false);
  });

  it('arrows move, Right opens and goes in, Left closes and goes up, Enter opens a file', () => {
    const closed = visibleRows(folders, new Set());
    expect(treeKey(closed, new Set(), null, 'ArrowDown')).toEqual({ focus: '.claude' });
    expect(treeKey(closed, new Set(), '.claude', 'ArrowDown')).toEqual({ focus: 'docs' });
    expect(treeKey(closed, new Set(), '.claude', 'ArrowUp')).toBe(null);
    expect(treeKey(closed, new Set(), 'README.md', 'ArrowDown')).toBe(null);
    expect(treeKey(closed, new Set(), 'src', 'ArrowRight')).toEqual({ toggle: 'src' });
    // A linked folder (symlinkDirectories) never opens; Enter reads the link itself.
    expect(treeKey(closed, new Set(), 'node_modules', 'ArrowRight')).toBe(null);
    expect(treeKey(closed, new Set(), 'node_modules', 'Enter')).toEqual({ open: 'node_modules' });
    // An ignored file is never read.
    expect(treeKey(closed, new Set(), '.env', 'Enter')).toBe(null);
    expect(treeKey(closed, new Set(), 'README.md', 'Enter')).toEqual({ open: 'README.md' });
    expect(treeKey(closed, new Set(), '.claude', 'End')).toEqual({ focus: 'README.md' });
    expect(treeKey(closed, new Set(), 'README.md', 'Home')).toEqual({ focus: '.claude' });
    expect(treeKey(closed, new Set(), 'gone.ts', 'Enter')).toBe(null);
    expect(treeKey([], new Set(), null, 'ArrowDown')).toBe(null);
    const opened = new Set(['src']);
    const rows = visibleRows(folders, opened);
    expect(treeKey(rows, opened, 'src', 'ArrowRight')).toEqual({ focus: 'src/generated' });
    expect(treeKey(rows, opened, 'src/generated', 'ArrowRight')).toBe(null);
    expect(treeKey(rows, opened, 'src/generated', 'Enter')).toBe(null);
    expect(treeKey(rows, opened, 'src/cart.ts', 'ArrowLeft')).toEqual({ focus: 'src' });
    expect(treeKey(rows, opened, 'src', 'ArrowLeft')).toEqual({ toggle: 'src' });
    expect(treeKey(rows, opened, 'src/shared', 'Enter')).toEqual({ open: 'src/shared' });
  });

  it('every recorded E90 reads: a change, a new file, a link, an ignored folder, an ignored file with no size', () => {
    expect(src.entries).toContainEqual({ kind: 'file', name: 'cart.ts', size: 191, mtime: '2026-12-10T16:05:16+01:00', change: 'modified', ignored: false });
    expect(src.entries).toContainEqual({ kind: 'link', name: 'shared', target: '../../shared' });
    expect(src.entries).toContainEqual({ kind: 'folder', name: 'generated', changed: 0, ignored: true });
    expect(root.entries).toContainEqual({ kind: 'file', name: '.env', size: null, mtime: null, change: null, ignored: true });
    expect(root.changedTotal).toBe(4);
    for (const name of ['main-chat/tree.root.json', 'project.tree.root.json']) expect(parseFileFolder(json(name)).tree).toBe('main');
  });
});

describe('fresh by polling (api.md §49.7)', () => {
  it('reads the open file again only when its size or modified time changed', () => {
    const src = parseFileFolder(json('worktree-run/tree.src.json'));
    const folders = new Map([['src', src]]);
    const was = { size: 191, mtime: '2026-12-10T16:05:16+01:00' };
    expect(fileMoved(was, entryOf(folders, 'src/cart.ts'))).toBe(false);
    expect(fileMoved({ ...was, size: 1 }, entryOf(folders, 'src/cart.ts'))).toBe(true);
    expect(fileMoved({ ...was, mtime: 'x' }, entryOf(folders, 'src/cart.ts'))).toBe(true);
    expect(fileMoved(was, entryOf(folders, 'src/gone.ts'))).toBe(false);
  });

  it('a finished block, a turn ending and any worktree step read it again; a question does not', () => {
    expect(refreshesFiles(ev({ seq: 1, type: 'block-finished', block: 'build', exec: 1, cost: 0, tokens: 0, duration: 1 }))).toBe(true);
    expect(refreshesFiles(ev({ seq: 2, type: 'block-waiting', block: 'work', exec: 1, reason: 'turn', choices: [] }))).toBe(true);
    expect(refreshesFiles(ev({ seq: 3, type: 'block-waiting', block: 'work', exec: 1, reason: 'question', choices: [] }))).toBe(false);
    expect(refreshesFiles(ev({ seq: 4, type: 'worktree-discarded' }))).toBe(true);
  });
});

describe('a pipeline\'s Changed list (api.md §49.8)', () => {
  it('is E46\'s files by path, deleted, new or modified, with no "changed by"', () => {
    const f = (path: string, index: GitFile['index'], tree: GitFile['tree']): GitFile => ({ path, index, tree, from: null, conflicted: false, changing: false });
    expect(gitChanged([f('z.ts', null, 'untracked'), f('a.ts', 'modified', null), f('m.ts', null, 'deleted')])).toEqual([
      { path: 'a.ts', now: 'modified', by: [] }, { path: 'm.ts', now: 'deleted', by: [] }, { path: 'z.ts', now: 'new', by: [] },
    ]);
  });
});

describe('the edge (api.md §49.4, §49.1)', () => {
  it('reads every recorded E91 answer', () => {
    expect(parseFileContent(json('file.text.json')).text).toContain('applyCoupon');
    expect(parseFileContent(json('file.binary.json'))).toMatchObject({ binary: true, text: null, image: null });
    expect(parseFileContent(json('file.image.json')).image).toBe('png');
    expect(parseFileContent(json('file.too-large.json')).tooLarge).toBe(true);
    expect(parseFileContent(json('file.lossy.json')).lossy).toBe(true);
    expect(parseFileContent(json('file.link.json'))).toMatchObject({ kind: 'link', target: 'cart.ts', text: null });
  });

  it('a 409 names why the run has no tree', () => {
    expect(parseFilesGone(json('gone-merged.json'))).toBe('merged');
    expect(parseFilesGone({ error: 'x' })).toBe(null);
  });

  it('the run\'s other projects come from run-started', () => {
    expect(runHandles([ev({ seq: 1, type: 'run-started', pipeline: 'p', parameters: {}, projects: { 'shop-web': '/Users/you/dev/shop-web' } })])).toEqual(['shop-web']);
    expect(runHandles([])).toEqual([]);
  });
});

describe('the live E90 to E94 (api.md §49)', () => {
  const answer = (status: number, body: unknown) => () => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  const root = { project: '-Users-you-dev-shop', run: 'r1', other: null };

  it('an unreadable file is 409 in the server\'s words, not a gone tree; a gone tree names why', async () => {
    const denied = liveFiles(answer(409, { error: 'Tako cannot read src/secret.ts: Permission denied.' })).file(root, 'src/secret.ts');
    await expect(denied).rejects.toBeInstanceOf(Refused);
    await expect(denied).rejects.not.toBeInstanceOf(FilesGoneError);
    await expect(denied).rejects.toThrow('Tako cannot read src/secret.ts: Permission denied.');
    const gone = liveFiles(answer(409, json('gone-merged.json'))).list(root, '');
    await expect(gone).rejects.toMatchObject({ gone: 'merged', status: 409 });
    await expect(liveFiles(answer(403, json('outside.json'))).file(root, 'src/shared')).rejects.toMatchObject({
      status: 403, message: 'src/shared points outside this folder; Tako does not follow it.',
    });
  });
});

describe('the files tab kind (api.md §49.8, ADR-019)', () => {
  it('one per run and one per project, kept in storage and named in the URL', () => {
    const run = { kind: 'files' as const, project: 'p', run: 'r1' };
    const proj = { kind: 'files' as const, project: 'p', run: null };
    expect(sameTab(run, proj)).toBe(false);
    expect(sameTab(run, { kind: 'run', project: 'p', run: 'r1' })).toBe(false);
    expect(tabKey(run)).not.toBe(tabKey(proj));
    const ws = openTab(openTab(EMPTY_WORKSPACE, run, true), proj, true);
    expect(parseWorkspace(JSON.parse(JSON.stringify({ ...ws, v: 1 }))).tabs).toEqual([{ ...run, kept: true }, { ...proj, kept: true }]);
    for (const t of [run, proj]) {
      window.history.replaceState(null, '', `/${tabHref(t)}`);
      expect(tabFromUrl()).toEqual(t);
    }
  });
});
