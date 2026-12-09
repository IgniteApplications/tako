// The usage box with every account (maintainer 2026-12-09, api.md §45.11): one full block per account, the one in use
// first and marked in words; each with its name, 5h and week rows, daily budget, Spend link and ↻; "no reading yet"
// before a reading. One account: the box as before.
import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { localIsoTime } from './data';
import type { AccountReading, AccountUsage, ClaudeUsage, DailyBudget } from './contract';
import { UsageLine } from './UsageLine';

const today = (h: number, m: number) => {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return localIsoTime(d);
};
const reading = (five: number, week: number): ClaudeUsage => ({
  fiveHour: { used: five, resetsAt: today(12, 50) },
  sevenDay: { used: week, resetsAt: today(23, 0) },
  seenAt: today(10, 42),
});
const OFF: DailyBudget = { days: ['mon', 'tue', 'wed', 'thu', 'fri'], mode: 'off' };
const account = (id: string, name: string, usage: ClaudeUsage | null): AccountUsage => ({
  id, name, plan: null, managed: false, loggedIn: true, usage, dailyBudget: OFF,
});
const WORK = account('default', 'Work', reading(0.43, 0.82));
const PRIVATE = account('private', 'Private', reading(0.03, 0.12));
const SPARE = account('spare', 'Spare', null);

const box = () => within(screen.getByRole('region', { name: 'Claude usage' }));
const block = (name: string) => within(box().getByRole('group', { name: `${name} usage` }));

function show(props: Partial<Parameters<typeof UsageLine>[0]> = {}) {
  const spent: (string | undefined)[] = [];
  const asked: string[] = [];
  const saved: [DailyBudget, string | undefined][] = [];
  const got: AccountReading[] = [];
  render(
    <UsageLine
      usage={WORK.usage}
      refresh={() => Promise.resolve(null)}
      onUsage={() => {}}
      dailyBudget={OFF}
      onSaveDailyBudget={async (b, a) => void saved.push([b, a])}
      onSpend={(a) => spent.push(a)}
      accounts={[WORK, PRIVATE, SPARE]}
      refreshAccount={async (id) => {
        asked.push(id);
        return { account: id, usage: reading(0.5, 0.5) };
      }}
      onAccountUsage={(r) => got.push(r)}
      onAccounts={() => {}}
      {...props}
    />,
  );
  return { spent, asked, saved, got };
}

describe('one account', () => {
  it('the box as before: no block, no heading, one ↻ and ⋯', () => {
    show({ accounts: [WORK] });
    expect(box().queryAllByRole('group')).toEqual([]);
    expect(box().queryAllByRole('heading')).toEqual([]);
    expect(box().getByText('5h 43% · resets 12:50')).toBeTruthy();
    expect(box().getByRole('button', { name: 'Refresh usage' })).toBeTruthy();
    expect(box().getByRole('button', { name: 'Accounts…' })).toBeTruthy();
  });
});

describe('two or more accounts', () => {
  it('a full block each, nothing folded: the name as heading, both windows with resets, the daily budget, Spend and ↻', () => {
    show({ accounts: [WORK, PRIVATE] });
    expect(box().getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Work usage', 'Private usage']);
    for (const [name, five, week] of [['Work', 43, 82], ['Private', 3, 12]] as const) {
      const b = block(name);
      expect(b.getByRole('heading', { name }).textContent).toBe(name);
      expect(b.getByText(`5h ${five}% · resets 12:50`)).toBeTruthy();
      expect(b.getByRole('button', { name: new RegExp(`^week ${week}% .* · open Spend$`) })).toBeTruthy();
      expect(b.getByRole('button', { name: 'daily budget off' })).toBeTruthy();
      expect(b.getByRole('button', { name: `Refresh usage of ${name}` })).toBeTruthy();
    }
    // ⋯ once, on the box head: the first block's name line, beside its ↻.
    expect(box().getAllByRole('button', { name: 'Accounts…' })).toHaveLength(1);
    const more = block('Work').getByRole('button', { name: 'Accounts…' });
    expect(more.closest('[class*="usageRows"]')).toBeNull(); // not beside the week row
    expect(more.parentElement?.previousElementSibling?.tagName).toBe('H3');
  });

  it('each Spend link opens Spend on its own account; each daily budget saves with its own account', async () => {
    const { spent, saved } = show({ accounts: [WORK, PRIVATE] });
    fireEvent.click(block('Private').getByRole('button', { name: /· open Spend$/ }));
    fireEvent.click(block('Work').getByRole('button', { name: /· open Spend$/ }));
    expect(spent).toEqual(['private', undefined]);
    fireEvent.click(block('Private').getByRole('button', { name: 'daily budget off' }));
    fireEvent.click(block('Private').getByRole('radio', { name: 'Warn only' }));
    fireEvent.click(block('Private').getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toEqual([[{ days: OFF.days, mode: 'warn' }, 'private']]));
  });

  it('no reading yet: the words and its own ↻ in the place the others have it; ↻ asks E35 for that account only', async () => {
    const { asked, got } = show();
    const spare = block('Spare');
    expect(spare.getByText('no reading yet')).toBeTruthy();
    const again = spare.getByRole('button', { name: 'Refresh usage of Spare' });
    // The same place as every block's ↻: the tools column beside its rows.
    expect(again.parentElement?.className).toBe(block('Work').getByRole('button', { name: 'Refresh usage of Work' }).parentElement?.className);
    fireEvent.click(again);
    await waitFor(() => expect(got).toEqual([{ account: 'spare', usage: reading(0.5, 0.5) }]));
    expect(asked).toEqual(['spare']);
  });

  it('a refused ↻ says the server\'s words under its own block', async () => {
    const fail = vi.fn(() => Promise.reject(new Error('Spare is not logged in.')));
    show({ refreshAccount: fail });
    fireEvent.click(block('Spare').getByRole('button', { name: 'Refresh usage of Spare' }));
    expect((await block('Spare').findByRole('alert')).textContent).toBe('Spare is not logged in.');
    expect(block('Work').queryByRole('alert')).toBeNull();
  });

  it('the account the tab uses comes first, marked "▸ … · in use" in words; none in use, no mark', () => {
    show({ inUse: 'private' });
    const groups = box().getAllByRole('group');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Private usage', 'Work usage', 'Spare usage']);
    expect(groups[0].getAttribute('data-in-use')).toBe('true');
    expect(block('Private').getByRole('heading').textContent).toBe('▸ Private · in use');
    expect(block('Work').getByRole('heading').textContent).toBe('Work');
    expect(groups.slice(1).every((g) => !g.hasAttribute('data-in-use'))).toBe(true);
  });

  it('taller than its room, the box scrolls (the runs above and the rail keep their place)', async () => {
    const fs: { readFileSync: (path: string, encoding: 'utf8') => string } = await import(/* @vite-ignore */ `node:${'fs'}`);
    const css = fs.readFileSync('src/App.module.css', 'utf8');
    const at = css.indexOf('.usage.usageMany {');
    const rule = css.slice(at, css.indexOf('}', at));
    expect(rule).toMatch(/overflow-y:\s*auto/);
    expect(rule).toMatch(/max-height:/);
    show();
    expect(screen.getByRole('region', { name: 'Claude usage' }).className).toContain('usageMany');
  });

  it('an account not logged in is one line, "<name> · not logged in", with Log in… to Accounts and no ↻', () => {
    let opened = 0;
    const { asked } = show({ accounts: [WORK, { ...PRIVATE, loggedIn: false }], onAccounts: () => { opened += 1; } });
    const out = block('Private');
    expect(out.getByText(/· not logged in/).textContent).toBe('Private · not logged in Log in…');
    expect(out.queryByRole('heading')).toBeNull();
    expect(out.queryByRole('button', { name: /^Refresh usage/ })).toBeNull();
    expect(out.queryByRole('button', { name: /open Spend|daily budget/ })).toBeNull();
    fireEvent.click(out.getByRole('button', { name: 'Log in…' }));
    expect(opened).toBe(1);
    expect(asked).toEqual([]);
    // In use and not logged in, first: still marked, and ⋯ stays in the box.
    cleanup();
    show({ accounts: [WORK, { ...PRIVATE, loggedIn: false }], inUse: 'private' });
    expect(box().getAllByRole('group')[0].getAttribute('data-in-use')).toBe('true');
    expect(block('Private').getByRole('button', { name: 'Accounts…' })).toBeTruthy();
  });

  it('a tab on a removed account: no block is marked, the order as the registry', () => {
    show({ inUse: 'gone' });
    const groups = box().getAllByRole('group');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Work usage', 'Private usage', 'Spare usage']);
    expect(groups.some((g) => g.hasAttribute('data-in-use'))).toBe(false);
  });

  it('no request storm: drawing and redrawing the box asks E35 for nobody; only a block\'s ↻ asks, for that account', () => {
    const refresh = vi.fn(() => Promise.resolve(null));
    const refreshAccount = vi.fn(async (id: string) => ({ account: id, usage: null }));
    const props = { usage: WORK.usage, refresh, onUsage: () => {}, accounts: [WORK, PRIVATE, SPARE], refreshAccount };
    const { rerender } = render(<UsageLine {...props} inUse="default" />);
    rerender(<UsageLine {...props} inUse="private" />);
    rerender(<UsageLine {...props} accounts={[PRIVATE, WORK, SPARE]} inUse="private" />);
    expect(refresh).not.toHaveBeenCalled();
    expect(refreshAccount).not.toHaveBeenCalled();
    fireEvent.click(block('Work').getByRole('button', { name: 'Refresh usage of Work' }));
    expect(refreshAccount.mock.calls).toEqual([['default']]);
  });
});
