// The git panel's rules (api.md §29.10), the parser of E46/E53 and the recorded server of E46 to E53 (api.md §29.11).
import { describe, expect, it, vi } from 'vitest';
import type { GitFile } from './contract';
import { GitRefused, liveGit } from './data';
import { diffName, fixtureGit } from './fixtureGit';
import {
  EMPTY_COMMIT_BOX, allClick, allTick, skippedWords, commitOffWhy, committed, draftArrived, canClick, canCommit, diffsOf, draftCost, fetchFailedWords, fetchedWords, firstLine, stagedCount, stagesOnClick, stateWords, tickOf,
} from './git';
import { ParseError, parseGitDraft, parseGitRefusal, parseGitStatus } from './parse';

import { recordedStatus, recording, text } from './gitFixtures.test-util';

const file = (over: Partial<GitFile>): GitFile => ({ path: 'a.ts', index: null, tree: null, from: null, conflicted: false, changing: false, ...over });

describe('a file in the list (api.md §29.10)', () => {
  it('its checkbox is the index: ticked staged, a dash partly staged, empty not staged', () => {
    expect(tickOf(file({ index: 'modified' }))).toBe('on');
    expect(tickOf(file({ index: 'modified', tree: 'modified' }))).toBe('partly');
    expect(tickOf(file({ tree: 'untracked' }))).toBe('off');
  });

  it('a click unstages a ticked file and stages the whole of any other', () => {
    expect(stagesOnClick(file({ index: 'modified' }))).toBe(false);
    expect(stagesOnClick(file({ index: 'modified', tree: 'modified' }))).toBe(true);
    expect(stagesOnClick(file({ tree: 'modified' }))).toBe(true);
  });

  it('a file Claude is changing cannot be ticked, but a staged one can still be unticked (§29.3)', () => {
    expect(canClick(file({ tree: 'untracked', changing: true }))).toBe(false);
    expect(canClick(file({ index: 'modified', tree: 'modified', changing: true }))).toBe(false);
    expect(canClick(file({ index: 'modified', changing: true }))).toBe(true);
    expect(canClick(file({ tree: 'modified' }))).toBe(true);
  });

  it('says its state in words', () => {
    expect(stateWords(file({ index: 'modified', tree: 'modified' }))).toBe('modified');
    expect(stateWords(file({ tree: 'untracked' }))).toBe('new');
    expect(stateWords(file({ index: 'added' }))).toBe('new');
    expect(stateWords(file({ tree: 'deleted' }))).toBe('deleted');
    expect(stateWords(file({ index: 'renamed', from: 'docs/old.md' }))).toBe('renamed from docs/old.md');
    expect(stateWords(file({ index: 'modified', conflicted: true }))).toBe('conflict');
    expect(stateWords(file({ tree: 'typechange' }))).toBe('type changed');
  });

  it('has a staged diff, an unstaged one, or both', () => {
    expect(diffsOf(file({ index: 'renamed' }))).toEqual([{ staged: true, label: 'Staged' }]);
    expect(diffsOf(file({ tree: 'untracked' }))).toEqual([{ staged: false, label: 'Not staged' }]);
    expect(diffsOf(file({ index: 'modified', tree: 'modified' })).map((d) => d.label)).toEqual(['Staged', 'Not staged']);
  });
});

describe('the header and the commit box (api.md §29.10)', () => {
  const now = Date.parse('2026-11-29T10:00:00+01:00');
  it('says when the last fetch was', () => {
    expect(fetchedWords(null, now)).toBe('never fetched');
    expect(fetchedWords('2026-11-29T09:59:40+01:00', now)).toBe('fetched just now');
    expect(fetchedWords('2026-11-29T09:57:00+01:00', now)).toBe('fetched 3 min ago');
    expect(fetchedWords('2026-11-29T07:00:00+01:00', now)).toBe('fetched 3 h ago');
    expect(fetchedWords('2026-11-27T09:00:00+01:00', now)).toBe('fetched 2 d ago');
  });

  it('Commit needs something staged and a message', () => {
    const s = recordedStatus();
    expect(commitOffWhy(s, '')).toBe('Write a message');
    expect(commitOffWhy(s, 'Fix')).toBeNull();
    expect(commitOffWhy({ ...s, files: [] }, 'Fix')).toBe('Tick a file to commit');
    expect(stagedCount(s)).toBe(2);
    expect(canCommit(s, 'Fix it')).toBe(true);
    expect(canCommit(s, '  \n ')).toBe(false);
    expect(canCommit({ ...s, files: s.files.map((f) => ({ ...f, index: null })) }, 'Fix it')).toBe(false);
  });

  it('a draft costs to a tenth of a cent; a failed fetch is one line with git\'s first words', () => {
    expect(draftCost(0.0041)).toBe('$0.004');
    expect(draftCost(0.0312)).toBe('$0.03');
    expect(firstLine('\n  fatal: no remote\nmore')).toBe('fatal: no remote');
    expect(fetchFailedWords(new Date(2026, 10, 29, 9, 12), 'git fetch failed (exit 128).', '\nfatal: unable to access\n'))
      .toBe('Fetch failed at 09:12: fatal: unable to access');
    expect(fetchFailedWords(new Date(2026, 10, 29, 9, 2), 'git fetch failed (exit 1).', null)).toBe('Fetch failed at 09:02: git fetch failed (exit 1).');
  });
});

describe('the parser (api.md §29.4, §29.9)', () => {
  it('reads both recorded statuses, the draft and a refusal', () => {
    const s = recordedStatus();
    expect(s).toMatchObject({ branch: 'main', upstream: 'origin/main', ahead: 1, behind: 0, fetchedAt: null, run: null, gitAction: null });
    expect(s.files.map((f) => f.path)).toEqual(['docs/new.md', 'src/app.ts', 'src/cart.ts']);
    const t = recordedStatus('status-turn.json');
    expect(t.run).toBe('2026-11-29-solo-fix-cart');
    expect(t.files.find((f) => f.changing)?.path).toBe('src/cart.ts');
    expect(parseGitDraft(JSON.parse(text('draft.json')))).toEqual({ message: 'Fix the reminder mail sent twice\n\nRun the job on one node only.', cost: 0.0041, cut: false });
    expect(parseGitRefusal(JSON.parse(text('push-refused.json')))).toMatchObject({ output: expect.stringContaining('Permission denied (publickey)'), diverged: false });
    expect(parseGitRefusal({ error: 'x', diverged: true, git_action: 'fetch', changing: ['a', 3] })).toEqual({ output: null, diverged: true, gitAction: 'fetch', changing: ['a'] });
  });

  it('refuses a status that breaks the contract', () => {
    expect(() => parseGitStatus({ ...JSON.parse(text('status.json')), files: [{ path: 'a', index: 'staged' }] })).toThrow(ParseError);
  });
});

describe('the recorded server (api.md §29.11)', () => {
  const P = 'p';
  it('ticks stage a file and unticks unstage it, in the one index', async () => {
    const git = fixtureGit(recording());
    let s = await git.stage(P, ['src/cart.ts'], true);
    expect(s.files.find((f) => f.path === 'src/cart.ts')).toMatchObject({ index: 'added', tree: null });
    s = await git.stage(P, ['src/app.ts'], true);
    expect(s.files.find((f) => f.path === 'src/app.ts')).toMatchObject({ index: 'modified', tree: null });
    s = await git.stage(P, ['src/cart.ts'], false);
    expect(s.files.find((f) => f.path === 'src/cart.ts')).toMatchObject({ index: null, tree: 'untracked' });
    expect((await git.status(P)).files.find((f) => f.path === 'src/cart.ts')?.index).toBeNull();
  });

  it('refuses a path it does not list, and a file Claude is changing (nothing staged)', async () => {
    const git = fixtureGit(recording({}, { start: () => recordedStatus('status-turn.json') }));
    await expect(git.stage(P, ['src/nope.ts'], true)).rejects.toMatchObject({ status: 400, message: 'src/nope.ts is not among the changed files. Refresh the list.' });
    const err = await git.stage(P, ['src/app.ts', 'src/cart.ts'], true).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitRefused);
    expect(err).toMatchObject({ status: 409, message: 'Claude is changing src/cart.ts. Tick it when its turn ends.', run: '2026-11-29-solo-fix-cart' });
    expect((await git.status(P)).files.find((f) => f.path === 'src/app.ts')?.tree).toBe('modified');
    // Unticking is always allowed.
    expect((await git.stage(P, ['src/app.ts'], false)).files.find((f) => f.path === 'src/app.ts')?.index).toBeNull();
  });

  it('serves each file\'s recorded diff, staged and not', async () => {
    const git = fixtureGit(recording());
    expect(diffName('src/app.ts', true)).toBe('src__app.ts.staged.diff');
    expect(await git.diff(P, 'src/app.ts', true)).toContain('+export const app = 2;');
    expect(await git.diff(P, 'src/app.ts', false)).toContain('+export const app = 3;');
    expect(await git.diff(P, 'src/cart.ts', false)).toContain('new file mode');
  });

  it('commits what is staged: those files leave the list, the commit leads the log, one more ahead', async () => {
    const git = fixtureGit(recording());
    await expect(git.commit(P, '  ')).rejects.toMatchObject({ status: 400 });
    const s = await git.commit(P, 'Rename the notes\n\nBody.');
    expect(s.files.map((f) => [f.path, f.index, f.tree])).toEqual([['src/app.ts', null, 'modified'], ['src/cart.ts', null, 'untracked']]);
    expect(s.log[0]).toMatchObject({ subject: 'Rename the notes', pushed: false });
    expect(s.ahead).toBe(2);
    await expect(git.commit(P, 'Again')).rejects.toMatchObject({ status: 409, message: 'Nothing is staged. Tick the files to commit.' });
    await expect(git.draft(P)).rejects.toMatchObject({ status: 409 });
  });

  it('pull refuses during a turn and when diverged; push answers the recorded login refusal', async () => {
    await expect(fixtureGit(recording({}, { start: () => recordedStatus('status-turn.json') })).pull(P)).rejects.toMatchObject({ status: 409, run: '2026-11-29-solo-fix-cart' });
    const diverged = await fixtureGit(recording({ ahead: 1, behind: 2 })).pull(P).catch((e: unknown) => e);
    expect(diverged).toBeInstanceOf(GitRefused);
    expect(diverged instanceof GitRefused && diverged.refusal.diverged).toBe(true);
    expect((await fixtureGit(recording({ ahead: 0, behind: 2 })).pull(P)).behind).toBe(0);
    const push = await fixtureGit(recording()).push(P).catch((e: unknown) => e);
    expect(push).toMatchObject({ status: 409, message: expect.stringContaining('Push from a terminal once') });
    expect(push instanceof GitRefused && push.refusal.output).toContain('Permission denied (publickey)');
    expect((await fixtureGit(recording({}, { pushRefused: null })).push(P)).log.every((c) => c.pushed)).toBe(true);
    expect((await fixtureGit(recording()).fetch(P)).fetchedAt).not.toBeNull();
  });
});

describe('the live server (api.md §29.4 to §29.9)', () => {
  const body = JSON.parse(text('status.json')) as unknown;
  const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

  it('asks each endpoint with its path and body', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const fetchImpl = vi.fn((url: string, init?: RequestInit) => {
      calls.push([url, init]);
      if (url.includes('/git/diff')) return Promise.resolve(new Response('diff --git a/x b/x', { status: 200 }));
      if (url.endsWith('/draft')) return Promise.resolve(json(200, JSON.parse(text('draft.json'))));
      return Promise.resolve(json(200, body));
    });
    const git = liveGit(fetchImpl);
    const P = '-Users-you-dev-shop';
    await git.status(P);
    expect(await git.diff(P, 'src/app.ts', true)).toBe('diff --git a/x b/x');
    await git.diff(P, 'src/a b.ts', false);
    await git.stage(P, ['src/app.ts'], true);
    await git.commit(P, 'Fix');
    await git.fetch(P);
    await git.pull(P);
    await git.push(P);
    expect((await git.draft(P)).cost).toBe(0.0041);
    expect(calls.map(([u, i]) => [u, i?.body ?? null])).toEqual([
      [`/api/projects/${P}/git`, null],
      [`/api/projects/${P}/git/diff?path=src%2Fapp.ts&staged=1`, null],
      [`/api/projects/${P}/git/diff?path=src%2Fa+b.ts`, null],
      [`/api/projects/${P}/git/stage`, JSON.stringify({ paths: ['src/app.ts'], staged: true })],
      [`/api/projects/${P}/git/commit`, JSON.stringify({ message: 'Fix' })],
      [`/api/projects/${P}/git/fetch`, '{}'],
      [`/api/projects/${P}/git/pull`, '{}'],
      [`/api/projects/${P}/git/push`, '{}'],
      [`/api/projects/${P}/git/draft`, '{}'],
    ]);
  });

  it('a 409 keeps the server\'s words and git\'s output', async () => {
    const git = liveGit(() => Promise.resolve(json(409, JSON.parse(text('push-refused.json')))));
    const err = await git.push('p').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitRefused);
    expect(err).toMatchObject({ status: 409, message: expect.stringContaining('could not log in to origin') });
    expect(err instanceof GitRefused && err.refusal.output).toContain('Could not read from remote repository.');
    const big = liveGit(() => Promise.resolve(json(409, { error: 'The diff of assets/big.json is larger than 2 MiB. Open it in your editor.' })));
    await expect(big.diff('p', 'assets/big.json', false)).rejects.toMatchObject({ message: 'The diff of assets/big.json is larger than 2 MiB. Open it in your editor.' });
  });
});

describe('the commit box kept per project (api.md §29.10)', () => {
  const d = { message: 'Drafted', cost: 0.004, cut: false };
  it('a draft fills an empty box, else waits; a commit empties the box only if it still holds what was sent', () => {
    expect(draftArrived(EMPTY_COMMIT_BOX, d)).toEqual({ text: 'Drafted', pending: null, drafted: d });
    const typed = draftArrived({ ...EMPTY_COMMIT_BOX, text: 'Mine' }, d);
    expect(typed).toEqual({ text: 'Mine', pending: 'Drafted', drafted: d });
    expect(committed(typed, 'Mine')).toEqual(EMPTY_COMMIT_BOX);
    expect(committed({ ...typed, text: 'Mine, more' }, 'Mine')).toEqual({ text: 'Mine, more', pending: null, drafted: null });
  });
});

describe('"All" over the list', () => {
  it('is ticked, a dash or empty; stages the rest skipping files Claude is changing, else unstages every staged file', () => {
    const turn = recordedStatus('status-turn.json').files;
    expect(allTick(turn)).toBe('partly');
    expect(allClick(turn)).toEqual({ paths: ['src/app.ts'], staged: true, skipped: 1 });
    const staged = turn.map((f) => (f.path === 'src/app.ts' ? { ...f, tree: null } : f));
    expect(allClick(staged)).toEqual({ paths: ['docs/new.md', 'src/app.ts'], staged: false, skipped: 0 });
    const every = recordedStatus().files.map((f) => ({ ...f, index: f.index ?? 'added' as const, tree: null }));
    expect(allTick(every)).toBe('on');
    expect(allClick(every)?.staged).toBe(false);
    const none = [file({ tree: 'untracked', changing: true })];
    expect(allTick(none)).toBe('off');
    expect(allClick(none)).toBeNull();
    expect(allTick([])).toBe('off');
    expect([skippedWords(1), skippedWords(2)]).toEqual(['Skipped 1 file Claude is changing.', 'Skipped 2 files Claude is changing.']);
  });
});
