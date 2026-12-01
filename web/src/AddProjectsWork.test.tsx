// ADR-034 (api.md §35.4): "Add projects" behind its three doors, on the recorded server (fixtures/folders.json).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, type Server } from './data';
import { fixtureServer } from './fixtureSource';

const SHOP = '-Users-you-dev-shop';
const SHOP_WEB = '-Users-you-dev-shop-web';

const open = (server: Server = fixtureServer()) => render(<App connectTo={() => Promise.resolve(server)} />);
const field = () => screen.findByRole('combobox', { name: 'Add project by path' });
const options = async () => within(await screen.findByRole('listbox', { name: 'Folders' })).getAllByRole('option').map((o) => o.textContent);
/** New run on a project, through the head's New run. */
const newRunIn = async (id: string, name: string) => {
  fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
  fireEvent.change(await screen.findByRole('combobox', { name: 'Project' }), { target: { value: id } });
  const panel = await screen.findByRole('complementary', { name: `New run in ${name}` });
  await within(panel).findByRole('combobox', { name: 'Pipe' });
  return panel;
};

beforeEach(() => window.history.replaceState(null, '', '/'));

describe('the path field (api.md §35.4)', () => {
  it('"+ Add project" in the side head opens it; empty, it starts at ~ and the listed projects\' parent folder', async () => {
    open();
    const add = await screen.findByRole('button', { name: '+ Add project' });
    expect(screen.queryByRole('region', { name: 'Add projects' })).toBeNull();
    fireEvent.click(add);
    const input = await field();
    expect(document.activeElement).toBe(input);
    expect(await options()).toEqual(['~/', '/Users/you/dev/']);
    // ↓ ↓ Enter enters the second start point; E56 lists that folder.
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-activedescendant')).toBe(within(screen.getByRole('listbox', { name: 'Folders' })).getAllByRole('option')[1].id);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect((input as HTMLInputElement).value).toBe('/Users/you/dev/');
    await waitFor(async () => expect(await options()).toContain('shop-docs/'));
    // Escape closes the panel.
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Add projects' })).toBeNull();
  });

  it('completes from E56: repos and listed ones marked, Tab completes, / enters, Enter on a repo adds it and New run opens on it', async () => {
    const real = fixtureServer();
    const folders = vi.fn(real.folders);
    open({ ...real, folders });
    fireEvent.click(await screen.findByRole('button', { name: '+ Add project' }));
    const input = await field();
    fireEvent.change(input, { target: { value: '~/dev/shop-' } });
    await waitFor(async () => expect(await options()).toEqual(['shop-api repo', 'shop-billing repo', 'shop-docs/', 'shop-search repo', 'shop-web repo listed']));
    expect(folders).toHaveBeenLastCalledWith({ path: '~/dev', prefix: 'shop-' });
    // Narrowed at once while E56 is asked again.
    fireEvent.change(input, { target: { value: '~/dev/shop-s' } });
    expect(await options()).toEqual(['shop-search repo']);
    fireEvent.keyDown(input, { key: 'Tab' });
    expect((input as HTMLInputElement).value).toBe('~/dev/shop-search');
    fireEvent.change(input, { target: { value: '~/dev/shop-b' } });
    await waitFor(async () => expect(await options()).toEqual(['shop-billing repo']));
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    const panel = await screen.findByRole('complementary', { name: 'New run in shop-billing' });
    expect(within(panel).getByRole<HTMLSelectElement>('combobox', { name: 'Project' }).value).toBe('-Users-you-dev-shop-billing');
    expect(screen.queryByRole('region', { name: 'Add projects' })).toBeNull();
  });

  it('a folder that is not there says so quietly; Enter on a folder enters it', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: '+ Add project' }));
    const input = await field();
    fireEvent.change(input, { target: { value: '~/dvv/x' } });
    expect(await screen.findByText('No folder /Users/you/dvv.')).toBeTruthy();
    fireEvent.change(input, { target: { value: '~/d' } });
    // Case-blind, by name.
    await waitFor(async () => expect(await options()).toEqual(['Desktop/', 'Documents/', 'dev/']));
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect((input as HTMLInputElement).value).toBe('~/dev/');
  });
});

describe('siblings (api.md §35.4 #2)', () => {
  it('from New run\'s project list: repos next to the chosen project, "Only shop-*" on, listed greyed; Add selected sends one E14', async () => {
    const real = fixtureServer();
    const addProjects = vi.fn(real.addProjects);
    open({ ...real, addProjects });
    const panel = await newRunIn(SHOP_WEB, 'shop-web');
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Project' }), { target: { value: '#add' } });
    const add = await within(panel).findByRole('region', { name: 'Add projects' });
    expect(within(add).getByRole<HTMLSelectElement>('combobox', { name: 'Next to' }).value).toBe(SHOP_WEB);
    const only = within(add).getByRole<HTMLInputElement>('switch', { name: 'Only shop-*' });
    expect(only.checked).toBe(true);
    const list = await within(add).findByRole('list', { name: 'Repos next to shop-web' });
    const rows = () => within(within(add).getByRole('list', { name: 'Repos next to shop-web' })).getAllByRole<HTMLInputElement>('checkbox');
    expect(rows().map((b) => b.closest('label')?.textContent)).toEqual(['shop-api', 'shop-billing', 'shop-search', 'shop-web listed']);
    const web = within(list).getByRole<HTMLInputElement>('checkbox', { name: /^shop-web/ });
    expect([web.checked, web.disabled]).toEqual([true, true]);
    // The switch off: every repo in the parent.
    fireEvent.click(only);
    await waitFor(() => expect(rows().map((b) => b.closest('label')?.textContent?.split(' ')[0])).toEqual(
      ['Tako', 'blog', 'notes', 'shop', 'shop-api', 'shop-billing', 'shop-search', 'shop-web'],
    ));
    fireEvent.click(only);
    await waitFor(() => expect(rows()).toHaveLength(4));
    const button = within(add).getByRole('button', { name: 'Add selected (0)' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(list).getByRole('checkbox', { name: 'shop-billing' }));
    fireEvent.click(within(list).getByRole('checkbox', { name: 'shop-search' }));
    fireEvent.click(within(add).getByRole('button', { name: 'Add selected (2)' }));
    expect((await within(add).findByRole('status')).textContent).toBe('Added shop-billing, shop-search');
    expect(addProjects.mock.calls).toEqual([[['/Users/you/dev/shop-billing', '/Users/you/dev/shop-search']]]);
    // New run stays where it was; its list has them; the rows read listed now.
    const picker = within(panel).getByRole<HTMLSelectElement>('combobox', { name: 'Project' });
    expect(picker.value).toBe(SHOP_WEB);
    expect([...picker.options].map((o) => o.textContent)).toEqual(['Tako', 'shop', 'shop-web', 'notes', 'blog', 'shop-billing', 'shop-search', 'Add project…']);
    await waitFor(() => expect(within(list).getByRole<HTMLInputElement>('checkbox', { name: /^shop-billing/ }).disabled).toBe(true));
  });

  it('refused, nothing is added and the server\'s words show under the list', async () => {
    const real = fixtureServer();
    const words = '/Users/you/dev/shop-search is not a git repository (it has no .git folder).';
    open({ ...real, addProjects: () => Promise.reject(new Refused(400, words)) });
    fireEvent.click(await screen.findByRole('button', { name: '+ Add project' }));
    const add = await screen.findByRole('region', { name: 'Add projects' });
    // Next to the active tab's project.
    await waitFor(() => expect(within(add).getByRole<HTMLSelectElement>('combobox', { name: 'Next to' }).value).toBe('-Users-you-dev-Tako'));
    fireEvent.change(within(add).getByRole('combobox', { name: 'Next to' }), { target: { value: SHOP_WEB } });
    fireEvent.click(await within(add).findByRole('checkbox', { name: 'shop-search' }));
    fireEvent.click(within(add).getByRole('button', { name: 'Add selected (1)' }));
    expect((await within(add).findByRole('alert')).textContent).toBe(words);
    expect(within(add).getByRole<HTMLInputElement>('checkbox', { name: 'shop-search' }).checked).toBe(true);
    expect(within(add).queryByRole('status')).toBeNull();
  });
});

describe('"Also work in…" (api.md §35.4)', () => {
  it('"+ Add repo…" is its last row; added there, the new repo is ticked, and Escape leaves New run open', async () => {
    const real = fixtureServer();
    const createRun = vi.fn(real.createRun);
    open({ ...real, createRun });
    const panel = await newRunIn(SHOP, 'shop');
    const also = within(panel).getByRole('group', { name: 'Also work in…' });
    fireEvent.click(within(also).getByRole('button', { name: '+ Add repo…' }));
    let add = await within(also).findByRole('region', { name: 'Add projects' });
    fireEvent.keyDown(within(add).getByRole('combobox', { name: 'Add project by path' }), { key: 'Escape' });
    expect(within(also).queryByRole('region', { name: 'Add projects' })).toBeNull();
    expect(screen.getByRole('complementary', { name: 'New run in shop' })).toBeTruthy();

    fireEvent.click(within(also).getByRole('button', { name: '+ Add repo…' }));
    add = await within(also).findByRole('region', { name: 'Add projects' });
    // shop has no prefix: every repo next to it, no switch.
    const list = await within(add).findByRole('list', { name: 'Repos next to shop' });
    expect(within(add).queryByRole('switch')).toBeNull();
    fireEvent.click(within(list).getByRole('checkbox', { name: 'shop-api' }));
    fireEvent.click(within(add).getByRole('button', { name: 'Add selected (1)' }));
    await waitFor(() => expect(within(also).queryByRole('region', { name: 'Add projects' })).toBeNull());
    expect(within(also).getByRole<HTMLInputElement>('checkbox', { name: 'shop-api' }).checked).toBe(true);

    // A path typed there and Enter: added and ticked too; Enter does not start the run.
    fireEvent.click(within(also).getByRole('button', { name: '+ Add repo…' }));
    const input = await within(also).findByRole('combobox', { name: 'Add project by path' });
    fireEvent.change(input, { target: { value: '~/dev/shop-search' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(within(also).getByRole<HTMLInputElement>('checkbox', { name: 'shop-search' }).checked).toBe(true));
    expect(screen.getByRole('complementary', { name: 'New run in shop' })).toBeTruthy();

    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Show the discount' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(createRun).toHaveBeenCalledTimes(1));
    expect(createRun.mock.calls[0][1].projects).toEqual(['-Users-you-dev-shop-api', '-Users-you-dev-shop-search']);
  });
});

describe('review fixes (2026-12-01)', () => {
  it('"+ Add repo…" next to shop-web: its unlisted shop-* repos come ticked, Add selected focused; one click adds and ticks them', async () => {
    const real = fixtureServer();
    const addProjects = vi.fn(real.addProjects);
    open({ ...real, addProjects });
    const panel = await newRunIn(SHOP_WEB, 'shop-web');
    const also = within(panel).getByRole('group', { name: 'Also work in…' });
    fireEvent.click(within(also).getByRole('button', { name: '+ Add repo…' }));
    const add = await within(also).findByRole('region', { name: 'Add projects' });
    const button = await within(add).findByRole('button', { name: 'Add selected (3)' });
    await waitFor(() => expect(document.activeElement).toBe(button));
    // Siblings first, then the path field.
    const list = within(add).getByRole('list', { name: 'Repos next to shop-web' });
    expect(list.compareDocumentPosition(within(add).getByRole('combobox', { name: 'Add project by path' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button);
    await waitFor(() => expect(within(also).queryByRole('region', { name: 'Add projects' })).toBeNull());
    expect(addProjects.mock.calls).toEqual([[['/Users/you/dev/shop-api', '/Users/you/dev/shop-billing', '/Users/you/dev/shop-search']]]);
    for (const name of ['shop-api', 'shop-billing', 'shop-search']) {
      expect(within(also).getByRole<HTMLInputElement>('checkbox', { name }).checked).toBe(true);
    }
  });

  it('Escape anywhere in the panel closes the panel only; New run and its task stay', async () => {
    open();
    const panel = await newRunIn(SHOP, 'shop');
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Keep me' } });
    const also = within(panel).getByRole('group', { name: 'Also work in…' });
    fireEvent.click(within(also).getByRole('button', { name: '+ Add repo…' }));
    const add = await within(also).findByRole('region', { name: 'Add projects' });
    fireEvent.keyDown(within(add).getByRole('combobox', { name: 'Next to' }), { key: 'Escape' });
    expect(within(also).queryByRole('region', { name: 'Add projects' })).toBeNull();
    expect(screen.getByRole('complementary', { name: 'New run in shop' })).toBeTruthy();
    expect(within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' }).value).toBe('Keep me');
  });

  it('Tab completes the part all matches share, then lets the focus move on', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: '+ Add project' }));
    const input = await field();
    fireEvent.change(input, { target: { value: '~/dev/sh' } });
    await waitFor(async () => expect(await options()).toHaveLength(6));
    expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(false); // default prevented: it completed
    expect((input as HTMLInputElement).value).toBe('~/dev/shop');
    await waitFor(async () => expect(await options()).toHaveLength(6));
    expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(true); // nothing to add: Tab moves on
    expect((input as HTMLInputElement).value).toBe('~/dev/shop');
  });

  it('listed repos are greyed in the list too; Enter on one says it is listed; a refusal goes as soon as one types', async () => {
    const real = fixtureServer();
    const addProject = vi.fn(real.addProject);
    open({ ...real, addProject });
    fireEvent.click(await screen.findByRole('button', { name: '+ Add project' }));
    const input = await field();
    fireEvent.change(input, { target: { value: '~/dev/shop-' } });
    await waitFor(async () => expect(await options()).toHaveLength(5));
    const web = within(screen.getByRole('listbox', { name: 'Folders' })).getByRole('option', { name: /^shop-web/ });
    expect(web.className).toContain('listed');
    fireEvent.click(web);
    expect((await screen.findByRole('status')).textContent).toBe('shop-web is already listed');
    expect(addProject).not.toHaveBeenCalled();
    expect(screen.queryByRole('complementary', { name: /^New run in / })).toBeNull();

    fireEvent.change(input, { target: { value: '~/dev/shop-docs' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect((await screen.findByRole('alert')).textContent).toBe('/Users/you/dev/shop-docs is not a git repository (it has no .git folder).');
    fireEvent.change(input, { target: { value: '~/dev/shop-doc' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('after Add selected the added rows read listed at once, from E14\'s answer', async () => {
    const real = fixtureServer();
    let added = false;
    open({
      ...real,
      // E56 for siblings never answers after the add: what shows comes from E14.
      folders: (q) => (added && q.repos ? new Promise(() => {}) : real.folders(q)),
      addProjects: async (paths) => {
        const answer = await real.addProjects(paths);
        added = true;
        return answer;
      },
    });
    const panel = await newRunIn(SHOP_WEB, 'shop-web');
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Project' }), { target: { value: '#add' } });
    const add = await within(panel).findByRole('region', { name: 'Add projects' });
    fireEvent.click(await within(add).findByRole('checkbox', { name: 'shop-billing' }));
    fireEvent.click(within(add).getByRole('button', { name: 'Add selected (1)' }));
    await within(add).findByRole('status');
    const row = within(add).getByRole<HTMLInputElement>('checkbox', { name: /^shop-billing/ });
    expect([row.checked, row.disabled, row.closest('label')?.textContent]).toEqual([true, true, 'shop-billing listed']);
  });
});

describe('recheck (2026-12-01)', () => {
  it('closed, the focus goes back to the door that opened it', async () => {
    open();
    const side = await screen.findByRole('button', { name: '+ Add project' });
    fireEvent.click(side);
    fireEvent.keyDown(await field(), { key: 'Escape' });
    expect(document.activeElement).toBe(side);

    const panel = await newRunIn(SHOP, 'shop');
    const also = within(panel).getByRole('group', { name: 'Also work in…' });
    fireEvent.click(within(also).getByRole('button', { name: '+ Add repo…' }));
    fireEvent.keyDown(await within(also).findByRole('combobox', { name: 'Add project by path' }), { key: 'Escape' });
    expect(document.activeElement).toBe(within(also).getByRole('button', { name: '+ Add repo…' }));

    const picker = within(panel).getByRole('combobox', { name: 'Project' });
    fireEvent.change(picker, { target: { value: '#add' } });
    fireEvent.keyDown(await within(panel).findByRole('combobox', { name: 'Add project by path' }), { key: 'Escape' });
    expect(document.activeElement).toBe(picker);
  });

  it('"Next to" has no empty choice once a project is listed', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: '+ Add project' }));
    const add = await screen.findByRole('region', { name: 'Add projects' });
    const next = within(add).getByRole<HTMLSelectElement>('combobox', { name: 'Next to' });
    expect([...next.options].map((o) => o.textContent)).toEqual(['Tako', 'shop', 'shop-web', 'notes', 'blog']);
  });

  it('Tab keeps the letters typed', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: '+ Add project' }));
    const input = await field();
    fireEvent.change(input, { target: { value: '~/DE' } });
    await waitFor(async () => expect(await options()).toEqual(['Desktop/', 'dev/']));
    fireEvent.change(input, { target: { value: '~/DEV' } });
    await waitFor(async () => expect(await options()).toEqual(['dev/']));
    fireEvent.keyDown(input, { key: 'Tab' });
    expect((input as HTMLInputElement).value).toBe('~/DEV/');
  });
});

describe('closing New run never loses work', () => {
  it('a task typed, Escape twice (the panel, then New run): reopened, the task is back; Discard draft starts afresh', async () => {
    open();
    const panel = await newRunIn(SHOP, 'shop');
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Keep me' } });
    const also = within(panel).getByRole('group', { name: 'Also work in…' });
    fireEvent.click(within(also).getByRole('button', { name: '+ Add repo…' }));
    fireEvent.keyDown(await within(also).findByRole('combobox', { name: 'Add project by path' }), { key: 'Escape' });
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('complementary', { name: /^New run in / })).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'New run' }));
    const again = await screen.findByRole('complementary', { name: 'New run in shop' });
    expect(within(again).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' }).value).toBe('Keep me');
    // The close button keeps it too.
    fireEvent.click(within(again).getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'New run' }));
    const third = await screen.findByRole('complementary', { name: 'New run in shop' });
    expect(within(third).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' }).value).toBe('Keep me');

    fireEvent.click(within(third).getByRole('button', { name: 'Discard draft' }));
    const fresh = await screen.findByRole('complementary', { name: 'New run in shop' });
    await waitFor(() => expect(within(fresh).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' }).value).toBe(''));
    expect(within(fresh).queryByRole('button', { name: 'Discard draft' })).toBeNull();
    // Nothing typed: closing drops it, as before.
    fireEvent.click(within(fresh).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('complementary', { name: /^New run in / })).toBeNull());
  });

  it('Start clears the draft', async () => {
    open();
    const panel = await newRunIn(SHOP, 'shop');
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Task' }), { target: { value: 'Ship it' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(screen.queryByRole('complementary', { name: /^New run in / })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'New run' }));
    const next = await screen.findByRole('complementary', { name: /^New run in / });
    expect(within(next).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' }).value).toBe('');
  });
});
