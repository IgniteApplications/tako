// Tell me when something needs me (api.md §47.2, §47.3, ADR-046): `(N) Tako` in the tab, the bell in the rail's foot, one
// banner per E33 answer with something new, only from the presence holder, never while the page is visible and focused,
// and a click that goes where the row's click goes. On the recorded server, with a stand-in for the Notification API.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from './App';
import type { Server } from './data';
import type { AllRuns, AllRunsSchedule } from './contract';
import { fixtureServer } from './fixtureSource';
import { BLOCKED } from './NotifyBell';
import { BELL_HINT } from './SchedulePanel';
import { pipelinesOf } from './fixtures.test-util';
import { toMerge } from './status';

/** The browser's Notification, as the page uses it (MDN): a permission, a request, and banners that can be clicked. */
class FakeNotification {
  static permission: NotificationPermission = 'default';
  /** What the next request answers. */
  static answer: NotificationPermission = 'granted';
  static requests = 0;
  static shown: FakeNotification[] = [];
  static async requestPermission(): Promise<NotificationPermission> {
    FakeNotification.requests++;
    FakeNotification.permission = FakeNotification.answer;
    return FakeNotification.answer;
  }
  onclick: (() => void) | null = null;
  closed = false;
  readonly body: string;
  readonly tag: string;
  constructor(readonly title: string, options: { body: string; tag: string }) {
    this.body = options.body;
    this.tag = options.tag;
    FakeNotification.shown.push(this);
  }
  close() {
    this.closed = true;
  }
}

let focused = false;
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  FakeNotification.permission = 'default';
  FakeNotification.answer = 'granted';
  FakeNotification.requests = 0;
  FakeNotification.shown = [];
  vi.stubGlobal('Notification', FakeNotification);
  focused = false;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  vi.spyOn(window, 'focus').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (document as { visibilityState?: unknown }).visibilityState; // back to jsdom's own
  document.title = 'Tako';
});

const rail = () => within(screen.getByRole('navigation', { name: 'Views' }));
const bell = () => rail().getByRole('button', { name: /^Notifications|^Blocked/ });
/** The bell on and allowed, as a browser that said yes before. */
const allowed = () => {
  FakeNotification.permission = 'granted';
  window.localStorage.setItem('tako.notify', 'on');
};

/** The recorded server, its E33 changed by the test between answers; `holds`: whether this page gets the presence lock. */
function changing(holds = true) {
  const real = fixtureServer();
  let change: (a: AllRuns) => AllRuns = (a) => a;
  let answers = 0;
  const server: Server = {
    ...real,
    allRuns: async () => {
      const a = change(await real.allRuns());
      answers++;
      return a;
    },
    holdPresence: (onHold) => {
      if (holds) onHold?.(true);
      return () => {};
    },
  };
  return {
    server, real,
    answers: () => answers,
    /** From the next answer on, E33 says this. */
    set: (f: (a: AllRuns) => AllRuns) => {
      change = f;
    },
  };
}

/** Tako's first run that needs nothing now waits at a gate `ask` (a block no graph names, so its id shows). */
const newGate = (a: AllRuns): AllRuns => {
  const [first, ...rest] = a.projects;
  const at = first.runs.findIndex((r) => r.waits.length === 0 && r.state !== 'paused' && r.state !== 'ready' && !r.worktrees.some(toMerge));
  if (at < 0) throw new Error('no run in Tako that needs nothing');
  const runs = first.runs.map((r, i) => (i === at ? { ...r, state: 'waiting' as const, waits: [{ block: 'ask', reason: 'gate' as const, tool: null }] } : r));
  return { ...a, projects: [{ ...first, runs }, ...rest] };
};
const gateRun = (a: AllRuns) => a.projects[0].runs.find((r) => r.waits.some((w) => w.block === 'ask'))!;

const open = (server: Server) => render(<App connectTo={() => Promise.resolve(server)} pollMs={20} />);
/** Some answers after now, so a quiet tick surely came. */
const answersPass = async (t: { answers: () => number }, n = 3) => {
  const at = t.answers();
  await waitFor(() => expect(t.answers()).toBeGreaterThanOrEqual(at + n));
};

describe('the tab title (api.md §47.2)', () => {
  it('is `(N) Tako` with the rail\'s count, and follows it', async () => {
    const t = changing();
    open(t.server);
    fireEvent.click(await screen.findByRole('button', { name: 'Pipelines' }));
    const count = () => Number(/^Runs, (\d+) waiting for you$/.exec(rail().getByRole('button', { name: /^Runs/ }).getAttribute('aria-label') ?? '')?.[1] ?? 0);
    await waitFor(() => expect(count()).toBeGreaterThan(0));
    const before = count();
    expect(document.title).toBe(`(${before}) Tako`);
    t.set(newGate);
    await waitFor(() => expect(document.title).toBe(`(${before + 1}) Tako`));
    t.set((a) => ({ ...a, projects: a.projects.map((p) => ({ ...p, runs: [] })), schedules: [], schedulesError: null }));
    await waitFor(() => expect(document.title).toBe('Tako'));
  });
});

describe('the bell in the rail\'s foot (api.md §47.3)', () => {
  it('no Notification in this browser: no bell', async () => {
    render(<App connectTo={() => Promise.resolve(fixtureServer())} notifications={null} />);
    await screen.findByRole('navigation', { name: 'Runs' });
    expect(rail().queryByRole('button', { name: /^Notifications|^Blocked/ })).toBeNull();
  });

  it('off by default; the first click asks the browser, a yes turns it on and is kept per browser; a click turns it off', async () => {
    open(fixtureServer());
    await screen.findByRole('navigation', { name: 'Runs' });
    expect(bell().getAttribute('aria-label')).toBe('Notifications off');
    expect(bell().getAttribute('aria-pressed')).toBe('false');
    expect(FakeNotification.requests).toBe(0);
    fireEvent.click(bell());
    await waitFor(() => expect(bell().getAttribute('aria-label')).toBe('Notifications on'));
    expect(bell().getAttribute('aria-pressed')).toBe('true');
    expect(FakeNotification.requests).toBe(1);
    expect(window.localStorage.getItem('tako.notify')).toBe('on');
    fireEvent.click(bell());
    expect(bell().getAttribute('aria-label')).toBe('Notifications off');
    expect(window.localStorage.getItem('tako.notify')).toBeNull();
    // Allowed already: no second question.
    fireEvent.click(bell());
    await waitFor(() => expect(bell().getAttribute('aria-label')).toBe('Notifications on'));
    expect(FakeNotification.requests).toBe(1);
  });

  it('per browser: switched in another tab, this tab\'s bell follows (its `storage` event), permission read afresh', async () => {
    open(fixtureServer());
    await screen.findByRole('navigation', { name: 'Runs' });
    expect(bell().getAttribute('aria-label')).toBe('Notifications off');
    // The other tab asked and was allowed, and turned the bell on.
    FakeNotification.permission = 'granted';
    window.localStorage.setItem('tako.notify', 'on');
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'tako.notify', newValue: 'on' })); });
    expect(bell().getAttribute('aria-label')).toBe('Notifications on');
    window.localStorage.removeItem('tako.notify');
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'tako.notify', newValue: null })); });
    expect(bell().getAttribute('aria-label')).toBe('Notifications off');
  });

  it('refused: the bell says where to allow it, and stays off', async () => {
    FakeNotification.answer = 'denied';
    open(fixtureServer());
    await screen.findByRole('navigation', { name: 'Runs' });
    fireEvent.click(bell());
    await waitFor(() => expect(bell().getAttribute('aria-label')).toBe(BLOCKED));
    expect(bell().getAttribute('title')).toBe(BLOCKED);
    expect(bell().getAttribute('aria-pressed')).toBe('false');
    expect(window.localStorage.getItem('tako.notify')).toBeNull();
    // Blocked takes no click: only the site settings can change it.
    expect(bell().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(bell());
    expect(FakeNotification.requests).toBe(1);
    expect(bell().getAttribute('aria-label')).toBe(BLOCKED);
  });

  it('off and on are not disabled; only blocked is', async () => {
    open(fixtureServer());
    await screen.findByRole('navigation', { name: 'Runs' });
    expect(bell().hasAttribute('aria-disabled')).toBe(false);
  });
});

describe('a banner when something new needs you (api.md §47.1, §47.3)', () => {
  it('the first answer is only the baseline; a new wait gives one banner in the row\'s words; a click opens its run', async () => {
    allowed();
    const t = changing();
    open(t.server);
    await answersPass(t);
    // The recorded runs that need you since the load: no banner.
    expect(FakeNotification.shown).toEqual([]);
    let shownRun = '';
    t.set((a) => {
      const b = newGate(a);
      shownRun = gateRun(b).id;
      return b;
    });
    await waitFor(() => expect(FakeNotification.shown).toHaveLength(1));
    const [n] = FakeNotification.shown;
    expect(n.title).toBe('Tako');
    expect(n.body).toMatch(/^Tako · .+ · waiting for you · approval · ask$/);
    expect(n.tag).toBe(`run -Users-you-dev-Tako ${shownRun}`);
    // Quiet answers after it: no second banner.
    await answersPass(t);
    expect(FakeNotification.shown).toHaveLength(1);
    act(() => n.onclick?.());
    expect(window.focus).toHaveBeenCalled();
    expect(n.closed).toBe(true);
    await waitFor(() => expect(window.location.search).toBe(`?project=-Users-you-dev-Tako&run=${shownRun}`));
  });

  it('several new in one answer: one banner, "<N> need you · " and the first one\'s words; a click opens that one', async () => {
    allowed();
    const t = changing();
    t.set((a) => ({ ...a, schedules: [], schedulesError: null }));
    open(t.server);
    fireEvent.click(await screen.findByRole('button', { name: 'Pipelines' }));
    await answersPass(t);
    let shownRun = '';
    t.set((a) => {
      const b = newGate(a);
      shownRun = gateRun(b).id;
      return { ...b, schedules: [], schedulesError: 'schedules.json cannot be read.' };
    });
    await waitFor(() => expect(FakeNotification.shown).toHaveLength(1));
    expect(FakeNotification.shown[0].body).toMatch(/^2 need you · Tako · .+ · waiting for you · approval · ask$/);
    act(() => FakeNotification.shown[0].onclick?.());
    // The run the banner names, as the single-item banner opens it; not the Runs list.
    await waitFor(() => expect(window.location.search).toBe(`?project=-Users-you-dev-Tako&run=${shownRun}`));
  });

  it('a schedule that starts to need you: its line\'s words; a click opens its row in Pipelines', async () => {
    allowed();
    const t = changing();
    let other: AllRunsSchedule | undefined;
    t.set((a) => {
      other = a.schedules.find((s) => s.pipeline === 'other');
      return { ...a, schedules: [] };
    });
    open(t.server);
    await answersPass(t);
    expect(other).toBeDefined();
    t.set((a) => ({ ...a, schedules: a.schedules.filter((s) => s.id === other?.id) }));
    await waitFor(() => expect(FakeNotification.shown).toHaveLength(1));
    // As a run's banner: project, the item, then why.
    expect(FakeNotification.shown[0].body).toBe('notes · schedule other · waiting for you · not installed');
    act(() => FakeNotification.shown[0].onclick?.());
    const group = within(await within(await screen.findByRole('navigation', { name: 'Pipelines' })).findByRole('region', { name: 'Schedules' }));
    const row = await group.findByRole('listitem', { name: 'other · notes · weekdays 08:00' });
    await waitFor(() => expect(document.activeElement).toBe(within(row).getByRole('button', { name: 'other · weekdays 08:00' })));
  });

  it('none while the page is visible and focused, and a wait seen then does not notify later on blur', async () => {
    allowed();
    focused = true;
    const t = changing();
    open(t.server);
    await answersPass(t);
    t.set(newGate);
    await answersPass(t);
    expect(FakeNotification.shown).toEqual([]);
    focused = false;
    await answersPass(t);
    expect(FakeNotification.shown).toEqual([]);
  });

  it('a hidden tab polls on and notifies, focused or not', async () => {
    allowed();
    focused = true;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    const t = changing();
    open(t.server);
    await answersPass(t);
    t.set(newGate);
    await waitFor(() => expect(FakeNotification.shown).toHaveLength(1));
  });

  it('only the tab that holds the presence lock notifies', async () => {
    allowed();
    const t = changing(false);
    open(t.server);
    await answersPass(t);
    t.set(newGate);
    await answersPass(t);
    expect(FakeNotification.shown).toEqual([]);
  });

  it('the bell turned on in another tab: the lock holder notifies; turned off there: it stops', async () => {
    FakeNotification.permission = 'granted';
    const t = changing();
    open(t.server);
    await answersPass(t);
    window.localStorage.setItem('tako.notify', 'on');
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'tako.notify', newValue: 'on' })); });
    t.set(newGate);
    await waitFor(() => expect(FakeNotification.shown).toHaveLength(1));
    window.localStorage.removeItem('tako.notify');
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'tako.notify', newValue: null })); });
    t.set((a) => a);
    await answersPass(t);
    t.set(newGate);
    await answersPass(t);
    expect(FakeNotification.shown).toHaveLength(1);
  });

  it('a browser whose Notification throws (service-worker only): no banner, and the answer still shows', async () => {
    allowed();
    vi.stubGlobal('Notification', class extends FakeNotification {
      constructor(title: string, options: { body: string; tag: string }) {
        super(title, options);
        throw new TypeError('Illegal constructor');
      }
    });
    const t = changing();
    open(t.server);
    await answersPass(t);
    const before = document.title;
    t.set(newGate);
    await waitFor(() => expect(document.title).not.toBe(before));
  });

  it('the bell off: the title only', async () => {
    FakeNotification.permission = 'granted';
    const t = changing();
    open(t.server);
    await answersPass(t);
    t.set(newGate);
    await waitFor(() => expect(document.title).toMatch(/^\(\d+\) Tako$/));
    await answersPass(t);
    expect(FakeNotification.shown).toEqual([]);
  });
});

describe('opened by `tako fire` with `new=1` (ADR-046)', () => {
  const hidden = () => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });

  it('the first answer is all new: one banner for what opened the page; `new` leaves the URL, the run stays', async () => {
    allowed();
    hidden();
    const t = changing();
    let shownRun = '';
    t.set((a) => {
      const b = newGate(a);
      shownRun = gateRun(b).id;
      return { ...b, projects: [{ ...b.projects[0], runs: [gateRun(b)] }], schedules: [], schedulesError: null };
    });
    window.history.replaceState(null, '', '/?project=-Users-you-dev-Tako&run=r0&new=1');
    open(t.server);
    await waitFor(() => expect(FakeNotification.shown).toHaveLength(1));
    expect(FakeNotification.shown[0].body).toMatch(/^Tako · .+ · waiting for you · approval · ask$/);
    expect(FakeNotification.shown[0].tag).toBe(`run -Users-you-dev-Tako ${shownRun}`);
    expect(new URLSearchParams(window.location.search).has('new')).toBe(false);
    // Quiet answers after it: no second banner.
    await answersPass(t);
    expect(FakeNotification.shown).toHaveLength(1);
  });

  it('the lock granted after the first answer: the banner comes with the first answer that holds it, once', async () => {
    allowed();
    hidden();
    const t = changing(false);
    let grant: ((h: boolean) => void) | undefined;
    const server: Server = { ...t.server, holdPresence: (onHold) => { grant = onHold; return () => {}; } };
    t.set((a) => ({ ...newGate(a), schedules: [], schedulesError: null }));
    window.history.replaceState(null, '', '/?new=1');
    open(server);
    await answersPass(t);
    expect(FakeNotification.shown).toEqual([]);
    act(() => grant?.(true));
    await waitFor(() => expect(FakeNotification.shown).toHaveLength(1));
    expect(FakeNotification.shown[0].body).toMatch(/waiting for you/);
    await answersPass(t);
    expect(FakeNotification.shown).toHaveLength(1);
  });

  it('alone (`/?new=1`): the banner, and the URL loses `new`', async () => {
    allowed();
    hidden();
    const t = changing();
    t.set((a) => ({ ...a, projects: a.projects.map((p) => ({ ...p, runs: [] })), schedules: [], schedulesError: 'schedules.json cannot be read.' }));
    window.history.replaceState(null, '', '/?new=1');
    open(t.server);
    await waitFor(() => expect(FakeNotification.shown).toHaveLength(1));
    expect(FakeNotification.shown[0].body).toBe('schedules · waiting for you · schedules.json cannot be read.');
    expect(new URLSearchParams(window.location.search).has('new')).toBe(false);
  });

  it('the other rules still hold: the bell off, or the page visible and focused, gives no banner; `new` still leaves', async () => {
    FakeNotification.permission = 'granted';
    hidden();
    const t = changing();
    window.history.replaceState(null, '', '/?new=1');
    open(t.server);
    await answersPass(t);
    expect(FakeNotification.shown).toEqual([]);
    expect(new URLSearchParams(window.location.search).has('new')).toBe(false);
  });

  it('visible and focused: no banner', async () => {
    allowed();
    focused = true;
    const t = changing();
    window.history.replaceState(null, '', '/?new=1');
    open(t.server);
    await answersPass(t);
    expect(FakeNotification.shown).toEqual([]);
  });

  it('without the flag: the first answer is only the baseline', async () => {
    allowed();
    hidden();
    const t = changing();
    open(t.server);
    await answersPass(t);
    expect(FakeNotification.shown).toEqual([]);
  });
});

describe('the dot on the tab icon', () => {
  const icon = () => document.head.querySelector('link[rel="icon"]')?.getAttribute('href');
  afterEach(() => document.head.querySelectorAll('link[rel="icon"]').forEach((l) => l.remove()));

  it('a dot while the rail\'s `! N` is above 0; the plain icon at 0', async () => {
    // The page's own link, as index.html has it (earlier tests' pages added one each).
    document.head.querySelectorAll('link[rel="icon"]').forEach((l) => l.remove());
    const link = document.createElement('link');
    link.rel = 'icon';
    link.href = '/favicon.svg';
    document.head.appendChild(link);
    const t = changing();
    open(t.server);
    await waitFor(() => expect(document.title).toMatch(/^\(\d+\) Tako$/));
    expect(icon()).toBe('/favicon-dot.svg');
    t.set((a) => ({ ...a, projects: a.projects.map((p) => ({ ...p, runs: [] })), schedules: [], schedulesError: null }));
    await waitFor(() => expect(document.title).toBe('Tako'));
    expect(icon()).toBe('/favicon.svg');
    // The same link, not a second one.
    expect(document.head.querySelectorAll('link[rel="icon"]')).toHaveLength(1);
  });
});

describe('the bell line in the Schedule panel', () => {
  /** The recorded server with `nightly` in Tako, ready, so Schedule… shows on its row. */
  const scheduleForm = async () => {
    const server = fixtureServer();
    await server.createTemplate('-Users-you-dev-Tako', { name: 'nightly', from: 'quick' });
    open(server);
    fireEvent.click(await (await pipelinesOf('Tako')).findByRole('button', { name: 'Schedule nightly' }));
    const form = within(screen.getByRole('complementary', { name: 'Schedule nightly in Tako' }));
    await form.findByLabelText('Task');
    return form;
  };

  it('the bell off: the line shows; turned on from the rail, it goes', async () => {
    const form = await scheduleForm();
    expect(form.getByText(BELL_HINT)).toBeTruthy();
    fireEvent.click(bell());
    await waitFor(() => expect(bell().getAttribute('aria-label')).toBe('Notifications on'));
    expect(form.queryByText(BELL_HINT)).toBeNull();
  });

  it('the bell on: no line', async () => {
    allowed();
    const form = await scheduleForm();
    expect(form.queryByText(BELL_HINT)).toBeNull();
  });

  it('blocked: no line', async () => {
    FakeNotification.permission = 'denied';
    const form = await scheduleForm();
    expect(form.queryByText(BELL_HINT)).toBeNull();
  });

  it('a browser with no Notification: no bell, no line', async () => {
    const server = fixtureServer();
    await server.createTemplate('-Users-you-dev-Tako', { name: 'nightly', from: 'quick' });
    render(<App connectTo={() => Promise.resolve(server)} pollMs={20} notifications={null} />);
    fireEvent.click(await (await pipelinesOf('Tako')).findByRole('button', { name: 'Schedule nightly' }));
    const form = within(screen.getByRole('complementary', { name: 'Schedule nightly in Tako' }));
    await form.findByLabelText('Task');
    expect(form.queryByText(BELL_HINT)).toBeNull();
  });
});
