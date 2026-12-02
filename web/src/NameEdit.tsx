import { useState } from 'react';
import { shownError } from './presence';
import styles from './App.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A name in a header that is renamed where it shows (api.md §27.3): a click turns it into a field; Enter saves, Escape
 *  or leaving the field cancels. `onSave` gets the text as typed; refused, the server's words show under it and the field
 *  stays. Saved, the field closes: the name shown comes from the caller, which follows the server (for a run, the event). */
export function NameEdit({ text, title, value = text, label, onSave, className = '', startOpen = false, onClose }: {
  /** What shows: the name now. */
  text: string;
  /** The tooltip (a run's full id). */
  title?: string;
  /** What the field starts with; `text` when not given. */
  value?: string;
  /** The field's name for screen readers: "Run name", "Pipeline name". */
  label: string;
  onSave: (typed: string) => Promise<void>;
  /** The name's own look where it shows (bold, cut at its end). */
  className?: string;
  /** Opens as the field (a Rename button asked for it); `onClose` is told when the field closes, saved or not. */
  startOpen?: boolean;
  onClose?: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(startOpen ? value : null);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const stop = () => {
    setEditing(null);
    setRefused(null);
    onClose?.();
  };
  const save = () => {
    if (editing === null || sending) return;
    if (editing.trim() === value.trim()) {
      stop();
      return;
    }
    setSending(true);
    setRefused(null);
    onSave(editing).then(
      () => {
        setSending(false);
        stop();
      },
      (err: unknown) => {
        setSending(false);
        setRefused(message(err));
      },
    );
  };
  if (editing === null) {
    return (
      <button type="button" className={`${styles.nameEdit} ${className}`} title={title} onClick={() => setEditing(value)}>
        {text}
      </button>
    );
  }
  return (
    <span className={styles.nameField}>
      <input
        type="text"
        aria-label={label}
        autoFocus
        value={editing}
        disabled={sending}
        onChange={(ev) => setEditing(ev.target.value)}
        onFocus={(ev) => ev.currentTarget.select()}
        onBlur={() => !sending && refused === null && stop()}
        onKeyDown={(ev) => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            save();
          } else if (ev.key === 'Escape') {
            // Only the field: the panel behind it stays open.
            ev.preventDefault();
            ev.stopPropagation();
            stop();
          }
        }}
      />
      {shownError(refused) !== null && <span role="alert" className={styles.nameError}>{refused}</span>}
    </span>
  );
}
