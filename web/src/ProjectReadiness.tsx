import { useId, useState } from 'react';
import type { Readiness } from './contract';
import { readinessView } from './readiness';
import styles from './App.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Whether the chosen project is framework ready (api.md §14.4): a sign and words, what is missing, and a button named by
 *  what it does (Create agents (chat), or Switch to full); disabled, it says why. Gone while `setupChat`, its unfinished
 *  /create-agents chat, is open: that run's waiting row in the list is the way back to it. */
export function ProjectReadiness({ framework, readiness, fullProblem, setupChat, onMakeReady }: {
  framework: string; readiness: Readiness; fullProblem: string | null; setupChat: string | null;
  onMakeReady: () => Promise<void>;
}) {
  const view = readinessView(framework, readiness, fullProblem);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const why = useId();
  const act = () => {
    setSending(true);
    setError(null);
    onMakeReady().then(
      () => setSending(false),
      (err: unknown) => {
        setSending(false);
        setError(message(err));
      },
    );
  };
  const action = view.action !== null && setupChat === null && (
    <>
      <button
        type="button"
        disabled={view.blocked !== null || sending}
        title={view.blocked ?? undefined}
        aria-describedby={view.blocked === null ? undefined : why}
        onClick={act}
      >
        {view.action}
      </button>
      {view.blocked !== null && <p id={why} className={styles.nameNote}>{view.blocked}</p>}
    </>
  );
  return (
    <section className={styles.readiness} aria-label="Framework readiness">
      {view.ready ? (
        <>
          <p><span aria-hidden="true">✓</span> Framework ready · {view.agents} {view.agents === 1 ? 'agent' : 'agents'}</p>
          {action}
        </>
      ) : (
        // One line while closed, so the runs stay near the top; one click shows what is missing and the button.
        <details className={styles.readyFold}>
          <summary className={styles.notReady}><span aria-hidden="true">!</span> Not framework ready · details</summary>
          {/* Lines, not a list: the run list stays the one list in the side bar. */}
          {view.missing.map((m) => <p key={m} className={styles.missing}>{m}</p>)}
          {action}
        </details>
      )}
      {error && <p role="alert" className={styles.addError}>{error}</p>}
    </section>
  );
}
