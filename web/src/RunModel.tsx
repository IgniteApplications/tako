import styles from './App.module.css';

/** The run header's model and effort (api.md §24.6), always in view: "Opus 5.5 · high", "mixed" or "from agent files".
 *  `onOpen`: a click opens the picker that changes it (a ready run's Start panel, a chat's details); absent, words only. */
export function RunModel({ text, title, onOpen }: { text: string; title: string | null; onOpen?: () => void }) {
  const label = `Model and effort: ${text}`;
  if (!onOpen) return <span className={styles.runModel} title={title ?? undefined} aria-label={label}>{text}</span>;
  return (
    <button type="button" className={`${styles.runModel} ${styles.runModelOpen}`} title={title ?? undefined} aria-label={label} onClick={onOpen}>
      {text}
    </button>
  );
}
