import { useEffect, useState } from 'react';
import type { RulesAnswer } from './contract';
import type { RulesApi } from './data';
import { STOPPED, shownError } from './presence';
import { useAgain } from './useBack';
import { NEW_RUN_SWITCHES, switchRowLine, textParts } from './rules';
import styles from './Rules.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** New run's Options (api.md §40.7): the two switch rows E66 without `run` gives, with who set each, and "All rules…" opening the Rules panel for the project. */
export function NewRunRules({ api, project, projectName, onAll }: {
  api: RulesApi; project: string; projectName: string; onAll: () => void;
}) {
  const [shown, setShown] = useState<{ answer: RulesAnswer | null; error: string | null }>({ answer: null, error: null });
  const readBack = useAgain(shown.error === STOPPED);
  useEffect(() => {
    let live = true;
    api.read(project, null).then(
      (answer) => live && setShown({ answer, error: null }),
      (err: unknown) => live && setShown({ answer: null, error: message(err) }),
    );
    return () => {
      live = false;
    };
  }, [api, project, readBack]);
  const answer = shown.answer;
  return (
    <section className={styles.newRun} aria-label="Rules">
      <h3>Rules</h3>
      {shownError(shown.error) && <p role="alert" className={styles.problem}>{shown.error}</p>}
      {/* E66's own switch rows: the server says whether the guard can run (perl), the UI never decides it. */}
      {answer && NEW_RUN_SWITCHES.map((name) => {
        const line = switchRowLine(answer.rules, name, projectName);
        if (line === null) return null;
        return (
          <div key={name}>
            {/* Who set it in its own muted words, as the switches show it. */}
            <p>{line.text} <span className={styles.muted}>· {line.source}</span></p>
            {line.caveat !== null && (
              <p className={styles.muted}>
                {textParts(line.caveat).map((w, i) => (w.code ? <code key={i} className={styles.code}>{w.text}</code> : <span key={i}>{w.text}</span>))}
              </p>
            )}
          </div>
        );
      })}
      <button type="button" onClick={onAll}>All rules…</button>
    </section>
  );
}
