// Tell me when something needs me (api.md §47, ADR-046): the tab title `(N) Tako`, and which E33 facts are new since the
// page's previous answer. Plain functions; nothing here is stored. The bell's choice is the only thing kept (per browser).
import type { AllRunsProject, AllRunsSchedule } from './contract';
import { NEEDS_YOU, budgetPaused, scheduleNeedsYou, toMerge } from './status';

/** Where a click on an item goes: the run's row, the schedule's line, or the broken schedules file's line (§46.3). */
export type NeedTarget =
  | { kind: 'run'; project: string; run: string }
  | { kind: 'schedule'; id: string }
  | { kind: 'schedules-file' };

/** One fact that raises the rail's `! N`, keyed as api.md §47.1. */
export interface Need { key: string; target: NeedTarget }

/** E33's facts the keys are built from. */
export interface NeedFacts { projects: readonly AllRunsProject[]; schedules: readonly AllRunsSchedule[]; schedulesError: string | null }

/** Every key of api.md §47.1 in E33's order: per run its waits (not `turn`, run not paused), its result to merge, its
 *  budget pause; per schedule that needs you its last fire's time, or `not-installed`; `schedules-file` once. */
export function needs(f: NeedFacts): Need[] {
  const out: Need[] = [];
  for (const p of f.projects) {
    for (const r of p.runs) {
      const target: NeedTarget = { kind: 'run', project: p.id, run: r.id };
      const base = `run ${p.id} ${r.id}`;
      if (r.state !== 'paused') {
        for (const w of r.waits) if (w.reason !== 'turn') out.push({ key: `${base} ${w.block} ${w.reason}`, target });
      }
      if (r.worktrees.some(toMerge)) out.push({ key: `${base} merge`, target });
      if (budgetPaused(r)) out.push({ key: `${base} budget`, target });
    }
  }
  for (const s of f.schedules) {
    if (!scheduleNeedsYou(s)) continue;
    const at = !s.installed || s.last === null ? 'not-installed' : s.last.time;
    out.push({ key: `schedule ${s.id} ${at}`, target: { kind: 'schedule', id: s.id } });
  }
  if (f.schedulesError !== null) out.push({ key: 'schedules-file', target: { kind: 'schedules-file' } });
  return out;
}

/** The items whose key was not in `before`, one per target, in `now`'s order. `before` null: the page's first answer,
 *  only the baseline (a reload never notifies). */
export function freshTargets(before: ReadonlySet<string> | null, now: readonly Need[]): NeedTarget[] {
  if (before === null) return [];
  const seen = new Set<string>();
  const out: NeedTarget[] = [];
  for (const n of now) {
    if (before.has(n.key)) continue;
    const id = targetId(n.target);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(n.target);
  }
  return out;
}

/** One string per target, for `tag` and de-duplication. */
export const targetId = (t: NeedTarget): string =>
  t.kind === 'run' ? `run ${t.project} ${t.run}` : t.kind === 'schedule' ? `schedule ${t.id}` : 'schedules-file';

/** The tab title (api.md §47.2): `(N) Tako`, `Tako` at 0. */
export const tabTitle = (n: number): string => (n > 0 ? `(${n}) Tako` : 'Tako');

/** The tab icon: with a dot while the rail's `! N` is above 0, the plain one at 0. */
export const faviconHref = (n: number): string => (n > 0 ? '/favicon-dot.svg' : '/favicon.svg');

/** Points the page's `<link rel="icon">` at `href`; adds one when the page has none. */
export function showFavicon(href: string): void {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (link === null) {
    link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    document.head.appendChild(link);
  }
  if (link.getAttribute('href') !== href) link.setAttribute('href', href);
}

/** `tako fire` opened this page for what needs you (`new=1`, ADR-046): its first E33 answer is all new, not a baseline. */
export const openedForNew = (): boolean => new URLSearchParams(window.location.search).get('new') === '1';

/** Takes `new` out of the URL (replaced, not pushed), so a reload is an ordinary load. */
export function dropNewFlag(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('new')) return;
  url.searchParams.delete('new');
  url.search = url.searchParams.toString().replace(/\+/g, '%20');
  window.history.replaceState(window.history.state, '', url);
}

/** The Schedule panel's line about the bell: while it could be turned on (off, or never asked); not when it is on, blocked,
 *  or the browser has none. */
export function bellHintShown(notifier: Notifier | null, on: boolean): boolean {
  if (notifier === null) return false;
  const p = notifier.permission();
  return p !== 'denied' && !(on && p === 'granted');
}

/** A schedule's banner words (api.md §47.3): project, the schedule, then why, as a run's banner. */
export const scheduleBannerWords = (project: string, pipeline: string, why: string): string =>
  `${project} · schedule ${pipeline} · ${NEEDS_YOU} · ${why}`;

/** The broken `schedules.json`'s banner words: the file, then the server's words with the home folder as `~` (the file
 *  is always `<home>/.tako/schedules.json`, Schedule.rakumod:19), so the reason fits a banner. */
export const fileBannerWords = (error: string): string =>
  `schedules · ${NEEDS_YOU} · ${error.replace(/(?:[^\s]*\/)?\.tako\/schedules\.json/g, '~/.tako/schedules.json')}`;

/** One banner's body (api.md §47.3): one item, its words; several, `<N> need you · <first one's words>`. */
export function bannerBody(fresh: readonly NeedTarget[], words: (t: NeedTarget) => string): string {
  const first = words(fresh[0]);
  return fresh.length === 1 ? first : `${fresh.length} need you · ${first}`;
}

// ---- The browser's Notification API, behind a seam the tests replace ----

export type Permission = 'default' | 'granted' | 'denied';

/** What the page uses of the Notification API (MDN). Null where the browser has none: no bell. */
export interface Notifier {
  permission(): Permission;
  request(): Promise<Permission>;
  /** Shows a banner; `onClick` runs on its click, then it closes. */
  show(title: string, body: string, tag: string, onClick: () => void): void;
}

/** The browser's `Notification`, read when used (so a test can stub it); null without one. */
export function browserNotifier(): Notifier | null {
  const ctor = () => (typeof Notification === 'undefined' ? null : Notification);
  if (ctor() === null) return null;
  return {
    permission: () => ctor()?.permission ?? 'denied',
    request: async () => (await ctor()?.requestPermission()) ?? 'denied',
    show: (title, body, tag, onClick) => {
      const N = ctor();
      if (N === null) return;
      try {
        const n = new N(title, { body, tag });
        n.onclick = () => {
          onClick();
          n.close();
        };
      } catch {
        // A browser that shows notifications only from a service worker (Chrome on Android) throws here: no banner, and
        // the E33 answer that asked for it still shows.
      }
    },
  };
}

// ---- The bell's choice, per browser ----

/** The bell's key in `localStorage`; another tab's change arrives as a `storage` event with it. */
export const BELL_KEY = 'tako.notify';

/** Whether the bell is on in this browser; off by default, and when storage is blocked. */
export function bellOn(): boolean {
  try {
    return window.localStorage.getItem(BELL_KEY) === 'on';
  } catch {
    return false;
  }
}

export function keepBell(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(BELL_KEY, 'on');
    else window.localStorage.removeItem(BELL_KEY);
  } catch {
    // Not kept; the bell still works on this page.
  }
}
