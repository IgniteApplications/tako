import { NEEDS_YOU, type RunStatusView } from './status';
import styles from './App.module.css';

/** A status as api.md §15.1 shows it: a run that needs the user reads "! **waiting for you** · gate approve", loud. */
export function StatusText({ status }: { status: RunStatusView }) {
  const sign = <span aria-hidden="true" className={styles.sign} data-sign={status.icon}>{status.icon}</span>;
  if (status.needsYou) {
    return (
      <span className={styles.loud}>
        {sign} <strong>{NEEDS_YOU}</strong>{status.words.slice(NEEDS_YOU.length)}
      </span>
    );
  }
  return status.problem ? <strong className={styles.loud}>{sign} {status.words}</strong> : <>{sign} {status.words}</>;
}
