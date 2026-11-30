// When a box in the builder saves (api.md §16.4): when it loses focus, and 1 s after the last change; never per keystroke.
// One save of a box on its way at a time. The box takes the server's text only when it differs from what was typed, so
// what is typed is never overwritten under the cursor; a 409 keeps it until the user picks Keep mine or Take the file.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Send } from './data';

/** How long a box waits after the last change before it saves. */
export const SAVE_AFTER_MS = 1000;

/** The server's text of the box, and the file's version it belongs to. */
export interface Known { text: string; version: string }

/** A save's answer: saved (the server's text now), stale (409: the file now), or refused (its words). */
export type BoxSaved = ({ kind: 'saved' } & Known) | ({ kind: 'stale' } & Known) | { kind: 'refused'; message: string };

export interface SavedBox {
  saving: boolean;
  /** The last save went through and nothing was typed since: the box says "Saved". */
  saved: boolean;
  /** Not saved: the file changed on disk. Nothing saves until Keep mine or Take the file. */
  stale: boolean;
  refused: string | null;
  /** Call after each change of the text. */
  changed(): void;
  /** Call when the box loses focus. */
  blur(): void;
  /** Saves what was typed on the file as it is now. */
  keepMine(): void;
  /** Drops what was typed for the file's text. */
  takeFile(): void;
}

/** What a box says about its saving, quietly next to its name: on its way, through, or nothing. */
export const boxState = (box: Pick<SavedBox, 'saving' | 'saved'>): string => (box.saving ? 'Saving…' : box.saved ? 'Saved' : '');

/** A box's save: `text` made on `version`; `send.leaving` when the page is being hidden or closed. */
export type SaveBox = (text: string, version: string, send: Send) => Promise<BoxSaved>;

/** `server`: the box's text on the server now. `read`: what the box holds (null while it is not there yet); `take`
 *  puts a text in the box; `save` sends a text made on `version`. */
export function useSavedBox(server: Known, read: () => string | null, take: (text: string) => void, save: SaveBox): SavedBox {
  const latest = useRef({ server, read, take, save });
  // Layout, not passive: a 409 draws the prompt and the file now in one commit, and Keep mine clicked right after the
  // paint must already see that file, not the one before it (a second 409).
  useLayoutEffect(() => {
    latest.current = { server, read, take, save };
  });
  /** What the box's text was made on: the server's text and version it last agreed with. */
  const known = useRef<Known>(server);
  const timer = useRef<number | undefined>(undefined);
  const busy = useRef(false);
  /** The server's text moved while a save was on its way: looked at once it is answered. */
  const missed = useRef(false);
  const again = useRef(false);
  const staleNow = useRef(false);
  /** The text last refused: not sent again until it changes. */
  const refusedText = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [stale, setStale] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  /** The server's text moved (a gesture, the other box, the disk): the box follows only while nothing typed is unsaved. */
  const sync = useCallback(() => {
    if (busy.current || staleNow.current) {
      missed.current = true;
      return;
    }
    missed.current = false;
    const { server: now, read: holds, take: put } = latest.current;
    const typed = holds();
    if (typed !== null && typed !== known.current.text) return; // the next save decides: a 409 if the file moved
    if (typed !== null && now.text !== typed) put(now.text);
    known.current = now;
  }, []);

  const flush = useCallback(async (leaving = false): Promise<void> => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (staleNow.current) return;
    if (busy.current) {
      again.current = true;
      return;
    }
    const text = latest.current.read();
    if (text === null || text === known.current.text || text === refusedText.current) return;
    busy.current = true;
    setSaving(true);
    const answer = await latest.current.save(text, known.current.version, { leaving });
    busy.current = false;
    setSaving(false);
    if (answer.kind === 'saved') {
      known.current = { text: answer.text, version: answer.version };
      // The answer is newer than any file seen while it was on its way (a 409's, before Keep mine): not taken after it.
      missed.current = false;
      refusedText.current = null;
      setRefused(null);
      setSaved(latest.current.read() === answer.text);
      if (answer.text !== text && latest.current.read() === text) latest.current.take(answer.text);
    } else if (answer.kind === 'stale') {
      staleNow.current = true;
      setStale(true);
    } else {
      refusedText.current = text;
      setRefused(answer.message);
    }
    // Not sync() at once: the answer's file may not be drawn yet, and the props would still be the file before it.
    if (missed.current) sync();
    if (again.current) {
      again.current = false;
      void flush();
    }
  }, [sync]);

  useEffect(sync, [server.text, server.version, sync]);
  // Closed with a change not saved yet (no blur came first): it is saved now.
  useEffect(() => () => {
    if (timer.current !== undefined) void flush();
  }, [flush]);
  // The tab hidden or closed inside the 1 s: saved now, while the page can still send it.
  useEffect(() => {
    const now = () => {
      if (timer.current !== undefined) void flush(true);
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') now();
    };
    // Leaving the page while typing is not saved yet: the browser's own "Leave site?" prompt.
    const unsaved = (ev: BeforeUnloadEvent) => {
      const typed = latest.current.read();
      if (typed === null || typed === known.current.text) return;
      ev.preventDefault();
      ev.returnValue = '';
    };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', now);
    window.addEventListener('beforeunload', unsaved);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', now);
      window.removeEventListener('beforeunload', unsaved);
    };
  }, [flush]);

  return {
    saving, saved, stale, refused,
    changed: () => {
      setSaved(false);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), SAVE_AFTER_MS);
    },
    blur: () => void flush(),
    keepMine: () => {
      known.current = latest.current.server;
      staleNow.current = false;
      setStale(false);
      void flush();
    },
    takeFile: () => {
      known.current = latest.current.server;
      staleNow.current = false;
      setStale(false);
      latest.current.take(known.current.text);
    },
  };
}
