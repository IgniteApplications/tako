// "Tako is stopped" folded from signals, and E58 held once per browser (api.md §37.2, §37.5).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRESENCE_LOCK, REACHED, holdPresence, reach, type Locks, type Page, type PresenceStream, type Reach, type ReachSignal } from './presence';

const fold = (signals: [ReachSignal, number][], grace = 3000): Reach => signals.reduce((r, [s, t]) => reach(r, s, t, grace), REACHED);

describe('reach', () => {
  it('a blip never shows the line: one down, then an answer', () => {
    expect(fold([['down', 0]]).stopped).toBe(false);
    expect(fold([['down', 0], ['up', 500], ['down', 4000]]).stopped).toBe(false);
  });

  it('a second down a grace after the first, with no answer between, shows it; an answer hides it', () => {
    expect(fold([['down', 0], ['down', 1000], ['down', 2999]]).stopped).toBe(false);
    const stopped = fold([['down', 0], ['down', 3000]]);
    expect(stopped.stopped).toBe(true);
    expect(reach(stopped, 'up', 9000)).toBe(REACHED);
  });

  it('nothing changes, the same object: React renders nothing for an answer while all is well', () => {
    expect(reach(REACHED, 'up', 1)).toBe(REACHED);
    const doubt = fold([['down', 0]]);
    expect(reach(doubt, 'down', 10)).toBe(doubt);
  });

  it('E57\'s 202 shows it at once; an answer before the server is gone does not hide it, one after does', () => {
    const quit = fold([['quit', 0]]);
    expect(quit.stopped).toBe(true);
    expect(reach(quit, 'up', 10).stopped).toBe(true);
    const gone = reach(reach(quit, 'up', 10), 'down', 20);
    expect(gone.stopped).toBe(true);
    expect(reach(gone, 'up', 60_000)).toBe(REACHED);
  });
});

/** A stream the test opens, errors and closes. */
class FakeStream implements PresenceStream {
  onerror: ((e: Event) => void) | null = null;
  onopen: ((e: Event) => void) | null = null;
  readyState = 0;
  closed = false;
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }
  fail(state: 0 | 2) {
    this.readyState = state;
    this.onerror?.(new Event('error'));
  }
}

/** Web Locks for one name over "tabs": one holder, the others in line in order; aborting leaves the line. */
function fakeLocks() {
  const line: { granted: () => void; signal: AbortSignal; reject: (e: unknown) => void }[] = [];
  let holder = false;
  const next = () => {
    while (!holder && line.length > 0) {
      const w = line.shift()!;
      if (w.signal.aborted) continue;
      holder = true;
      w.granted();
    }
  };
  const locks: Locks = {
    request(name, { signal }, callback) {
      expect(name).toBe(PRESENCE_LOCK);
      return new Promise((resolve, reject) => {
        const w = {
          signal, reject,
          granted: () => void callback().then(() => {
            holder = false;
            resolve(undefined);
            next();
          }),
        };
        signal.addEventListener('abort', () => {
          const i = line.indexOf(w);
          if (i !== -1) {
            line.splice(i, 1);
            reject(new DOMException('aborted', 'AbortError'));
          }
        });
        line.push(w);
        next();
      });
    },
  };
  return locks;
}

function fakePage() {
  const listeners = new Map<string, Set<() => void>>();
  const page: Page = {
    addEventListener: (t, l) => void (listeners.get(t) ?? listeners.set(t, new Set()).get(t)!).add(l),
    removeEventListener: (t, l) => void listeners.get(t)?.delete(l),
  };
  return { page, fire: (t: 'pagehide' | 'pageshow') => [...(listeners.get(t) ?? [])].forEach((l) => l()) };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

afterEach(() => {
  vi.useRealTimers();
});

describe('holdPresence', () => {
  it('one E58 per browser: the second tab waits in line and takes over when the first goes', async () => {
    const locks = fakeLocks();
    const opened: string[] = [];
    const streams: FakeStream[] = [];
    const tab = (name: string) => holdPresence(() => {
      opened.push(name);
      const s = new FakeStream();
      streams.push(s);
      return s;
    }, locks, fakePage().page, () => {});
    const stopFirst = tab('first');
    const stopSecond = tab('second');
    await flush();
    expect(opened).toEqual(['first']);
    stopFirst();
    await flush();
    expect(streams[0].closed).toBe(true);
    expect(opened).toEqual(['first', 'second']);
    stopSecond();
    expect(streams[1].closed).toBe(true);
  });

  it('onHold says which tab holds the lock: only that one notifies (api.md §47.3)', async () => {
    const locks = fakeLocks();
    const heard: string[] = [];
    const tab = (name: string, page = fakePage().page) =>
      holdPresence(() => new FakeStream(), locks, page, () => {}, 1000, (h) => heard.push(`${name} ${h}`));
    const stopFirst = tab('first');
    const stopSecond = tab('second');
    await flush();
    expect(heard).toEqual(['first true']);
    stopFirst();
    await flush();
    expect(heard).toEqual(['first true', 'first false', 'second true']);
    stopSecond();
    expect(heard.at(-1)).toBe('second false');
    // Without locks each tab holds its own.
    const alone: boolean[] = [];
    holdPresence(() => new FakeStream(), null, fakePage().page, () => {}, 1000, (h) => alone.push(h))();
    expect(alone).toEqual([true, false]);
  });

  it('pagehide closes E58 and lets the lock go; pageshow holds it again', async () => {
    const locks = fakeLocks();
    const { page, fire } = fakePage();
    const streams: FakeStream[] = [];
    const stop = holdPresence(() => {
      const s = new FakeStream();
      streams.push(s);
      return s;
    }, locks, page, () => {});
    await flush();
    fire('pagehide');
    await flush();
    expect(streams.map((s) => s.closed)).toEqual([true]);
    // Another tab gets the lock meanwhile.
    let other = 0;
    const stopOther = holdPresence(() => (other++, new FakeStream()), locks, fakePage().page, () => {});
    await flush();
    expect(other).toBe(1);
    stopOther();
    fire('pageshow');
    await flush();
    expect(streams.map((s) => s.closed)).toEqual([true, false]);
    // pageshow on the first load (not from bfcache) holds nothing twice.
    fire('pageshow');
    await flush();
    expect(streams).toHaveLength(2);
    stop();
    expect(streams[1].closed).toBe(true);
  });

  it('without navigator.locks each tab opens its own; open is up, an error is down', () => {
    const heard: ReachSignal[] = [];
    const s = new FakeStream();
    const stop = holdPresence(() => s, null, fakePage().page, (x) => heard.push(x));
    s.open();
    s.fail(0);
    s.open();
    expect(heard).toEqual(['up', 'down', 'up']);
    stop();
    expect(s.closed).toBe(true);
  });

  it('a lock request refused (not aborted) holds E58 in this tab, as without locks; one aborted by pagehide opens nothing', async () => {
    let opened = 0;
    const refusing: Locks = { request: () => Promise.reject(new DOMException('no locks here', 'SecurityError')) };
    const stop = holdPresence(() => (opened++, new FakeStream()), refusing, fakePage().page, () => {});
    await flush();
    expect(opened).toBe(1);
    stop();
    const locks = fakeLocks();
    const stopFirst = holdPresence(() => new FakeStream(), locks, fakePage().page, () => {});
    const second = fakePage();
    holdPresence(() => (opened++, new FakeStream()), locks, second.page, () => {});
    second.fire('pagehide');
    await flush();
    stopFirst();
    await flush();
    expect(opened).toBe(1);
  });

  it('a stream refused with a status (the dev proxy\'s 502) is opened again after `retryMs`; stopped, it is not', () => {
    vi.useFakeTimers();
    const streams: FakeStream[] = [];
    const heard: ReachSignal[] = [];
    const stop = holdPresence(() => {
      const s = new FakeStream();
      streams.push(s);
      return s;
    }, null, fakePage().page, (x) => heard.push(x), 1000);
    streams[0].fail(2);
    expect(heard).toEqual(['down']);
    vi.advanceTimersByTime(999);
    expect(streams).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(streams).toHaveLength(2);
    streams[1].fail(2);
    stop();
    vi.advanceTimersByTime(5000);
    expect(streams).toHaveLength(2);
  });
});
