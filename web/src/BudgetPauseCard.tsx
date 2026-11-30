import { useRef, useState } from 'react';
import type { Budget, ClaudeUsage } from './contract';
import { dailyResumesAt, dailyWords, localWhen } from './usage';
import { dailyPauseText, pauseText, raiseFrom, raisedBudget, reachedKey, type BudgetPause, type DailyPause } from './budget';
import styles from './App.module.css';

/** A run paused at its budget (api.md §23.4, §23.5), under the run header: why, whether it resumes by itself, and the two
 *  ways on (E7 with a raised budget, or with none). Stop stays in the header. Sent, the buttons wait for run-resumed,
 *  which removes the card; refused, the server's words show and the buttons work again. */
export function BudgetPauseCard({ pause, next, onResume }: {
  pause: BudgetPause;
  /** The name of the stage that did not start; null when the log does not say. */
  next: string | null;
  /** E7 with `budget`; rejects with the server's words. */
  onResume: (budget: Budget | null) => Promise<void>;
}) {
  const [raise, setRaise] = useState(() => raiseFrom(pause));
  const [sent, setSent] = useState(false);
  const sentRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const cost = reachedKey(pause) === 'cost';
  const raised = raisedBudget(pause, raise);

  const send = (budget: Budget | null) => {
    if (sentRef.current) return;
    sentRef.current = true;
    setSent(true);
    setError(null);
    onResume(budget).catch((err: unknown) => {
      sentRef.current = false;
      setSent(false);
      setError(err instanceof Error ? err.message : String(err));
    });
  };

  return (
    <section className={styles.budgetPause} aria-label="Budget reached">
      <p>
        <span aria-hidden="true" className={styles.sign}>!</span> <strong>Paused: budget reached.</strong> {pauseText(pause, next, new Date())}
      </p>
      <form
        className={styles.budgetActions}
        onSubmit={(ev) => {
          ev.preventDefault();
          if (raised) send(raised);
        }}
      >
        <label>
          {cost ? 'New budget $' : 'New budget'}
          <input
            type="number" inputMode="decimal" min={cost ? 0 : 1} max={cost ? undefined : 100} step={cost ? 0.01 : 1}
            value={raise} onChange={(ev) => setRaise(ev.target.value)}
          />
          {cost ? '' : '%'}
        </label>
        <button type="submit" className={styles.control} disabled={sent || raised === null}>
          {cost ? `Raise to $${raise} and resume` : `Raise to ${raise}% and resume`}
        </button>
        <button type="button" className={styles.control} disabled={sent} onClick={() => send(null)}>Resume without budget</button>
        {error && <span role="alert" className={styles.controlError}>{error}</span>}
      </form>
    </section>
  );
}

/** A run paused at the daily budget (api.md §32.5, §32.7), where the budget card opens: why, when it resumes by itself,
 *  and Go on anyway (E7 with `daily_budget: false`). Stop stays in the header. Sent, the button waits for run-resumed,
 *  which removes the card; refused, the server's words show and the button works again. */
export function DailyPauseCard({ pause, next, onGoOn }: {
  pause: DailyPause;
  /** The name of the stage that did not start; null when the log does not say. */
  next: string | null;
  /** E7 with `daily_budget: false`; rejects with the server's words. */
  onGoOn: () => Promise<void>;
}) {
  const [sent, setSent] = useState(false);
  const sentRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const send = () => {
    if (sentRef.current) return;
    sentRef.current = true;
    setSent(true);
    setError(null);
    onGoOn().catch((err: unknown) => {
      sentRef.current = false;
      setSent(false);
      setError(err instanceof Error ? err.message : String(err));
    });
  };

  return (
    <section className={styles.budgetPause} aria-label="Daily budget reached">
      <p>
        <span aria-hidden="true" className={styles.sign}>!</span> <strong>Paused: daily budget reached.</strong> {dailyPauseText(pause, next, new Date())}
      </p>
      <div className={styles.budgetActions}>
        <button type="button" className={styles.control} disabled={sent} onClick={send}>Go on anyway</button>
        {error && <span role="alert" className={styles.controlError}>{error}</span>}
      </div>
    </section>
  );
}

/** Start refused while the week is over the daily budget (E4, E11 409 `daily_budget`, api.md §32.5), under Start, in the
 *  pause card's look: the same words and resume time as the card and the usage row, from the reading the page has;
 *  without one, the server's words. Start anyway sends `daily_budget: false`. */
export function DailyStartGuard({ usage, refusal, disabled, onAnyway }: {
  usage: ClaudeUsage | null;
  /** The server's 409 words. */
  refusal: string;
  disabled: boolean;
  onAnyway: () => void;
}) {
  const pace = usage?.pace;
  const week = usage?.sevenDay;
  const resumes = pace ? dailyResumesAt(pace.next) : null;
  const at = resumes === null ? null : localWhen(resumes, new Date());
  const text = pace && week && at !== null ? `${dailyWords(week.used, pace.allowed)} Start anyway, or wait until ${at}.` : refusal;
  return (
    <section className={styles.budgetPause} aria-label="Daily budget reached">
      <p role="alert">
        <span aria-hidden="true" className={styles.sign}>!</span> <strong>Daily budget reached.</strong> {text}
      </p>
      <div className={styles.budgetActions}>
        <button type="button" className={styles.control} disabled={disabled} onClick={onAnyway}>Start anyway</button>
      </div>
    </section>
  );
}
