// Priority and to-dos in the page (api.md §48.8): the row, the header chips and picker, the To-dos panel, the pipeline
// row, the filter and the sort, on the recorded server with the runs of §48.9 as Tako's.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { Server, Source } from './data';
import { PIPELINES_BROKEN, fixturePipelinesFile, fixtureSource } from './fixtureSource';
import { pipelinesOf, serve } from './fixtures.test-util';
import { parseTemplates } from './parse';

const recordedE15 = import.meta.glob('../fixtures/priority/templates.*.json', { query: '?raw', import: 'default', eager: true });
const SHOP = '-Users-you-dev-shop';
/** shop's E15 as recorded (api.md §48.9): `shop` or `broken`. */
const shopTemplates = (which: 'shop' | 'broken') => parseTemplates(JSON.parse(String(recordedE15[`../fixtures/priority/templates.${which}.json`])));
/** The recorded server with shop's pipelines as E15 recorded them. */
function withShop(which: 'shop' | 'broken'): Server {
  const { server } = priorityServer();
  return { ...server, templates: async (id, f) => (id === SHOP ? shopTemplates(which) : server.templates(id, f)) };
}

const TAKO = '-Users-you-dev-Tako';
const KEY = 'tako.fixtures.workspace';

function priorityServer(wrap: (s: Source) => Source = (s) => s) {
  const source = fixtureSource('priority/runs.json', TAKO);
  return { server: serve(wrap(source)), source };
}
const open = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} />);
const nav = async () => within(await screen.findByRole('navigation', { name: 'Runs' }));
const group = async (name: string) => within(await (await nav()).findByRole('region', { name }));
const row = async (id: string, project = 'Tako') => (await (await group(project)).findByTitle(id)).closest('button')!;
const ids = async (name: string) => (await group(name)).queryAllByTitle(/^[0-9a-z-]+$/).map((e) => e.getAttribute('title'));
const header = async () => {
  await waitFor(() => expect(document.querySelector('main > header')).not.toBeNull());
  return within(document.querySelector<HTMLElement>('main > header')!);
};
const openRun = (id: string) => window.history.replaceState(null, '', `/?project=${TAKO}&run=${id}`);
const saved = () => JSON.parse(window.localStorage.getItem(KEY) ?? '{}');

beforeEach(() => window.history.replaceState(null, '', '/'));
afterEach(() => {
  fixturePipelinesFile.broken = null;
});

describe('the run row (api.md §48.8)', () => {
  it('shows the priority word first, in its colour token, and the open to-dos muted at the end; it reads without colour', async () => {
    open(priorityServer().server);
    const ready = await row('ready-with-priority');
    await waitFor(() => expect(ready.textContent).toMatch(/^.*High · /));
    const word = within(ready).getByText('High');
    expect(word.className).toBe('prioHigh');
    expect(word.dataset.priority).toBe('high');
    // Its colour is priority's own token.
    expect(word.style.color).toBe('var(--prio-high)');
    expect(word.closest('strong')).toBeNull(); // never a pill

    const low = await row('run-from-pipeline');
    expect(within(low).getByText('Low').style.color).toBe('var(--prio-low)');
    const stopped = await row('stopped-with-todos');
    expect(stopped.textContent).toContain(' · 1 to-do');
    expect(within(stopped).getByText('1 to-do').className).toBe('todosWords');
    // One open of two: only the open one counts; none shows at 0.
    expect((await row('todos-all-ops')).textContent).toContain(' · 1 to-do');
    expect(ready.textContent).not.toContain('to-do');
  });

  it('a row that needs you: the wait first, then the priority word, on the second line; the name keeps the first', async () => {
    open(priorityServer().server);
    const low = await row('run-from-pipeline');
    const meta = () => low.querySelector('.runMeta')?.textContent ?? '';
    await waitFor(() => expect(meta()).toContain('result to merge · Low'));
    expect(meta().indexOf('Low')).toBeGreaterThan(meta().indexOf('waiting for you'));
  });

  it('a click on "1 to-do" opens that run with its To-dos panel; the rest of the row opens the run alone', async () => {
    open(priorityServer().server);
    fireEvent.click(within(await row('stopped-with-todos')).getByText('1 to-do'));
    await screen.findByRole('complementary', { name: 'To-dos of stopped-with-todos' });
    expect(await (await header()).findByRole('button', { name: 'To-dos 1' })).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get('run')).toBe('stopped-with-todos');

    fireEvent.click(within(await row('todos-all-ops')).getByTitle('todos-all-ops'));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('run')).toBe('todos-all-ops'));
    expect(screen.queryByRole('complementary', { name: /^To-dos of/ })).toBeNull();
  });
});

describe('the header (api.md §48.8)', () => {
  it('Priority ▾: one click opens the picker on the current level, one click sets it (E86), the chip changes with the event', async () => {
    openRun('ready-with-priority');
    const { server, source } = priorityServer();
    open(server);
    const head = await header();
    const chip = await head.findByRole('button', { name: 'Priority: high' });
    expect(chip.textContent).toBe('Priority: High ▾');
    fireEvent.click(chip);
    const picker = within(await screen.findByRole('dialog', { name: 'Priority of ready-with-priority' }));
    const choices = picker.getAllByRole('button');
    expect(choices.map((b) => b.textContent)).toEqual(['✓High', 'Medium', 'Low', 'None']);
    await waitFor(() => expect(document.activeElement).toBe(choices[0]));
    // Arrows move; Enter sets (a button's own click).
    fireEvent.keyDown(choices[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(choices[1]);
    fireEvent.click(choices[1]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await source.loadRun('ready-with-priority')).events.at(-1)).toMatchObject({ type: 'run-priority', priority: 'medium' });
    await waitFor(() => expect(head.getByRole('button', { name: 'Priority: medium' }).textContent).toBe('Priority: Medium ▾'));
    // Still ready: a priority is not a start.
    expect((await source.loadRun('ready-with-priority')).state).toBe('ready');

    // None: "Priority ▾", muted; Escape closes and gives the focus back.
    fireEvent.click(head.getByRole('button', { name: 'Priority: medium' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'None' }));
    const none = await head.findByRole('button', { name: 'Priority: none' });
    expect(none.textContent).toBe('Priority ▾');
    expect(within(none).getByText('Priority').className).toBe('none');
    none.focus();
    fireEvent.click(none);
    await screen.findByRole('dialog');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(none);
  });

  it('a priority copied at start says so in its tooltip', async () => {
    openRun('run-from-pipeline');
    // The recorded log up to the copy (seq 2), before Low was set by hand.
    const { server } = priorityServer((s) => ({
      ...s,
      loadRun: async (id) => {
        const d = await s.loadRun(id);
        return id === 'run-from-pipeline' ? { ...d, events: d.events.filter((e) => e.seq !== 10) } : d;
      },
      follow: (id, after, onEvent, onProblem, ends) => s.follow(id, after, (e) => (id === 'run-from-pipeline' && e.seq === 10 ? undefined : onEvent(e)), onProblem, ends),
    }));
    open(server);
    const chip = await (await header()).findByRole('button', { name: 'Priority: high' });
    expect(chip.getAttribute('title')).toBe('Copied from the pipeline quick at start');
  });
});

describe('the To-dos panel (api.md §48.8)', () => {
  it('opens in one click from the header; add, edit, check, delete; done ones stay struck through; the foot counts', async () => {
    openRun('todos-all-ops');
    const { server, source } = priorityServer();
    open(server);
    const head = await header();
    const chip = await head.findByRole('button', { name: 'To-dos 1' });
    fireEvent.click(chip);
    const panel = within(await screen.findByRole('complementary', { name: 'To-dos of todos-all-ops' }));
    // Its title names whose list it is.
    expect(panel.getByRole('heading').textContent).toBe('To-dos · todos-all-ops');
    expect(head.getByRole('button', { name: 'To-dos 1' }).getAttribute('aria-pressed')).toBe('true');
    const texts = () => panel.getAllByRole('button', { name: /^Edit / }).map((b) => b.textContent);
    expect(texts()).toEqual(['Check mobile Safari', 'Ask Ana about the error copy on mobile']);
    expect(panel.getByRole('button', { name: 'Edit Ask Ana about the error copy on mobile' }).className).toContain('done');
    expect(panel.getByText('1 open · 1 done')).toBeTruthy();

    // Enter in the field adds; it is focused as the panel opens.
    const field = panel.getByRole<HTMLInputElement>('textbox', { name: 'New to-do' });
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: '  Ask QA  ' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(texts()).toEqual(['Check mobile Safari', 'Ask Ana about the error copy on mobile', 'Ask QA']));
    expect(field.value).toBe('');
    expect((await source.loadRun('todos-all-ops')).events.at(-1)).toMatchObject({ type: 'run-todo', op: 'add', text: 'Ask QA' });
    await waitFor(() => expect(head.getByRole('button', { name: 'To-dos 2' })).toBeTruthy());

    // Click the text: Enter saves, Escape cancels.
    fireEvent.click(panel.getByRole('button', { name: 'Edit Ask QA' }));
    const edit = panel.getByRole<HTMLInputElement>('textbox', { name: 'To-do 3' });
    fireEvent.change(edit, { target: { value: 'Ask QA about Safari' } });
    fireEvent.submit(edit);
    await waitFor(() => expect(texts()).toContain('Ask QA about Safari'));
    fireEvent.click(panel.getByRole('button', { name: 'Edit Ask QA about Safari' }));
    fireEvent.change(panel.getByRole('textbox', { name: 'To-do 3' }), { target: { value: 'nope' } });
    fireEvent.keyDown(panel.getByRole('textbox', { name: 'To-do 3' }), { key: 'Escape' });
    expect(texts()).toContain('Ask QA about Safari');
    expect(screen.getByRole('complementary', { name: 'To-dos of todos-all-ops' })).toBeTruthy(); // Escape in the field only

    // Check, then delete.
    fireEvent.click(panel.getByRole('checkbox', { name: 'Done: Check mobile Safari' }));
    await waitFor(() => expect(panel.getByRole<HTMLInputElement>('checkbox', { name: 'Done: Check mobile Safari' }).checked).toBe(true));
    fireEvent.click(panel.getByRole('button', { name: 'Delete Ask QA about Safari' }));
    await waitFor(() => expect(texts()).toEqual(['Check mobile Safari', 'Ask Ana about the error copy on mobile']));
    expect(panel.getByText('0 open · 2 done')).toBeTruthy();
    // The row has no open to-do left: none shown.
    await waitFor(async () => expect((await row('todos-all-ops')).textContent).not.toContain('to-do'));

    // One click closes it again.
    fireEvent.click(head.getByRole('button', { name: 'To-dos' }));
    await waitFor(() => expect(screen.queryByRole('complementary', { name: /^To-dos of/ })).toBeNull());
  });

  it('reorders with Alt+Shift+↑/↓ ("Moved to 1 of 2"), one move op; a gone to-do\'s 409 shows its words and the list follows the log', async () => {
    openRun('todos-all-ops');
    const { server, source } = priorityServer();
    open(server);
    fireEvent.click(await (await header()).findByRole('button', { name: 'To-dos 1' }));
    const panel = within(await screen.findByRole('complementary', { name: 'To-dos of todos-all-ops' }));
    const ana = panel.getByRole('button', { name: 'Edit Ask Ana about the error copy on mobile' });
    ana.focus();
    fireEvent.keyDown(ana, { key: 'ArrowUp', altKey: true, shiftKey: true });
    await waitFor(() => expect(panel.getAllByRole('button', { name: /^Edit / })[0].textContent).toBe('Ask Ana about the error copy on mobile'));
    expect(screen.getByText('Moved to 1 of 2')).toBeTruthy();
    expect((await source.loadRun('todos-all-ops')).events.at(-1)).toMatchObject({ type: 'run-todo', op: 'move', todo: 't-01cbc0', after: null });

    // Deleted in another tab: this one's delete is refused with the server's words.
    await source.todo('todos-all-ops', { op: 'delete', todo: 't-55c2c6' });
    const gone = within(panel.getByRole('button', { name: 'Delete Check mobile Safari' }).closest('li')!);
    fireEvent.click(gone.getByRole('button', { name: 'Delete Check mobile Safari' }));
    expect((await panel.findByRole('alert')).textContent).toBe('That to-do is gone: it was deleted, perhaps in another tab.');
    await waitFor(() => expect(panel.queryByRole('button', { name: 'Edit Check mobile Safari' })).toBeNull());
  });
});

describe('the pipeline row (api.md §48.8)', () => {
  it('its Priority chip sets it (E88) and shows the word; To-dos opens the pipeline\'s panel in one click, with its own-list line', async () => {
    const { server } = priorityServer();
    open(server);
    const tako = await pipelinesOf('Tako');
    fireEvent.click(await tako.findByRole('button', { name: 'Priority of review-fix' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Priority of review-fix' })).getByRole('button', { name: 'High' }));
    const chip = tako.getByRole('button', { name: 'Priority of review-fix' });
    await waitFor(() => expect(chip.textContent).toBe('High ▾'));
    expect(within(chip).getByText('High').className).toBe('prioHigh');
    expect((await tako.findByRole('button', { name: /^review-fix/ })).querySelector('.pipelineName')?.textContent).toBe('review-fix');

    fireEvent.click(tako.getByRole('button', { name: 'To-dos of review-fix' }));
    const panel = within(await screen.findByRole('complementary', { name: 'To-dos of review-fix' }));
    expect(panel.getByRole('heading').textContent).toBe('To-dos · review-fix');
    expect(panel.getByText('Runs of review-fix start with their own empty list.')).toBeTruthy();
    fireEvent.change(panel.getByRole('textbox', { name: 'New to-do' }), { target: { value: 'Split the deploy stage' } });
    fireEvent.keyDown(panel.getByRole('textbox', { name: 'New to-do' }), { key: 'Enter' });
    await panel.findByRole('button', { name: 'Edit Split the deploy stage' });
    await waitFor(() => expect(tako.getByRole('button', { name: 'To-dos of review-fix' }).textContent).toBe('To-dos 1'));
    // The answer is the truth: E15 says the same.
    expect((await server.templates(TAKO, 'full')).templates.find((t) => t.name === 'review-fix')).toMatchObject({
      priority: 'high', todos: [{ text: 'Split the deploy stage', done: false }],
    });
  });

  it('with pipelines.json broken: its words, a read-only list, and E88 refused in the picker', async () => {
    fixturePipelinesFile.broken = PIPELINES_BROKEN;
    open(priorityServer().server);
    const tako = await pipelinesOf('Tako');
    fireEvent.click(await tako.findByRole('button', { name: 'To-dos of review-fix' }));
    const panel = within(await screen.findByRole('complementary', { name: 'To-dos of review-fix' }));
    expect(panel.getByRole('alert').textContent).toBe('/Users/you/.tako/pipelines.json is not valid JSON; fix or delete it first.');
    expect(panel.queryByRole('textbox')).toBeNull();
    fireEvent.click(tako.getByRole('button', { name: 'Priority of review-fix' }));
    const picker = within(await screen.findByRole('dialog', { name: 'Priority of review-fix' }));
    fireEvent.click(picker.getByRole('button', { name: 'Low' }));
    expect((await picker.findByRole('alert')).textContent).toBe(PIPELINES_BROKEN);
  });
});

describe('E15 and E89 out of order (api.md §48.6)', () => {
  it('an E15 read asked before an E89 answer and answered after it is dropped: the answer stays', async () => {
    const { server: real } = priorityServer();
    // While held, each full E15 read answers only when released (its list as it was when asked).
    const held: (() => void)[] = [];
    let hold = false;
    const server: Server = {
      ...real,
      templates: (id, f) => {
        const answer = real.templates(id, f);
        return hold && f === 'full' ? new Promise((res) => held.push(() => res(answer))) : answer;
      },
    };
    open(server);
    const tako = await pipelinesOf('Tako');
    fireEvent.click(await tako.findByRole('button', { name: 'To-dos of review-fix' }));
    const panel = within(await screen.findByRole('complementary', { name: 'To-dos of review-fix' }));
    const field = panel.getByRole('textbox', { name: 'New to-do' });
    fireEvent.change(field, { target: { value: 'Gone soon' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await panel.findByRole('button', { name: 'Edit Gone soon' });

    // Deleted in another tab; this tab's delete is refused, and E15 is read again (held).
    const { todos } = await real.pipelines.todo(TAKO, 'review-fix', { op: 'add', text: 'Other' });
    await real.pipelines.todo(TAKO, 'review-fix', { op: 'delete', todo: todos[0].id });
    hold = true;
    fireEvent.click(panel.getByRole('button', { name: 'Delete Gone soon' }));
    await panel.findByRole('alert');
    await waitFor(() => expect(held).toHaveLength(1));
    hold = false;

    // An add answers before that read: the answer is the truth.
    fireEvent.change(field, { target: { value: 'Kept' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await panel.findByRole('button', { name: 'Edit Kept' });
    held[0]();
    await new Promise((r) => setTimeout(r, 20));
    expect(panel.getAllByRole('button', { name: /^Edit / }).map((b) => b.textContent)).toEqual(['Other', 'Kept']);
    expect(tako.getByRole('button', { name: 'To-dos of review-fix' }).textContent).toBe('To-dos 2');
  });
});

describe('a double click (api.md §48.4)', () => {
  it('sends one op: a second × on the same to-do is not sent while the first is in flight', async () => {
    openRun('todos-all-ops');
    const sent: string[] = [];
    const { server } = priorityServer((s) => ({ ...s, todo: (id, body) => (sent.push(body.op), s.todo(id, body)) }));
    open(server);
    fireEvent.click(await (await header()).findByRole('button', { name: 'To-dos 1' }));
    const panel = within(await screen.findByRole('complementary', { name: 'To-dos of todos-all-ops' }));
    const remove = panel.getByRole('button', { name: 'Delete Check mobile Safari' });
    fireEvent.click(remove);
    fireEvent.click(remove);
    await waitFor(() => expect(panel.queryByRole('button', { name: 'Edit Check mobile Safari' })).toBeNull());
    expect(sent).toEqual(['delete']);
    expect(panel.queryByRole('alert')).toBeNull();
  });
});

describe('the recorded E15 rows (api.md §48.9)', () => {
  it('release: High ▾ beside its name, To-dos 1, its list in the panel; update-docs: Priority ▾, To-dos', async () => {
    open(withShop('shop'));
    const shop = await pipelinesOf('shop');
    const release = await shop.findByRole('button', { name: /^release/ });
    expect(release.querySelector('.pipelineName')?.textContent).toBe('release');
    await waitFor(() => expect(shop.getByRole('button', { name: 'Priority of release' }).textContent).toBe('High ▾'));
    expect(shop.getByRole('button', { name: 'To-dos of release' }).textContent).toBe('To-dos 1');
    expect(shop.getByRole('button', { name: 'Priority of update-docs' }).textContent).toBe('Priority ▾');
    expect(shop.getByRole('button', { name: 'To-dos of update-docs' }).textContent).toBe('To-dos');
    fireEvent.click(shop.getByRole('button', { name: 'To-dos of release' }));
    const panel = within(await screen.findByRole('complementary', { name: 'To-dos of release' }));
    expect(panel.getAllByRole('button', { name: /^Edit / }).map((b) => b.textContent)).toEqual(['Split the deploy stage', 'Drop the old smoke test']);
    expect(panel.getByText('1 open · 1 done')).toBeTruthy();
  });

  it('broken: no word, the problem in the panel, read-only', async () => {
    open(withShop('broken'));
    const shop = await pipelinesOf('shop');
    expect((await shop.findByRole('button', { name: 'Priority of release' })).textContent).toBe('Priority ▾');
    fireEvent.click(shop.getByRole('button', { name: 'To-dos of release' }));
    const panel = within(await screen.findByRole('complementary', { name: 'To-dos of release' }));
    expect(panel.getByRole('alert').textContent).toBe('/Users/you/.tako/pipelines.json is not valid JSON; fix or delete it first.');
    expect(panel.queryByRole('textbox')).toBeNull();
  });
});

describe('the filter (api.md §48.8)', () => {
  it('combines with Status; runs that need you stay; a group with no match hides; the rail keeps ! N; it survives a reload', async () => {
    const first = open(priorityServer().server);
    await row('ready-with-priority');
    const rail = within(await screen.findByRole('navigation', { name: 'Views' })).getByRole('button', { name: /^Runs/ });
    const railBefore = rail.textContent;
    const select = (await nav()).getByRole<HTMLSelectElement>('combobox', { name: 'Priority' });
    expect([...select.options].map((o) => o.textContent)).toEqual(['Priority: All', 'High', 'Medium', 'Low', 'No priority']);
    const needing = (await ids('blog')).length;
    expect(needing).toBeGreaterThan(0);

    fireEvent.change(select, { target: { value: 'high' } });
    // The High run, and those that need you (a result to merge, your turn) whatever their level.
    await waitFor(async () => expect(await ids('Tako')).not.toContain('stopped-with-todos'));
    expect(await ids('Tako')).toContain('ready-with-priority');
    // shop has no High run, but runs that need you: they stay, its head with them.
    expect(await group('shop')).toBeTruthy();
    expect(rail.textContent).toBe(railBefore);
    expect((await nav()).getByRole('button', { name: 'Clear priority' }).textContent).toBe('Clear');

    // With Status too: both must match.
    fireEvent.change((await nav()).getByRole('combobox', { name: 'Status' }), { target: { value: 'none' } });
    await waitFor(async () => expect(await ids('Tako')).toContain('ready-with-priority'));
    expect(saved().priority).toEqual({ runs: 'high', pipelines: null });

    first.unmount();
    open(priorityServer().server);
    await waitFor(async () => expect((await nav()).getByRole<HTMLSelectElement>('combobox', { name: 'Priority' }).value).toBe('high'));
    fireEvent.click((await nav()).getByRole('button', { name: 'Clear priority' }));
    await waitFor(async () => expect(await ids('Tako')).toContain('stopped-with-todos'));
  });

  it('a group with no match and nothing that needs you hides; the others keep their ! N', async () => {
    // Tako with only its ready High run and its stopped one: nothing there needs you.
    open(priorityServer((s) => ({
      ...s,
      listRuns: async () => {
        const list = await s.listRuns();
        return { ...list, runs: list.runs.filter((r) => r.id === 'ready-with-priority' || r.id === 'stopped-with-todos') };
      },
    })).server);
    await row('ready-with-priority');
    fireEvent.change((await nav()).getByRole('combobox', { name: 'Priority' }), { target: { value: 'medium' } });
    await waitFor(async () => expect((await nav()).queryByRole('region', { name: 'Tako' })).toBeNull());
    expect(await group('blog')).toBeTruthy();
    fireEvent.change((await nav()).getByRole('combobox', { name: 'Priority' }), { target: { value: 'none' } });
    // Back, with its one match (a stopped run alone leaves the group closed: open it).
    const toggle = (await group('Tako')).getAllByRole('button')[0];
    if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle);
    await waitFor(async () => expect(await ids('Tako')).toEqual(['stopped-with-todos']));
  });
});

describe('the Pipelines filter (api.md §48.8)', () => {
  it('at the head of Pipelines: only matching rows; a group with none hides; Clear brings them back', async () => {
    const { server } = priorityServer();
    await server.pipelines.setPriority(TAKO, 'review-fix', 'high');
    open(server);
    const tako = await pipelinesOf('Tako');
    await tako.findByRole('button', { name: /^rate-limiter/ });
    const side = within(await screen.findByRole('navigation', { name: 'Pipelines' }));
    const select = side.getByRole('combobox', { name: 'Priority' });
    fireEvent.change(select, { target: { value: 'high' } });
    await waitFor(() => expect(tako.queryByRole('button', { name: /^rate-limiter/ })).toBeNull());
    expect(tako.getByRole('button', { name: /^review-fix/ })).toBeTruthy();
    fireEvent.change(select, { target: { value: 'low' } });
    await waitFor(() => expect(side.queryByRole('region', { name: 'Tako' })).toBeNull());
    expect(saved().priority).toEqual({ runs: null, pipelines: 'low' });
    fireEvent.click(side.getByRole('button', { name: 'Clear priority' }));
    await waitFor(() => expect(side.getByRole('region', { name: 'Tako' })).toBeTruthy());
  });
});

describe('Sort by priority (api.md §48.8)', () => {
  it('one check item in ⋯: needs you first, then High, Medium, Low, none; Off brings the own order back untouched', async () => {
    const { server, source } = priorityServer();
    // The ready run Low, the stopped one High: E1 lists the ready one first, the sort the other way round.
    await source.setPriority('ready-with-priority', 'low');
    await source.setPriority('stopped-with-todos', 'high');
    open(server);
    await row('ready-with-priority');
    const before = await ids('Tako');
    expect(before.indexOf('ready-with-priority')).toBeLessThan(before.indexOf('stopped-with-todos'));
    const head = (await group('Tako')).getByRole('button', { name: 'More for Tako' });
    fireEvent.click(head);
    const item = (await group('Tako')).getByRole('menuitemcheckbox', { name: 'Sort by priority' });
    expect(item.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(item);
    await waitFor(async () => expect(await ids('Tako')).not.toEqual(before));
    const sorted = await ids('Tako');
    const at = (id: string) => sorted.indexOf(id);
    // run-from-pipeline (Low) has a result to merge: it needs you and stays on top.
    expect(at('run-from-pipeline')).toBe(0);
    expect(at('stopped-with-todos')).toBeLessThan(at('ready-with-priority'));
    expect((await nav()).getByText(/^Sorted by priority/)).toBeTruthy();
    expect(saved().sort).toBe('priority');
    fireEvent.click((await group('Tako')).getByRole('button', { name: 'More for Tako' }));
    expect((await group('Tako')).getByRole('menuitemcheckbox', { name: 'Sort by priority' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });

    fireEvent.click((await nav()).getByRole('button', { name: 'Off' }));
    await waitFor(async () => expect(await ids('Tako')).toEqual(before));
    expect(saved().sort).toBeUndefined();
    expect(saved().order).toBeUndefined();
  });
});
