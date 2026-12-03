// Your own statuses in the page (api.md §42.8): the row, the picker, the filter, the tab and the header, the editor, the
// resume lines, and round 2 after a merge, on the recorded server with the fixtures of §42.9.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { Server, Source } from './data';
import { fixtureReply, fixtureRound, fixtureServer, fixtureSource } from './fixtureSource';
import { ev, serve } from './fixtures.test-util';
import { parseEventLines } from './parse';
import { dayTimeWords, dayWords } from './ownStatus';

const recorded = import.meta.glob('../fixtures/statuses/*/events.jsonl', { query: '?raw', import: 'default', eager: true });
/** A recorded log of §42.9, so the words below follow a new recording. */
const logOf = (id: string) => parseEventLines(String(recorded[`../fixtures/statuses/${id}/events.jsonl`]));

const TAKO = '-Users-you-dev-Tako';
const BLOG = '-Users-you-dev-blog';

/** The recorded server with the §42.9 runs as Tako's. */
function statusServer() {
  const source = fixtureSource('statuses/runs.json', TAKO);
  return { server: serve(source), source };
}
const open = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} />);
const nav = async () => within(await screen.findByRole('navigation', { name: 'Runs' }));
const group = async (name: string) => within(await (await nav()).findByRole('region', { name }));
/** A run's row in a group: its name's tooltip is the full id. */
const row = async (id: string, project = 'Tako') => (await (await group(project)).findByTitle(id)).closest('button')!;
const runHeader = async () => {
  await waitFor(() => expect(document.querySelector('main > header')).not.toBeNull());
  return document.querySelector<HTMLElement>('main > header')!;
};
const picker = (name: string) => screen.findByRole('dialog', { name: `Status of ${name}` });

beforeEach(() => window.history.replaceState(null, '', '/'));
afterEach(() => vi.useRealTimers());

describe('the row (api.md §42.8)', () => {
  it('shows the label first, in the text colour and never a pill; the note as tooltip; a removed status in italics', async () => {
    open(statusServer().server);
    const chat = await row('chat-done-in-review');
    await waitFor(() => expect(chat.textContent).toContain('In review · '));
    const label = within(chat).getByText('In review');
    expect(label.className).toContain('label');
    expect(label.className).not.toContain('removed');
    expect(chat.closest('li')?.getAttribute('title')).toBe('PR #42');
    expect(chat.className).not.toContain('runWaiting');
    expect(label.closest('strong')).toBeNull();

    const qa = within(await row('removed-status')).getByText('QA');
    expect(qa.className).toContain('removed');
    expect(qa.getAttribute('title')).toBe('QA (not in the list any more)');
  });

  it('a status that is not the last opens its group, though nothing in it needs you or runs', async () => {
    const source = fixtureSource('statuses/runs.json', TAKO);
    const only = { ...source, listRuns: async () => {
      const list = await source.listRuns();
      return { ...list, runs: list.runs.filter((r) => r.id === 'removed-status') };
    } };
    open(serve(only));
    expect(await row('removed-status')).toBeTruthy();
  });
});

describe('the picker (api.md §42.8)', () => {
  it('one click opens it from the row, one click sets the status with the note; the row changes with the event', async () => {
    const { server, source } = statusServer();
    open(server);
    const li = (await row('chat-done-in-review')).closest('li')!;
    fireEvent.click(within(li).getByRole('button', { name: 'Status of chat-done-in-review' }));
    const dialog = within(await picker('chat-done-in-review'));
    const note = dialog.getByRole<HTMLInputElement>('textbox', { name: 'Note' });
    expect(note.value).toBe('PR #42');
    expect(dialog.getByRole('button', { name: 'In review' }).getAttribute('aria-pressed')).toBe('true');
    expect(dialog.queryByRole('list', { name: 'Status history' })).toBeNull(); // the header's picker has it
    fireEvent.change(note, { target: { value: 'PR #42, QA feedback' } });
    fireEvent.click(await dialog.findByRole('button', { name: 'Integration' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await source.loadRun('chat-done-in-review')).events.at(-1)).toMatchObject({
      type: 'run-status', status: 'integration', label: 'Integration', end: false, note: 'PR #42, QA feedback',
    });
    await waitFor(async () => expect((await row('chat-done-in-review')).textContent).toContain('Integration · '));
  });

  it('a run with no status offers Set status; Enter in the note keeps the status; Escape closes', async () => {
    const { server, source } = statusServer();
    open(server);
    const li = (await row('round-two')).closest('li')!;
    fireEvent.click(within(li).getByRole('button', { name: 'Status of round-two' }));
    const note = within(await picker('round-two')).getByRole('textbox', { name: 'Note' });
    fireEvent.change(note, { target: { value: 'PR #43' } });
    fireEvent.keyDown(note, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await source.loadRun('round-two')).events.at(-1)).toMatchObject({ status: 'in-review', note: 'PR #43' });

    // A run with no status: Set status opens the picker; Escape closes it.
    const gate = (await row('2026-11-27-bugfix-tkt-1301', 'blog')).closest('li')!;
    fireEvent.click(within(gate).getByRole('button', { name: 'Set status of 2026-11-27-bugfix-tkt-1301' }));
    await picker('bugfix-tkt-1301');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Escape and a set give the focus back to the opener; a double click on a status sends E71 once', async () => {
    const source = fixtureSource('statuses/runs.json', TAKO);
    const sent: (string | null)[] = [];
    open(serve({ ...source, setStatus: (id, status, note) => {
      sent.push(status);
      return source.setStatus(id, status, note);
    } }));
    const li = (await row('chat-done-in-review')).closest('li')!;
    const opener = within(li).getByRole('button', { name: 'Status of chat-done-in-review' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = within(await picker('chat-done-in-review'));
    await waitFor(() => expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'In review' })));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(opener);

    fireEvent.click(opener);
    const integration = await within(await picker('chat-done-in-review')).findByRole('button', { name: 'Integration' });
    fireEvent.click(integration);
    fireEvent.click(integration);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent).toEqual(['integration']);
    expect(document.activeElement).toBe(opener);
  });

  it('Edit statuses… waits for the lists read on opening: it starts from an edit made in another tab', async () => {
    const { server } = statusServer();
    const gate: { held: boolean; go: (() => void) | null } = { held: false, go: null };
    open({ ...server, statuses: { ...server.statuses, read: async () => {
      if (gate.held) await new Promise<void>((go) => { gate.go = go; });
      return server.statuses.read();
    } } });
    const li = (await row('chat-done-in-review')).closest('li')!;
    // Another tab saves the default list after this one read it.
    await server.statuses.save({ scope: 'default', statuses: [{ id: 'in-review', label: 'In review' }, { label: 'Staging' }, { id: 'done', label: 'Done' }] });
    gate.held = true;
    fireEvent.click(within(li).getByRole('button', { name: 'Status of chat-done-in-review' }));
    const edit = within(await picker('chat-done-in-review')).getByRole<HTMLButtonElement>('button', { name: 'Edit statuses…' });
    await waitFor(() => expect(gate.go).not.toBeNull());
    expect(edit.disabled).toBe(true);
    gate.go?.();
    await waitFor(() => expect(edit.disabled).toBe(false));
    fireEvent.click(edit);
    const editor = within(await screen.findByRole('group', { name: 'Edit statuses' }));
    expect(editor.getAllByRole<HTMLInputElement>('textbox').map((i) => i.value)).toEqual(['In review', 'Staging', 'Done']);
  });

  it("the header's picker: label ▾ and the note open it; it lists every status change, newest first", async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=cleared`);
    open(statusServer().server);
    const header = within(await runHeader());
    fireEvent.click(await header.findByRole('button', { name: 'Set status ▾' }));
    const history = within(await within(await picker('cleared')).findByRole('list', { name: 'Status history' }));
    const [inReview, cleared] = logOf('cleared').filter((e) => e.type === 'run-status');
    expect(history.getAllByRole('listitem').map((li) => li.textContent)).toEqual([`No status · ${dayTimeWords(cleared.time)}`, `In review · ${dayTimeWords(inReview.time)}`]);
  });

  it('the header shows the label and the note; a click on the note opens the picker on the current status', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=chat-done-in-review`);
    open(statusServer().server);
    const header = within(await runHeader());
    expect(await header.findByRole('button', { name: 'In review ▾' })).toBeTruthy();
    // A chat opens on its one stage, which takes the focus when nothing has it: let that happen first.
    await screen.findByRole('complementary', { name: 'Details of work' });
    fireEvent.click(header.getByRole('button', { name: 'PR #42' }));
    const dialog = within(await picker('chat-done-in-review'));
    await waitFor(() => expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'In review' })));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'Merged to dev' }));
  });
});

describe('the filter (api.md §42.8)', () => {
  it('shows matching rows and every run that needs you; every group head stays with its ! N; options count their runs', async () => {
    open(statusServer().server);
    await row('chat-done-in-review');
    const select = (await nav()).getByRole<HTMLSelectElement>('combobox', { name: 'Status' });
    await waitFor(() => expect([...select.options].map((o) => o.textContent?.replace(/ \(\d+\)$/, ''))).toEqual(
      ['Status: All', 'In review', 'Merged to dev', 'Integration', 'Done', 'Staging', 'No status'],
    ));
    const option = (label: string) => [...select.options].find((o) => o.value === label)?.textContent;
    expect(option('Integration')).toBe('Integration (2)'); // Tako's and blog's merged-integration
    expect(option('Done')).toBe('Done (0)');
    const rail = within(await screen.findByRole('navigation', { name: 'Views' })).getByRole('button', { name: /^Runs/ });
    const railBefore = rail.textContent;
    const needsOf = async (name: string) => /! \d+/.exec((await group(name)).getAllByRole('button')[0].textContent ?? '')?.[0];
    const blogNeeds = await needsOf('blog');
    expect(blogNeeds).toBeDefined();
    const ids = async (name: string) => (await group(name)).queryAllByTitle(/^[0-9a-z-]+$/).map((e) => e.getAttribute('title'));

    fireEvent.change(select, { target: { value: 'Integration' } });
    await waitFor(async () => expect(await ids('Tako')).toEqual(['merged-integration']));
    // blog's gate and paused run need you: they stay in view, with the matching run.
    expect((await ids('blog')).sort()).toEqual(['2026-11-27-bugfix-tkt-1301', 'daily-budget-paused', 'merged-integration']);
    expect(await needsOf('blog')).toBe(blogNeeds);
    expect(await group('shop')).toBeTruthy(); // no match, the head stays
    expect(rail.textContent).toBe(railBefore);
    expect((await nav()).queryByText(/^No run is/)).toBeNull();

    fireEvent.change(select, { target: { value: 'Done' } });
    expect(await (await nav()).findByText('No run is Done')).toBeTruthy();
    expect(await ids('Tako')).toEqual([]);
    expect(await needsOf('blog')).toBe(blogNeeds);

    fireEvent.click((await nav()).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(select.value).toBe(''));
    expect((await nav()).queryByText(/^No run is/)).toBeNull();
  });

  it('survives a reload; a label no list has any more falls back to All', async () => {
    const first = open(statusServer().server);
    await row('chat-done-in-review');
    fireEvent.change((await nav()).getByRole('combobox', { name: 'Status' }), { target: { value: 'none' } });
    first.unmount();
    open(statusServer().server);
    await waitFor(async () => expect((await nav()).getByRole<HTMLSelectElement>('combobox', { name: 'Status' }).value).toBe('none'));
    // Every Tako run has a status: its head stays, with no row.
    await waitFor(async () => expect((await group('Tako')).queryAllByTitle(/^[a-z-]+$/)).toEqual([]));
    expect(await group('shop')).toBeTruthy();
  });

  it('a stored label that is gone shows All', async () => {
    window.localStorage.setItem('tako.fixtures.workspace', JSON.stringify({ v: 1, view: 'runs', tabs: [], active: null, open: {}, filter: 'Gone' }));
    open(statusServer().server);
    expect(await row('chat-done-in-review')).toBeTruthy();
    await waitFor(async () => expect((await nav()).getByRole<HTMLSelectElement>('combobox', { name: 'Status' }).value).toBe(''));
    expect(await group('shop')).toBeTruthy();
  });
});

describe('the tab (api.md §42.8)', () => {
  it('shows the label after the sign, cut to 14 characters; label and note as tooltip', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=chat-done-in-review`);
    open(statusServer().server);
    const tab = await screen.findByRole('tab', { name: /chat-done-in-review/ });
    await waitFor(() => expect(within(tab).getByText('In review').getAttribute('title')).toBe('In review · PR #42'));
    expect(tab.getAttribute('aria-label')).toContain('· In review');
  });
});

describe('Edit statuses… (api.md §42.8)', () => {
  it("a statuses.json that does not parse: the picker and the editor say so at once, in the server's words", async () => {
    const { server } = statusServer();
    const problem = '/Users/you/.tako/statuses.json is not valid JSON; fix or delete it first.';
    const broken: Server = { ...server, statuses: { ...server.statuses, read: async () => ({ ...(await server.statuses.read()), problem }) } };
    open(broken);
    fireEvent.click(within((await row('chat-done-in-review')).closest('li')!).getByRole('button', { name: 'Status of chat-done-in-review' }));
    const dialog = within(await picker('chat-done-in-review'));
    expect((await dialog.findByRole('alert')).textContent).toBe(problem);
    fireEvent.click(await dialog.findByRole('button', { name: 'Edit statuses…' }));
    const editor = within(await screen.findByRole('group', { name: 'Edit statuses' }));
    expect(editor.getByRole('alert').textContent).toBe(problem);
  });

  it('the list in force, a 13th refused, a removal names the runs that keep it, Save sends E73 for the project', async () => {
    const { server } = statusServer();
    open(server);
    const li = (await row('chat-done-in-review')).closest('li')!;
    fireEvent.click(within(li).getByRole('button', { name: 'Status of chat-done-in-review' }));
    fireEvent.click(await within(await picker('chat-done-in-review')).findByRole('button', { name: 'Edit statuses…' }));
    const editor = within(await screen.findByRole('group', { name: 'Edit statuses' }));
    expect(editor.getByRole<HTMLInputElement>('radio', { name: 'Default for all projects' }).checked).toBe(true); // Tako has none of its own
    expect(editor.getAllByRole<HTMLInputElement>('textbox').map((i) => i.value)).toEqual(['In review', 'Merged to dev', 'Integration', 'Done']);
    expect(editor.getByText('The last status ends the work: a run with it goes to History once nothing is left to do.')).toBeTruthy();

    const add = editor.getByRole('button', { name: 'Add status' });
    for (let i = 0; i < 8; i += 1) fireEvent.click(add);
    expect(editor.getAllByRole('textbox')).toHaveLength(12);
    expect(add.hasAttribute('disabled')).toBe(true);

    fireEvent.click(editor.getByRole('radio', { name: 'For Tako' }));
    fireEvent.click(editor.getByRole('button', { name: 'Remove In review' }));
    expect(editor.getByText(/runs keep In review until you change them$/)).toBeTruthy();
    // Add status goes above the last status, which ends the work, and takes the focus.
    fireEvent.click(editor.getByRole('button', { name: 'Add status' }));
    await waitFor(() => expect(document.activeElement).toBe(editor.getAllByRole('textbox').at(-2)));
    fireEvent.change(document.activeElement!, { target: { value: 'Staging' } });
    fireEvent.click(editor.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await server.statuses.read()).projects[TAKO]?.map((s) => s.label)).toEqual(['Merged to dev', 'Integration', 'Staging', 'Done']));
    // Back in the picker, with the new list and the focus; the last status says where it sends the run.
    const back = within(await picker('chat-done-in-review'));
    expect(await back.findByRole('button', { name: 'Staging' })).toBeTruthy();
    expect(back.getByRole('button', { name: 'Done · to History' })).toBeTruthy();
    await waitFor(() => expect(back.getAllByRole('button').includes(document.activeElement as HTMLButtonElement)).toBe(true));
    // The run keeps its removed label, in italics.
    await waitFor(async () => expect(within(await row('chat-done-in-review')).getByText('In review').className).toContain('removed'));
  });

  it("the server's refusal shows in the editor", async () => {
    const { server } = statusServer();
    open(server);
    const li = (await row('chat-done-in-review')).closest('li')!;
    fireEvent.click(within(li).getByRole('button', { name: 'Status of chat-done-in-review' }));
    fireEvent.click(await within(await picker('chat-done-in-review')).findByRole('button', { name: 'Edit statuses…' }));
    const editor = within(await screen.findByRole('group', { name: 'Edit statuses' }));
    fireEvent.change(editor.getAllByRole('textbox')[1], { target: { value: 'in review' } });
    fireEvent.click(editor.getByRole('button', { name: 'Save' }));
    expect((await editor.findByRole('alert')).textContent).toBe('Two statuses are called "in review".');
  });
});

describe('resume and the end line (api.md §42.6, §42.8)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 3, 12));
  });

  it('a last day already past comes as gone: the row and the header give the recap wording, never a past date', async () => {
    // The recorded server says what the backend says once `until` is past: gone, the old day kept.
    const { source } = statusServer();
    const past = { block: 'work', until: '2026-11-20', days: 30, from: 'default' as const, gone: true };
    const listRuns = async () => {
      const list = await source.listRuns();
      return { ...list, runs: list.runs.map((r) => (r.id === 'chat-done-in-review' ? { ...r, resume: past } : r)) };
    };
    const loadRun = async (id: string) => ({ ...(await source.loadRun(id)), ...(id === 'chat-done-in-review' ? { resume: past } : {}) });
    window.history.replaceState(null, '', `/?project=${TAKO}&run=chat-done-in-review`);
    open(serve({ ...source, listRuns, loadRun }));
    const header = within(await runHeader());
    expect(await header.findByText('Conversation may be gone; if so, your next message starts a new session with a recap')).toBeTruthy();
    expect(header.queryByText(/Chat kept until/)).toBeNull();
    await waitFor(async () => expect((await row('chat-done-in-review')).textContent).toContain(' · conversation may be gone'));
    expect((await row('chat-done-in-review')).textContent).not.toContain('20 Nov');
  });

  it('the row shows the resume hint only within 7 days, or when the conversation is gone', async () => {
    open(fixtureServer());
    await waitFor(async () => expect((await row('chat-done-in-review', 'blog')).textContent).toContain(' · chat kept until 8 Dec'));
    expect((await row('merged-integration', 'blog')).textContent).toContain(' · conversation may be gone');
    expect((await row('2026-11-27-bugfix-tkt-1301', 'blog')).textContent).not.toContain('resume');
  });

  it('the header says until when it can resume, with the tooltip; and its gone form', async () => {
    window.history.replaceState(null, '', `/?project=${BLOG}&run=chat-done-in-review`);
    const first = open(fixtureServer());
    const line = await within(await runHeader()).findByText('Chat kept until 8 Dec; after that, your next message starts a new session with a recap');
    expect(line.getAttribute('title')).toBe(
      'Claude Code deletes a conversation after 30 days without activity; raise cleanupPeriodDays in ~/.claude/settings.json to keep it longer',
    );
    first.unmount();
    window.history.replaceState(null, '', `/?project=${BLOG}&run=merged-integration`);
    open(fixtureServer());
    expect(await within(await runHeader()).findByText('Conversation may be gone; if so, your next message starts a new session with a recap')).toBeTruthy();
  });

  it('an end status on a run not yet in History says what is left; the resume line goes', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=quick-worktree`);
    const server = fixtureServer();
    open(server);
    const header = within(await runHeader());
    fireEvent.click(await header.findByRole('button', { name: 'Set status ▾' }));
    fireEvent.click(await within(await picker('quick-worktree')).findByRole('button', { name: 'Done · to History' }));
    expect(await header.findByText('Goes to History when nothing is left to do · merge or discard its result')).toBeTruthy();
    expect(header.queryByText(/Chat kept until/)).toBeNull();
  });
});

describe('round 2 after a merge (api.md §42.7, §42.8)', () => {
  it('the result panel lists the earlier round and offers Continue chatting, which opens the message box', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=round-two`);
    open(statusServer().server);
    fireEvent.click(await within(await runHeader()).findByRole('button', { name: /^result · merged/ }));
    const result = within(await screen.findByRole('complementary', { name: 'Result of round-two' }));
    const merges = logOf('round-two').flatMap((e) => (e.type === 'worktree-merged' ? [e] : []));
    expect(result.getByText(`Round 1 · merged into ${merges[0].into} · ${dayWords(merges[0].time)}`)).toBeTruthy();
    expect(result.getByText(`Merged into ${merges[1].into} as ${merges[1].commit.slice(0, 7)}`, { exact: false })).toBeTruthy();
    // Round 2 is merged too: the next starts round 3.
    fireEvent.click(result.getByRole('button', { name: 'Continue chatting · starts round 3' }));
    const panel = within(await screen.findByRole('complementary', { name: 'Details of build' }));
    expect(await panel.findByRole('form', { name: 'Message' })).toBeTruthy();
  });

  it("round 2's result shows round 2's files and diff; round 1 shows as its line above them", async () => {
    // round-two before its second merge: round 2 committed, to merge.
    const source = fixtureSource('statuses/runs.json', TAKO);
    const open2: Source = { ...source, loadRun: async (id) => {
      const run = await source.loadRun(id);
      return id === 'round-two' ? { ...run, events: run.events.slice(0, 18) } : run;
    }, follow: () => () => {} };
    window.history.replaceState(null, '', `/?project=${TAKO}&run=round-two`);
    open(serve(open2));
    const result = within(await screen.findByRole('complementary', { name: 'Result of round-two' }));
    const merges = logOf('round-two').flatMap((e) => (e.type === 'worktree-merged' ? [e] : []));
    expect(result.getByText(`Round 1 · merged into ${merges[0].into} · ${dayWords(merges[0].time)}`)).toBeTruthy();
    const diff = await result.findByRole('region', { name: 'Diff of round-two' });
    expect(await within(diff).findByText(/v2, shorter on mobile/)).toBeTruthy(); // round 2's change, not round 1's "v1"
    expect(within(diff).queryByText(/^\+v1$/)).toBeNull();
    expect(result.getAllByText('login.txt').length).toBeGreaterThan(0);
    expect(result.queryByText('No changes.')).toBeNull();
  });

  it('a second merge (round-two-changed): round 2 changed its own files, merged again', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=round-two-changed`);
    open(statusServer().server);
    fireEvent.click(await within(await runHeader()).findByRole('button', { name: /^result · merged/ }));
    const result = within(await screen.findByRole('complementary', { name: 'Result of round-two-changed' }));
    const merges = logOf('round-two-changed').flatMap((e) => (e.type === 'worktree-merged' ? [e] : []));
    expect(merges).toHaveLength(2);
    expect(result.getByText(`Round 1 · merged into ${merges[0].into} · ${dayWords(merges[0].time)}`)).toBeTruthy();
    expect(result.getByText(`Merged into ${merges[1].into} as ${merges[1].commit.slice(0, 7)}`, { exact: false })).toBeTruthy();
    const diff = await result.findByRole('region', { name: 'Diff of round-two-changed' });
    expect(await within(diff).findByText(/width: 100%/)).toBeTruthy(); // signup.css, added in round 2
  });

  it('a merged run offers Continue chatting in its header, 1 click from the opened run, and the chat says Round 2', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=merged-integration`);
    open(statusServer().server);
    fireEvent.click(await within(await runHeader()).findByRole('button', { name: 'Continue chatting · starts round 2' }));
    const form = await screen.findByRole('form', { name: 'Message' });
    expect(within(form).getByRole('button', { name: 'Send · starts round 2' })).toBeTruthy();
  });

  it('the chat of round-two labels round 2, with round 1 merged above it', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=round-two`);
    open(statusServer().server);
    fireEvent.click(await screen.findByText('stage build'));
    const talk = within(await screen.findByRole('region', { name: 'Conversation' }));
    const merged = logOf('round-two').find((e) => e.type === 'worktree-merged');
    expect(await talk.findByText(`Round 1 · merged into ${merged?.type === 'worktree-merged' ? merged.into : ''}`)).toBeTruthy();
    expect(talk.getByText('Round 2')).toBeTruthy();
  });

  it('a merged run that was stopped offers no Continue chatting: E16 refuses a stopped run', async () => {
    const source = fixtureSource('statuses/runs.json', TAKO);
    const stopped: Source = { ...source, loadRun: async (id) => {
      const run = await source.loadRun(id);
      if (id !== 'merged-integration') return run;
      const events = run.events.map((e) => (e.type === 'run-finished' ? ev({ seq: e.seq, time: e.time, type: 'run-stopped' }) : e));
      return { ...run, state: 'stopped', events };
    } };
    window.history.replaceState(null, '', `/?project=${TAKO}&run=merged-integration`);
    open(serve(stopped));
    fireEvent.click(await within(await runHeader()).findByRole('button', { name: /^result · merged/ }));
    const result = within(await screen.findByRole('complementary', { name: 'Result of merged-integration' }));
    expect(await result.findByText(/Merged into/)).toBeTruthy();
    expect(result.queryByRole('button', { name: /^Continue chatting/ })).toBeNull();
    expect(within(await runHeader()).queryByRole('button', { name: /^Continue chatting/ })).toBeNull();
  });

  it('the round-2 tree cannot be made: the stage waits with the reason and offers only Retry', async () => {
    fixtureReply.ms = 0;
    fixtureRound.treeFails.set('merged-integration', 'Branch tako/merged-integration already exists.');
    try {
      window.history.replaceState(null, '', `/?project=${TAKO}&run=merged-integration`);
      open(statusServer().server);
      fireEvent.click(await within(await runHeader()).findByRole('button', { name: /^result · merged/ }));
      fireEvent.click(await within(await screen.findByRole('complementary', { name: 'Result of merged-integration' })).findByRole('button', { name: 'Continue chatting · starts round 2' }));
      const form = await screen.findByRole('form', { name: 'Message' });
      fireEvent.change(within(form).getByRole('textbox'), { target: { value: 'One more fix.' } });
      fireEvent.submit(form);
      // The panel may re-mount (Continue chatting opened it): read it fresh.
      const panelNow = async () => within(await screen.findByRole('complementary', { name: 'Details of build' }));
      await waitFor(async () => expect((await panelNow()).getByText("The run's worktree for this round could not be made: Branch tako/merged-integration already exists.")).toBeTruthy());
      const panel = await panelNow();
      const choices = panel.getAllByRole('button').filter((b) => b.hasAttribute('data-choice')).map((b) => b.textContent);
      expect(choices).toEqual(['Retry']);
      expect(panel.queryByRole('button', { name: 'Done' })).toBeNull();
      expect(await within(await runHeader()).findByText(/waiting for you/)).toBeTruthy();

      fixtureRound.treeFails.clear();
      fireEvent.click(panel.getByRole('button', { name: 'Retry' }));
      await waitFor(async () => expect((await panelNow()).queryByRole('button', { name: 'Retry' })).toBeNull());
    } finally {
      fixtureRound.treeFails.clear();
      fixtureReply.ms = 1500;
    }
  });
});
