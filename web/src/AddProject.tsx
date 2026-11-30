import { useState } from 'react';
import type { Orphans } from './contract';
import styles from './App.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The path field of "Add project…" in New run's project list (E14): added, the caller opens New run on the project.
 *  A refusal shows under the field, in the server's words. */
export function AddProject({ onAdd, onCancel, className = styles.projects }: {
  onAdd: (path: string) => Promise<void>; onCancel: () => void; className?: string;
}) {
  const [path, setPath] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = () => {
    if (!path.trim() || adding) return;
    setAdding(true);
    setError(null);
    onAdd(path.trim()).then(
      () => {
        setAdding(false);
        setPath('');
      },
      (err: unknown) => {
        setAdding(false);
        setError(message(err));
      },
    );
  };
  return (
    <div className={className}>
      <form
        className={styles.addProject}
        onSubmit={(ev) => {
          ev.preventDefault();
          add();
        }}
        onKeyDown={(ev) => {
          if (ev.key === 'Escape') onCancel();
        }}
      >
        <input autoFocus aria-label="Add project by path" placeholder="Add project by path" value={path} onChange={(ev) => setPath(ev.target.value)} />
        <button type="submit" disabled={!path.trim() || adding}>Add</button>
      </form>
      {error && <p role="alert" className={styles.addError}>{error}</p>}
    </div>
  );
}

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
