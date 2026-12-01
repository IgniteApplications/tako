import { useState } from 'react';
import type { Orphans } from './contract';
import styles from './App.module.css';

/** Worktree folders and tako/* branches whose run is gone (api.md E13): named, with how to remove them. Tako never does. */
export function Leftovers({ count, folders, branches, pins }: Orphans) {
  // The lists exist only while opened.
  const [open, setOpen] = useState(false);
  return (
    <details className={styles.leftovers} onToggle={(ev) => setOpen(ev.currentTarget.open)}>
      <summary>{count} leftover {count === 1 ? 'worktree' : 'worktrees'}</summary>
      {open && folders.length > 0 && (
        <ul aria-label="Leftover folders">{folders.map((f) => <li key={f}><code>{f}</code></li>)}</ul>
      )}
      {open && branches.length > 0 && (
        <ul aria-label="Leftover branches">{branches.map((b) => <li key={b}><code>{b}</code></li>)}</ul>
      )}
      {/* api.md §30.3: Tako removes them itself once their folder and branch are gone. */}
      {open && pins.length > 0 && <p>{pins.length} leftover snapshot {pins.length === 1 ? 'pin' : 'pins'}</p>}
      {open && <p>Remove with <code>git worktree remove</code> / <code>git branch -D</code>.</p>}
    </details>
  );
}
