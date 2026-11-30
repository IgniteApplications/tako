// Who conducts a pipeline run (api.md §34.4): Tako, or one Claude session whose stage states are inferred. One switch in
// Start and in New run; what a conducted run cannot take is said in the server's words.
import type { Conductor } from './contract';
import { CONDUCTS_WORDS } from './conduct';
import styles from './DetailPanel.module.css';

export function ConductorChoice({ value, refused, problem, onChange }: {
  value: Conductor;
  /** Why this pipeline cannot be conducted at all (an interactive stage, two stages with one agent name); null: it can. */
  refused: string | null;
  /** Why the start as chosen cannot be conducted (a model per stage, a budget); null: nothing. */
  problem: string | null;
  onChange: (value: Conductor) => void;
}) {
  return (
    <fieldset className={styles.also} data-option="conductor">
      <legend>Conductor</legend>
      <label className={styles.switch}>
        <input type="radio" name="conductor" checked={value === 'tako'} onChange={() => onChange('tako')} />
        Tako conducts
      </label>
      <label className={styles.switch}>
        <input
          type="radio"
          name="conductor"
          checked={value === 'session'}
          disabled={refused !== null && value !== 'session'}
          onChange={() => onChange('session')}
        />
        Claude conducts (status inferred)
      </label>
      <p className={styles.hint}>{CONDUCTS_WORDS}</p>
      {refused !== null && <p className={styles.hint}>{refused}</p>}
      {refused === null && problem !== null && <p role="alert" className={styles.error}>{problem}</p>}
    </fieldset>
  );
}
