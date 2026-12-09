// Project list hygiene (api.md §9.1, 2026-11-28): E13's `label` tells same-named projects apart wherever a project is
// named; "Remove from list" on a group (E34); "▶ Run" on a pipeline row never wraps.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, type Server } from './data';
import { fixtureServer } from './fixtureSource';
import { showHistory, showPipelines, showRuns } from './fixtures.test-util';

/** The side list's stylesheet as written: jsdom applies no CSS module, and a `?raw` import of one goes through the CSS
 *  pipeline in tests, so the file is read from disk (Node's fs, untyped here: the app has no Node types). */
async function sideListCss(): Promise<string> {
  const fs: { readFileSync: (path: string, encoding: 'utf8') => string } = await import(/* @vite-ignore */ `node:${'fs'}`);
  return fs.readFileSync('src/App.module.css', 'utf8'); // vitest runs in web/
}

const SHOP = '-Users-you-dev-shop';
const BLOG = '-Users-you-dev-blog';
const TAKO = '-Users-you-dev-Tako';
const CHAT = '2026-11-27-solo-add-the-discount-field';
const RUN = '2026-11-27-fullstack-discount';

const open = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} />);
const side = (name: 'Runs' | 'Pipelines' | 'History') => screen.findByRole('navigation', { name });

/** The recorded server where shop and blog are each one of two same-named projects: E13 labels them by their folder. */
function labelled(): Server {
  const real = fixtureServer();
  const labels: Record<string, string> = { [SHOP]: 'shop · dev', [BLOG]: 'blog · dev', [TAKO]: 'Tako · dev' };
  return { ...real, listProjects: async () => (await real.listProjects()).map((p) => ({ ...p, label: labels[p.id] ?? p.label })) };
}

beforeEach(() => window.history.replaceState(null, '', '/'));

describe('a project is named by its label (api.md §9.1)', () => {
  it('group heads in Runs, Pipelines and History say the label, the folder as tooltip; the badge stays the name\'s', async () => {
    open(labelled());
    const runs = within(await side('Runs'));
    const shop = await runs.findByRole('region', { name: 'shop · dev' });
    const head = within(shop).getByRole('button', { expanded: true });
    expect(head.textContent).toContain('shop · dev');
    expect(head.getAttribute('title')).toBe('/Users/you/dev/shop');
    expect(head.querySelector('[data-badge]')?.textContent).toBe('SH');
    expect(runs.queryByRole('region', { name: 'shop' })).toBeNull();

    await showHistory('Tako · dev');
    expect(within(await side('History')).getByRole('region', { name: 'Tako · dev' })).toBeTruthy();
    await showPipelines('shop · dev');
    expect(within(await side('Pipelines')).getByRole('region', { name: 'shop · dev' })).toBeTruthy();
    await showRuns();
  });

  it('New run\'s Project list and its header say the label', async () => {
    open(labelled());
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const project = await screen.findByRole('combobox', { name: 'Project' });
    const shop = within(project).getByRole('option', { name: 'shop · dev' });
    expect(shop.getAttribute('title')).toBe('/Users/you/dev/shop');
    fireEvent.change(project, { target: { value: SHOP } });
    const panel = await screen.findByRole('complementary', { name: 'New run in shop · dev' });
    // The header's picker is the project field (new-run-declutter.md): "new run · SH [shop · dev ▾]".
    expect(within(panel).getByRole('heading', { level: 2 }).textContent).toBe('new run');
    expect(within(panel).getByRole<HTMLSelectElement>('combobox', { name: 'Project' }).selectedOptions[0].textContent).toBe('shop · dev');
    expect(within(panel).getByRole('banner').querySelector('[data-badge]')?.textContent).toBe('SH');
  });

  it('a run\'s tab tooltip and its header say the label; the header keeps the folder as tooltip', async () => {
    window.history.replaceState(null, '', `/?project=${SHOP}&run=${RUN}`);
    open(labelled());
    const tab = await screen.findByRole('tab', { name: /^shop · dev, shop-web · / });
    expect(tab.getAttribute('title')).toBe(`shop · dev, shop-web · ${RUN}`);
    await waitFor(() => expect(document.querySelector('main > header')).not.toBeNull());
    const home = document.querySelector<HTMLElement>('main > header [data-head-row="run"]')!.firstElementChild as HTMLElement;
    expect(home.textContent).toBe('SH shop · dev');
    expect(home.getAttribute('title')).toBe('/Users/you/dev/shop');
  });

  it('a server without `label`: the name', async () => {
    const real = fixtureServer();
    // As an older server answers E13: no label field (parse.ts falls back to the name).
    const projects = await real.listProjects();
    expect(projects.every((p) => p.label === p.name)).toBe(true);
    open(real);
    expect(await within(await side('Runs')).findByRole('region', { name: 'shop' })).toBeTruthy();
  });
});

describe('"Remove from list" (E34)', () => {
  it('⋯ on a group opens a menu that says how to get it back; Remove drops the group at once, its tabs close, New run no longer lists it', async () => {
    const real = fixtureServer();
    await real.runs(SHOP).control(CHAT, 'stop'); // nothing of shop is running, waiting or paused now
    const hideProject = vi.fn(real.hideProject);
    window.history.replaceState(null, '', `/?project=${SHOP}&run=${RUN}`);
    open({ ...real, hideProject });
    const runs = within(await side('Runs'));
    const shop = await runs.findByRole('region', { name: 'shop' });
    await screen.findByRole('tab', { name: /^shop, shop-web · / });
    const more = within(shop).getByRole('button', { name: 'More for shop' });
    expect(more.getAttribute('aria-haspopup')).toBe('menu');
    fireEvent.click(more);
    const menu = within(shop).getByRole('menu', { name: 'shop' });
    expect(menu.textContent).toContain('You can add it again with Add project…');
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Remove from list' }));
    await waitFor(() => expect(runs.queryByRole('region', { name: 'shop' })).toBeNull());
    expect(hideProject.mock.calls).toEqual([[SHOP]]);
    expect(screen.queryByRole('tab', { name: /^shop, shop-web · / })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
    const project = await screen.findByRole('combobox', { name: 'Project' });
    expect(within(project).queryByRole('option', { name: 'shop' })).toBeNull();

    // Add project… with its path lists it again (E14), and its group comes back.
    fireEvent.change(project, { target: { value: '#add' } });
    fireEvent.change(await screen.findByRole('combobox', { name: /path/i }), { target: { value: '~/dev/shop' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await runs.findByRole('region', { name: 'shop' })).toBeTruthy();
  });

  it('refused (409): the server\'s words under the head, the group stays; Escape closes the menu without sending', async () => {
    const real = fixtureServer();
    const hideProject = vi.fn(real.hideProject);
    open({ ...real, hideProject });
    const shop = await within(await side('Runs')).findByRole('region', { name: 'shop' });
    fireEvent.click(within(shop).getByRole('button', { name: 'More for shop' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(within(shop).queryByRole('menu')).toBeNull();
    expect(hideProject).not.toHaveBeenCalled();

    fireEvent.click(within(shop).getByRole('button', { name: 'More for shop' }));
    fireEvent.click(within(shop).getByRole('menuitem', { name: 'Remove from list' }));
    const alert = await within(shop).findByRole('alert');
    expect(alert.textContent).toBe(
      `shop has runs that are running, waiting or paused (${CHAT}). Stop them or let them finish, then remove it from the list.`,
    );
    expect(within(await side('Runs')).getByRole('region', { name: 'shop' })).toBeTruthy();
    expect(within(shop).queryByRole('menu')).toBeNull();
  });

  it('the server\'s own folder stays (409 in plain words), from the Pipelines view too', async () => {
    const real = fixtureServer();
    open({ ...real, hideProject: vi.fn(() => Promise.reject(new Refused(409, 'Tako was started on Tako (--repo), so it stays in the list.'))) });
    await showPipelines('Tako');
    const tako = within(await side('Pipelines')).getByRole('region', { name: 'Tako' });
    fireEvent.click(within(tako).getByRole('button', { name: 'More for Tako' }));
    fireEvent.click(within(tako).getByRole('menuitem', { name: 'Remove from list' }));
    expect((await within(tako).findByRole('alert')).textContent).toBe('Tako was started on Tako (--repo), so it stays in the list.');
  });
});

describe('"▶ Run" on a pipeline row', () => {
  it('is one line at any width: a row with nowrap, never the column every side-list button is; the name wraps, never cut', async () => {
    const css = await sideListCss();
    const rule = /\.runs \.pipelines \.pipelineActions > \.pipelineRun \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/flex-direction:\s*row/);
    expect(rule).toMatch(/white-space:\s*nowrap/);
    expect(rule).toMatch(/flex:\s*none/);
    // Maintainer 2026-12-09: the whole name, wrapped (line 1), the actions on line 2.
    const name = /\.pipelineName \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(name).not.toMatch(/text-overflow|white-space:\s*nowrap/);
    expect(name).toMatch(/overflow-wrap:\s*anywhere/);
  });
});
