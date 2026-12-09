// The Sessions view (api.md §22, §27.5): E36's list per project, Show all, Refresh, E37 with its refusals, and the opened tab.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Session, SessionImport, Sessions } from './contract';
import { App } from './App';
import { Refused } from './data';
import { fixtureServer } from './fixtureSource';
import { showSessions } from './fixtures.test-util';
import { ImportSessions, NO_CALLS, NO_SESSIONS } from './ImportSessions';

const NOW = Date.parse('2026-11-28T12:00:00+01:00');

const session = (n: number, over: Partial<Session> = {}): Session => ({
  id: `0000000${n}-0000-4000-8000-00000000000${n}`, short: `0000000${n}`, started: '2026-11-27T10:00:00+01:00',
  updated: '2026-11-27T12:00:00+01:00', message: `Sample task ${n}.`, calls: 3, imported: [], ...over,
});

const RESULT: SessionImport = {
  template: 'sample-task', imported: '2026-11-27-sample-task-imported', ready: '2026-11-28-sample-task', calls: 3, parallels: 0, missing: 0,
};

function show(load: (all: boolean) => Promise<Sessions>, onImport = vi.fn(() => Promise.resolve(RESULT)), onOpenRun = vi.fn()) {
  const onOpenPipeline = vi.fn();
  const view = (again: number) => (
    <ImportSessions
      load={load} onImport={onImport} onOpenRun={onOpenRun} href={(id) => `/?run=${id}`}
      onOpenPipeline={onOpenPipeline} pipelineHref={(name) => `/?pipeline=${name}`} now={() => NOW} again={again}
    />
  );
  const { rerender } = render(view(0));
  return { onImport, onOpenRun, onOpenPipeline, refresh: (n: number) => rerender(view(n)) };
}
const list = async () => within(await within(await screen.findByRole('region', { name: 'Claude Code sessions' })).findByRole('list'));
const rows = async () => (await list()).getAllByRole('listitem');

describe('the session list (E36)', () => {
  it('each row: its age, first message, agent calls, and "imported" with a link to the run', async () => {
    const load = vi.fn(() => Promise.resolve({
      total: 2,
      sessions: [session(1, { calls: 1 }), session(2, { updated: '2026-11-25T12:00:00+01:00', imported: ['2026-11-25-sample-task-2-imported'] })],
    }));
    const { onOpenRun } = show(load);
    const [first, second] = await rows();
    expect(load).toHaveBeenCalledWith(false);
    expect(first.textContent).toContain('1d');
    expect(first.textContent).toContain('Sample task 1.');
    expect(first.textContent).toContain('1 agent call');
    expect(first.textContent).not.toContain('imported');
    expect(second.textContent).toContain('3d');
    expect(second.textContent).toContain('3 agent calls');
    const run = within(second).getByRole('link', { name: 'sample-task-2-imported' });
    expect(run.getAttribute('title')).toBe('2026-11-25-sample-task-2-imported');
    expect(second.textContent).toContain('imported sample-task-2-imported');
    fireEvent.click(run);
    expect(onOpenRun).toHaveBeenCalledWith('2026-11-25-sample-task-2-imported');
    expect(screen.queryByRole('button', { name: /^Show all/ })).toBeNull();
  });

  it('"Show all (N)" when there are more than shown; it reads every session', async () => {
    const load = vi.fn((all: boolean) => Promise.resolve({
      total: 52, sessions: Array.from({ length: all ? 52 : 50 }, (_, i) => session(i % 9)),
    }));
    show(load);
    expect(await rows()).toHaveLength(50);
    fireEvent.click(screen.getByRole('button', { name: 'Show all (52)' }));
    await waitFor(async () => expect(await rows()).toHaveLength(52));
    expect(load).toHaveBeenLastCalledWith(true);
    expect(screen.queryByRole('button', { name: /^Show all/ })).toBeNull();
  });

  it('read once when shown, never polled; `again` (Refresh) reads it again', async () => {
    const load = vi.fn(() => Promise.resolve({ total: 1, sessions: [session(1)] }));
    const { refresh } = show(load);
    await rows();
    expect(load).toHaveBeenCalledTimes(1);
    refresh(1);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it('no sessions: says so, and shows no list', async () => {
    show(() => Promise.resolve({ total: 0, sessions: [] }));
    expect(await screen.findByText(NO_SESSIONS)).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('a session without agent calls: Import and its name are disabled, with why as the tooltip', async () => {
    show(() => Promise.resolve({ total: 1, sessions: [session(1, { calls: 0 })] }));
    const [row] = await rows();
    const button = within(row).getByRole('button', { name: 'Import' });
    expect(button).toHaveProperty('disabled', true);
    expect(button.getAttribute('title')).toBe(NO_CALLS);
    expect(within(row).getByRole('textbox')).toHaveProperty('disabled', true);
  });
});

describe('Import (E37)', () => {
  it('sends the name typed, or none; then says what was written, with links, and reads the list again', async () => {
    const load = vi.fn(() => Promise.resolve({ total: 2, sessions: [session(1), session(2)] }));
    const { onImport, onOpenRun, onOpenPipeline } = show(load);
    const [first, second] = await rows();
    fireEvent.click(within(first).getByRole('button', { name: 'Import' }));
    expect(onImport).toHaveBeenLastCalledWith(session(1).id, undefined);
    const said = await screen.findByRole('status');
    expect(said.textContent).toBe('Imported: run sample-task-imported, template sample-task, ready run sample-task');
    // The run, the template (a builder tab), the ready run.
    const [, template, ready] = within(said).getAllByRole('link');
    expect(template.getAttribute('href')).toBe('/?pipeline=sample-task');
    fireEvent.click(template);
    expect(onOpenPipeline).toHaveBeenCalledWith('sample-task');
    fireEvent.click(ready);
    expect(onOpenRun).toHaveBeenCalledWith('2026-11-28-sample-task');
    // The re-read runs in an effect after the status renders: wait for it.
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));

    fireEvent.change(within(second).getByRole('textbox', { name: 'Name for session 00000002' }), { target: { value: ' my-name ' } });
    fireEvent.submit(within(second).getByRole('textbox'));
    expect(onImport).toHaveBeenLastCalledWith(session(2).id, 'my-name');
  });

  it('a 409 or 400 shows the server\'s words on its row', async () => {
    const text = 'There is already a template "sample-task" (repository). Nothing written; choose another name.';
    const onImport = vi.fn(() => Promise.reject(new Refused(409, text)));
    show(() => Promise.resolve({ total: 2, sessions: [session(1), session(2)] }), onImport);
    const [first, second] = await rows();
    fireEvent.click(within(second).getByRole('button', { name: 'Import' }));
    expect((await within(second).findByRole('alert')).textContent).toBe(text);
    expect(within(first).queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('in the app, on the recorded server', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('the rail\'s Sessions lists them per project; Import opens the finished run as a kept tab and the group says what was written', async () => {
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    await showSessions();
    const [fresh, done] = await rows();
    expect(fresh.textContent).toContain('Add a search box to the settings page.');
    expect(within(done).getByRole('link', { name: 'rate-limiter-imported' })).toBeTruthy();

    fireEvent.click(within(fresh).getByRole('button', { name: 'Import' }));
    const said = await screen.findByRole('status');
    expect(said.textContent).toMatch(/^Imported: run add-a-search-box-imported, template add-a-search-box, ready run add-a-search-box$/);
    const tab = await screen.findByRole('tab', { name: /· 2026-11-26-add-a-search-box-imported/ });
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(tab.getAttribute('aria-label')).not.toMatch(/\(preview\)/);
    // E36 read again: the row says imported, with the link.
    await waitFor(async () => expect((await list()).getByRole('link', { name: 'add-a-search-box-imported' })).toBeTruthy());

    // The template's link opens it in a builder tab.
    const [, template] = within(said).getAllByRole('link');
    expect(template.textContent).toBe('add-a-search-box');
    fireEvent.click(template);
    expect(await screen.findByRole('tab', { name: /· pipeline add-a-search-box/ })).toBeTruthy();
  });

  it('a name that is a template already: the server\'s 409 on the row; an empty project says it has no sessions', async () => {
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    await showSessions();
    const [row] = await rows();
    fireEvent.change(within(row).getByRole('textbox'), { target: { value: 'rate-limiter' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Import' }));
    expect((await within(row).findByRole('alert')).textContent)
      .toBe('There is already a template "rate-limiter" (repository). Nothing written; choose another name.');

    const shop = await showSessions('shop');
    expect(await shop.findByText(NO_SESSIONS)).toBeTruthy();
  });

  it('one group per E13 project, the one Claude Code used last first, all closed; opening one reads its E36; Refresh reads again', async () => {
    const real = fixtureServer();
    const sessions = vi.fn(real.sessions);
    render(<App connectTo={() => Promise.resolve({ ...real, sessions })} />);
    fireEvent.click(within(await screen.findByRole('navigation', { name: 'Views' })).getByRole('button', { name: 'Sessions' }));
    const side = await screen.findByRole('navigation', { name: 'Sessions' });
    const groups = await within(side).findAllByRole('region');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['shop-web', 'notes', 'Tako', 'shop', 'blog']);
    expect(groups.every((g) => within(g).getAllByRole('button')[0].getAttribute('aria-expanded') === 'false')).toBe(true);
    expect(sessions).not.toHaveBeenCalled();
    await showSessions();
    await rows();
    expect(sessions).toHaveBeenCalledTimes(1);
    fireEvent.click(within(side).getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(sessions).toHaveBeenCalledTimes(2));
  });

  it('New run has no import any more: one way in', async () => {
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: /^New run in/ });
    await within(panel).findByRole('combobox', { name: 'Pipe' });
    expect(within(panel).queryByText(/Import a Claude Code session/)).toBeNull();
  });
});
