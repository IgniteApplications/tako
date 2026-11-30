import { useEffect, useRef, useState } from 'react';
import type { RunCommand, RunStatus } from './contract';
import { runCommands } from './controls';
import styles from './App.module.css';

/** How long "Stop run? Confirm" waits for the second click before it is "Stop" again. */
export const CONFIRM_MS = 3000;

export interface RunControlsProps {
  status: RunStatus;
  /** False on a run paused at its budget: E7 needs a budget there, and the card under the header offers it (api.md §23.4). */
  resume?: boolean;
  /** False on a run Claude conducts: E6 is refused there, no block is left to hold back (api.md §34.8). */
  pause?: boolean;
  /** E6 to E8; rejects with the server's words. */
  onCommand: (command: RunCommand) => Promise<void>;
}

/** Pause or Resume, and Stop with a confirm step on the same button, in the run header.
 *  A command sent keeps the buttons disabled: the state comes from its event, as with answers.
 *  The header remounts this when the run pauses or resumes, which enables them again. */
export function RunControls({ status, resume = true, pause = true, onCommand }: RunControlsProps) {
  const [sent, setSent] = useState(false);
  const sentRef = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [confirming]);

  const commands = runCommands(status).filter((c) => (resume || c !== 'resume') && (pause || c !== 'pause'));
  if (commands.length === 0) return null;

  const send = (command: RunCommand) => {
    if (sentRef.current) return;
    sentRef.current = true;
    setSent(true);
    setConfirming(false);
    setError(null);
    onCommand(command).catch((err: unknown) => {
      sentRef.current = false;
      setSent(false);
      setError(err instanceof Error ? err.message : String(err));
    });
  };
  const toggle = commands.find((c) => c !== 'stop');

  return (
    <span className={styles.controls}>
      {toggle && (
        <button type="button" className={styles.control} disabled={sent} onClick={() => send(toggle)}>
          {toggle === 'pause' ? 'Pause' : 'Resume'}
        </button>
      )}
      {commands.includes('stop') && (
        <button
          type="button"
          className={`${styles.control} ${confirming ? styles.confirm : ''}`}
          disabled={sent}
          onClick={() => (confirming ? send('stop') : setConfirming(true))}
        >
          {confirming ? 'Stop run? Confirm' : 'Stop'}
        </button>
      )}
      {error && <span role="alert" className={styles.controlError}>{error}</span>}
    </span>
  );
}
