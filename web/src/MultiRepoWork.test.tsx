// ADR-020 phase 1 (api.md §19.7): a Just Claude chat with a second repo, on the recorded server. New run's "Also work
// in…", the other project's badge on the row, the tab and the header, and the 409 when its main folder is busy.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, type Server } from './data';
import { fixtureReply, fixtureServer } from './fixtureSource';
import { showHistory } from './fixtures.test-util';

const SHOP = '-Users-you-dev-shop';
const SHOP_WEB = '-Users-you-dev-shop-web';
const CHAT = '2026-11-27-solo-add-the-discount-field';
const PIPELINE = '2026-11-27-fullstack-discount';

const open = (server: Server = fixtureServer()) => render(<App connectTo={() => Promise.resolve(server)} />);
/** A project's runs, its group opened first (a group that needs nothing starts closed). */
const runList = async (name: string) => {
  const group = within(await screen.findByRole('navigation', { name: 'Runs' })).findByRole('region', { name });
  const toggle = (await group).querySelector('[aria-expanded="false"]');
  if (toggle) fireEvent.click(toggle);
  return within(await group).findByRole('list', { name: `Runs in ${name}` });
};
/** New run on shop, Just Claude chosen. */
const newRunInShop = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
  fireEvent.change(await screen.findByRole('combobox', { name: 'Project' }), { target: { value: SHOP } });
  const panel = await screen.findByRole('complementary', { name: 'New run in shop' });
  await within(panel).findByRole('combobox', { name: 'Pipe' });
  return panel;
};

let replyMs = 0;
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  replyMs = fixtureReply.ms;
  fixtureReply.ms = 60_000; // Claude never ends a turn by itself here: a new chat keeps its main folders busy
});
afterEach(() => {
  fixtureReply.ms = replyMs;
});

describe('a Just Claude chat with a second repo (api.md §19.7)', () => {
  it('its row, under its home project only, shows the other project\'s badge after its name, its folder as tooltip', async () => {
    open();
    const row = within(await runList('shop')).getByTitle(CHAT).closest('button')!;
    const badge = within(row).getByRole('img', { name: 'shop-web' });
    expect(badge.textContent).toBe('SW');
    expect(badge.getAttribute('title')).toBe('/Users/you/dev/shop-web');
    expect(within(await screen.findByRole('navigation', { name: 'Runs' })).queryByRole('region', { name: 'shop-web' })).toBeNull();
  });

  it('its tab shows the badge after its name and names both projects; the header names both', async () => {
    open();
    fireEvent.click(within(await runList('shop')).getByTitle(CHAT));
    const tab = await screen.findByRole('tab', { name: new RegExp(`^shop, shop-web · ${CHAT}`) });
    expect(tab.querySelectorAll('[data-badge]')).toHaveLength(2);
    expect(within(tab).getByRole('img', { name: 'shop-web' }).getAttribute('title')).toBe('/Users/you/dev/shop-web');
    const header = (await screen.findAllByRole('banner'))[0];
    await waitFor(() => expect(within(header).getByTitle('/Users/you/dev/shop-web').textContent).toBe('SW shop-web ·'));
    expect(within(header).getByTitle('/Users/you/dev/shop').textContent).toBe('SH shop');
  });

  it('in History, its row shows the other project\'s badge too', async () => {
    const real = fixtureServer();
    const shop = real.runs(SHOP);
    const chat = (await shop.listRuns()).runs.find((r) => r.id === CHAT)!;
    const server: Server = {
      ...real,
      allRuns: async () => {
        const all = await real.allRuns();
        return { ...all, projects: all.projects.map((p) => (p.id === SHOP ? { ...p, history: { runs: 1, pipelines: p.history.pipelines } } : p)) };
      },
      runs: (id) => (id === SHOP ? {
        ...shop,
        listArchived: async () => ({ runs: [{ ...chat, archived: { at: '2026-11-28T09:00:00+01:00', by: 'user' as const } }], unreadable: [], archived: 0 }),
      } : real.runs(id)),
    };
    open(server);
    await showHistory('shop');
    const group = within(within(await screen.findByRole('navigation', { name: 'History' })).getByRole('region', { name: 'shop' }));
    const row = (await within(await group.findByRole('list', { name: 'Runs in History' })).findByTitle(CHAT)).closest('button')!;
    expect(within(row).getByRole('img', { name: 'shop-web' }).getAttribute('title')).toBe('/Users/you/dev/shop-web');
  });

  it('a chat in one repository has no other badge', async () => {
    open();
    const row = within(await runList('notes')).getByText('solo-question').closest('button')!;
    expect(row.querySelector('[data-badge]')).toBeNull();
  });
});

describe('the chat\'s Changes, one per tree (api.md §19.6)', () => {
  it('each turn names both by repo, "Changes in shop" · "Changes in shop-web", each its own diff (E10 ?project=)', async () => {
    const real = fixtureServer();
    const shop = real.runs(SHOP);
    const blockFile = vi.fn(shop.blockFile);
    open({ ...real, runs: (id) => (id === SHOP ? { ...shop, blockFile } : real.runs(id)) });
    fireEvent.click(within(await runList('shop')).getByTitle(CHAT));
    const turn = (await screen.findByText(/^Turn 1/)).closest('li')!;
    expect(turn.textContent).toContain('Changes in shop · Changes in shop-web');
    const home = within(turn).getByRole('button', { name: 'Changes in shop' });
    const web = within(turn).getByRole('button', { name: 'Changes in shop-web' });
    fireEvent.click(web);
    expect(await within(turn).findByText(/Discount \{order\.discount\}/)).toBeTruthy();
    expect(blockFile).toHaveBeenLastCalledWith(CHAT, 'work', 1, 'diff', 1, 'shop-web');
    fireEvent.click(home);
    expect(await within(turn).findByText(/val discount: BigDecimal/)).toBeTruthy();
    expect(blockFile).toHaveBeenLastCalledWith(CHAT, 'work', 1, 'diff', 1, undefined);
  });

  it('the open one is pressed and its diff is headed by its repo; one at a time; a second click closes it', async () => {
    open();
    fireEvent.click(within(await runList('shop')).getByTitle(CHAT));
    const turn = (await screen.findByText(/^Turn 1/)).closest('li')!;
    const home = within(turn).getByRole('button', { name: 'Changes in shop' });
    const web = within(turn).getByRole('button', { name: 'Changes in shop-web' });
    expect([home.getAttribute('aria-pressed'), web.getAttribute('aria-pressed')]).toEqual(['false', 'false']);
    fireEvent.click(web);
    const shown = await within(turn).findByRole('region', { name: 'Changes in shop-web' });
    expect(shown.querySelector('p')?.textContent).toBe('SW shop-web');
    expect([home.getAttribute('aria-pressed'), web.getAttribute('aria-pressed')]).toEqual(['false', 'true']);
    fireEvent.click(home);
    expect((await within(turn).findByRole('region', { name: 'Changes in shop' })).querySelector('p')?.textContent).toBe('SH shop');
    expect(within(turn).queryByRole('region', { name: 'Changes in shop-web' })).toBeNull();
    expect([home.getAttribute('aria-pressed'), web.getAttribute('aria-pressed')]).toEqual(['true', 'false']);
    fireEvent.click(home);
    expect(within(turn).queryByRole('region', { name: /^Changes in / })).toBeNull();
    expect(home.getAttribute('aria-pressed')).toBe('false');
  });

  it('a chat in one repository keeps one "Changes", its diff not headed', async () => {
    open();
    fireEvent.click(within(await runList('notes')).getByText('solo-question'));
    await screen.findByRole('region', { name: 'Conversation' }).catch(() => null);
    expect(screen.queryByRole('button', { name: /^Changes in / })).toBeNull();
  });
});

describe('polish (2026-11-28)', () => {
  it('the header says "main folders" for a chat in two repos, "main folder" for one', async () => {
    open();
    fireEvent.click(within(await runList('shop')).getByTitle(CHAT));
    const header = (await screen.findAllByRole('banner'))[0];
    expect(await within(header).findByText('main folders')).toBeTruthy();
    fireEvent.click(within(await runList('notes')).getByText('solo-question'));
    const again = async () => (await screen.findAllByRole('banner'))[0];
    await waitFor(async () => expect(within(await again()).getByTitle('solo-question')).toBeTruthy());
    expect(within(await again()).getByText('main folder')).toBeTruthy();
    expect(within(await again()).queryByText('main folders')).toBeNull();
  });

  it('"Also work in…" is under Options, before the budget and the framework; ticked, a chip by Start says so and opens it', async () => {
    open();
    const panel = await newRunInShop();
    const options = within(panel).getByText('Options').closest('details')!;
    expect(options.open).toBe(false);
    const also = within(options).getByRole('group', { name: 'Also work in…' });
    const framework = within(options).getByRole('combobox', { name: 'Framework' });
    expect(also.compareDocumentPosition(framework) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(also).getAllByRole('checkbox')[0]);
    const chip = within(panel).getByRole('button', { name: /^\+/ });
    fireEvent.click(chip);
    await waitFor(() => expect(options.open).toBe(true));
    expect(document.activeElement).toBe(within(also).getAllByRole('checkbox')[0]);
  });

  it('a group with a running chat is open on load, though nothing there needs you', async () => {
    const server = fixtureServer();
    const busy = await server.createRun(SHOP_WEB, { template: 'solo', parameters: { task: 'Fix the cart CSS' }, skipped: [] });
    // shop's pipeline run has results to merge: settled first, so only the chat is left there.
    await server.runs(SHOP).discard(PIPELINE);
    await server.runs(SHOP).discard(PIPELINE, false, 'shop-web');
    open(server);
    const group = await within(await screen.findByRole('navigation', { name: 'Runs' })).findByRole('region', { name: 'shop-web' });
    expect(group.querySelector('[aria-expanded]')?.getAttribute('aria-expanded')).toBe('true');
    expect(within(group).getByTitle(busy)).toBeTruthy();
    // shop's chat waits on "your turn": nothing needs you, nothing runs, so it starts folded.
    const shop = within(screen.getByRole('navigation', { name: 'Runs' })).getByRole('region', { name: 'shop' });
    expect(shop.querySelector('[aria-expanded]')?.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('New run: "Also work in…" (api.md §19.3)', () => {
  it('offers the other projects for Just Claude, none ticked; ticked, Start sends them as E11 `projects`', async () => {
    const real = fixtureServer();
    const createRun = vi.fn(real.createRun);
    open({ ...real, createRun });
    const panel = await newRunInShop();
    const also = within(panel).getByRole('group', { name: 'Also work in…' });
    const boxes = within(also).getAllByRole('checkbox');
    expect(boxes.map((b) => b.closest('label')?.textContent?.trim())).toEqual(['TA Tako', 'SW shop-web', 'NO notes', 'BL blog']);
    expect(boxes.every((b) => !(b as HTMLInputElement).checked)).toBe(true);
    expect(also.textContent).toContain('Claude also sees these repos and their agents, and works in their main folders.');
    fireEvent.click(within(also).getByRole('checkbox', { name: 'shop-web' }));
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Show the discount in the cart' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(createRun).toHaveBeenCalledTimes(1));
    expect(createRun.mock.calls[0][0]).toBe(SHOP);
    expect(createRun.mock.calls[0][1].projects).toEqual([SHOP_WEB]);
  });

  it('none ticked: no `projects`; a pipeline in its own worktree has no picker', async () => {
    const real = fixtureServer();
    const createRun = vi.fn(real.createRun);
    open({ ...real, createRun });
    const panel = await newRunInShop();
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Pipe' }), { target: { value: 'bugfix' } });
    expect(within(panel).queryByRole('group', { name: 'Also work in…' })).toBeNull();
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Pipe' }), { target: { value: 'solo' } });
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Anything' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(createRun).toHaveBeenCalledTimes(1));
    expect('projects' in createRun.mock.calls[0][1]).toBe(false);
  });

  it('before Start: ticking a repo whose main folder a run holds says so at once, linking that run; unticked, the line goes', async () => {
    const real = fixtureServer();
    const createRun = vi.fn(real.createRun);
    const server = { ...real, createRun };
    const busy = await real.createRun(SHOP_WEB, { template: 'solo', parameters: { task: 'Fix the cart CSS' }, skipped: [] });
    open(server);
    await within(await runList('shop-web')).findByTitle(busy);
    const panel = await newRunInShop();
    expect(within(panel).queryByRole('alert')).toBeNull(); // shop's own main folder is free
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'shop-web' }));
    const line = await within(panel).findByRole('alert');
    expect(line.textContent).toBe(`Claude is working in shop-web's main folder (${busy}). Wait for its turn to end, or press Stop.`);
    expect(within(line).getByRole('link', { name: busy }).getAttribute('href')).toBe(`?project=${SHOP_WEB}&run=${busy}`);
    expect(createRun).not.toHaveBeenCalled();
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'shop-web' }));
    await waitFor(() => expect(within(panel).queryByRole('alert')).toBeNull());
  });

  it('a chat working with a second repo holds that repo\'s main folder too: New run there says so before Start', async () => {
    const real = fixtureServer();
    const chat = await real.createRun(SHOP, { template: 'solo', parameters: { task: 'Show the discount' }, skipped: [], projects: [SHOP_WEB] });
    open(real);
    await within(await runList('shop')).findByTitle(chat);
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    fireEvent.change(await screen.findByRole('combobox', { name: 'Project' }), { target: { value: SHOP_WEB } });
    const panel = await screen.findByRole('complementary', { name: 'New run in shop-web' });
    await within(panel).findByRole('combobox', { name: 'Pipe' });
    const line = await within(panel).findByRole('alert');
    expect(line.textContent).toBe(`Claude is working in shop-web's main folder (${chat}). Wait for its turn to end, or press Stop.`);
    expect(within(line).getByRole('link', { name: chat }).getAttribute('href')).toBe(`?project=${SHOP}&run=${chat}`);
  });

  it('the other project\'s main folder busy: the 409 is the busy line naming that repo, linking its run in its project', async () => {
    const server = fixtureServer();
    const busy = await server.createRun(SHOP_WEB, { template: 'solo', parameters: { task: 'Fix the cart CSS' }, skipped: [] });
    // shop's pipeline run has results to merge: settled first, so only the chat is left there.
    await server.runs(SHOP).discard(PIPELINE);
    await server.runs(SHOP).discard(PIPELINE, false, 'shop-web');
    open(server);
    await within(await runList('shop-web')).findByTitle(busy);
    const panel = await newRunInShop();
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'shop-web' }));
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Show the discount in the cart' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    const line = await within(panel).findByRole('alert');
    expect(line.textContent).toBe(`Claude is working in shop-web's main folder (${busy}). Wait for its turn to end, or press Stop.`);
    const link = within(line).getByRole('link', { name: busy });
    expect(link.getAttribute('href')).toBe(`?project=${SHOP_WEB}&run=${busy}`);
    fireEvent.click(link);
    await waitFor(() => expect(window.location.search).toBe(`?project=${SHOP_WEB}&run=${busy}`));
  });

  it('the 409 names the run\'s project (run_project): its link opens it there, though no list shows it; without, as before', async () => {
    const real = fixtureServer();
    const text = "Claude is working in shop's main tree (2026-11-28-solo-elsewhere). Wait for its turn to end, or press Stop.";
    let runProject: string | null = SHOP_WEB;
    const createRun = vi.fn(() => Promise.reject(new Refused(409, text, '2026-11-28-solo-elsewhere', null, runProject)));
    open({ ...real, createRun });
    let panel = await newRunInShop();
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Show the discount' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    let link = within(await within(panel).findByRole('alert')).getByRole('link', { name: '2026-11-28-solo-elsewhere' });
    expect(link.getAttribute('href')).toBe(`?project=${SHOP_WEB}&run=2026-11-28-solo-elsewhere`);
    fireEvent.click(link);
    await waitFor(() => expect(window.location.search).toBe(`?project=${SHOP_WEB}&run=2026-11-28-solo-elsewhere`));

    runProject = null; // an older server: the project New run is on
    panel = await newRunInShop();
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Show the discount' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    link = within(await within(panel).findByRole('alert')).getByRole('link', { name: '2026-11-28-solo-elsewhere' });
    expect(link.getAttribute('href')).toBe(`?project=${SHOP}&run=2026-11-28-solo-elsewhere`);
  });
});
