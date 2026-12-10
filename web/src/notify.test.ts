// Tell me when something needs me (api.md §47.1, §47.2, ADR-046): the keys from E33's facts, the baseline, what is new,
// the banner's words and the tab title. Over E33 as recorded (all-runs.json, all-runs-schedules*.json).
import { afterEach, describe, expect, it } from 'vitest';
import type { AllRunsProject, RunSummary } from './contract';
import { parseAllRuns } from './parse';
import { bannerBody, bellHintShown, dropNewFlag, faviconHref, fileBannerWords, freshTargets, needs, openedForNew, scheduleBannerWords, showFavicon, tabTitle, targetId, type NeedTarget, type Notifier, type Permission } from './notify';

const files = import.meta.glob('../fixtures/all-runs*.json', { query: '?raw', import: 'default', eager: true });
const recorded = (name: string) => {
  const text = files[`../fixtures/${name}`];
  if (typeof text !== 'string') throw new Error(`no fixture ${name}`);
  return parseAllRuns(JSON.parse(text), name);
};
const keys = (name: string) => needs(recorded(name)).map((n) => n.key);

const NOTES = '-Users-you-dev-notes';
const SHOP = '-Users-you-dev-shop';
const run = (over: Partial<RunSummary>): RunSummary => ({
  id: 'r1', pipeline: 'bugfix', state: 'waiting', waits: [], started: null, updated: null, cost: null, imported: null, problems: null,
  worktrees: [], archived: null, projects: [], pause: null, ticket: null, name: null, status: null, resume: null, schedule: null, account: null, priority: null, todos: null,
  ...over,
});
const project = (runs: RunSummary[]): AllRunsProject => ({ id: SHOP, name: 'shop', path: '/shop', history: { runs: 0, pipelines: 0 }, runs, unreadable: [] });
const facts = (runs: RunSummary[]) => ({ projects: [project(runs)], schedules: [], schedulesError: null });

describe('the keys of api.md §47.1', () => {
  it('E33 as t/61 records it: two results to merge, and the three schedules that need you', () => {
    expect(keys('all-runs-schedules.json')).toEqual([
      `run ${NOTES} 2026-12-06-changelog-bring-docs-in-line merge`,
      `run ${NOTES} 2026-12-06-update-docs-bring-docs-in-line merge`,
      'schedule notes-update-docs-0730 2026-12-06T21:00:12+01:00',
      'schedule notes-gone-0900 2026-12-06T21:00:07+01:00',
      'schedule notes-update-docs-1000 not-installed',
    ]);
  });

  it('a broken schedules.json: one key', () => {
    expect(keys('all-runs-schedules-error.json').filter((k) => !k.startsWith('run '))).toEqual(['schedules-file']);
  });

  it('a gate wait counts, a chat on "your turn" does not (all-runs.json)', () => {
    expect(keys('all-runs.json')).toEqual(['run -Users-you-dev-blog 2026-11-27-bugfix-tkt-1301 approve gate']);
  });

  it('one key per wait; a paused run\'s waits do not count; a budget pause does', () => {
    const waits = [{ block: 'approve', reason: 'gate' as const, tool: null }, { block: 'work', reason: 'tool' as const, tool: 'Bash' }];
    expect(needs(facts([run({ waits })])).map((n) => n.key)).toEqual([`run ${SHOP} r1 approve gate`, `run ${SHOP} r1 work tool`]);
    expect(needs(facts([run({ state: 'paused', waits, pause: { reason: 'you' } })]))).toEqual([]);
    const budget = { cost: 1 };
    const pause = { reason: 'budget' as const, budget, reached: { cost: 1.2 }, next: null, resumesAt: null };
    expect(needs(facts([run({ state: 'paused', waits, pause })])).map((n) => n.key)).toEqual([`run ${SHOP} r1 budget`]);
  });

  it('a committed result with no file changed has nothing to merge', () => {
    expect(needs(facts([run({ state: 'finished', worktrees: [{ branch: 'b', state: 'committed', files: [], project: null }] })]))).toEqual([]);
  });
});

describe('what is new: the page\'s previous answer, nothing stored', () => {
  const a = { key: 'run p a approve gate', target: { kind: 'run', project: 'p', run: 'a' } as NeedTarget };
  const a2 = { key: 'run p a merge', target: a.target };
  const b = { key: 'schedule s 2026-12-06T07:00:05+01:00', target: { kind: 'schedule', id: 's' } as NeedTarget };

  it('the first answer after load is only the baseline: a reload never notifies', () => {
    expect(freshTargets(null, [a, b])).toEqual([]);
  });

  it('a key absent before is new; one per row or line, in E33\'s order', () => {
    expect(freshTargets(new Set([b.key]), [a, a2, b])).toEqual([a.target]);
    expect(freshTargets(new Set(), [a, a2, b])).toEqual([a.target, b.target]);
    expect(freshTargets(new Set([a.key, b.key]), [a, b])).toEqual([]);
  });

  it('a key that goes and comes back is new again; a schedule\'s next failed fire is a new key', () => {
    expect(freshTargets(new Set([a.key]), [])).toEqual([]);
    expect(freshTargets(new Set([]), [a])).toEqual([a.target]);
    const later = { ...b, key: 'schedule s 2026-12-07T07:00:05+01:00' };
    expect(freshTargets(new Set([b.key]), [later])).toEqual([b.target]);
  });
});

describe('the banner and the title', () => {
  const words = (t: NeedTarget) => (t.kind === 'run' ? `shop · ${t.run} · waiting for you · approval · approve` : `waiting for you · schedule ${targetId(t)}`);
  it('one item: its words; several: "<N> need you · " and the first one\'s', () => {
    const one: NeedTarget[] = [{ kind: 'run', project: SHOP, run: 'update-docs' }];
    expect(bannerBody(one, words)).toBe('shop · update-docs · waiting for you · approval · approve');
    expect(bannerBody([...one, { kind: 'schedules-file' }], words)).toBe('2 need you · shop · update-docs · waiting for you · approval · approve');
  });

  it('every banner starts the same way: project, the item, then why; runs and schedules alike', () => {
    expect(scheduleBannerWords('shop', 'waits', 'not installed')).toBe('shop · schedule waits · waiting for you · not installed');
  });

  it('the broken file: its path with `~` for the home folder, so the reason fits', () => {
    expect(fileBannerWords('/Users/me/.tako/schedules.json is not valid JSON; fix or delete it first.'))
      .toBe('schedules · waiting for you · ~/.tako/schedules.json is not valid JSON; fix or delete it first.');
    expect(fileBannerWords('schedules.json cannot be read.')).toBe('schedules · waiting for you · schedules.json cannot be read.');
  });

  it('`(N) Tako`, `Tako` at 0', () => {
    expect(tabTitle(0)).toBe('Tako');
    expect(tabTitle(3)).toBe('(3) Tako');
  });
});

describe('the tab icon\'s dot', () => {
  afterEach(() => document.head.querySelectorAll('link[rel="icon"]').forEach((l) => l.remove()));
  it('with a dot above 0, the plain icon at 0', () => {
    expect(faviconHref(0)).toBe('/favicon.svg');
    expect(faviconHref(1)).toBe('/favicon-dot.svg');
    expect(faviconHref(7)).toBe('/favicon-dot.svg');
  });
  it('points the page\'s one icon link at it, adding one when there is none', () => {
    showFavicon('/favicon-dot.svg');
    showFavicon('/favicon.svg');
    const links = document.head.querySelectorAll('link[rel="icon"]');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('/favicon.svg');
  });
});

describe('opened by `tako fire` (`new=1`)', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));
  it('the flag is read; dropping it keeps the rest of the URL', () => {
    window.history.replaceState(null, '', '/?project=-Users-you-dev-Tako&run=r%201&new=1');
    expect(openedForNew()).toBe(true);
    const entries = window.history.length;
    dropNewFlag();
    expect(window.history.length).toBe(entries);
    expect(window.location.search).toBe('?project=-Users-you-dev-Tako&run=r%201');
    expect(openedForNew()).toBe(false);
  });
  it('alone: the URL ends with no query', () => {
    window.history.replaceState(null, '', '/?new=1');
    dropNewFlag();
    expect(window.location.href).toBe(`${window.location.origin}/`);
  });
  it('without the flag (or another value): not opened for new, the URL untouched', () => {
    window.history.replaceState(null, '', '/?project=p');
    expect(openedForNew()).toBe(false);
    dropNewFlag();
    expect(window.location.search).toBe('?project=p');
    window.history.replaceState(null, '', '/?new=0');
    expect(openedForNew()).toBe(false);
  });
});

describe('the Schedule panel\'s bell line', () => {
  const at = (p: Permission): Notifier => ({ permission: () => p, request: async () => p, show: () => {} });
  it('shown while the bell could be turned on: off, or never asked', () => {
    expect(bellHintShown(at('default'), false)).toBe(true);
    expect(bellHintShown(at('granted'), false)).toBe(true);
    // Kept on in another browser session but not allowed here yet: the bell shows off, so the line shows too.
    expect(bellHintShown(at('default'), true)).toBe(true);
  });
  it('not shown when the bell is on, blocked, or the browser has none', () => {
    expect(bellHintShown(at('granted'), true)).toBe(false);
    expect(bellHintShown(at('denied'), false)).toBe(false);
    expect(bellHintShown(at('denied'), true)).toBe(false);
    expect(bellHintShown(null, false)).toBe(false);
  });
});
