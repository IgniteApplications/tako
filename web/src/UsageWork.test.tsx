// Claude usage at the foot of the side column (api.md §20, approved 2026-11-28): E33's `usage`, ↻ for E35.
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import { Refused, localIsoTime, type Server } from './data';
import { fixtureServer } from './fixtureSource';
import type { ClaudeUsage } from './contract';
import { UsageLine } from './UsageLine';

const today = (h: number, m: number) => {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return localIsoTime(d);
};
const reading = (five: number, seen = today(10, 42)): ClaudeUsage => ({
  fiveHour: { used: five, resetsAt: today(12, 50) },
  sevenDay: { used: 0.82, resetsAt: today(23, 0) },
  seenAt: seen,
});

/** A promise settled from the test, so the spinner can be seen while E35 runs. */
function later<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const usageLine = () => within(screen.getByRole('region', { name: 'Claude usage' }));
const refresh = () => usageLine().getByRole('button', { name: 'Refresh usage' });

beforeEach(() => window.history.replaceState(null, '', '/'));

describe('the usage line', () => {
  it('shows each window as words and a bar, amber at 80% (data-high), with how fresh the numbers are as tooltip', () => {
    render(<UsageLine usage={reading(0.43)} refresh={() => Promise.resolve(null)} onUsage={() => {}} />);
    const five = usageLine().getByText('5h 43% · resets 12:50');
    const week = usageLine().getByText('week 82% · resets 23:00');
    expect(five.parentElement!.hasAttribute('data-high')).toBe(false);
    expect(week.parentElement!.hasAttribute('data-high')).toBe(true);
    expect(five.closest('[title]')!.getAttribute('title')).toBe("as of 10:42");
    expect(refresh().getAttribute('title')).toBe("Fetches fresh numbers from Claude Code's /usage (free)");
  });

  it('before Tako\'s first Claude call: the words say when numbers come, and ↻ is there', () => {
    render(<UsageLine usage={null} refresh={() => Promise.resolve(null)} onUsage={() => {}} />);
    expect(usageLine().getByText("Usage: shown after Tako's first Claude call")).toBeTruthy();
    expect(refresh()).toBeTruthy();
  });

  it('↻ spins while E35 runs, then hands on the fresh reading', async () => {
    const call = later<ClaudeUsage | null>();
    const got: (ClaudeUsage | null)[] = [];
    render(<UsageLine usage={null} refresh={() => call.promise} onUsage={(u) => got.push(u)} />);
    fireEvent.click(refresh());
    expect(refresh().getAttribute('aria-busy')).toBe('true');
    expect((refresh() as HTMLButtonElement).disabled).toBe(true);
    const fresh = reading(0.44);
    await act(async () => call.resolve(fresh));
    expect(got).toEqual([fresh]);
    expect(refresh().getAttribute('aria-busy')).toBe('false');
    expect(usageLine().queryByRole('alert')).toBeNull();
  });

  it.each([
    [409, 'A usage refresh is already running. Wait for it to finish.'],
    [500, 'Claude Code not found ("claude"). Install it, or start Tako with --claude.'],
  ])('a %i shows the server\'s words inline; the numbers stay; the next click clears them', async (status, words) => {
    const calls = [later<ClaudeUsage | null>(), later<ClaudeUsage | null>()];
    let n = 0;
    render(<UsageLine usage={reading(0.43)} refresh={() => calls[n++].promise} onUsage={() => {}} />);
    fireEvent.click(refresh());
    await act(async () => calls[0].reject(new Refused(status, words)));
    expect(usageLine().getByRole('alert').textContent).toBe(words);
    expect(usageLine().getByText('5h 43% · resets 12:50')).toBeTruthy();
    expect((refresh() as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(refresh());
    expect(usageLine().queryByRole('alert')).toBeNull();
  });
});

describe('in the app', () => {
  it('sits at the foot of the side column in every view; ↻ shows E35\'s numbers without waiting for the next E33 read', async () => {
    const real = fixtureServer();
    const server: Server = {
      ...real,
      allRuns: async () => ({ ...(await real.allRuns()), usage: reading(0.43) }),
      // The page's poll (max_age) finds E33's reading fresh; ↻ gets a new one.
      refreshUsage: (maxAge) => Promise.resolve(maxAge === undefined ? reading(0.45, today(10, 50)) : reading(0.43)),
    };
    render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} />);
    await waitFor(() => expect(usageLine().getByText('5h 43% · resets 12:50')).toBeTruthy());
    for (const view of ['Pipelines', 'History', 'Runs']) {
      fireEvent.click(within(screen.getByRole('navigation', { name: 'Views' })).getByRole('button', { name: new RegExp(`^${view}`) }));
      expect(usageLine().getByText('week 82% · resets 23:00')).toBeTruthy();
    }
    fireEvent.click(refresh());
    await waitFor(() => expect(usageLine().getByText('5h 45% · resets 12:50')).toBeTruthy());
  });

  it('the recorded server answers E33 with a sample reading and E35 with a fresh one', async () => {
    const s = fixtureServer();
    const before = (await s.allRuns()).usage!;
    expect(before.fiveHour?.used).toBe(0.43);
    const after = (await s.refreshUsage())!;
    expect(after.fiveHour?.used).toBe(0.44);
    expect(Date.parse(after.seenAt)).toBeGreaterThan(Date.parse(before.seenAt));
    expect((await s.allRuns()).usage).toEqual(after);
  });
});
