// Status across projects (api.md §15, §18, ADR-016, ADR-019): the words and marks of each row, the one left list of every
// project, the rail's count, the project in every header.
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { Server } from './data';
import { fixtureServer, fixtureSource } from './fixtureSource';
import type { AllRunsProject } from './contract';
import { ev, pipelinesOf, serve } from './fixtures.test-util';

const TAKO = '-Users-you-dev-Tako';
const NOTES = '-Users-you-dev-notes';

const open = (server: Server = fixtureServer(), pollMs?: number) =>
  render(<App connectTo={() => Promise.resolve(server)} pollMs={pollMs} />);
const nav = async () => within(await screen.findByRole('navigation', { name: 'Runs' }));
/** A run's row by its full id: the name shows without the date, the id is its tooltip. */
const row = async (id: string) => (await (await nav()).findByTitle(id)).closest('button')!;
const row_ = row;
const runHeader = async () => {
  await waitFor(() => expect(document.querySelector('main > header')).not.toBeNull());
  return document.querySelector<HTMLElement>('main > header')!;
};
/** A project's group in the Runs view, by its name. */
const group = async (name: string) => (await nav()).findByRole('region', { name });
const groupHead = async (name: string) => within(await group(name)).getAllByRole('button')[0];

beforeEach(() => window.history.replaceState(null, '', '/'));

describe('rows (api.md §15.1)', () => {
  it('a row that needs the user reads without colour: "!", "waiting for you" in bold, a double border; a chat on "your turn" is plain', async () => {
    open();
    const gate = await row('bugfix-tkt-1234');
    await waitFor(() => expect(gate.textContent).toContain('! waiting for you · approval · approve'));
    expect(gate.className).toContain('runWaiting');
    expect(within(gate).getByText('waiting for you').tagName).toBe('STRONG');

    const result = await row('quick-worktree');
    expect(result.textContent).toContain('! waiting for you · result to merge');
    expect(result.className).toContain('runWaiting');

    const chat = await row('solo-chat');
    expect(chat.textContent).toContain('your turn · work');
    expect(chat.textContent).not.toContain('!');
    expect(chat.className).not.toContain('runWaiting');
    expect(chat.querySelector('strong')).toBeNull();

    const ready = await row('bugfix-tkt-1288');
    expect(ready.textContent).toContain('ready to start');
    expect(ready.className).not.toContain('runWaiting');
  });

  it('rows that need the user come first, in the server\'s order', async () => {
    open();
    await row('bugfix-tkt-1234');
    const ids = within((await nav()).getByRole('list', { name: 'Runs in Tako' })).getAllByRole('button')
      .map((b) => b.querySelector('span')?.textContent).filter((id) => id !== undefined); // not Set status, not Archive
    expect(ids.slice(0, 4)).toEqual(['bugfix-tkt-1234', 'Reminder sent twice', 'budget-paused', 'quick-worktree']); // bugfix-rerun by its name
  });

  it('the run header says the same words for each wait; a click opens its block', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1234`);
    open();
    const button = within(await runHeader()).getByRole('button', { name: 'waiting for you · approval · approve' });
    expect(within(button).getByText('waiting for you').tagName).toBe('STRONG');
    fireEvent.click(button);
    expect(await screen.findByRole('complementary', { name: 'Details of approve' })).toBeTruthy();
  });
  it('a committed result that changes no file is plain "done · no changes"; one with files stays highlighted', async () => {
    const real = fixtureSource();
    window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1234`);
    open(serve({
      ...real,
      listRuns: async () => {
        const list = await real.listRuns();
        return { ...list, runs: list.runs.map((r) => (r.id === 'quick-worktree'
          ? { ...r, worktrees: [{ project: null, branch: 'tako/quick-worktree', state: 'committed' as const, files: [] }] }
          : r.id === 'bugfix-tkt-1288'
          ? { ...r, state: 'finished' as const, worktrees: [{ project: null, branch: 'tako/bugfix-tkt-1288', state: 'committed' as const, files: ['src/a.ts'] }] }
          : r)) };
      },
    }));
    const empty = await row('quick-worktree');
    await waitFor(() => expect(empty.textContent).toContain('done · no changes'));
    expect(empty.textContent).not.toContain('!');
    expect(empty.className).not.toContain('runWaiting');
    const changed = await row('bugfix-tkt-1288');
    expect(changed.textContent).toContain('! waiting for you · result to merge');
    expect(changed.className).toContain('runWaiting');
  });

  it('the open run\'s own fold agrees: an end commit with no files is not a result to merge, in its row or its header', async () => {
    const real = fixtureSource();
    window.history.replaceState(null, '', `/?project=${TAKO}&run=quick-worktree`);
    open(serve({
      ...real,
      loadRun: async (id) => {
        const run = await real.loadRun(id);
        return id !== 'quick-worktree' ? run
          : { ...run, events: run.events.map((e) => (e.type === 'worktree-committed' ? { ...e, files: [] } : e)) };
      },
    }));
    const header = await runHeader();
    expect(await within(header).findByRole('button', { name: 'result · no changes' })).toBeTruthy();
    expect(header.textContent).not.toContain('waiting for you');
    await waitFor(async () => expect((await row('quick-worktree')).textContent).toContain('done · no changes'));
    expect((await row('quick-worktree')).className).not.toContain('runWaiting');
  });

  it('a running run with a wait in a parallel branch:the header says the wait, as its row does (running beats waiting)', async () => {
    const real = fixtureSource();
    const branchWaits = [
      { seq: 1, type: 'run-started', pipeline: 'rate-limiter', parameters: { task: 't', context: '' }, skipped: [], conductor: 'tako' },
      { seq: 2, type: 'block-started', block: 'plan-the-limit', exec: 1, performer: 'software-architect', inputs: [], round: 1 },
      { seq: 3, type: 'block-finished', block: 'plan-the-limit', exec: 1 },
      { seq: 4, type: 'block-started', block: 'review-token-bucket', exec: 1, performer: 'constraint-challenger', inputs: [], round: 1 },
      { seq: 5, type: 'block-started', block: 'sketch-limit-message', exec: 1, performer: 'react-engineer', inputs: [], round: 1 },
      { seq: 6, type: 'block-waiting', block: 'review-token-bucket', exec: 1, reason: 'question', text: 'Per user or per IP?', choices: ['answer'] },
    ].map(ev);
    window.history.replaceState(null, '', `/?project=${TAKO}&run=2026-11-25-rate-limiter`);
    open(serve({
      ...real,
      loadRun: async (id) => {
        const run = await real.loadRun(id);
        return id === '2026-11-25-rate-limiter' ? { ...run, state: 'running', events: branchWaits } : run;
      },
      follow: (id, after, onEvent, onProblem) => (id === '2026-11-25-rate-limiter' ? () => {} : real.follow(id, after, onEvent, onProblem)),
    }));
    const words = 'waiting for you · question · review-token-bucket';
    expect(await within(await runHeader()).findByRole('button', { name: words })).toBeTruthy();
    await waitFor(async () => expect((await row('2026-11-25-rate-limiter')).textContent).toContain(`! ${words}`));
  });
});

describe('one list for every project (api.md §18.4, E33)', () => {
  const gate = { block: 'approve', reason: 'gate' as const, tool: null };
  const row = (id: string, waits: typeof gate[] = [], idle: 'running' | 'finished' = 'running') => ({
    id, pipeline: 'bugfix', state: waits.length ? 'waiting' as const : idle, waits, started: 't', updated: null, cost: 1,
    problems: null, imported: null, worktrees: [], archived: null, projects: [], pause: null, ticket: null, name: null, status: null, resume: null, schedule: null, account: null, priority: null, todos: null,
  });
  const project = (id: string, name: string, runs: ReturnType<typeof row>[]): AllRunsProject => ({
    id, name, path: `/Users/you/dev/${name}`, history: { runs: 0, pipelines: 0 }, runs, unreadable: [],
  });
  const withAllRuns = (list: () => AllRunsProject[], onRead = () => {}): Server => ({
    ...fixtureServer(), allRuns: async () => { onRead(); return { projects: list(), usage: null, dailyBudget: null, accounts: null, schedules: [], schedulesError: null }; },
  });

  it('every project with runs is a group: badge, name, count and "! N" when runs need you; those that need you come first', async () => {
    open(withAllRuns(() => [
      project(TAKO, 'Tako', [row('t1', [], 'finished')]),
      project('-Users-you-dev-blog', 'blog', [row('b1', [gate]), row('b2', [gate])]),
      project('-Users-you-dev-shop', 'shop', []),
      project(NOTES, 'notes', [row('n1')]),
    ]));
    await group('blog');
    const heads = (await nav()).getAllByRole('region').map((g) => within(g).getAllByRole('button')[0].textContent);
    expect(heads).toEqual(['BLblog2! 2 waiting for you', 'TATako1', 'NOnotes1']); // shop has no run: no group
    expect((await groupHead('blog')).getAttribute('title')).toBe('/Users/you/dev/blog');
    expect((await groupHead('Tako')).getAttribute('aria-expanded')).toBe('false'); // nothing needs you there, nothing runs
    expect((await groupHead('notes')).getAttribute('aria-expanded')).toBe('true'); // a run runs there: never hidden
  });

  it('a run that starts waiting in another project shows on the next poll, and its closed group opens again', async () => {
    let waits: typeof gate[] = [];
    open(withAllRuns(() => [project(TAKO, 'Tako', [row('t1', [gate])]), project(NOTES, 'notes', [row('n1', waits, 'finished')])]), 20);
    const head = await groupHead('notes');
    expect(head.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(head);
    expect((await groupHead('notes')).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(await groupHead('notes'));
    expect((await groupHead('notes')).getAttribute('aria-expanded')).toBe('false');
    waits = [gate];
    await waitFor(async () => expect((await groupHead('notes')).getAttribute('aria-expanded')).toBe('true'));
    expect((await groupHead('notes')).textContent).toContain('! 1');
    // On the line under the name (maintainer 2026-12-09), so the name shows in full.
    expect((await groupHead('notes')).querySelector('[class*="groupFacts"]')?.textContent).toContain('! 1');
  });

  it('is read while hidden too (api.md §47.3), and at once when the page shows again', async () => {
    let reads = 0;
    let hidden = true;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    try {
      open(withAllRuns(() => [project(NOTES, 'notes', [row('n1', [gate])])], () => reads++), 60_000);
      await nav();
      await group('notes');
      expect(reads).toBe(1);
      hidden = false;
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await waitFor(() => expect(reads).toBe(2));
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState; // back to jsdom's own
    }
  });

  it('a failed E33 read leaves the list and its marks as they are, and says nothing', async () => {
    let reads = 0;
    const real = fixtureServer();
    open({ ...real, allRuns: async () => { if (++reads > 1) throw new TypeError('Failed to fetch'); return real.allRuns(); } }, 20);
    const gateRow = await row_('bugfix-tkt-1234');
    await waitFor(() => expect(reads).toBeGreaterThan(2));
    expect(gateRow.textContent).toContain('! waiting for you · approval · approve');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a click opens another project\'s run in a tab; the URL is replaced, not pushed', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1234`);
    open();
    await waitFor(async () => expect((await runHeader()).textContent).toContain('bugfix-tkt-1234'));
    const before = window.history.length;
    fireEvent.click(await row_('solo-question'));
    await waitFor(() => expect(window.location.search).toBe(`?project=${NOTES}&run=solo-question`));
    await waitFor(async () => expect((await runHeader()).textContent).toContain('solo-question'));
    expect(within(await runHeader()).getByTitle('/Users/you/dev/notes').textContent).toBe('NO notes ·');
    expect(window.history.length).toBe(before);
    expect((await row_('solo-question')).textContent).toContain('! waiting for you · question · work');
  });

  it('while another view shows, the rail\'s Runs carries "! N": the runs that need you over all projects', async () => {
    open();
    await row_('bugfix-tkt-1234');
    const rail = within(screen.getByRole('navigation', { name: 'Views' }));
    expect(rail.getByRole('button', { name: 'Runs' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(rail.getByRole('button', { name: 'History' }));
    // Tako: two gates, a budget pause and a result to merge; shop: results to merge in two repositories; notes: two scheduled runs' results to merge, a question, a subagent's request and a conducted run's gate; blog: a gate and a daily budget pause; and notes' schedule `other`, on and not installed (api.md §46.3).
    expect(rail.getByRole('button', { name: 'Runs, 13 waiting for you' }).textContent).toBe('! 13');
    fireEvent.click(rail.getByRole('button', { name: 'Runs, 13 waiting for you' }));
    expect(rail.getByRole('button', { name: 'Runs' }).textContent).toBe('');
  });
});

describe('the Runs view holds runs only (api.md §18.5)', () => {
  it('Pipelines and New pipeline are in the Pipelines view, a group per project', async () => {
    open();
    const bar = await nav();
    await bar.findByRole('list', { name: 'Runs in Tako' });
    expect(bar.queryByRole('button', { name: 'New pipeline' })).toBeNull();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Views' })).getByRole('button', { name: 'Pipelines' }));
    const pipes = within(await screen.findByRole('navigation', { name: 'Pipelines' }));
    // Open by default: the lists are short.
    const tako = within(await pipes.findByRole('region', { name: 'Tako' }));
    expect(tako.getAllByRole('button')[0].getAttribute('aria-expanded')).toBe('true');
    expect(await tako.findByRole('region', { name: 'Pipelines' })).toBeTruthy();
    expect(tako.getByRole('button', { name: 'New pipeline' })).toBeTruthy();
  });
});

describe('the project in every header (api.md §15.5 a)', () => {
  it('the run header starts with the project, its folder as the tooltip', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1234`);
    open();
    const header = await runHeader();
    // Row 1 starts with the project and the run; row 2 with Set status (maintainer 2026-12-09).
    const row = (n: 'run' | 'settings') => header.querySelector(`[data-head-row="${n}"]`)?.textContent ?? '';
    await waitFor(() => expect(row('run')).toMatch(/^TA Tako ·bugfix-tkt-1234/));
    // The gate's panel opens beside it: row 2 drops its quiet text; closed, it shows again.
    await screen.findByRole('complementary', { name: 'Details of approve' });
    expect(row('settings')).toMatch(/^Set status ▾/);
    expect(row('settings')).not.toContain('pipeline bugfix');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(row('settings')).toMatch(/^Set status ▾.*pipeline bugfix/));
    expect(within(header).getByTitle('/Users/you/dev/Tako').textContent).toBe('TA Tako ·');
  });

  it('a long run name gives way from its end, never the project; no date, the full id as tooltip; the framework is a tooltip, not on the line', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=2026-11-24-rate-limiter-imported`);
    open();
    const header = await runHeader();
    const project = await within(header).findByTitle('/Users/you/dev/Tako');
    expect(project.className).toContain('project');
    expect(project.className).not.toContain('clip');
    const id = within(header).getByTitle('2026-11-24-rate-limiter-imported');
    expect(id.textContent).toBe('rate-limiter-imported');
    // One text: its end is cut with an ellipsis, its start always shows.
    expect(id.children).toHaveLength(0);
    expect(id.className).toContain('runIdHead');
    expect(header.textContent).not.toContain('Framework');
  });

  it('the new-run panel says "new run · TA [Tako ▾]": its header\'s picker is the project field, the folder its tooltip', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
    expect(within(panel).getByRole('heading', { level: 2 }).textContent).toBe('new run');
    const pick = within(within(panel).getByRole('banner')).getAllByTitle('/Users/you/dev/Tako')[0];
    expect(pick.querySelector('[data-badge]')?.textContent).toBe('TA');
    expect(within(pick).getByRole<HTMLSelectElement>('combobox', { name: 'Project' }).selectedOptions[0].textContent).toBe('Tako');
  });

  it('the builder says "Tako · pipeline …"', async () => {
    open();
    fireEvent.click(within(await screen.findByRole('navigation', { name: 'Views' })).getByRole('button', { name: 'Pipelines' }));
    fireEvent.click(await (await pipelinesOf()).findByRole('button', { name: 'New pipeline' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Pipeline name' }), { target: { value: 'tidy' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    const name = await within(screen.getByRole('main')).findByText('pipeline tidy');
    const project = name.previousElementSibling!;
    expect(project.textContent).toBe('TA Tako ·');
    expect(project.getAttribute('title')).toBe('/Users/you/dev/Tako');
  });
});
