// "Run again from here" on a stage of a finished or stopped run (api.md §30): an optional note, then E54. Hand edits in
// the worktree are lost only after the user said so (its 409 `dirty_worktree`); every other refusal in the server's words.
import { useEffect, useRef, useState } from 'react';
import { Refused } from './data';
import { clearsByItself } from './rerun';
import styles from './DetailPanel.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** `stage`: its name, for the note's label. `version`: the run's event count; a refusal holds Run again back until the run
 *  changes (restored, stopped…), since asking again unchanged gets the same answer. `onRun`: E54 with the note ('' for
 *  none); resolves once the server wrote `run-rewound`. */
export function RunAgain({ stage, version, onRun }: { stage: string; version: number; onRun: (text: string, force: boolean) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<{ text: string; version: number } | null>(null);
  /** A 409 for hand edits: the server's words; Run again sends `force` only from here. */
  const [handEdits, setHandEdits] = useState<string | null>(null);
  const noteBox = useRef<HTMLTextAreaElement>(null);
  const loseButton = useRef<HTMLButtonElement>(null);
  // The keyboard lands where the next step is: the note once opened, the confirmation's first button once it asks.
  useEffect(() => {
    if (open) noteBox.current?.focus();
  }, [open]);
  useEffect(() => {
    if (handEdits !== null) loseButton.current?.focus();
  }, [handEdits]);

  const send = (force: boolean) => {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    onRun(note.trim(), force).then(
      () => {
        setBusy(false);
        setOpen(false);
        setNote('');
        setHandEdits(null);
      },
      (err: unknown) => {
        setBusy(false);
        if (!force && err instanceof Refused && err.dirtyWorktree) {
          setHandEdits(message(err));
          return;
        }
        setHandEdits(null);
        // A held lock or a stop still ending clears by itself: Run again stays open to try at once.
        const text = message(err);
        setRefusal({ text, version: clearsByItself(err instanceof Refused ? err.code : null, text) ? -1 : version });
      },
    );
  };
  const cancel = () => {
    setOpen(false);
    setHandEdits(null);
    setRefusal(null);
  };
  const held = refusal !== null && refusal.version === version;

  if (!open) {
    return (
      <div className={styles.choices}>
        <button type="button" className={styles.discard} onClick={() => setOpen(true)}>Run again from here</button>
      </div>
    );
  }
  return (
    <form
      className={styles.answer}
      aria-label="Run again from here"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (!held) send(false);
      }}
    >
      <label className={styles.where} htmlFor="run-again-note">Note for {stage} (optional)</label>
      <textarea
        id="run-again-note" ref={noteBox} rows={3} value={note} disabled={busy || handEdits !== null}
        onChange={(ev) => setNote(ev.target.value)}
      />
      {handEdits !== null ? (
        <div role="group" aria-label="Lose the hand edits?" className={styles.confirm}>
          <p>You changed files in the worktree by hand. Run again and lose them?</p>
          <p className={styles.where}>{handEdits}</p>
          <div className={styles.choices}>
            <button type="button" ref={loseButton} disabled={busy} onClick={() => send(true)}>Run again and lose them</button>
            <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className={styles.choices}>
          <button type="submit" disabled={busy || held}>Run again</button>
          <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
        </div>
      )}
      {refusal && <p role="alert" className={styles.error}>{refusal.text}</p>}
    </form>
  );
}
