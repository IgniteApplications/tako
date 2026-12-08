import { useState } from 'react';
import type { Notifier } from './notify';
import styles from './App.module.css';

const BELL = (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
    <path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1 1H3z" />
    <path d="M6.75 14h2.5" strokeLinecap="round" />
  </svg>
);
/** Off: the same bell, struck through, so the state reads without colour. Blocked: struck through and dimmed. */
const BELL_OFF = (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
    <path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1 1H3z" />
    <path d="M6.75 14h2.5M2.5 2.5l11 11" strokeLinecap="round" />
  </svg>
);

export const BLOCKED = "Blocked in this browser's site settings";

/** The bell at the rail's foot (api.md §47.3): off by default; the first click asks the browser's permission (a click is
 *  what Safari and Firefox need). Refused: the bell says so, dimmed, and a click does nothing (only the site settings
 *  can change it). */
export function NotifyBell({ notifier, on, onChange }: { notifier: Notifier; on: boolean; onChange: (on: boolean) => void }) {
  // Read on each render, not kept: another tab may have asked, or the site settings changed it.
  const permission = notifier.permission();
  const [asking, setAsking] = useState(false);
  const shown = on && permission === 'granted';
  const blocked = permission === 'denied';
  const words = blocked ? BLOCKED : shown ? 'Notifications on' : 'Notifications off';
  const click = async () => {
    if (blocked) return;
    if (shown) {
      onChange(false);
      return;
    }
    let p = notifier.permission();
    if (p !== 'granted') {
      setAsking(true);
      try {
        p = await notifier.request();
      } catch {
        p = notifier.permission();
      } finally {
        setAsking(false);
      }
    }
    if (p === 'granted') onChange(true);
  };
  return (
    <button
      type="button"
      className={`${styles.railItem} ${styles.railBell}`}
      title={words}
      aria-label={words}
      aria-pressed={shown}
      aria-disabled={blocked || undefined}
      disabled={asking}
      onClick={() => void click()}
    >
      {shown ? BELL : BELL_OFF}
    </button>
  );
}
