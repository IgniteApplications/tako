import { useEffect, useRef, useState } from 'react';
import type { Server } from './data';
import { REACHED, STOPPED_GRACE_MS, reach } from './presence';

/** Whether the page says "Tako is stopped" (api.md §37.5). Holds E58 while live and folds what `server.watch` hears.
 *  A first `down` asks `probe` (an E33 read) just after `graceMs`: a second `down` then confirms it, an answer clears it.
 *  `onHold` hears whether this page holds E58's lock (api.md §47.3). */
export function useStopped(server: Server | null, probe: () => void, graceMs = STOPPED_GRACE_MS, onHold?: (holding: boolean) => void): boolean {
  const [r, setR] = useState(REACHED);
  const heldRef = useRef(onHold);
  heldRef.current = onHold;
  useEffect(() => {
    if (!server) return;
    const unwatch = server.watch((s) => setR((prev) => reach(prev, s, Date.now(), graceMs)));
    const release = server.holdPresence((h) => heldRef.current?.(h));
    return () => {
      release();
      unwatch();
    };
  }, [server, graceMs]);
  const doubt = r.stopped ? null : r.doubtSince;
  useEffect(() => {
    if (doubt === null) return;
    // Just after the grace, so the probe's `down` is surely late enough to confirm.
    const timer = setTimeout(probe, graceMs + 10);
    return () => clearTimeout(timer);
  }, [doubt, probe, graceMs]);
  return r.stopped;
}
