// Starting work from Tako (api.md §9, §18): one list for every project, tabs, the new-run panel with its project field,
// and the live text, on the recorded server.
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, type Server, type Source } from './data';
import { fixtureServer, fixtureSource } from './fixtureSource';
import type { TakoEvent } from './contract';
import { elapse, ev, serve } from './fixtures.test-util';

const TAKO = '-Users-you-dev-Tako';
const SHOP = '-Users-you-dev-shop';

const open = (server: Server = fixtureServer()) => render(<App connectTo={() => Promise.resolve(server)} />);
const runList = async (name = 'Tako') => within(await screen.findByRole('navigation', { name: 'Runs' })).findByRole('list', { name: `Runs in ${name}` });
const NOTES = '-Users-you-dev-notes';
const BLOG = '-Users-you-dev-blog';
/** The open tabs, as `name*` for the preview, and which is active. */
const tabs = () => screen.queryAllByRole('tab').map((t) => {
  const label = t.getAttribute('aria-label') ?? '';
  return `${label.split(' · ')[1].replace(' (preview)', '')}${label.includes('(preview)') ? '*' : ''}${t.getAttribute('aria-selected') === 'true' ? ' <' : ''}`;
});
const header = async () => (await screen.findAllByRole('banner'))[0];

describe('one list for every project, tabs (api.md §18.4, §18.6, §18.7)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('every project with runs is a group; the first run that needs you opens as the preview tab', async () => {
    open();
    const nav = within(await screen.findByRole('navigation', { name: 'Runs' }));
    expect(await within(await runList()).findByText('bugfix-tkt-1234')).toBeTruthy();
    expect(within(await runList('notes')).getByText('solo-question')).toBeTruthy();
    expect(within(await runList('blog')).getByText('bugfix-tkt-1301')).toBeTruthy();
    expect(nav.queryByRole('region', { name: 'shop-web' })).toBeNull(); // no runs, so no group; New run lists it
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234* <']));
    expect(window.location.search).toBe(`?project=${TAKO}&run=bugfix-tkt-1234`);
  });

  it('a single click replaces the preview; a double click keeps it; an answer keeps its tab', async () => {
    open();
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234* <']));
    // Each run is loaded (its header, its wait's panel) before the next click: under load a click must never land
    // between a run's load and its panel opening, or the panel it comes back to is not the one it left.
    await within(await header()).findByText('bugfix-tkt-1234');
    await screen.findByRole('complementary', { name: 'Details of approve' });
    fireEvent.click(within(await runList('notes')).getByText('solo-question'));
    await waitFor(() => expect(tabs()).toEqual(['solo-question* <']));
    await within(await header()).findByText('solo-question');
    fireEvent.doubleClick(within(await runList('notes')).getByText('solo-question'));
    expect(tabs()).toEqual(['solo-question <']);
    fireEvent.click(within(await runList()).getByText('bugfix-tkt-1234'));
    await waitFor(() => expect(tabs()).toEqual(['solo-question', 'bugfix-tkt-1234* <']));
    await within(await header()).findByText('bugfix-tkt-1234');
    fireEvent.click(within(await screen.findByRole('complementary', { name: 'Details of approve' })).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(tabs()).toEqual(['solo-question', 'bugfix-tkt-1234 <']));
  });

  it('× closes a tab, the active one passes to its left neighbour; nothing open says so', async () => {
    open();
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234* <']));
    fireEvent.doubleClick(within(await runList()).getByText('bugfix-tkt-1234'));
    fireEvent.click(within(await runList('blog')).getByText('bugfix-tkt-1301'));
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234', '2026-11-27-bugfix-tkt-1301* <']));
    fireEvent.click(screen.getByRole('button', { name: 'Close 2026-11-27-bugfix-tkt-1301' }));
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234 <']));
    expect(window.location.search).toBe(`?project=${TAKO}&run=bugfix-tkt-1234`);
    fireEvent.click(screen.getByRole('button', { name: 'Close bugfix-tkt-1234' }));
    expect(await screen.findByText('Nothing open. Pick a run on the left, or New run.')).toBeTruthy();
    expect(window.location.search).toBe('');
  });

  it('a middle click closes a tab; Alt+W closes the active one, but not while typing in a field', async () => {
    open();
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234* <']));
    fireEvent.doubleClick(within(await runList()).getByText('bugfix-tkt-1234'));
    fireEvent.doubleClick(within(await runList('notes')).getByText('solo-question'));
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234', 'solo-question <']));
    // solo-question asks two questions, each with its own "Other" field.
    const [box] = await screen.findAllByRole('textbox', { name: /^Other answer to/ });
    fireEvent.keyDown(box, { key: '∑', code: 'KeyW', altKey: true });
    expect(tabs()).toEqual(['bugfix-tkt-1234', 'solo-question <']);
    fireEvent.keyDown(document.body, { key: '∑', code: 'KeyW', altKey: true });
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234 <']));
    const tab = screen.getByRole('tab').parentElement!;
    fireEvent(tab, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    await waitFor(() => expect(tabs()).toEqual([]));
  });

  it('Alt+W by the key\'s letter on any layout (Option+W on a Mac by its position); never in a field, a textarea or CodeMirror', async () => {
    open();
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234* <']));
    fireEvent.doubleClick(within(await runList()).getByText('bugfix-tkt-1234'));
    fireEvent.doubleClick(within(await runList('notes')).getByText('solo-question'));
    fireEvent.doubleClick(within(await runList('blog')).getByText('bugfix-tkt-1301'));
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234', 'solo-question', '2026-11-27-bugfix-tkt-1301 <']));
    // Where a character is typed, Alt+W is that character.
    const fields = document.createElement('div');
    fields.innerHTML = '<textarea></textarea><input><div class="cm-editor"><div class="cm-content" contenteditable="true"></div></div>';
    document.body.append(fields);
    try {
      for (const el of [...fields.querySelectorAll('textarea, input, .cm-content')]) {
        fireEvent.keyDown(el, { key: '∑', code: 'KeyW', altKey: true });
        fireEvent.keyDown(el, { key: 'w', code: 'KeyW', altKey: true });
      }
    } finally {
      fields.remove();
    }
    expect(tabs()).toHaveLength(3);
    // AZERTY on Windows: the physical W position is Z, and Alt+Z is not Alt+W.
    fireEvent.keyDown(document.body, { key: 'z', code: 'KeyW', altKey: true });
    expect(tabs()).toHaveLength(3);
    fireEvent.keyDown(document.body, { key: 'w', code: 'KeyZ', altKey: true }); // AZERTY's W
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234', 'solo-question <']));
    fireEvent.keyDown(document.body, { key: '∑', code: 'KeyW', altKey: true }); // a Mac's Option+W
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234 <']));
  });

  it('a saved tab whose run is gone (404) closes when it is activated; the active one passes to its left neighbour', async () => {
    window.localStorage.setItem('tako.fixtures.workspace', JSON.stringify({
      v: 1, view: 'runs', active: 1, open: {},
      tabs: [{ kind: 'run', project: TAKO, run: 'bugfix-tkt-1234', kept: true }, { kind: 'run', project: TAKO, run: 'gone-run', kept: true }],
    }));
    try {
      open();
      await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234 <']));
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      window.localStorage.removeItem('tako.fixtures.workspace');
    }
  });

  it('an old link with a run and no project opens it in the project chosen last, else the first', async () => {
    window.history.replaceState(null, '', '/?run=solo-question');
    window.localStorage.setItem('tako.project', NOTES);
    try {
      open();
      await waitFor(() => expect(tabs()).toEqual(['solo-question* <']));
      // The URL follows the tab in an effect after the render that shows it.
      await waitFor(() => expect(window.location.search).toBe(`?project=${NOTES}&run=solo-question`));
    } finally {
      window.localStorage.removeItem('tako.project');
    }
  });

  it('E33 failing (network) leaves the list as it was', async () => {
    const real = fixtureServer();
    let down = false;
    const server: Server = { ...real, allRuns: () => (down ? Promise.reject(new TypeError('Failed to fetch')) : real.allRuns()) };
    render(<App connectTo={() => Promise.resolve(server)} pollMs={20} />);
    expect(await within(await runList('blog')).findByText('bugfix-tkt-1301')).toBeTruthy();
    down = true;
    await elapse(80);
    expect(within(await runList('blog')).getByText('bugfix-tkt-1301')).toBeTruthy();
    expect(within(await runList()).getByText('bugfix-tkt-1234')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the tabs come back after a reload, addresses only; a pasted link is activated, added as the preview', async () => {
    const first = open();
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234* <']));
    fireEvent.doubleClick(within(await runList()).getByText('bugfix-tkt-1234'));
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234 <']));
    const saved = JSON.parse(window.localStorage.getItem('tako.fixtures.workspace') ?? 'null');
    expect(saved).toEqual({ v: 1, view: 'runs', active: 0, open: {}, tabs: [{ kind: 'run', project: TAKO, run: 'bugfix-tkt-1234', kept: true }] });
    expect(window.localStorage.getItem('tako.workspace')).toBeNull(); // recorded tabs never mix with real ones
    first.unmount();

    window.history.replaceState(null, '', `/?project=${NOTES}&run=solo-question`);
    open();
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234', 'solo-question* <']));
    expect(await within(await header()).findByText('solo-question')).toBeTruthy();
  });

  it('switching tabs replaces the URL, never pushes: Back does not move between runs', async () => {
    open();
    await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234* <']));
    const before = window.history.length;
    fireEvent.click(within(await runList('blog')).getByText('bugfix-tkt-1301'));
    await waitFor(() => expect(window.location.search).toBe(`?project=${BLOG}&run=2026-11-27-bugfix-tkt-1301`));
    expect(window.history.length).toBe(before);
  });

  it('"Add project…", last in New run\'s project list, adds one by its path: refused, it says why; added, New run is on it', async () => {
    const real = fixtureServer();
    const blog = { id: '-Users-me-site', name: 'site', label: 'site', path: '/Users/me/site', source: 'added' as const, used: null, handle: 'site', orphans: { count: 0, folders: [], branches: [], pins: [] }, framework: 'full', readiness: null };
    let added = false;
    open({
      ...real,
      listProjects: async () => [...(await real.listProjects()), ...(added ? [blog] : [])],
      addProject: async (path) => {
        if (path !== '~/site') return real.addProject(path);
        added = true;
        return blog;
      },
    });
    // No "+" in the list head: there, "+" reads as a new run.
    await screen.findByRole('list', { name: 'Runs in Tako' });
    expect(screen.queryByRole('button', { name: 'Add project' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New run' }));
    const picker = within(await screen.findByRole('complementary', { name: /^New run in / })).getByRole<HTMLSelectElement>('combobox', { name: 'Project' });
    expect([...picker.options].at(-1)?.textContent).toBe('Add project…');
    fireEvent.change(picker, { target: { value: '#add' } });
    const field = await screen.findByRole('textbox', { name: 'Add project by path' });
    expect(picker.value).not.toBe('#add'); // still on the project chosen before
    fireEvent.change(field, { target: { value: '~/nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect((await screen.findByRole('alert')).textContent).toBe('/Users/you/nope is not a git repository (it has no .git folder).');

    fireEvent.change(field, { target: { value: '~/site' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in site' });
    expect(within(panel).getByRole<HTMLSelectElement>('combobox', { name: 'Project' }).value).toBe('-Users-me-site');
    expect(screen.queryByRole('textbox', { name: 'Add project by path' })).toBeNull();
  });
});

describe('New run\'s project (api.md §18.8)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('lists every project, defaults to the project of the last New run, and a group\'s + chooses its own', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    let panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
    const picker = within(panel).getByRole<HTMLSelectElement>('combobox', { name: 'Project' });
    expect([...picker.options].map((o) => o.textContent)).toEqual(['Tako', 'shop', 'shop-web', 'notes', 'blog', 'Add project…']);
    fireEvent.change(picker, { target: { value: SHOP } });
    panel = await screen.findByRole('complementary', { name: 'New run in shop' });
    expect(within(panel).getByRole('banner').querySelector('[data-badge]')?.textContent).toBe('SH');
    await within(panel).findByRole('combobox', { name: 'Pipe' });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Tidy the README' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    // E11: the run opens as a kept, active tab in its project; that project is New run's default from now on.
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('project')).toBe(SHOP));
    expect(tabs().at(-1)).toMatch(/solo-tidy-the-readme <$/);
    expect(window.localStorage.getItem('tako.project')).toBe(SHOP);
    expect(await within(await runList('shop')).findByText(/solo-tidy-the-readme/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'New run' }));
    expect(await screen.findByRole('complementary', { name: 'New run in shop' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New run in notes' }));
    expect(await screen.findByRole('complementary', { name: 'New run in notes' })).toBeTruthy();
  });
});

describe('new run', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-readme-typo'));

  /** Opens the panel and waits for its kinds of task: E15 is read when it opens, and may answer late. */
  const newRun = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
    await within(panel).findByRole('combobox', { name: 'Pipe' });
    return panel;
  };

  it('offers one Pipe select: Just Claude first and chosen, shipped ones next, the project\'s own last; the purpose on its line', async () => {
    open();
    const panel = await newRun();
    const pipe = within(panel).getByRole<HTMLSelectElement>('combobox', { name: 'Pipe' });
    expect([...pipe.options].map((o) => o.textContent))
      .toEqual(['Just Claude', 'analysis', 'bugfix', 'feature', 'quick', 'review-fix', 'rate-limiter']);
    expect(pipe.value).toBe('solo');
    expect(within(panel).getByText('one stage of plain Claude Code, no pipeline.')).toBeTruthy();
  });

  it('Start waits for the task and every agent, and says which field is missing', async () => {
    open();
    const panel = await newRun();
    const startButton = within(panel).getByRole('button', { name: 'Start' });
    expect(startButton).toHaveProperty('disabled', true);
    expect(within(panel).getByText('To start, fill in: Task')).toBeTruthy();
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-1: mail sent twice' } });
    expect(startButton).toHaveProperty('disabled', true);
    expect(within(panel).getByText('To start, fill in: Builder')).toBeTruthy();
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Builder' }), { target: { value: 'claude' } });
    expect(startButton).toHaveProperty('disabled', false);
    expect(within(panel).queryByText(/To start, fill in/)).toBeNull();
  });

  it('lists only agents that exist, claude always; a default that does not exist is left empty', async () => {
    open();
    const panel = await newRun();
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Pipe' }), { target: { value: 'feature' } });
    const tester = within(panel).getByRole<HTMLSelectElement>('combobox', { name: 'Tester' });
    expect(tester.value).toBe('qa-engineer');
    expect([...tester.options].map((o) => o.value)).toEqual([
      '', 'claude', 'backend-engineer', 'code-reviewer', 'constraint-challenger', 'qa-engineer', 'react-engineer', 'software-architect',
    ]);
    expect(within(panel).getByRole<HTMLSelectElement>('combobox', { name: 'Analyst' }).value).toBe(''); // business-analyst: not here
    expect(within(panel).getByText('To start, fill in: Task, Builder, Analyst')).toBeTruthy();
    expect(within(panel).getByRole('switch', { name: 'explain' })).toHaveProperty('checked', false); // interactive
  });

  it('a check problem shows next to the field it names, and with Start', async () => {
    const real = fixtureServer();
    open({
      ...real,
      createRun: () => Promise.reject(new Refused(400, 'Run has problems: line 4, start "bugfix": "builder" names no agent of this project.')),
    });
    const panel = await newRun();
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'TKT-1' } });
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Builder' }), { target: { value: 'claude' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    const alert = await within(panel).findByRole('alert');
    expect(alert.textContent).toContain('names no agent of this project');
    expect(alert.closest('.footer')?.querySelector('button')?.textContent).toBe('Start');
    const beside = within(panel).getByRole('combobox', { name: /^Builder/ }).closest('label');
    expect(beside?.textContent).toContain('names no agent of this project');
  });

  it('says at once that another run of this project is running, with a link to it', async () => {
    const real = fixtureSource();
    const running: Source = {
      ...real,
      listRuns: async () => {
        const list = await real.listRuns();
        return { ...list, runs: list.runs.map((r) => (r.id === 'bugfix-tkt-1288' ? { ...r, state: 'running' as const } : r)) };
      },
    };
    render(<App connectTo={() => Promise.resolve(serve(running))} />);
    await within(await runList()).findByText('bugfix-tkt-1288');
    const panel = await newRun();
    const line = within(panel).getByRole('alert');
    expect(line.textContent).toBe("Claude is working in Tako's main folder (bugfix-tkt-1288). Wait for its turn to end, or press Stop.");
    expect(within(line).getByRole('link', { name: 'bugfix-tkt-1288' })).toBeTruthy();
  });

  it('a 409 is one line that links to the busy run; the link opens it', async () => {
    const real = fixtureServer();
    open({
      ...real,
      createRun: () => Promise.reject(new Refused(409, 'Tako already has a running run: bugfix-tkt-1234. Wait, pause or stop it first.', 'bugfix-tkt-1234')),
    });
    const panel = await newRun();
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Anything' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    const line = await within(panel).findByRole('alert');
    expect(line.textContent).toBe('Tako already has a running run: bugfix-tkt-1234. Wait, pause or stop it first.');
    const link = within(line).getByRole('link', { name: 'bugfix-tkt-1234' });
    expect(link.getAttribute('href')).toBe(`?project=${TAKO}&run=bugfix-tkt-1234`);
    fireEvent.click(link);
    expect(await screen.findByText('approval · approve')).toBeTruthy();
    expect(window.location.search).toBe(`?project=${TAKO}&run=bugfix-tkt-1234`);
    expect(screen.queryByRole('complementary', { name: 'New run in Tako' })).toBeNull();
  });

  it('Cmd+Enter starts it: the new run opens, running, and is in the list', async () => {
    open();
    const panel = await newRun();
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Pipe' }), { target: { value: 'solo' } });
    const task = within(panel).getByRole('textbox', { name: 'Task' });
    fireEvent.change(task, { target: { value: 'Fix the typo in README' } });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'More information' }), { target: { value: 'Line 3.' } });
    fireEvent.keyDown(task, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(window.location.search).toMatch(/^\?project=-Users-you-dev-Tako&run=\d{4}-\d\d-\d\d-solo-fix-the-typo-in$/));
    const id = new URLSearchParams(window.location.search).get('run')!;
    const head = await header();
    expect(await within(head).findByTitle(id)).toBeTruthy(); // the URL changes before E2 of the new run is read
    expect(await within(head).findByText('running')).toBeTruthy();
    expect(await within(await runList()).findByTitle(id)).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: 'New run in Tako' })).toBeNull();
  });
});

describe('live text', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=bugfix-tkt-1234'));

  it('a running stage shows what Claude writes, tools as small lines; block-continued opens it again after the last line', async () => {
    const real = fixtureSource();
    const asked: [number, number][] = [];
    let push: (e: TakoEvent) => void = () => {};
    const running: Source = {
      ...real,
      loadRun: async (id) => {
        const run = await real.loadRun(id);
        return { ...run, state: 'running', events: run.events.filter((e) => e.seq <= 13) }; // fix, exec 2, at work
      },
      follow: (_id, _after, onEvent) => {
        push = onEvent;
        return () => {};
      },
      liveText: (id, block, exec, after, onMessage) => {
        asked.push([exec, after]);
        return real.liveText(id, block, exec, after, onMessage);
      },
    };
    render(<App connectTo={() => Promise.resolve(serve(running))} />);
    fireEvent.click(await screen.findByText('stage fix'));
    const live = await screen.findByRole('region', { name: 'Conversation' });
    expect(await within(live).findByText("I'll fix the job.")).toBeTruthy();
    expect(within(live).getByText('Edit').className).toBe('toolName');
    expect(asked).toEqual([[2, 0]]);

    act(() => {
      push(ev({ seq: 14, type: 'block-failed', block: 'fix', exec: 2, class: 'turn-limit' }));
      push(ev({ seq: 15, type: 'block-continued', block: 'fix', exec: 2, reason: 'turn-limit' }));
    });
    await waitFor(() => expect(asked).toEqual([[2, 0], [2, 14]]));

    act(() => push(ev({ seq: 16, type: 'block-finished', block: 'fix', exec: 2 })));
    expect(await within(live).findByText(/Done/)).toBeTruthy();
    expect(within(live).getAllByText("I'll fix the job.")).toHaveLength(1);
  });
});

describe('under pressure', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=quick-readme-typo'));

  /** Opens the panel and waits for its kinds of task: E15 is read when it opens, and may answer late. */
  const newRun = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in Tako' });
    await within(panel).findByRole('combobox', { name: 'Pipe' });
    return panel;
  };

  it('Start sends E11 once while it is in flight: a double click, or Cmd+Enter twice', async () => {
    const real = fixtureServer();
    let posts = 0;
    open({ ...real, createRun: () => { posts++; return new Promise<string>(() => {}); } });
    const panel = await newRun();
    const task = within(panel).getByRole('textbox', { name: 'Task' });
    fireEvent.change(task, { target: { value: 'Fix the typo' } });
    const start = within(panel).getByRole('button', { name: 'Start' });
    fireEvent.click(start);
    fireEvent.click(start);
    fireEvent.keyDown(task, { key: 'Enter', metaKey: true });
    fireEvent.keyDown(task, { key: 'Enter', metaKey: true });
    expect(posts).toBe(1);
    expect(start).toHaveProperty('disabled', true);
  });

  it('a new run answered after a switch to another tab opens in its own project, kept and active', async () => {
    const real = fixtureServer();
    let answer: () => void = () => {};
    open({ ...real, createRun: (p, body) => new Promise<string>((resolve) => { answer = () => resolve(real.createRun(p, body)); }) });
    const panel = await newRun();
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Fix the typo' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    fireEvent.click(within(await runList('blog')).getByText('bugfix-tkt-1301'));
    await waitFor(() => expect(window.location.search).toBe(`?project=${BLOG}&run=2026-11-27-bugfix-tkt-1301`));
    await act(async () => answer());
    await waitFor(() => expect(window.location.search).toMatch(new RegExp(`^\\?project=${TAKO}&run=\\d{4}-\\d\\d-\\d\\d-solo-fix-the-typo$`)));
    expect(tabs().filter((t) => t.endsWith(' <'))).toEqual([expect.stringMatching(/solo-fix-the-typo <$/)]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('only the active tab streams: switching tabs closes the open run\'s event stream and its live text', async () => {
    window.history.replaceState(null, '', `/?project=${TAKO}&run=bugfix-tkt-1234`);
    const real = fixtureSource();
    const closed: string[] = [];
    const running: Source = {
      ...real,
      loadRun: async (id) => {
        const run = await real.loadRun(id);
        return { ...run, state: 'running', events: run.events.filter((e) => e.seq <= 13) };
      },
      follow: () => () => closed.push('events'),
      liveText: (id, block, exec, after, onMessage) => {
        const stop = real.liveText(id, block, exec, after, onMessage);
        return () => { stop(); closed.push('live'); };
      },
    };
    const server = fixtureServer();
    open({ ...server, runs: (p) => (p === TAKO ? running : server.runs(p)) });
    fireEvent.click(await screen.findByText('stage fix'));
    await screen.findByRole('region', { name: 'Conversation' });
    fireEvent.click(within(await runList('blog')).getByText('bugfix-tkt-1301'));
    await waitFor(() => expect(closed.sort()).toEqual(['events', 'live']));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Conversation' })).toBeNull());
  });

  it('a link to an unknown project opens no tab for it; the first run that needs you opens instead', async () => {
    window.history.replaceState(null, '', '/?project=-nowhere&run=quick-readme-typo');
    open();
    await waitFor(() => expect(window.location.search).toBe(`?project=${TAKO}&run=bugfix-tkt-1234`));
    expect(tabs()).toEqual(['bugfix-tkt-1234* <']);
  });

  it('blocked storage: the app still opens and tabs still switch', async () => {
    const storage = window.localStorage;
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    Object.defineProperty(window, 'localStorage', { value: blocked, configurable: true });
    try {
      window.history.replaceState(null, '', '/');
      open();
      await waitFor(() => expect(tabs()).toEqual(['bugfix-tkt-1234* <']));
      fireEvent.click(within(await runList('notes')).getByText('solo-question'));
      await waitFor(() => expect(tabs()).toEqual(['solo-question* <']));
    } finally {
      Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
    }
  });

  it('an older E15 (optional blocks as bare names) is refused in the panel, not a crash', async () => {
    const real = fixtureServer();
    open({
      ...real,
      templates: async () => {
        const { parseTemplates } = await import('./parse');
        return parseTemplates({ templates: [{ name: 'bugfix', source: 'shipped', purpose: 'p', parameters: [], optional: ['explain'], task: null, context: null }], agents: ['claude'] });
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const panel = await screen.findByRole('complementary', { name: 'New run in Tako' }); // no kinds of task to wait for
    expect((await within(panel).findByRole('alert')).textContent).toMatch(/optional/);
    expect(within(panel).queryByRole('button', { name: 'Start' })).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Runs' })).toBeTruthy();
  });
});

describe('a finished stage', () => {
  beforeEach(() => window.history.replaceState(null, '', '/?run=bugfix-tkt-1234'));

  it('shows each answer once, as a conversation, its Done line and Changes; Source and history folded', async () => {
    render(<App connectTo={() => Promise.resolve(fixtureServer())} />);
    fireEvent.click(await screen.findByText('stage fix'));
    const panel = await screen.findByRole('complementary', { name: 'Details of fix' });
    const talk = within(panel).getByRole('region', { name: 'Conversation' });
    expect(await within(talk).findByText(/ReminderSentOnceIT passes/)).toBeTruthy();
    expect(within(panel).getAllByText(/ReminderSentOnceIT passes/)).toHaveLength(1);
    expect(within(panel).queryByRole('region', { name: 'Output' })).toBeNull();
    expect(within(talk).getByRole('button', { name: 'Changes' })).toBeTruthy();
    expect(within(panel).getByText('Source and history').closest('details')).toHaveProperty('open', false);
  });

  it('with no live text, its output is the last answer, rendered as markdown', async () => {
    const real = fixtureSource();
    const silent: Source = {
      ...real,
      liveText: () => () => {},
      blockFile: async (id, block, exec, kind, turn) =>
        kind === 'output' && block === 'fix' ? '**Fixed** the handler.\n\n- one\n- two' : real.blockFile(id, block, exec, kind, turn),
    };
    render(<App connectTo={() => Promise.resolve(serve(silent))} />);
    fireEvent.click(await screen.findByText('stage fix'));
    const talk = await screen.findByRole('region', { name: 'Conversation' });
    const bold = await within(talk).findByText('Fixed');
    expect(bold.tagName).toBe('STRONG');
    expect(within(talk).getAllByRole('listitem').some((li) => li.textContent === 'one')).toBe(true);
  });
});
