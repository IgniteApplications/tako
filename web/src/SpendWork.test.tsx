// The Spend view (api.md §43.7, §43.9): one click from the rail or the usage line's week row, This week on open, the four
// ranges, the headline's cases, the rows, sorting, folding, the gaps line, and E74 asked again while the page shows.
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { Spend, SpendRange } from './contract';
import { Refused, type Server } from './data';
import { fixtureServer } from './fixtureSource';
import { elapse } from './fixtures.test-util';
import { SpendView } from './SpendView';
import { spendFixture } from './spendFixtures.test-util';
import { BIAS_WORDS, ESTIMATE_NOTE, OUTSIDE_NOTE, SPLIT_WORDS } from './spend';

beforeEach(() => window.history.replaceState(null, '', '/'));

const rail = () => within(screen.getByRole('navigation', { name: 'Views' }));
const view = () => within(screen.getByRole('region', { name: 'Spend' }));
const range = (name: string) => within(screen.getByRole('group', { name: 'Range' })).getByRole('button', { name });
const sort = (name: string) => within(screen.getByRole('group', { name: 'Sort' })).getByRole('button', { name });
const projects = () => within(screen.getByRole('list', { name: 'Spend by project' }));
const projectRow = (name: string) => projects().getByRole('button', { name }).parentElement!;
const agentRows = (project: string) => within(screen.getByRole('list', { name: `${project} by agent` })).getAllByRole('listitem');
/** A row as its cells: "shop | ≈ 7.9% | $19.60 · 59% of Tako's · 4 runs". */
const flat = (el: Element) => {
  const row = el.matches('li') ? el.firstElementChild! : el;
  return [...row.children].map((c) => (c.textContent ?? '').replace(/^[▾▸] /, '')).join(' | ');
};
/** What a screen reader reads as the element's description. */
const described = (el: Element) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent ?? null;

/** The recorded server, with the ranges E74 was asked for. */
function spying(): { server: Server; asked: SpendRange[] } {
  const real = fixtureServer();
  const asked: SpendRange[] = [];
  return { server: { ...real, spend: (r) => (asked.push(r), real.spend(r)) }, asked };
}
const openApp = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} pollMs={60_000} />);
const answering = (name: string) => () => Promise.resolve(spendFixture(name));

describe('getting there (api.md §43.7)', () => {
  it('one click on Spend in the rail shows This week', async () => {
    const { server, asked } = spying();
    openApp(server);
    fireEvent.click(await rail().findByRole('button', { name: 'Spend' }));
    expect(await view().findByText('Tako ≈ 13% of this week')).toBeTruthy();
    expect(range('This week').getAttribute('aria-pressed')).toBe('true');
    expect(asked).toEqual(['week']);
  });

  it('one click on the usage line\'s week row opens Spend on This week, also from another range', async () => {
    const { server } = spying();
    openApp(server);
    const usage = within(await screen.findByRole('region', { name: 'Claude usage' }));
    const week = await usage.findByRole('button', { name: /^week .* · open Spend$/ });
    expect(week.textContent).toMatch(/^week \d+% .* · Spend ›$/);
    fireEvent.click(week);
    expect(await view().findByText('Tako ≈ 13% of this week')).toBeTruthy();
    fireEvent.click(range('30 days'));
    expect(await view().findByText('Tako ≈ 0.5 weekly windows in the last 30 days')).toBeTruthy();
    fireEvent.click(usage.getByRole('button', { name: /open Spend$/ }));
    expect(await view().findByText('Tako ≈ 13% of this week')).toBeTruthy();
    expect(range('This week').getAttribute('aria-pressed')).toBe('true');
  });

  it('each time the view opens it shows This week', async () => {
    const { server } = spying();
    openApp(server);
    fireEvent.click(await rail().findByRole('button', { name: 'Spend' }));
    fireEvent.click(range('Today'));
    expect(await view().findByText('Tako ≈ 0.8% of a week today')).toBeTruthy();
    fireEvent.click(rail().getByRole('button', { name: /^Runs/ }));
    fireEvent.click(rail().getByRole('button', { name: 'Spend' }));
    expect(range('This week').getAttribute('aria-pressed')).toBe('true');
    expect(await view().findByText('Tako ≈ 13% of this week')).toBeTruthy();
  });
});

describe('the ranges', () => {
  it('each switch asks E74 for its range and shows its answer, with no outside part beyond the week', async () => {
    const { server, asked } = spying();
    render(<SpendView load={server.spend} />);
    await view().findByText('Tako ≈ 13% of this week');
    const heads: Record<string, string> = {
      Today: 'Tako ≈ 0.8% of a week today', '30 days': 'Tako ≈ 0.5 weekly windows in the last 30 days', 'All time': 'Tako ≈ 1.6 weekly windows in all time',
    };
    for (const [name, head] of Object.entries(heads)) {
      fireEvent.click(range(name));
      expect(await view().findByText(head)).toBeTruthy();
      expect(view().queryByText(/^outside Tako/)).toBeNull();
    }
    expect(asked).toEqual(['week', 'today', '30d', 'all']);
  });

  it('the bias is said on 30 days too, by the week\'s outside share', async () => {
    render(<SpendView load={(r) => Promise.resolve(spendFixture(r))} />);
    await view().findByText('Tako ≈ 13% of this week');
    fireEvent.click(range('30 days'));
    await view().findByText('Tako ≈ 0.5 weekly windows in the last 30 days');
    expect(view().getByText(/^\$133\.91 at API list price/).textContent).toContain(BIAS_WORDS);
  });

  it('an answer for the range before is not shown under the new one', async () => {
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const load = async (r: SpendRange): Promise<Spend> => {
      if (r === 'today') await slow;
      return spendFixture(r);
    };
    render(<SpendView load={load} />);
    await view().findByText('Tako ≈ 13% of this week');
    fireEvent.click(range('Today'));
    await waitFor(() => expect(view().queryByText('Tako ≈ 13% of this week')).toBeNull());
    release();
    expect(await view().findByText('Tako ≈ 0.8% of a week today')).toBeTruthy();
  });

  it('a late answer for a range left behind does not overwrite the newer one', async () => {
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const load = async (r: SpendRange): Promise<Spend> => {
      if (r === 'today') await slow;
      return spendFixture(r);
    };
    render(<SpendView load={load} />);
    await view().findByText('Tako ≈ 13% of this week');
    fireEvent.click(range('Today'));
    fireEvent.click(range('30 days'));
    expect(await view().findByText('Tako ≈ 0.5 weekly windows in the last 30 days')).toBeTruthy();
    release();
    await elapse(20);
    expect(view().getByText('Tako ≈ 0.5 weekly windows in the last 30 days')).toBeTruthy();
    expect(view().queryByText('Tako ≈ 0.8% of a week today')).toBeNull();
    expect(range('30 days').getAttribute('aria-pressed')).toBe('true');
  });

  it('a refusal for one range is not shown under another', async () => {
    let releaseWeek!: () => void;
    let weekAgain = false;
    const load = async (r: SpendRange): Promise<Spend> => {
      if (r === 'today') throw new Refused(500, 'Tako failed: today');
      if (weekAgain) await new Promise<void>((res) => (releaseWeek = res));
      return spendFixture(r);
    };
    render(<SpendView load={load} />);
    await view().findByText('Tako ≈ 13% of this week');
    fireEvent.click(range('Today'));
    expect((await view().findByRole('alert')).textContent).toBe('Spend could not load: Tako failed: today');
    weekAgain = true;
    fireEvent.click(range('This week'));
    expect(view().queryByRole('alert')).toBeNull(); // while This week is asked again
    releaseWeek();
    expect(await view().findByText('Tako ≈ 13% of this week')).toBeTruthy();
    expect(view().queryByRole('alert')).toBeNull();
  });
});

describe('the headline (api.md §43.7)', () => {
  it('this week: Tako, outside Tako with its note, the reading, the bar; the estimate, its bias and rough said in words', async () => {
    render(<SpendView load={answering('week')} />);
    const outside = await view().findByText('outside Tako ≈ 33%');
    expect(described(outside)).toBe(OUTSIDE_NOTE);
    expect(outside.getAttribute('tabindex')).toBe('0');
    expect(view().getByText(/^week at 46% \(as of /)).toBeTruthy();
    const estimate = view().getByText(/^\$33\.20 at API list price/);
    expect(estimate.textContent).toBe(
      `$33.20 at API list price · an estimate${ESTIMATE_NOTE} · ${BIAS_WORDS} · rough`
      + 'The windows behind the factor vary 2.6×: use outside Tako, or models that use the window differently',
    );
    expect(described(view().getByText('rough'))).toBe('The windows behind the factor vary 2.6×: use outside Tako, or models that use the window differently');
    expect(described(view().getByText('an estimate'))).toBe(ESTIMATE_NOTE);
    expect(screen.getByRole('region', { name: 'Spend' }).querySelector('[title]:not([tabindex])')).toBeNull();
  });

  it('share unknown: dollars are the main number everywhere, and no share with "≈"', async () => {
    render(<SpendView load={answering('unknown')} />);
    expect((await view().findByText('window % unknown yet')).parentElement!.textContent).toBe('Tako $33.20 at API list price · window % unknown yet');
    expect(flat(projectRow('shop'))).toBe("shop | $19.60 | 59% of Tako's · 4 runs");
    expect(agentRows('shop').map(flat)[0]).toBe('backend-engineer | ≈ $8.30 | 5 uses · stage ≈ $7.10 · subagent ≈ $1.20');
    expect(screen.getByRole('region', { name: 'Spend' }).textContent).not.toMatch(/an estimate|≈ [<\d.]+(%| weekly)/); // only the split by subagent keeps its "≈"
    // …and says what it means, as a line of its own.
    expect(view().getByText(SPLIT_WORDS)).toBeTruthy();
  });

  it('Tako above the reading: "can\'t tell", and no outside number', async () => {
    render(<SpendView load={answering('above')} />);
    expect(await view().findByText("outside Tako: can't tell, Tako's estimate is above the week's reading")).toBeTruthy();
    expect(view().queryByText(/outside Tako ≈/)).toBeNull();
    // The line does not say the bias here; the note on "an estimate" still does, one hover or focus away.
    const line = view().getByText(/^\$33\.20 at API list price/).cloneNode(true) as Element;
    line.querySelectorAll('[role="tooltip"]').forEach((n) => n.remove());
    expect(line.textContent).not.toContain(BIAS_WORDS);
    expect(described(view().getByText('an estimate'))).toContain(BIAS_WORDS);
  });

  it('no reading this week: no outside part', async () => {
    const week = spendFixture('week');
    render(<SpendView load={() => Promise.resolve({ ...week, window: null, outside: null })} />);
    expect((await view().findByText('no reading this week yet')).parentElement!.textContent).toBe('Tako ≈ 13% of this week · no reading this week yet');
    expect(view().queryByText(/^outside Tako/)).toBeNull();
  });

  it('no share is shown without "≈" (the reading and the part of Tako\'s dollars are not estimates)', async () => {
    const check = (name: string) => {
      const text = screen.getByRole('region', { name: 'Spend' }).textContent ?? '';
      for (const m of text.matchAll(/(?:< )?\d+(?:\.\d+)?%/g)) {
        const before = text.slice(0, m.index);
        const after = text.slice(m.index + m[0].length);
        const fine = before.endsWith('≈ ') || m[0].startsWith('< ') || before.endsWith('week at ') || after.startsWith(" of Tako's");
        expect(fine, `${name}: "${text.slice(Math.max(0, m.index - 20), m.index + m[0].length)}"`).toBe(true);
      }
    };
    const { unmount } = render(<SpendView load={(r) => Promise.resolve(spendFixture(r))} />);
    const heads = {
      'This week': 'Tako ≈ 13% of this week', Today: 'Tako ≈ 0.8% of a week today',
      '30 days': 'Tako ≈ 0.5 weekly windows in the last 30 days', 'All time': 'Tako ≈ 1.6 weekly windows in all time',
    };
    for (const [name, head] of Object.entries(heads)) {
      fireEvent.click(range(name));
      await view().findByText(head);
      check(name);
    }
    unmount();
    render(<SpendView load={answering('above')} />);
    await view().findByText(/can't tell/);
    check('above');
    expect(screen.getByRole('region', { name: 'Spend' }).textContent).not.toMatch(/≈ </);
  });

  it('a range with nothing from Tako says so: no share, no estimate, no rough', async () => {
    const today = spendFixture('today');
    render(<SpendView load={() => Promise.resolve({ ...today, range: { ...today.range, name: 'week' as const }, tako: { cost: 0, share: 0 }, window: null, projects: [] })} />);
    expect(await view().findByText('Nothing from Tako this week')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Spend' }).textContent).not.toMatch(/≈|<|rough|an estimate/);
  });
});

describe('the rows (api.md §43.7)', () => {
  it('a project with its runs and its agents under it: share, dollars, uses, stage and subagent', async () => {
    render(<SpendView load={answering('week')} />);
    await view().findByRole('list', { name: 'Spend by project' });
    expect(flat(projectRow('shop'))).toBe("shop | ≈ 7.9% | $19.60 · 59% of Tako's · 4 runs");
    expect(flat(projectRow('notes'))).toBe("notes | ≈ 3.3% | $8.30 · 25% of Tako's · 1 run");
    expect(agentRows('shop').map(flat)).toEqual([
      'backend-engineer | ≈ 3.3% | ≈ $8.30 · 5 uses · stage ≈ $7.10 · subagent ≈ $1.20',
      'Claude (main thread) | ≈ 2.5% | $6.30 · 1 use',
      'frontend-engineer | ≈ 1.3% | $3.20 · 2 uses',
      'qa-engineer | ≈ 0.6% | $1.40 · 2 uses',
      'echoer | ≈ 0.2% | ≈ $0.40 · 4 uses · subagent',
    ]);
    // The details are cut to the pane: whole on hover, and reachable by keyboard.
    const details = projectRow('shop').lastElementChild!;
    expect(details.getAttribute('title')).toBe("$19.60 · 59% of Tako's · 4 runs");
    expect(details.getAttribute('tabindex')).toBe('0');
  });

  it('over 30 days and all time the rows read in weekly windows', async () => {
    render(<SpendView load={(r) => Promise.resolve(spendFixture(r))} />);
    fireEvent.click(range('All time'));
    await view().findByText('Tako ≈ 1.6 weekly windows in all time');
    expect(flat(projectRow('shop'))).toBe("shop | ≈ 0.92 weekly windows | $229.37 · 59% of Tako's · 40 runs");
    expect(agentRows('blog').map(flat)).toContain('reviewer | < 0.01 weekly windows | ≈ $0.25 · 13 uses · subagent');
  });

  it('a Just Claude chat\'s subagents are rows of their own; a tiny one reads "< 0.1%"', async () => {
    render(<SpendView load={answering('week')} />);
    await view().findByRole('list', { name: 'Spend by project' });
    expect(agentRows('notes').map(flat)).toEqual([
      'Claude (main thread) | ≈ 2.1% | $5.10 · 1 use',
      'Explore | ≈ 0.8% | ≈ $2.05 · 2 uses · subagent',
      'echoer | ≈ 0.5% | ≈ $1.15 · 2 uses · subagent',
    ]);
    expect(agentRows('blog').map(flat)).toContain('reviewer | < 0.1% | ≈ $0.02 · 1 use · subagent');
  });

  it('Spend or Name, one switch for both levels', async () => {
    render(<SpendView load={answering('week')} />);
    await view().findByRole('list', { name: 'Spend by project' });
    const order = () => projects().getAllByRole('button').map((b) => b.textContent?.replace(/^[▾▸] /, ''));
    expect(sort('Spend').getAttribute('aria-pressed')).toBe('true');
    expect(order()).toEqual(['shop', 'notes', 'blog']);
    fireEvent.click(sort('Name'));
    expect(order()).toEqual(['blog', 'notes', 'shop']);
    expect(agentRows('shop').map((li) => flat(li).split(' | ')[0])).toEqual(['backend-engineer', 'Claude (main thread)', 'echoer', 'frontend-engineer', 'qa-engineer']);
    fireEvent.click(sort('Spend'));
    expect(order()).toEqual(['shop', 'notes', 'blog']);
    expect(flat(agentRows('shop')[1]).startsWith('Claude (main thread)')).toBe(true);
  });

  it('a project folds by clicking its name', async () => {
    render(<SpendView load={answering('week')} />);
    await view().findByRole('list', { name: 'Spend by project' });
    const shop = projects().getByRole('button', { name: 'shop' });
    expect(shop.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(shop);
    expect(shop.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('list', { name: 'shop by agent' })).toBeNull();
    fireEvent.click(shop);
    expect(agentRows('shop')).toHaveLength(5);
  });

  it('the gaps line at the foot, only when something was left out', async () => {
    const { unmount } = render(<SpendView load={answering('week')} />);
    expect(await view().findByText('Not counted: 2 imported runs (no cost recorded). 1 execution counted wholly for its agent, not split by subagent (an older stream).')).toBeTruthy();
    unmount();
    const week = spendFixture('week');
    render(<SpendView load={() => Promise.resolve({ ...week, gaps: { imported: 0, unsplit: 0 } })} />);
    await view().findByRole('list', { name: 'Spend by project' });
    expect(view().queryByText(/^Not counted/)).toBeNull();
  });
});

describe('asking E74', () => {
  it('again while the page shows', async () => {
    let asked = 0;
    render(<SpendView load={() => (asked++, Promise.resolve(spendFixture('week')))} pollMs={20} />);
    await view().findByText('Tako ≈ 13% of this week');
    await elapse(120);
    expect(asked).toBeGreaterThan(2);
  });

  it('a refusal shows in the server\'s words after "Spend could not load:"', async () => {
    render(<SpendView load={() => Promise.reject(new Refused(400, 'range: one of week, today, 30d, all.'))} />);
    expect((await view().findByRole('alert')).textContent).toBe('Spend could not load: range: one of week, today, 30d, all.');
  });
});
