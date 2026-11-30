// A run from a Jira ticket, the Jira sites form, and the Jira ticket on a run (api.md §28.8), on the recorded server.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { Server } from './data';
import { fixtureServer } from './fixtureSource';
import { BOTH_SET_UP } from './linear';
import { JiraKeyForm, TicketField } from './LinearTicket';

const SHOP = '-Users-you-dev-shop';
const SITE = 'example.atlassian.net';
const JIRA_URL = `https://${SITE}/browse/SHOP-42`;
const TITLE = 'Add a discount field to the cart';
const TOKEN = 'ATATT3xFfGF0SecretToken1234567890';

const open = (server: Server = fixtureServer()) => render(<App connectTo={() => Promise.resolve(server)} />);

async function newRunInShop() {
  fireEvent.click(await screen.findByRole('button', { name: 'New run' }));
  const picker = within(await screen.findByRole('complementary', { name: /^New run in / })).getByRole('combobox', { name: 'Project' });
  fireEvent.change(picker, { target: { value: SHOP } });
  const panel = await screen.findByRole('complementary', { name: 'New run in shop' });
  await within(panel).findByRole('combobox', { name: 'Pipe' });
  return panel;
}

function paste(panel: HTMLElement, ref: string) {
  const from = within(panel).queryByRole('button', { name: 'From a ticket…' });
  if (from) fireEvent.click(from);
  fireEvent.paste(within(panel).getByRole('textbox', { name: 'Linear or Jira URL, or an id' }), { clipboardData: { getData: () => ref } });
}

const task = (panel: HTMLElement) => within(panel).getByRole<HTMLTextAreaElement>('textbox', { name: 'Task' });

/** Every console call during a test: a token must never reach one. */
const logged: unknown[][] = [];
beforeEach(() => {
  logged.length = 0;
  for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void logged.push(args));
  }
});
afterEach(() => {
  expect(JSON.stringify(logged)).not.toContain(TOKEN);
  vi.restoreAllMocks();
});

describe('New run from a Jira ticket (api.md §28.8)', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('"From a ticket…" on the Task line; a Jira URL gives the chip with title and state, linked to its site; the run carries it', async () => {
    const server = fixtureServer();
    const create = vi.spyOn(server, 'createRun');
    open(server);
    const panel = await newRunInShop();
    expect(within(panel).queryByRole('button', { name: 'From a Linear ticket…' })).toBeNull();
    paste(panel, `${JIRA_URL}?focusedCommentId=1`);
    const chip = await within(panel).findByRole('link', { name: `SHOP-42 · ${TITLE} · In Progress` });
    expect(chip.textContent).toBe(`SHOP-42 · ${TITLE} · In Progress ↗`);
    expect(chip.getAttribute('href')).toBe(JIRA_URL);
    expect(chip.getAttribute('title')).toBe('Open SHOP-42 in Jira');
    expect(chip.getAttribute('rel')).toBe('noopener noreferrer');
    const line = `Jira SHOP-42: ${TITLE}. Read the ticket with the Atlassian tools (${JIRA_URL}), then plan the change.`;
    await waitFor(() => expect(task(panel).value).toBe(line));
    expect(within(panel).queryByRole('button', { name: /^Add a Jira token/ })).toBeNull();

    fireEvent.change(task(panel), { target: { value: `${line} Keep it small.` } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][1].ticket).toBe(`${JIRA_URL}?focusedCommentId=1`);
    const id = await create.mock.results[0].value;
    const started = (await server.runs(SHOP).loadRun(id)).events.find((e) => e.type === 'run-started');
    expect(started?.type === 'run-started' && started.ticket).toEqual({ tracker: 'jira', id: 'SHOP-42', url: JIRA_URL, title: TITLE, state: 'In Progress' });
  });

  it('a bare id with both trackers set up: the server\'s words as they are, and no ticket is sent', async () => {
    const server = fixtureServer();
    const create = vi.spyOn(server, 'createRun');
    open(server);
    const panel = await newRunInShop();
    paste(panel, 'SHOP-42');
    expect((await within(panel).findByRole('alert')).textContent).toBe(BOTH_SET_UP);
    fireEvent.change(task(panel), { target: { value: 'Anything' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][1].ticket).toBeUndefined();
  });

  it('no site saved: the link still works; "Add a Jira token for <site>" opens the form with the site filled; saved, the title comes', async () => {
    const server = fixtureServer();
    await server.saveJiraKey({ site: SITE, token: null });
    const save = vi.spyOn(server, 'saveJiraKey');
    open(server);
    const panel = await newRunInShop();
    paste(panel, JIRA_URL);
    const chip = await within(panel).findByRole('link', { name: 'SHOP-42' });
    expect(chip.getAttribute('href')).toBe(JIRA_URL);
    await waitFor(() => expect(task(panel).value).toBe(`Jira SHOP-42. Read the ticket with the Atlassian tools (${JIRA_URL}), then plan the change.`));

    fireEvent.click(within(panel).getByRole('button', { name: `Add a Jira token for ${SITE} to see titles` }));
    const form = within(within(panel).getByRole('group', { name: 'Jira tokens' }));
    expect(form.queryByRole('list', { name: 'Saved Jira sites' })).toBeNull();
    expect(form.getByRole<HTMLInputElement>('textbox', { name: 'Site' }).value).toBe(SITE);
    const token = form.getByLabelText<HTMLInputElement>('API token');
    expect(token.type).toBe('password');
    expect(form.getByText(/Stored only on this machine, in ~\/.tako\/jira.json. Sent only to your site./)).toBeTruthy();
    expect(form.getByText(/It expires after at most a year./)).toBeTruthy();
    expect(form.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true);

    fireEvent.change(form.getByRole('textbox', { name: 'Email' }), { target: { value: 'you@example.com' } });
    fireEvent.change(token, { target: { value: 'wrong' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    expect((await form.findByRole('alert')).textContent).toBe('Jira did not accept this email and token.');

    fireEvent.change(token, { target: { value: TOKEN } });
    fireEvent.keyDown(token, { key: 'Enter' }); // Enter saves; it never starts the run
    await waitFor(() => expect(save).toHaveBeenLastCalledWith({ site: SITE, email: 'you@example.com', token: TOKEN }));
    expect(await within(panel).findByRole('link', { name: `SHOP-42 · ${TITLE} · In Progress` })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Jira tokens' })).toBeNull();
    await waitFor(() => expect(task(panel).value).toBe(`Jira SHOP-42: ${TITLE}. Read the ticket with the Atlassian tools (${JIRA_URL}), then plan the change.`));
    expect(document.body.innerHTML).not.toContain(TOKEN);
  });
});

describe('the Jira ticket on a started run (api.md §28.8)', () => {
  beforeEach(() => window.history.replaceState(null, '', `/?project=${SHOP}&run=solo-jira-ticket`));
  const header = async () => (await screen.findAllByRole('banner'))[0];

  it('the recorded run: pinned to a link-only ticket on a site not saved; the chip links there; Jira sites… lists the saved site', async () => {
    open();
    const head = await header();
    const chip = await within(head).findByRole('link', { name: 'OPS-7' });
    expect(chip.getAttribute('href')).toBe('https://example-two.atlassian.net/browse/OPS-7');
    expect(chip.getAttribute('title')).toBe('Open OPS-7 in Jira');
    const row = within(await screen.findByRole('list', { name: 'Runs in shop' })).getByTitle('solo-jira-ticket').closest('li') as HTMLElement;
    expect(within(row).getByText('OPS-7')).toBeTruthy();

    fireEvent.click(within(head).getByRole('button', { name: 'Ticket' }));
    fireEvent.click(within(await screen.findByRole('menu', { name: 'Ticket' })).getByRole('menuitem', { name: 'Jira tokens…' }));
    const form = within(await screen.findByRole('group', { name: 'Jira tokens' }));
    const saved = await form.findByRole('list', { name: 'Saved Jira sites' });
    expect(saved.textContent).toContain(`${SITE} · you@example.com`);
    expect(form.getByRole<HTMLInputElement>('textbox', { name: 'Site' }).value).toBe('example-two.atlassian.net');
  });
});

describe('the Jira sites form alone (E45)', () => {
  const api = (sites: { site: string; email: string; token: boolean }[]) => {
    let now = sites;
    return {
      ticketSetup: vi.fn(async () => ({ linear: { key: false }, jira: now })),
      ticket: vi.fn(),
      saveLinearKey: vi.fn(),
      saveJiraKey: vi.fn(async (b: { site: string; email?: string; token: string | null }) => {
        if (b.site === 'jira.example.com') throw new Error('Not a Jira Cloud site. Use <name>.atlassian.net.');
        now = b.token === null ? now.filter((s) => s.site !== b.site) : [...now, { site: b.site, email: b.email ?? '', token: true }];
        return { credentials: b.token !== null, site: b.site, name: b.token === null ? null : 'You' };
      }),
    };
  };

  it('one row per saved site with Remove; Remove sends token null and the list follows; the form stays open', async () => {
    const changed = vi.fn();
    const a = api([{ site: SITE, email: 'you@example.com', token: true }, { site: 'example-two.atlassian.net', email: 'you@example.com', token: true }]);
    render(<JiraKeyForm api={a} onChanged={changed} onClose={() => {}} />);
    const list = await screen.findByRole('list', { name: 'Saved Jira sites' });
    expect(within(list).getAllByRole('listitem').map((li) => li.firstChild?.textContent)).toEqual([
      `${SITE} · you@example.com`, 'example-two.atlassian.net · you@example.com',
    ]);
    fireEvent.click(within(list).getByRole('button', { name: `Remove ${SITE}` }));
    await waitFor(() => expect(a.saveJiraKey).toHaveBeenCalledWith({ site: SITE, token: null }));
    expect(changed).toHaveBeenCalledWith(false);
    await waitFor(() => expect(within(list).getAllByRole('listitem').length).toBe(1));
  });

  it('a refusal is the server\'s words; saved, the token field is emptied', async () => {
    const changed = vi.fn();
    const a = api([]);
    render(<JiraKeyForm api={a} onChanged={changed} onClose={() => {}} />);
    const token = screen.getByLabelText<HTMLInputElement>('API token');
    fireEvent.change(screen.getByRole('textbox', { name: 'Site' }), { target: { value: 'jira.example.com' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'you@example.com' } });
    fireEvent.change(token, { target: { value: TOKEN } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Not a Jira Cloud site. Use <name>.atlassian.net.');
    fireEvent.change(screen.getByRole('textbox', { name: 'Site' }), { target: { value: `https://${SITE}/jira/your-work` } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(changed).toHaveBeenCalledWith(true));
    expect(token.value).toBe('');
    expect(await screen.findByRole('list', { name: 'Saved Jira sites' })).toBeTruthy();
  });
});

describe('E44 and E45 failing (api.md §28.4)', () => {
  const EXPIRED = 'Jira refused the email and token. Jira tokens expire after at most a year; add a new one.';
  const down = () => Promise.reject(new TypeError('Failed to fetch'));

  it('an expired token: E44\'s words under the link-only chip; the server down: its words, no ticket', async () => {
    const onTicket = vi.fn();
    const ticket = vi.fn(async () => ({ tracker: 'jira' as const, credentials: true, ticket: { tracker: 'jira' as const, id: 'SHOP-42', url: JIRA_URL }, checked: null, error: EXPIRED }));
    const api = { ticketSetup: vi.fn(), ticket, saveLinearKey: vi.fn(), saveJiraKey: vi.fn() };
    render(<TicketField api={api} onTicket={onTicket} />);
    fireEvent.click(screen.getByRole('button', { name: 'From a ticket…' }));
    const field = screen.getByRole('textbox', { name: 'Linear or Jira URL, or an id' });
    fireEvent.paste(field, { clipboardData: { getData: () => JIRA_URL } });
    expect((await screen.findByRole('status')).textContent).toBe(EXPIRED);
    expect(screen.getByRole('link', { name: 'SHOP-42' }).getAttribute('href')).toBe(JIRA_URL);
    // Saved but refused or expired: the way to add a new token is right there.
    expect(screen.getByRole('button', { name: `Add a Jira token for ${SITE} to see titles` })).toBeTruthy();

    ticket.mockImplementationOnce(down);
    fireEvent.paste(field, { clipboardData: { getData: () => 'https://example.atlassian.net/browse/SHOP-43' } });
    expect((await screen.findByRole('alert')).textContent).toBe('Failed to fetch');
    expect(screen.queryByRole('link')).toBeNull();
    expect(onTicket).toHaveBeenLastCalledWith(null, null);
  });

  it('the server down on Save: its words, sent once on a double click, the form and its fields kept', async () => {
    const changed = vi.fn();
    const saveJiraKey = vi.fn(down);
    const api = { ticketSetup: vi.fn(async () => ({ linear: { key: false }, jira: [] })), ticket: vi.fn(), saveLinearKey: vi.fn(), saveJiraKey };
    render(<JiraKeyForm api={api} site={SITE} onChanged={changed} onClose={() => {}} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'you@example.com' } });
    fireEvent.change(screen.getByLabelText('API token'), { target: { value: TOKEN } });
    const save = screen.getByRole('button', { name: 'Save' });
    fireEvent.click(save);
    fireEvent.click(save);
    expect((await screen.findByRole('alert')).textContent).toBe('Failed to fetch');
    expect(saveJiraKey).toHaveBeenCalledTimes(1);
    expect(changed).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Site' }).value).toBe(SITE);
    expect(document.body.textContent).not.toContain(TOKEN);
  });
});
