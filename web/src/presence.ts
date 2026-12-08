// "Tako is stopped" and the page's presence (api.md §37.2, §37.5): E58 held once per browser, and every request's
// network outcome folded into one flag. Plain functions; the hook is useStopped.ts.

/** What a request or E58 says about the server: it answered (`up`), it is not there (`down`), or E57 answered 202. */
export type ReachSignal = 'up' | 'down' | 'quit';

/** The line's first words (api.md §37.5), and what a request that met no server throws. */
export const STOPPED = 'Tako is stopped.';

/** An error as a panel shows it: `STOPPED` is left to the page's one line (api.md §37.5), never repeated in a panel. */
export const shownError = (text: string | null): string | null => (text === STOPPED ? null : text);

/** A first `down` is only a doubt: the line shows at a second `down` this long after it with no `up` between, so a
 *  blip (the server restarting, a flaky moment) never flashes it. E58 retries every second (`retry: 1000`). */
export const STOPPED_GRACE_MS = 3000;

export interface Reach {
  stopped: boolean;
  /** When the first `down` came with no `up` since; null: no doubt. */
  doubtSince: number | null;
  /** E57 answered 202: an `up` is not believed until a `down` showed the server gone (a poll answered just before it
   *  went must not hide the line). */
  quitting: boolean;
}
export const REACHED: Reach = { stopped: false, doubtSince: null, quitting: false };

/** The next `Reach` after `s` at `now`; the same object when nothing changes. */
export function reach(r: Reach, s: ReachSignal, now: number, graceMs = STOPPED_GRACE_MS): Reach {
  switch (s) {
    case 'quit':
      return { stopped: true, doubtSince: null, quitting: true };
    case 'up':
      return r.quitting ? r : REACHED;
    case 'down':
      if (r.stopped) return r.quitting ? { ...r, quitting: false } : r;
      if (r.doubtSince === null) return { ...r, doubtSince: now };
      return now - r.doubtSince >= graceMs ? { stopped: true, doubtSince: null, quitting: false } : r;
  }
}

// ---- E58, one per browser ----

/** The part of EventSource the holder uses. */
export interface PresenceStream {
  onerror: ((e: Event) => void) | null;
  onopen: ((e: Event) => void) | null;
  readonly readyState: number;
  close(): void;
}
/** The part of `navigator.locks` the holder uses (MDN Web Locks). */
export interface Locks {
  request(name: string, options: { signal: AbortSignal }, callback: () => Promise<void>): Promise<unknown>;
}
/** Where `pagehide` and `pageshow` fire: the window. */
export interface Page {
  addEventListener(type: 'pagehide' | 'pageshow', listener: () => void): void;
  removeEventListener(type: 'pagehide' | 'pageshow', listener: () => void): void;
}

export const PRESENCE_LOCK = 'tako-presence';
const CLOSED = 2; // EventSource.CLOSED
/** E58 refused with a status (the dev proxy's 502 while the server is gone) ends EventSource for good: opened again after. */
export const PRESENCE_RETRY_MS = 1000;

/** Holds E58 while this page has the `tako-presence` lock (every tab without `locks`): other tabs wait in line and the
 *  next takes over when the holder goes. Closed on `pagehide`, lock let go; held again on `pageshow`. `signal` hears E58
 *  open (`up`) and fail (`down`). `onHold` hears whether this page holds it now: only the holder notifies (api.md §47.3).
 *  Returns a stop function. */
export function holdPresence(
  open: () => PresenceStream, locks: Locks | null, page: Page, signal: (s: ReachSignal) => void, retryMs = PRESENCE_RETRY_MS,
  onHold: (holding: boolean) => void = () => {},
): () => void {
  let held: (() => void) | null = null;
  const hold = () => {
    if (held) return;
    let ended = false;
    let stream: PresenceStream | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let release = () => {};
    let holding = false;
    const openNow = () => {
      if (ended) return;
      if (!holding) {
        holding = true;
        onHold(true);
      }
      const s = open();
      stream = s;
      s.onopen = () => signal('up');
      s.onerror = () => {
        signal('down');
        if (s.readyState !== CLOSED) return; // EventSource retries by itself.
        s.close();
        retry = setTimeout(openNow, retryMs);
      };
    };
    const waiting = new AbortController();
    if (locks) {
      locks.request(PRESENCE_LOCK, { signal: waiting.signal }, () => {
        if (ended) return Promise.resolve();
        openNow();
        return new Promise<void>((resolve) => {
          release = resolve;
        });
        // Aborted while in line: `ended`, nothing opens. Refused (a SecurityError): this tab holds its own, as without
        // locks, so an open page is never taken for none.
      }).catch(openNow);
    } else {
      openNow();
    }
    held = () => {
      ended = true;
      clearTimeout(retry);
      stream?.close();
      waiting.abort();
      release();
      if (holding) onHold(false);
    };
  };
  const letGo = () => {
    held?.();
    held = null;
  };
  page.addEventListener('pagehide', letGo);
  page.addEventListener('pageshow', hold);
  hold();
  return () => {
    page.removeEventListener('pagehide', letGo);
    page.removeEventListener('pageshow', hold);
    letGo();
  };
}
