import type { BudgetDraft } from './budget';
import styles from './DetailPanel.module.css';

/** A run's budget (api.md §23.5), folded under "Budget (optional)": a level of the 5-hour window, or dollars for this run.
 *  Both empty: no budget. Open from the start when a budget is already typed. */
export function BudgetFields({ draft, onChange, problem }: {
  draft: BudgetDraft;
  onChange: (draft: BudgetDraft) => void;
  /** Why the fields give no budget (`budgetOf`); Start waits until it is fixed. */
  problem: string | null;
}) {
  return (
    <details className={styles.budget} open={draft.percent !== '' || draft.dollars !== '' || undefined}>
      <summary>Budget (optional)</summary>
      <label className={styles.budgetRow}>
        Pause between stages at
        <input
          type="number" inputMode="decimal" min={1} max={100} placeholder="70" aria-label="Pause at % of the 5-hour window"
          value={draft.percent} onChange={(ev) => onChange({ ...draft, percent: ev.target.value })}
        />
        % of the 5-hour window
      </label>
      <label className={styles.budgetRow}>
        or at $
        <input
          type="number" inputMode="decimal" min={0} step={0.01} placeholder="5.00" aria-label="Pause at dollars for this run"
          value={draft.dollars} onChange={(ev) => onChange({ ...draft, dollars: ev.target.value })}
        />
        for this run
      </label>
      {problem !== null && <p role="alert" className={styles.error}>{problem}</p>}
    </details>
  );
}
