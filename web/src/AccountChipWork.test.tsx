// The run header's account chip and the rail's Claude accounts (maintainer 2026-12-08): always there, one account too;
// its menu lists the accounts, then Add account… and Manage accounts…, both opening Accounts…. With two or more, a ready
// run's pick sets Start's account, a chat's its next message's (§45.8), a started pipeline run's shows each stage's.
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { Server } from './data';
import type { AnswerBody, StartBody } from './contract';
import { fixtureServer, fixtureSource } from './fixtureSource';
import { AccountsContext, ChatAccountContext } from './AccountPicker';
import { ChatView } from './ChatView';
import { fold } from './fold';
import { parseAccounts } from './parse';
import { recorded } from './fixtures.test-util';
import accountList from '../fixtures/accounts/list.json';

const TAKO = '-Users-you-dev-Tako';
beforeEach(() => window.history.replaceState(null, '', '/'));

const openApp = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} usagePollMs={60_000} />);
const shown = (el: HTMLElement) => (el as HTMLSelectElement).selectedOptions[0]?.textContent;
/** The run header's chip; New run and Start have one of their own (in their panel). */
const chip = (name: RegExp | string = /^Account: /) => waitFor(() => {
  const el = screen.getAllByRole('button', { name }).find((b) => !b.closest('aside'));
  if (!el) throw new Error('no header chip');
  return el;
});
const menu = () => within(screen.getByRole('menu', { name: 'Claude account' }));
const accountsPanel = () => screen.findByRole('complementary', { name: 'Accounts' });

/** The recorded server with accounts, Tako's run `run` open; `answers` collects E5, `starts` E4. */
function onRun(run: string) {
  window.history.replaceState(null, '', `/?run=${run}`);
  const real = fixtureServer({ accounts: true });
  const runs = fixtureSource('accounts/runs.json', TAKO);
  const own = real.runs(TAKO);
  const answers: AnswerBody[] = [];
  const starts: StartBody[] = [];
  const source = {
    ...runs,
    answer: (id: string, body: AnswerBody) => { answers.push(body); return runs.answer(id, body); },
  };
  const ready = { ...own, start: (id: string, body: StartBody) => { starts.push(body); return own.start(id, body); } };
  openApp({ ...real, runs: (id) => (id === TAKO ? (run.startsWith('bugfix') ? ready : source) : real.runs(id)) });
  return { answers, starts };
}

describe('one account', () => {
  it('the chip shows it, checked, then Add account… and Manage accounts…; Manage opens Accounts…', async () => {
    openApp(fixtureServer());
    const button = await chip('Account: Default');
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    fireEvent.click(button);
    const items = menu();
    const only = items.getAllByRole('menuitemradio');
    expect(only.map((el) => [el.textContent, el.getAttribute('aria-checked')])).toEqual([['✓Default', 'true']]);
    expect(items.getAllByRole('menuitem').map((el) => el.textContent)).toEqual(['Add account…', 'Manage accounts…']);
    fireEvent.click(items.getByRole('menuitem', { name: 'Manage accounts…' }));
    expect(await accountsPanel()).toBeTruthy();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('Add account… opens Accounts… with its name field focused', async () => {
    openApp(fixtureServer());
    fireEvent.click(await chip('Account: Default'));
    fireEvent.click(menu().getByRole('menuitem', { name: 'Add account…' }));
    const panel = within(await accountsPanel());
    const field = panel.getByRole('textbox', { name: 'Account name' });
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it('Add account… while Accounts… is open opens its Add field there', async () => {
    openApp(fixtureServer());
    fireEvent.click(await chip('Account: Default'));
    fireEvent.click(menu().getByRole('menuitem', { name: 'Manage accounts…' }));
    const panel = within(await accountsPanel());
    expect(panel.queryByRole('textbox', { name: 'Account name' })).toBeNull();
    fireEvent.click(await chip('Account: Default'));
    fireEvent.click(menu().getByRole('menuitem', { name: 'Add account…' }));
    const field = await panel.findByRole('textbox', { name: 'Account name' });
    await waitFor(() => expect(document.activeElement).toBe(field));
  });
});

describe('the rail', () => {
  it('"Claude accounts" opens Accounts…, the list without the Add field; Escape gives the focus back', async () => {
    openApp(fixtureServer({ accounts: true }));
    const rail = within(await screen.findByRole('navigation', { name: 'Views' }));
    const icon = await rail.findByRole('button', { name: 'Claude accounts' });
    expect(icon.title).toBe('Claude accounts');
    icon.focus();
    fireEvent.click(icon);
    const panel = within(await accountsPanel());
    await panel.findByText('Private · you@example.com · Max');
    expect(panel.queryByRole('textbox', { name: 'Account name' })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Accounts' })).toBeNull());
    expect(document.activeElement).toBe(icon);
  });
});

describe('two or more accounts', () => {
  it("a ready run: the chip names Start's account; a pick sets it there, and E4 sends it", async () => {
    const { starts } = onRun('bugfix-tkt-1288');
    const panel = within(await screen.findByRole('complementary', { name: 'Start bugfix' }));
    // Nothing saved: the default, as Start's preset.
    fireEvent.click(await chip('Account: Work'));
    const items = menu();
    expect(items.getAllByRole('menuitemradio').map((el) => el.textContent)).toEqual(['✓Work · Team', 'Private · Max', 'Spare · not logged in']);
    // Not logged in: offered, but it does nothing.
    const spare = items.getByRole('menuitemradio', { name: 'Spare · not logged in' });
    expect(spare.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(items.getByRole('menuitemradio', { name: 'Private · Max' }));
    expect(screen.queryByRole('menu')).toBeNull();
    await chip('Account: Private');
    // The chip is the only place for the run's account: no Account picker under Options.
    expect(panel.queryByRole('combobox', { name: 'Account' })).toBeNull();
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(starts).toHaveLength(1));
    expect(starts[0].account).toBe('private');
  });

  it("a ready run: picking Start's preset again is no change", async () => {
    const { starts } = onRun('bugfix-tkt-1288');
    const panel = within(await screen.findByRole('complementary', { name: 'Start bugfix' }));
    fireEvent.click(await chip('Account: Work'));
    fireEvent.click(menu().getByRole('menuitemradio', { name: 'Private · Max' }));
    fireEvent.click(await chip('Account: Private'));
    fireEvent.click(menu().getByRole('menuitemradio', { name: 'Work · Team' }));
    await chip('Account: Work');
    fireEvent.click(panel.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(starts).toHaveLength(1));
    expect('account' in starts[0]).toBe(false);
  });

  it("a chat: a pick is its next message's account; the chat says it copies the conversation, and has no picker of its own", async () => {
    const { answers } = onRun('account-switch');
    fireEvent.click(await chip('Account: Private'));
    expect(screen.queryByRole('combobox', { name: 'Account' })).toBeNull();
    fireEvent.click(menu().getByRole('menuitemradio', { name: 'Work · Team' }));
    await chip('Account: Work');
    expect(screen.getByText('Tako copies this conversation to Work. The first turn there costs more (no shared cache).')).toBeTruthy();
    // Back to the account it is on: no switch, no note.
    fireEvent.click(await chip('Account: Work'));
    fireEvent.click(menu().getByRole('menuitemradio', { name: 'Private · Max' }));
    await chip('Account: Private');
    expect(screen.queryByText(/^Tako copies this conversation/)).toBeNull();
    fireEvent.click(await chip('Account: Private'));
    fireEvent.click(menu().getByRole('menuitemradio', { name: 'Work · Team' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), { target: { value: 'Back on work' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(answers[0]).toMatchObject({ choice: 'answer', account: 'default' });
  });

  it('a started pipeline run: "mixed", each stage read-only, then the two entries', async () => {
    onRun('mixed-accounts');
    const button = await chip('Account: mixed');
    expect(button.querySelector<HTMLElement>('[data-run-account]')?.title).toContain('review: Work');
    fireEvent.click(button);
    const items = menu();
    expect(items.queryAllByRole('menuitemradio')).toEqual([]);
    const stages = items.getAllByRole('menuitem').filter((el) => el.getAttribute('aria-disabled') === 'true');
    expect(stages.map((el) => el.textContent)).toEqual(['fix: Private', 'review: Work', 'qa: Private', 'explain: Private']);
    fireEvent.click(stages[1]);
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(items.getByRole('menuitem', { name: 'Add account…' })).toBeTruthy();
    expect(items.getByRole('menuitem', { name: 'Manage accounts…' })).toBeTruthy();
  });

  it('a chat: Add account… shows Accounts… beside the chat, which stays; the chip switches it with Accounts… still open', async () => {
    onRun('account-switch');
    await screen.findByRole('region', { name: 'Conversation' });
    fireEvent.click(await chip('Account: Private'));
    fireEvent.click(menu().getByRole('menuitem', { name: 'Add account…' }));
    const panel = within(await accountsPanel());
    expect(screen.getByRole('region', { name: 'Conversation' })).toBeTruthy();
    fireEvent.change(panel.getByRole('textbox', { name: 'Account name' }), { target: { value: 'Side job' } });
    fireEvent.click(panel.getByRole('button', { name: 'Add' }));
    fireEvent.click(await panel.findByRole('button', { name: 'Check Side job' }));
    await waitFor(() => expect(panel.getByRole('button', { name: 'Check Side job' })).toHaveProperty('disabled', false));
    fireEvent.click(await chip('Account: Private'));
    fireEvent.click(menu().getByRole('menuitemradio', { name: 'Work · Team' }));
    await chip('Account: Work');
    expect(screen.getByText('Tako copies this conversation to Work. The first turn there costs more (no shared cache).')).toBeTruthy();
    expect(screen.getByRole('complementary', { name: 'Accounts' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Conversation' })).toBeTruthy();
  });

  it('a chat: the rail\'s Claude accounts keeps the chat too', async () => {
    onRun('account-switch');
    await screen.findByRole('region', { name: 'Conversation' });
    fireEvent.click(await within(await screen.findByRole('navigation', { name: 'Views' })).findByRole('button', { name: 'Claude accounts' }));
    await accountsPanel();
    expect(screen.getByRole('region', { name: 'Conversation' })).toBeTruthy();
  });
});

describe("a chat's own picker", () => {
  /** account-switch's chat, as a pipeline stage's (no chip picks it) or a chat run's (`header`: the chip picks it). */
  function stageChat(header: boolean) {
    const { graph, events } = recorded('account-switch');
    const view = fold(graph, events).blocks.get('work')!;
    render(
      <AccountsContext.Provider value={parseAccounts(accountList)}>
        <ChatAccountContext.Provider value={header ? { block: 'work', chosen: undefined, choose: () => {} } : null}>
          <ChatView
            block="work" exec={1} events={events} view={view} firstMessage="Hi" reopen={0} sentFor={null} canContinue={false} root={null}
            open={() => () => {}} loadFile={() => Promise.resolve(null)} attachmentUrl={() => null}
            onAnswer={() => Promise.resolve(true)} onContinue={() => Promise.resolve(true)} onInterrupt={() => Promise.resolve(true)}
          />
        </ChatAccountContext.Provider>
      </AccountsContext.Provider>,
    );
  }

  it("stays for a pipeline stage's chat, where the header's chip is read-only (§45.8 switches there too)", () => {
    stageChat(false);
    expect(shown(screen.getByRole('combobox', { name: 'Account' }))).toBe('Private · Max');
  });

  it("is gone when the header's chip picks for this chat", () => {
    stageChat(true);
    expect(screen.queryByRole('combobox', { name: 'Account' })).toBeNull();
  });
});

describe('the menu', () => {
  it('a click outside closes it', async () => {
    openApp(fixtureServer());
    fireEvent.click(await chip('Account: Default'));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.mouseDown(menu().getByRole('menuitemradio'));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe("Start's preset (E15)", () => {
  it('is read once for a ready run, not again when Accounts… reads the list anew', async () => {
    window.history.replaceState(null, '', '/?run=bugfix-tkt-1288');
    const real = fixtureServer({ accounts: true });
    let reads = 0;
    openApp({ ...real, templates: (p, depth) => { reads++; return real.templates(p, depth); } });
    await chip('Account: Work');
    const before = reads;
    expect(before).toBeGreaterThan(0);
    fireEvent.click(await chip('Account: Work'));
    fireEvent.click(menu().getByRole('menuitem', { name: 'Manage accounts…' }));
    const panel = within(await accountsPanel());
    await panel.findByText('Private · you@example.com · Max');
    // E82's answer is in: the list was set anew.
    await waitFor(() => expect(panel.queryByText(/checking/i)).toBeNull());
    expect(reads).toBe(before);
  });
});

describe('the keyboard', () => {
  it('ArrowDown opens on the checked account; arrows, Home and End move round; Escape closes onto the chip; Enter opens Accounts…', async () => {
    onRun('bugfix-tkt-1288');
    const button = await chip('Account: Work');
    button.focus();
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    const items = menu();
    await waitFor(() => expect(document.activeElement).toBe(items.getByRole('menuitemradio', { name: 'Work · Team' })));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items.getByRole('menuitemradio', { name: 'Private · Max' }));
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement).toBe(items.getByRole('menuitem', { name: 'Manage accounts…' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items.getByRole('menuitemradio', { name: 'Work · Team' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items.getByRole('menuitem', { name: 'Manage accounts…' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement).toBe(items.getByRole('menuitemradio', { name: 'Work · Team' }));
    // Escape closes the menu only: Start stays, the focus is on the chip.
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(screen.getByRole('complementary', { name: 'Start bugfix' })).toBeTruthy();
    // ArrowUp opens on the last item; a button's Enter is its click.
    fireEvent.keyDown(button, { key: 'ArrowUp' });
    await waitFor(() => expect(document.activeElement).toBe(menu().getByRole('menuitem', { name: 'Manage accounts…' })));
    fireEvent.click(document.activeElement!);
    expect(await accountsPanel()).toBeTruthy();
  });

  it('Tab leaves the menu and closes it', async () => {
    onRun('bugfix-tkt-1288');
    const button = await chip('Account: Work');
    fireEvent.click(button);
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('menuitemradio'));
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('Accounts…', () => {
  it('Add shows a visible "Name" label and no placeholder', async () => {
    openApp(fixtureServer());
    fireEvent.click(await chip('Account: Default'));
    fireEvent.click(menu().getByRole('menuitem', { name: 'Add account…' }));
    const field = within(await accountsPanel()).getByRole('textbox', { name: 'Account name' });
    expect(field.closest('label')?.textContent).toBe('Name');
    expect(field.getAttribute('placeholder')).toBeNull();
  });

  it('"· not logged in" is bound to the account\'s name, so no line starts with "·"', async () => {
    openApp(fixtureServer({ accounts: true }));
    fireEvent.click(await within(await screen.findByRole('navigation', { name: 'Views' })).findByRole('button', { name: 'Claude accounts' }));
    const panel = await accountsPanel();
    await waitFor(() => expect(panel.querySelector('[data-account="spare"] [data-account-name]')).not.toBeNull());
    const name = panel.querySelector('[data-account="spare"] [data-account-name]')!;
    expect(name.textContent).toMatch(/^Spare.*\u00a0· not logged in$/);
  });
});

describe('⋯ → Accounts… stays', () => {
  it('opens the list, not the Add field', async () => {
    openApp(fixtureServer());
    const usage = within(await screen.findByRole('region', { name: 'Claude usage' }));
    fireEvent.click(usage.getByRole('button', { name: 'Accounts…' }));
    const panel = within(await accountsPanel());
    expect(panel.getByRole('button', { name: 'Add account…' })).toBeTruthy();
    expect(panel.queryByRole('textbox', { name: 'Account name' })).toBeNull();
  });
});
