import { useEffect, useRef, useState } from 'react';
import type { GitStatus } from './contract';
import { GitRefused, type GitApi } from './data';
import { fetchFailedWords } from './git';

/** Every 5 minutes (api.md §29.12 #5). */
export const AUTO_FETCH_MS = 5 * 60_000;

const without = <T,>(m: Record<string, T>, k: string): Record<string, T> => {
  if (!(k in m)) return m;
  const { [k]: _gone, ...rest } = m;
  return rest;
};

/** The background fetch (api.md §29.10): E50 for each project with an open Changes tab, every `everyMs` while the page is
 *  visible. A failure is one quiet line per project, tried again only at the next tick; a 409 naming another panel action
 *  (`git_action`) skips that tick silently. `fresh`: each project's last answer, numbered; `clear`: the line goes. */
export function useAutoFetch(api: GitApi | null, projects: readonly string[], everyMs: number = AUTO_FETCH_MS) {
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [fresh, setFresh] = useState<Record<string, { status: GitStatus; n: number }>>({});
  const n = useRef(0);
  const key = [...projects].sort().join('\u0000');
  // A project whose tab closed drops its line and answer: reopened, it starts from E46, not from an old failure.
  useEffect(() => {
    const open = new Set(key === '' ? [] : key.split('\u0000'));
    const only = <T,>(m: Record<string, T>): Record<string, T> =>
      (Object.keys(m).every((k) => open.has(k)) ? m : Object.fromEntries(Object.entries(m).filter(([k]) => open.has(k))));
    setFailed(only);
    setFresh(only);
  }, [key]);
  useEffect(() => {
    if (!api || key === '') return;
    let live = true;
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      for (const p of key.split('\u0000')) {
        api.fetch(p).then((status) => {
          if (!live) return;
          setFresh((f) => ({ ...f, [p]: { status, n: ++n.current } }));
          setFailed((f) => without(f, p));
        }, (err: unknown) => {
          if (!live || (err instanceof GitRefused && err.refusal.gitAction !== null)) return;
          const error = err instanceof Error ? err.message : String(err);
          setFailed((f) => ({ ...f, [p]: fetchFailedWords(new Date(), error, err instanceof GitRefused ? err.refusal.output : null) }));
        });
      }
    };
    const id = window.setInterval(tick, everyMs);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [api, key, everyMs]);
  return { failed, fresh, clear: (p: string) => setFailed((f) => without(f, p)) };
}
