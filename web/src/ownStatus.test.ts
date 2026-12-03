// Your own statuses (api.md §42): the fold, History's rule 2 with its condition, the words, the parse, the recorded
// server's E71 to E73 and E16 after a merge, all on the fixtures of §42.9.
import { describe, expect, it } from 'vitest';
import type { OwnStatus, Resume, StatusLists, TakoEvent } from './contract';
import { foldArchived } from './archive';
import { fold, foldStatus, foldUpdated, movesRun, statusHistory } from './fold';
import { parseEvent, parseEventLines, parseGraph, parseRunList, parseStatusLists } from './parse';
import {
  NO_STATUS, continueBlock, endingLabel, keepWords, noMatchWords, nextRound, dayTimeWords, dayWords, earlierRounds, endLine, filterChoices, filterInForce, matchesFilter, resumeHint,
  resumeLine, roundWords, shownStatus, statusTitle, tabLabel,
} from './ownStatus';
import { hasLive } from './sideList';
import { roundStart } from './chat';
import { parseWorkspace, serializeWorkspace, EMPTY_WORKSPACE } from './workspace';
import { fixtureRound, fixtureServer, fixtureSource } from './fixtureSource';
import { checkedList } from './fixtureStatuses';
import { foldWorktrees } from './worktree';
import { ev } from './fixtures.test-util';
import { Refused, liveServer, liveSource } from './data';

const files = import.meta.glob('../fixtures/statuses/**/*.{json,jsonl}', { query: '?raw', import: 'default', eager: true });
const read = (path: string) => {
  const text = files[`../fixtures/statuses/${path}`];
  if (typeof text !== 'string') throw new Error(`no fixture statuses/${path}`);
  return text;
};
const log = (id: string) => parseEventLines(read(`${id}/events.jsonl`));
const graphOf = (id: string) => parseGraph(JSON.parse(read(`${id}/graph.json`)));

const TAKO = '-Users-you-dev-Tako';
const SHOP = '-Users-you-dev-shop';
const LISTS: StatusLists = parseStatusLists(JSON.parse(read('statuses.json')));
const status = (over: Partial<OwnStatus> = {}): OwnStatus => ({ id: 'in-review', label: 'In review', end: false, note: null, at: '2026-12-03T10:00:00+01:00', ...over });
const set = (seq: number, line: Record<string, unknown>) =>
  ev({ seq, time: `2026-12-03T10:00:${String(seq).padStart(2, '0')}+01:00`, type: 'run-status', end: false, note: null, ...line });

describe('the fold (api.md §42.2)', () => {
  it('the last run-status wins; null clears; label and end as frozen in the event', () => {
    const events = [set(1, { status: 'in-review', label: 'In review', note: 'PR #42' }), set(2, { status: 'done', label: 'Done', end: true })];
    expect(foldStatus(events)).toEqual({ id: 'done', label: 'Done', end: true, note: null, at: '2026-12-03T10:00:02+01:00' });
    expect(foldStatus([...events, set(3, { status: null, label: null })])).toBeNull();
    expect(statusHistory([...events, set(3, { status: null, label: null })]).map((e) => e.seq)).toEqual([3, 2, 1]);
  });

  it('not a start and not activity: a ready run with a status stays ready, and `updated` stays', () => {
    const events = log('ready-with-status');
    expect(events.some(movesRun)).toBe(false);
    expect(fold(graphOf('ready-with-status'), events).status).toBe('ready');
    expect(foldUpdated(events)).toBeNull();
    const chat = log('chat-done-in-review');
    expect(foldUpdated(chat)).toBe(chat.at(-2)!.time);
  });

  it('a stopped run takes a status after run-stopped; its state stays stopped', () => {
    const events = log('stopped-with-status');
    expect(fold(graphOf('stopped-with-status'), events).status).toBe('stopped');
    expect(foldStatus(events)?.label).toBe('Merged to dev');
  });
});

describe("History's rule 2 with its condition (api.md §42.3), on the fixtures of §42.9", () => {
  it('a status that is not the last keeps a done chat and a merged run listed', () => {
    expect(foldArchived(log('chat-done-in-review'))).toBeNull();
    expect(foldArchived(log('merged-integration'))).toBeNull();
    expect(foldArchived(log('removed-status'))).toBeNull();
    expect(foldArchived(log('round-two'))).toBeNull();
  });

  it('the last status lets it go, `at` the later of the activity and the status; cleared, it goes as before', () => {
    const done = log('merged-then-done');
    expect(foldArchived(done)).toEqual({ at: foldStatus(done)!.at, by: 'auto' });
    expect(foldArchived([...done, set(13, { status: 'done', label: 'Done', end: true, time: '2026-12-04T09:00:00+01:00' })]))
      .toEqual({ at: '2026-12-04T09:00:00+01:00', by: 'auto' });
    const cleared = log('cleared');
    expect(foldArchived(cleared)).toEqual({ at: foldUpdated(cleared), by: 'auto' });
  });

  it('`at` compares the times as instants, as the server does: a status written under another offset', () => {
    // 16:30Z is after 16:49+01:00 (15:49Z), though it sorts before it as text.
    const done = [...log('merged-then-done'), set(13, { status: 'done', label: 'Done', end: true, time: '2026-12-03T16:30:00Z' })];
    expect(foldArchived(done)).toEqual({ at: '2026-12-03T16:30:00Z', by: 'auto' });
  });

  it('rule 1 still wins: archived by hand stays in History whatever the status', () => {
    const events = [...log('merged-integration'), ev({ seq: 12, type: 'run-archived', time: '2026-11-24T10:00:00+01:00' })];
    expect(foldArchived(events)).toEqual({ at: '2026-11-24T10:00:00+01:00', by: 'user' });
  });

  it('every fixture parses, and each statuses list row folds to what the recorded server answers', async () => {
    const list = parseRunList(JSON.parse(read('runs.json')));
    const live = await fixtureSource('statuses/runs.json', TAKO).listRuns();
    expect(live.runs.map((r) => r.id).sort()).toEqual(list.runs.map((r) => r.id).sort());
    for (const r of list.runs) expect(live.runs.find((x) => x.id === r.id)?.status).toEqual(r.status);
    expect(live.archived).toBe(2);
  });
});

describe('the words (api.md §42.6, §42.8)', () => {
  it('the label joins the current list by id; else the frozen label, removed', () => {
    const shop = LISTS.projects[SHOP];
    expect(shownStatus(status({ id: 's-4c1d', label: 'Stage' }), shop)).toMatchObject({ label: 'Staging', removed: false });
    const gone = shownStatus(status({ id: 's-0ld1', label: 'QA', note: 'waiting' }), shop)!;
    expect(gone).toMatchObject({ label: 'QA', removed: true });
    expect(statusTitle(gone)).toBe('QA (not in the list any more) · waiting');
    expect(shownStatus(status(), null)).toMatchObject({ label: 'In review', removed: false });
    expect(shownStatus(null, shop)).toBeNull();
  });

  it('the filter merges equal labels across lists, falls back to All for a gone label, and matches ignoring case', () => {
    const choices = filterChoices(LISTS, [TAKO, SHOP]);
    expect(choices).toEqual(['In review', 'Merged to dev', 'Integration', 'Done', 'Staging']);
    expect(filterInForce('staging', choices)).toBe('Staging');
    expect(filterInForce('Gone', choices)).toBeNull();
    expect(filterInForce(undefined, choices)).toBeNull();
    expect(filterInForce(NO_STATUS, choices)).toBe(NO_STATUS);
    expect(matchesFilter('done', shownStatus(status({ id: 'done', label: 'Done' }), null))).toBe(true);
    expect(matchesFilter('Done', null)).toBe(false);
    expect(matchesFilter(NO_STATUS, null)).toBe(true);
    expect(matchesFilter(null, null)).toBe(true);
  });

  it('the row hint only within 7 days or when gone; the header line and its gone form', () => {
    const now = new Date(2026, 11, 3, 12);
    const resume = (over: Partial<Resume>): Resume => ({ block: 'work', until: '2026-12-10', days: 30, from: 'default', gone: false, ...over });
    expect(resumeHint(resume({}), now)).toBe('chat kept until 10 Dec');
    expect(resumeHint(resume({ until: '2026-12-11' }), now)).toBeNull();
    expect(resumeHint(resume({ until: null, gone: true }), now)).toBe('conversation may be gone');
    expect(resumeHint(null, now)).toBeNull();
    expect(resumeLine(resume({ until: '2027-01-02', days: 45 }))).toEqual({
      text: 'Chat kept until 2 Jan; after that, your next message starts a new session with a recap',
      title: 'Claude Code deletes a conversation after 45 days without activity; raise cleanupPeriodDays in ~/.claude/settings.json to keep it longer',
    });
    expect(resumeLine(resume({ until: null, gone: true })).text).toBe('Conversation may be gone; if so, your next message starts a new session with a recap');
  });

  it('the end line names what is left; the tab cuts the label to 14; days and times as written', () => {
    expect(endLine(true, false)).toBe('Goes to History when nothing is left to do · merge or discard its result');
    expect(endLine(false, true)).toBe('Goes to History when nothing is left to do · press Done in the chat');
    expect(tabLabel('Merged to dev')).toBe('Merged to dev');
    expect(tabLabel('Waiting for the release train')).toBe('Waiting for t…');
    expect(dayWords('2026-12-03T23:59:00-08:00')).toBe('3 Dec');
    expect(dayTimeWords('2026-12-03T10:12:40+01:00')).toBe('3 Dec 10:12');
  });

  it('the editor, picker and filter words: one run keeps it, the last status goes to History, an empty filter', () => {
    expect(keepWords(1, 'In review')).toBe('1 run keeps In review until you change it');
    expect(keepWords(2, 'In review')).toBe('2 runs keep In review until you change them');
    expect(endingLabel('Done')).toBe('Done · to History');
    expect(noMatchWords('In review')).toBe('No run is In review');
    expect(noMatchWords(NO_STATUS)).toBe('No run is without a status');
  });

  it('a group with a status that is not the last counts as live; an end status does not', () => {
    expect(hasLive(['finished'], [{ end: false }])).toBe(true);
    expect(hasLive(['finished'], [{ end: true }, null])).toBe(false);
  });

  it('the filter is kept in the workspace, and read back', () => {
    const ws = parseWorkspace(JSON.parse(serializeWorkspace({ ...EMPTY_WORKSPACE, filter: 'In review' })));
    expect(ws.filter).toBe('In review');
    expect(parseWorkspace(JSON.parse(serializeWorkspace(EMPTY_WORKSPACE))).filter).toBeUndefined();
  });
});

describe('rounds after a merge (api.md §42.7)', () => {
  it('earlier rounds are the merges before the last worktree-created; the stage that goes on', () => {
    const events = log('round-two');
    expect(earlierRounds(events, null).map(roundWords)).toEqual(['Round 1 · merged into master · 3 Dec']);
    expect(earlierRounds(log('merged-integration'), null)).toEqual([]);
    expect(continueBlock(events, ['build'], null, null)).toBe('build');
    expect(continueBlock(events, ['build'], 'shop-web', null)).toBeNull();
  });

  it("multi-repo: resume's block goes on only in its own repository; another's Continue takes that one's last stage", () => {
    const events = [
      ev({ seq: 1, type: 'block-started', block: 'web', exec: 1 }),
      ev({ seq: 2, type: 'block-started', block: 'api', exec: 1, project: 'shop-api' }),
    ];
    const resume: Resume = { block: 'web', until: '2027-01-02', days: 30, from: 'default', gone: false };
    expect(continueBlock(events, ['web', 'api'], null, resume)).toBe('web');
    expect(continueBlock(events, ['web', 'api'], 'shop-api', resume)).toBe('api');
  });

  it('the chat labels the turn that opened round 2, with round 1 merged; the round a merged tree starts next', () => {
    const events = log('round-two');
    const opened = events.find((e) => e.type === 'block-continued' && e.reason === 'chat')!;
    expect(roundStart(events, opened).map((i) => (i.kind === 'note' ? i.text : ''))).toEqual(['Round 1 · merged into master', 'Round 2']);
    expect(roundStart(events, events.find((e) => e.type === 'block-started')!)).toEqual([]);
    expect(nextRound(earlierRounds(events, null))).toBe(3);
    expect(nextRound(earlierRounds(log('merged-integration'), null))).toBe(2);
  });

  it("round 2's files are its own: the fold resets the worktree on the second worktree-created", () => {
    const events = log('round-two');
    const open = events.slice(0, 12);
    expect(foldWorktrees(open)[0]).toMatchObject({ state: 'open', files: [] });
    expect(foldWorktrees(events.slice(0, 18))[0]).toMatchObject({ state: 'committed', files: ['login.txt'] });
  });
});

describe('the parse (api.md §42.2, §42.5, §42.6)', () => {
  it('reads the event and E72; a row whose resume breaks the contract is left out and named', () => {
    const e = parseEvent({ seq: 1, time: 't', type: 'run-status', status: null, label: null, end: false, note: null });
    expect(e).toMatchObject({ type: 'run-status', status: null, label: null });
    expect(LISTS.defaultFrom).toBe('built-in');
    expect(LISTS.projects[SHOP].map((s) => s.label)).toEqual(['In review', 'Staging', 'Done']);
    const row = parseRunList({ runs: [{ ...JSON.parse(read('runs.json')).runs[0], resume: { block: 'work', until: null, days: 0, from: 'default', gone: true } }] });
    expect(row.unreadable).toHaveLength(1);
  });
});

describe('the recorded server: E71 (api.md §42.4)', () => {
  const lastEvent = async (s: ReturnType<typeof fixtureSource>, id: string): Promise<TakoEvent | undefined> => (await s.loadRun(id)).events.at(-1);

  it('freezes label and end from the list in force; unchanged writes nothing; null clears', async () => {
    fixtureServer(); // the lists as recorded
    const s = fixtureSource('statuses/runs.json', TAKO);
    await s.setStatus('chat-done-in-review', 'done', '  shipped  ');
    expect(await lastEvent(s, 'chat-done-in-review')).toMatchObject({ type: 'run-status', status: 'done', label: 'Done', end: true, note: 'shipped' });
    const seq = (await lastEvent(s, 'chat-done-in-review'))?.seq;
    await s.setStatus('chat-done-in-review', 'done', 'shipped');
    expect((await lastEvent(s, 'chat-done-in-review'))?.seq).toBe(seq);
    await s.setStatus('chat-done-in-review', null, 'ignored');
    expect(await lastEvent(s, 'chat-done-in-review')).toMatchObject({ status: null, label: null, end: false, note: null });
  });

  it('refuses an unknown id and a long note (400); takes ready, stopped and History runs', async () => {
    fixtureServer();
    const s = fixtureSource('statuses/runs.json', TAKO);
    await expect(s.setStatus('removed-status', 's-9f00', null)).rejects.toMatchObject({
      status: 400, message: 'There is no status "s-9f00" in Tako\'s list. Open the list again.',
    });
    await expect(s.setStatus('removed-status', 'done', 'x'.repeat(121))).rejects.toMatchObject({ status: 400, message: 'A note is one line of at most 120 characters.' });
    for (const id of ['ready-with-status', 'stopped-with-status', 'merged-then-done']) {
      await s.setStatus(id, 'integration', null);
      expect((await lastEvent(s, id))?.type).toBe('run-status');
    }
    expect((await s.listRuns()).runs.map((r) => r.id)).toContain('merged-then-done'); // back from History: not the last
  });

  it('a project with its own list freezes its labels', async () => {
    const server = fixtureServer();
    const shop = server.runs(SHOP);
    const [first] = (await shop.listRuns()).runs;
    await shop.setStatus(first.id, 's-4c1d', null);
    expect(await lastEvent(shop as ReturnType<typeof fixtureSource>, first.id)).toMatchObject({ status: 's-4c1d', label: 'Staging', end: false });
    await expect(shop.setStatus(first.id, 'integration', null)).rejects.toBeInstanceOf(Refused);
  });

  it('resume: the recorded one with an open status; none with an end status, none for a ready run', async () => {
    fixtureServer();
    const s = fixtureSource('statuses/runs.json', TAKO);
    const rows = (await s.listRuns()).runs;
    expect(rows.find((r) => r.id === 'chat-done-in-review')?.resume).toMatchObject({ block: 'work', until: '2026-12-08', gone: false });
    expect(rows.find((r) => r.id === 'round-two')?.resume).toMatchObject({ block: 'build', until: null, gone: true });
    expect(rows.find((r) => r.id === 'ready-with-status')?.resume).toBeNull();
    await s.setStatus('chat-done-in-review', 'done', null);
    expect((await s.listRuns()).runs.find((r) => r.id === 'chat-done-in-review')).toBeUndefined(); // done chat, end status: History
    expect((await s.loadRun('chat-done-in-review')).resume).toBeNull();
  });
});

describe('the recorded server: E72, E73 (api.md §42.5)', () => {
  it('serves the recorded lists; replaces one whole list with new ids; null goes back to the default', async () => {
    const { statuses } = fixtureServer();
    expect((await statuses.read()).projects[SHOP]).toHaveLength(3);
    const saved = await statuses.save({ scope: 'project', project: TAKO, statuses: [{ id: 'in-review', label: 'In review' }, { label: 'Staging' }, { id: 'done', label: 'Done' }] });
    expect(saved.projects[TAKO][1].id).toMatch(/^s-[0-9a-f]{4}$/);
    expect((await statuses.save({ scope: 'project', project: TAKO, statuses: null })).projects[TAKO]).toBeUndefined();
    const mine = await statuses.save({ scope: 'default', statuses: [{ id: 'done', label: 'Done' }] });
    expect(mine).toMatchObject({ defaultFrom: 'mine', default: [{ id: 'done', label: 'Done' }] });
    expect((await statuses.save({ scope: 'default', statuses: null })).defaultFrom).toBe('built-in');
    await expect(statuses.save({ scope: 'project', project: '-nowhere', statuses: [] })).rejects.toMatchObject({ status: 404 });
  });

  it("the limits of §42.1: 13 statuses, a 31-character label, two labels alike, two ids alike", () => {
    const n = () => 's-0000';
    expect(() => checkedList(Array.from({ length: 13 }, (_, i) => ({ label: `S${i}` })), n)).toThrow('A list holds at most 12 statuses.');
    expect(() => checkedList([{ label: 'x'.repeat(31) }], n)).toThrow('A status is one line of 1 to 30 characters.');
    expect(() => checkedList([{ label: 'Done' }, { label: 'done' }], n)).toThrow('Two statuses are called "done".');
    expect(() => checkedList([{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }], n)).toThrow('Two statuses have the id "a".');
    expect(checkedList([], n)).toEqual([]);
  });
});

describe('the recorded server: E16 after a merge (api.md §42.7)', () => {
  it('a new round: worktree-created at the same path and branch, then block-continued; Done commits round 2 only', async () => {
    fixtureServer();
    const s = fixtureSource('statuses/runs.json', TAKO);
    await s.chat('merged-integration', 'build', { text: 'One more fix.' });
    const events = (await s.loadRun('merged-integration')).events;
    const [created, continued] = events.slice(-2);
    const first = events.find((e) => e.type === 'worktree-created');
    expect(created).toMatchObject({ type: 'worktree-created', path: first?.type === 'worktree-created' ? first.path : '', branch: 'tako/merged-integration', setup: [] });
    expect(continued).toMatchObject({ type: 'block-continued', block: 'build', reason: 'chat', message: 'One more fix.' });
    expect(foldWorktrees(events)[0]).toMatchObject({ state: 'open', files: [] });
  });

  it('the tree cannot be made: a failure wait with only retry; Done refused; retry fails again, then resends the message', async () => {
    fixtureServer();
    const s = fixtureSource('statuses/runs.json', TAKO);
    const why = 'Branch tako/merged-integration already exists.';
    fixtureRound.treeFails.set('merged-integration', why);
    try {
      await s.chat('merged-integration', 'build', { text: 'One more fix.', mode: 'acceptEdits' });
      const events = (await s.loadRun('merged-integration')).events;
      expect(events.slice(-4).map((e) => e.type)).toEqual(['worktree-created', 'block-continued', 'block-failed', 'block-waiting']);
      expect(events.at(-2)).toMatchObject({ class: 'cannot-start', detail: why });
      expect(events.at(-1)).toMatchObject({ reason: 'failure', choices: ['retry'], text: `The run's worktree for this round could not be made: ${why}` });
      const wait = events.at(-1)!.seq;
      await expect(s.answer('merged-integration', { waiting: wait, choice: 'accept' })).rejects.toThrow('accept is not a choice here.');
      await s.answer('merged-integration', { waiting: wait, choice: 'retry' });
      const again = (await s.loadRun('merged-integration')).events;
      expect(again.slice(-2).map((e) => e.type)).toEqual(['block-failed', 'block-waiting']);
      fixtureRound.treeFails.delete('merged-integration');
      await s.answer('merged-integration', { waiting: again.at(-1)!.seq, choice: 'retry' });
      const after = (await s.loadRun('merged-integration')).events;
      expect(after.filter((e) => e.type === 'worktree-created')).toHaveLength(2);
      expect(after.at(-1)).toMatchObject({ type: 'block-continued', reason: 'retry', message: 'One more fix.', mode: 'acceptEdits' });
    } finally {
      fixtureRound.treeFails.clear();
    }
  });

  it("a round made here: Done commits it, E19 never serves round 1's diff for it, and a second merge goes through", async () => {
    fixtureServer();
    const s = fixtureSource('statuses/runs.json', TAKO);
    const round1 = await s.runDiff('merged-integration');
    expect(round1).toContain('discount.txt');
    await s.chat('merged-integration', 'build', { text: 'One more fix.' });
    const wait = (await s.loadRun('merged-integration')).events.find((e) => e.type === 'block-continued')!;
    const turnWait = await new Promise<TakoEvent>((resolve) => {
      const stop = s.follow('merged-integration', wait.seq, (e) => {
        if (e.type === 'block-waiting') { stop(); resolve(e); }
      }, () => {});
    });
    await s.answer('merged-integration', { waiting: turnWait.seq, choice: 'accept' });
    expect(await s.runDiff('merged-integration')).toBe('');
    await s.merge('merged-integration');
    const events = (await s.loadRun('merged-integration')).events;
    expect(events.filter((e) => e.type === 'worktree-merged')).toHaveLength(2);
    expect(earlierRounds(events, null)).toHaveLength(1);
  });

  it('after round 2 sends a message, resume is read again from that turn: no longer gone (as the server stats the transcript)', async () => {
    fixtureServer();
    const s = fixtureSource('statuses/runs.json', TAKO);
    expect((await s.listRuns()).runs.find((r) => r.id === 'merged-integration')?.resume).toMatchObject({ gone: true });
    await s.chat('merged-integration', 'build', { text: 'One more fix.' });
    const resume = (await s.listRuns()).runs.find((r) => r.id === 'merged-integration')?.resume;
    expect(resume).toMatchObject({ block: 'build', gone: false, days: 30 });
    expect(resume?.until).not.toBeNull();
    expect((await s.loadRun('merged-integration')).resume).toEqual(resume);
  });

  it('the dev app lists round-two-changed under Tako, so its link opens it', async () => {
    const tako = fixtureServer().runs(TAKO);
    expect((await tako.listRuns()).runs.map((r) => r.id)).toContain('round-two-changed');
    expect((await tako.loadRun('round-two-changed')).events.filter((e) => e.type === 'worktree-merged')).toHaveLength(2);
  });

  it("the recorded rounds: round-two serves round 2's diff as E19", async () => {
    fixtureServer();
    expect(await fixtureSource('statuses/runs.json', TAKO).runDiff('round-two')).toContain('v2, shorter on mobile');
  });

  it('refused after a discard (409): round 1 is not in your branch', async () => {
    fixtureServer();
    const s = fixtureSource('runs.json', TAKO);
    await s.discard('quick-worktree');
    await expect(s.chat('quick-worktree', 'build', { text: 'Again.' })).rejects.toMatchObject({ status: 409 });
  });
});

describe('over HTTP (api.md §42.4, §42.5)', () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('E71 POSTs status and note under the project; a 400 throws the server\'s words', async () => {
    const calls: [string, unknown][] = [];
    const answers = [json({ seq: 14 }), json({ seq: null }), json({ error: 'A note is one line of at most 120 characters.' }, 400)];
    const s = liveSource(SHOP, (url, init) => {
      calls.push([url, JSON.parse(String(init?.body))]);
      return Promise.resolve(answers.shift() ?? json({}, 500));
    });
    await s.setStatus('2026-12-03-solo-fix-the-login', 'in-review', 'PR #42');
    await s.setStatus('2026-12-03-solo-fix-the-login', null, null);
    await expect(s.setStatus('r', 'done', 'x'.repeat(121))).rejects.toMatchObject({ status: 400, message: 'A note is one line of at most 120 characters.' });
    expect(calls.slice(0, 2)).toEqual([
      [`/api/projects/${SHOP}/runs/2026-12-03-solo-fix-the-login/status`, { status: 'in-review', note: 'PR #42' }],
      [`/api/projects/${SHOP}/runs/2026-12-03-solo-fix-the-login/status`, { status: null, note: null }],
    ]);
  });

  it('E72 reads both lists; E73 POSTs one whole list and answers as E72; a 409 throws', async () => {
    const answer = JSON.parse(read('statuses.json'));
    const calls: string[] = [];
    const answers = [json(answer), json(answer), json({ error: '/Users/you/.tako/statuses.json is not valid JSON; fix or delete it first.' }, 409)];
    const s = liveServer((url, init) => {
      calls.push(`${init?.method ?? 'GET'} ${url} ${init?.body === undefined ? '' : String(init.body)}`.trim());
      return Promise.resolve(answers.shift() ?? json({}, 500));
    });
    expect((await s.statuses.read()).projects[SHOP]).toHaveLength(3);
    await s.statuses.save({ scope: 'project', project: SHOP, statuses: [{ id: 'in-review', label: 'In review' }, { label: 'Staging' }] });
    await expect(s.statuses.save({ scope: 'default', statuses: null })).rejects.toMatchObject({ status: 409 });
    expect(calls.slice(0, 2)).toEqual([
      'GET /api/statuses',
      `POST /api/statuses {"scope":"project","project":"${SHOP}","statuses":[{"id":"in-review","label":"In review"},{"label":"Staging"}]}`,
    ]);
  });
});
