// A run from a Linear ticket, and the ticket pinned on a run (api.md §26.8, §28.8), on the recorded server.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { Server } from './data';
import { fixtureServer } from './fixtureSource';
import { NOT_A_TICKET } from './linear';
import { LinearKeyForm, TicketChip } from './LinearTicket';

const SHOP = '-Users-you-dev-shop';
const URL = 'https://linear.app/acme/issue/SHOP-42/add-a-discount-field-to-the-cart';
const TITLE = 'Add a discount field to the cart';
const KEY = 'lin_api_SecretKey1234567890';

const open = (server: Server = fixtureServer()) => render(<App connectTo={() => Promise.resolve(server)} />);

/** New run in shop, Just Claude chosen. */
async function newRunInShop() {
  fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
  const picker = within(await screen.findByRole('complementary', { name: /^New run in / })).getByRole('combobox', { name: 'Project' });
  fireEvent.change(picker, { target: { value: SHOP } });
  const panel = await screen.findByRole('complementary', { name: 'New run in shop' });
  await within(panel).findByRole('combobox', { name: 'Pipe' });
  return panel;
}

/** "From a ticket…", then `ref` pasted into its field. */
function paste(panel: HTMLElement, ref: string) {
  const from = within(panel).queryByRole('button', { name: 'From a ticket…' });
  if (from) fireEvent.click(from);
  fireEvent.paste(within(panel).getByRole('textbox', { name: 'Linear or Jira URL, or an id' }), { clipboardData: { getData: () => ref } });
}

/** The recorded server with only Linear set up: a bare id goes to Linear (api.md §28.2). */
async function linearOnly(server: Server = fixtureServer()) {
  await server.saveJiraKey({ site: 'example.atlassian.net', token: null });
  return server;
}

const task = (panel: HTMLElement) => within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' });

describe('New run from a Linear ticket (api.md §26.8)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('with a key: the chip shows title and state, the task is prefilled, the run is named after the ticket and carries it', async () => {
    const server = fixtureServer();
    const create = vi.spyOn(server, 'createRun');
    open(server);
    const panel = await newRunInShop();
    paste(panel, `${URL}?focus=1`);
    const chip = await within(panel).findByRole('link', { name: `SHOP-42 · ${TITLE} · In Progress` });
    expect(chip.getAttribute('href')).toBe(URL);
    expect(chip.getAttribute('target')).toBe('_blank');
    expect(chip.getAttribute('rel')).toBe('noopener noreferrer');
    const line = `Linear SHOP-42: ${TITLE}. Read the ticket with the Linear tools (${URL}), then plan the change.`;
    await waitFor(() => expect(task(panel).value).toBe(line));
    expect(document.activeElement).toBe(task(panel));
    expect(task(panel).selectionStart).toBe(line.length);
    expect(within(panel).queryByRole('button', { name: 'Add a Linear API key to see titles' })).toBeNull();

    fireEvent.change(task(panel), { target: { value: `${line} Keep it small.` } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][1].ticket).toBe(`${URL}?focus=1`);
    expect(create.mock.calls[0][1].parameters.task).toBe(`${line} Keep it small.`);
    const id = await create.mock.results[0].value;
    expect(id).toMatch(/-solo-shop-42-add-a-discount$/);
    const started = (await server.runs(SHOP).loadRun(id)).events.find((e) => e.type === 'run-started');
    expect(started?.type === 'run-started' && started.ticket).toEqual({ tracker: 'linear', id: 'SHOP-42', url: URL, title: TITLE, state: 'In Progress' });
    // The new run's row and tab show the ticket.
    const row = within(await screen.findByRole('list', { name: 'Runs in shop' })).getByTitle(id).closest('li') as HTMLElement;
    expect(within(row).getByText('SHOP-42 · In Progress')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByRole('tab').some((t) => t.getAttribute('aria-label')?.includes(`SHOP-42 ${id}`))).toBe(true));
  });

  it('"From a ticket…" stays on the Task line; the field it opens sits under the task box', async () => {
    open();
    const panel = await newRunInShop();
    fireEvent.click(within(panel).getByRole('button', { name: 'From a ticket…' }));
    expect(within(panel).queryByRole('button', { name: 'From a ticket…' })).toBeNull();
    const field = within(panel).getByRole('textbox', { name: 'Linear or Jira URL, or an id' });
    expect(task(panel).compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.activeElement).toBe(field);
  });

  it('a written task keeps its words under the line; a second ticket replaces the first line', async () => {
    open(await linearOnly());
    const panel = await newRunInShop();
    fireEvent.change(task(panel), { target: { value: 'Keep the old price visible.' } });
    paste(panel, 'shop-7');
    await waitFor(() => expect(task(panel).value).toBe('Linear SHOP-7. Read the ticket with the Linear tools, then plan the change.\nKeep the old price visible.'));
    expect(await within(panel).findByText('Linear has no ticket SHOP-7 this key can see.')).toBeTruthy();
    paste(panel, URL);
    await waitFor(() => expect(task(panel).value).toBe(`Linear SHOP-42: ${TITLE}. Read the ticket with the Linear tools (${URL}), then plan the change.\nKeep the old price visible.`));
  });

  it('not a ticket: the server\'s words, and nothing is sent', async () => {
    const server = fixtureServer();
    const create = vi.spyOn(server, 'createRun');
    open(server);
    const panel = await newRunInShop();
    paste(panel, 'https://linear.app/acme/project/foo-1a2b3c');
    expect((await within(panel).findByRole('alert')).textContent).toBe(NOT_A_TICKET);
    fireEvent.change(task(panel), { target: { value: 'Anything' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][1].ticket).toBeUndefined();
  });

  it('Linear unreachable: the chip has the id, the task its line, the error is said quietly; Start still sends the ticket', async () => {
    const real = fixtureServer();
    const error = 'Linear could not be reached (timeout after 5 s).';
    const server: Server = { ...real, ticket: async () => ({ tracker: 'linear', credentials: true, ticket: { tracker: 'linear', id: 'SHOP-42', url: null }, checked: null, error }) };
    const create = vi.spyOn(server, 'createRun');
    open(server);
    const panel = await newRunInShop();
    paste(panel, 'SHOP-42');
    expect((await within(panel).findByRole('status')).textContent).toBe(error);
    expect(within(panel).getByText('SHOP-42')).toBeTruthy();
    await waitFor(() => expect(task(panel).value).toBe('Linear SHOP-42. Read the ticket with the Linear tools, then plan the change.'));
    fireEvent.change(task(panel), { target: { value: `${task(panel).value}fix it.` } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][1].ticket).toBe('SHOP-42');
  });

  it('without a key: the id alone, and a quiet line opens the key form; saved, the title comes', async () => {
    const server = await linearOnly();
    await server.saveLinearKey(null);
    open(server);
    const panel = await newRunInShop();
    paste(panel, 'SHOP-42');
    expect(await within(panel).findByText('SHOP-42')).toBeTruthy();
    expect(within(panel).queryByRole('link', { name: /SHOP-42/ })).toBeNull(); // a bare id names no workspace
    await waitFor(() => expect(task(panel).value).toBe('Linear SHOP-42. Read the ticket with the Linear tools, then plan the change.'));
    fireEvent.click(within(panel).getByRole('button', { name: 'Add a Linear API key to see titles' }));
    const form = within(panel).getByRole('group', { name: 'Linear API key' });
    expect(within(form).getByText(/Stored only on this computer/)).toBeTruthy();
    expect(within(form).getByRole('link', { name: 'Create a key in Linear ↗' }).getAttribute('href')).toBe('https://linear.app/settings/account/security');
    fireEvent.change(within(form).getByLabelText('Linear API key'), { target: { value: KEY } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(await within(panel).findByRole('link', { name: `SHOP-42 · ${TITLE} · In Progress` })).toBeTruthy();
    await waitFor(() => expect(task(panel).value).toBe(`Linear SHOP-42: ${TITLE}. Read the ticket with the Linear tools (${URL}), then plan the change.`));
    expect(document.body.textContent).not.toContain(KEY);
  });
});

describe('the ticket on a started run (api.md §26.6, §26.8)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${SHOP}&run=solo-linear-ticket`));
  const header = async () => (await screen.findAllByRole('banner'))[0];
  const menu = async () => {
    fireEvent.click(within(await header()).getByRole('button', { name: 'Ticket' }));
    return within(await screen.findByRole('menu', { name: 'Ticket' }));
  };

  it('the header shows the full chip, linked; the row shows id and state; the tab the id', async () => {
    open();
    const head = await header();
    const chip = await within(head).findByRole('link', { name: `SHOP-42 · ${TITLE} · In Progress` });
    expect(chip.getAttribute('target')).toBe('_blank');
    const row = within(await screen.findByRole('list', { name: 'Runs in shop' })).getByTitle('solo-linear-ticket').closest('li') as HTMLElement;
    expect(within(row).getByText('SHOP-42 · In Progress')).toBeTruthy();
    expect(screen.getByRole('tab', { selected: true }).getAttribute('aria-label')).toContain('SHOP-42 solo-linear-ticket');
  });

  it('the menu button says Ticket with a ticket pinned too; E44\'s error heads the menu', async () => {
    const real = fixtureServer();
    const error = 'Linear refused the key. Add a new one.';
    const server: Server = { ...real, ticket: async () => ({ tracker: 'linear', credentials: true, ticket: null, checked: null, error }) };
    open(server);
    const head = await header();
    await within(head).findByRole('link', { name: /^SHOP-42/ });
    expect(within(head).getByRole('button', { name: 'Ticket' }).textContent).toBe('Ticket ▾');
    const items = await menu();
    expect((await items.findByRole('status')).textContent).toBe(error);
    expect(items.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Change ticket…', 'Remove ticket', 'Linear API key…', 'Jira tokens…']);
  });

  it('opening the tab refreshes title and state through E44', async () => {
    const server = fixtureServer();
    const ask = vi.spyOn(server, 'ticket');
    open(server);
    await within(await header()).findByRole('link', { name: /^SHOP-42/ });
    await waitFor(() => expect(ask).toHaveBeenCalledWith(URL));
  });

  it('Change ticket…, Remove ticket and Pin ticket… write run-ticket (E41)', async () => {
    const server = await linearOnly();
    open(server);
    await within(await header()).findByRole('link', { name: /^SHOP-42/ });
    fireEvent.click((await menu()).getByRole('menuitem', { name: 'Change ticket…' }));
    fireEvent.change(within(await header()).getByRole('textbox', { name: 'Linear or Jira URL, or an id' }), { target: { value: 'shop-43' } });
    fireEvent.click(within(await header()).getByRole('button', { name: 'Change' }));
    // No link without a URL; the key sees no SHOP-43, so no title either.
    await waitFor(async () => expect(within(await header()).getByText('SHOP-43')).toBeTruthy());
    await waitFor(() => expect(screen.getByRole('tab', { selected: true }).getAttribute('aria-label')).toContain('SHOP-43 solo-linear-ticket'));

    fireEvent.click((await menu()).getByRole('menuitem', { name: 'Remove ticket' }));
    await waitFor(async () => expect(within(await header()).queryByText('SHOP-43')).toBeNull());
    const events = (await server.runs(SHOP).loadRun('solo-linear-ticket')).events;
    expect(events.slice(-2).map((e) => e.type === 'run-ticket' && e.ticket?.id)).toEqual(['SHOP-43', undefined]);

    fireEvent.click((await menu()).getByRole('menuitem', { name: 'Pin ticket…' }));
    fireEvent.change(within(await header()).getByRole('textbox', { name: 'Linear or Jira URL, or an id' }), { target: { value: 'not a ticket' } });
    fireEvent.click(within(await header()).getByRole('button', { name: 'Pin' }));
    expect((await within(await header()).findByRole('alert')).textContent).toBe(NOT_A_TICKET);
    fireEvent.change(within(await header()).getByRole('textbox', { name: 'Linear or Jira URL, or an id' }), { target: { value: URL } });
    fireEvent.click(within(await header()).getByRole('button', { name: 'Pin' }));
    expect(await within(await header()).findByRole('link', { name: `SHOP-42 · ${TITLE} · In Progress` })).toBeTruthy();
  });

  it('a ready run offers only the credentials in the menu: its ticket goes with Start (E4)', async () => {
    window.history.replaceState(null, '', '/?project=-Users-you-dev-Tako&run=bugfix-tkt-1288');
    const server = await linearOnly();
    const start = vi.spyOn(server.runs('-Users-you-dev-Tako'), 'start');
    open(server);
    const items = (await menu()).getAllByRole('menuitem').map((b) => b.textContent);
    expect(items).toEqual(['Linear API key…', 'Jira tokens…']);
    fireEvent.keyDown(document, { key: 'Escape' });
    const panel = await screen.findByRole('complementary', { name: /^Start / });
    paste(panel, 'SHOP-42');
    expect(await within(panel).findByRole('link', { name: `SHOP-42 · ${TITLE} · In Progress` })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(start).toHaveBeenCalled());
    expect(start.mock.calls[0][1].ticket).toBe('SHOP-42');
  });

  it('Linear API key…: a saved key shows only as a mask; Remove and Save go to E40', async () => {
    const server = fixtureServer();
    const save = vi.spyOn(server, 'saveLinearKey');
    open(server);
    fireEvent.click((await menu()).getByRole('menuitem', { name: 'Linear API key…' }));
    let form = within(await screen.findByRole('group', { name: 'Linear API key' }));
    expect(await form.findByText('lin_api_••••••••')).toBeTruthy();
    fireEvent.click(form.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(null));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Linear API key' })).toBeNull());

    fireEvent.click((await menu()).getByRole('menuitem', { name: 'Linear API key…' }));
    form = within(await screen.findByRole('group', { name: 'Linear API key' }));
    await waitFor(() => expect(form.getByLabelText('Linear API key')).toBeTruthy());
    expect(form.queryByRole('button', { name: 'Remove' })).toBeNull();
    fireEvent.change(form.getByLabelText('Linear API key'), { target: { value: 'not-a-key' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    expect((await form.findByRole('alert')).textContent).toBe('Linear did not accept this key.');
    fireEvent.change(form.getByLabelText('Linear API key'), { target: { value: KEY } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenLastCalledWith(KEY));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Linear API key' })).toBeNull());
    expect(document.body.textContent).not.toContain(KEY);
  });
});

describe('the parts alone', () => {
  it('the chip reads without colour: the state is a word; no URL, no link', () => {
    const { rerender } = render(<TicketChip ticket={{ id: 'SHOP-42', url: URL, title: TITLE, state: 'Done' }} />);
    expect(screen.getByRole('link').textContent).toBe(`SHOP-42 · ${TITLE} · Done ↗`);
    rerender(<TicketChip ticket={{ id: 'SHOP-42', url: null }} />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('SHOP-42')).toBeTruthy();
  });

  it('the key form: the password field is emptied once saved; Enter saves', async () => {
    const saved = vi.fn();
    const linear = {
      ticketSetup: vi.fn(async () => ({ linear: { key: false }, jira: [] })), ticket: vi.fn(), saveJiraKey: vi.fn(),
      saveLinearKey: vi.fn(async () => ({ key: true, name: 'You' })),
    };
    render(<LinearKeyForm api={linear} onSaved={saved} onClose={() => {}} />);
    const field = screen.getByLabelText<HTMLInputElement>('Linear API key', { selector: 'input' });
    expect(field.type).toBe('password');
    fireEvent.change(field, { target: { value: KEY } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(saved).toHaveBeenCalledWith(true));
    expect(linear.saveLinearKey).toHaveBeenCalledWith(KEY);
    expect(screen.getByLabelText<HTMLInputElement>('New Linear API key').value).toBe('');
    expect(screen.getByText('lin_api_••••••••')).toBeTruthy();
  });
});
