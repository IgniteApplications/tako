import { useState } from 'react';
import type { QuitAnswer, QuitWorking } from './contract';
import { STOPPED } from './presence';
import styles from './App.module.css';

const POWER = (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="M8 2v5.5" />
    <path d="M4.6 4.2a5 5 0 1 0 6.8 0" />
  </svg>
);

/** Quit Tako at the rail's foot (api.md §37.6): E57 at once, no confirm. A 409 names the work and asks "Quit anyway?";
 *  yes sends `force`. Stopped, the page's "Tako is stopped" line is the feedback (`quit` tells it). */
export function QuitTako({ quit, projectName, runName }: {
  quit: (force: boolean) => Promise<QuitAnswer>; projectName: (id: string) => string; runName: (project: string, run: string) => string;
}) {
  const [asking, setAsking] = useState<QuitWorking | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const send = async (force: boolean) => {
    setSending(true);
    setRefused(null);
    try {
      const answer = await quit(force);
      setAsking(answer.stopping ? null : answer);
    } catch (err) {
      setAsking(null);
      // A network error is already the page's line (data.ts watchedFetch); any other failure (a refusal, an answer
      // that breaks the contract) says so here, never nothing.
      if (!(err instanceof Error && err.message === STOPPED)) setRefused(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };
  // One sentence over the rows; the server's own words repeat them, so they stand only when no row came.
  const words = asking ? workingWords(asking) : refused;
  const cancel = () => {
    setAsking(null);
    setRefused(null);
  };
  return (
    <>
      <button type="button" className={styles.railItem} title="Quit Tako" aria-label="Quit Tako" disabled={sending} onClick={() => void send(false)}>
        {POWER}
      </button>
      {words !== null && (
        <div className={styles.quitBack}>
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="quit-ask"
            className={styles.quitAsk}
            onKeyDown={(ev) => {
              if (ev.key !== 'Escape') return;
              ev.stopPropagation();
              cancel();
            }}
          >
            <p id="quit-ask">{words}</p>
            {asking && asking.working.length > 0 && (
              <ul>
                {asking.working.map((w) => (
                  <li key={`${w.runProject}/${w.run}/${w.block ?? ''}`}>{projectName(w.runProject)} · {runName(w.runProject, w.run)}{w.block === null ? '' : ` · stage ${w.block}`}</li>
                ))}
              </ul>
            )}
            <span className={styles.quitButtons}>
              {asking && <button type="button" disabled={sending} onClick={() => void send(true)}>Quit anyway</button>}
              {/* The safe answer has the focus: Enter or Escape keeps Tako running. */}
              <button type="button" autoFocus onClick={cancel}>{asking ? 'Cancel' : 'Close'}</button>
            </span>
          </div>
        </div>
      )}
    </>
  );
}

/** What a forced quit does to the work (api.md §37.4, runner.md §6): a stage goes on at the next start, a chat's turn
 *  does not. E57's rows do not tell a stage from a chat, so both are said. */
export const QUIT_KEEPS = 'Claude stops now. Stages continue where they were when Tako starts again; a chat answer in progress is lost.';

/** "Claude is working in 2 runs. Claude stops now. … Quit anyway?": the rows say which; the server's words without rows. */
export function workingWords(w: QuitWorking): string {
  const runs = new Set(w.working.map((x) => `${x.runProject}/${x.run}`)).size;
  return runs === 0 ? w.message : `Claude is working in ${runs} run${runs === 1 ? '' : 's'}. ${QUIT_KEEPS} Quit anyway?`;
}
