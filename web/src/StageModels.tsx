import { useEffect, useRef, useState } from 'react';
import type { Account, StageChoice } from './contract';
import { changedWords, chooseGeneral, chooseStage, chooseStageAccount, choiceWords, fromAgentFile } from './models';
import { EffortPicker, ModelPicker } from './ModelPickers';
import { AccountPicker } from './AccountPicker';
import { accountName, presetWords, type Preset } from './accounts';
import styles from './DetailPanel.module.css';

/** One stage of New run's or Start's model choice: its block id, who performs it, what its agent file gives (E38 `stages`,
 *  api.md §24.2; null when not known) and whether it is switched off. */
export interface StageModelRow { block: string; performer: string | null; model: string | null; effort: string | null; off: boolean }

/** The run's account (api.md §45.11), only with two or more accounts: the picker preselected with the preset's words,
 *  `value` a change for this run only (undefined: the preset). */
export interface RunAccountChoice {
  accounts: readonly Account[]; preset: Preset; value: string | undefined; onChange: (id: string | undefined) => void;
}

/** Model and effort for this run (api.md §24.6). A pipeline: one general row, "Model · Effort", for every stage, both
 *  "from agent files" at first; "Per stage…" opens a row per stage, closed by default, whose choice overrides the general
 *  one. `single` (Just Claude): its one stage's two pickers inline. Only per-stage rows that differ are in `choices`.
 *  `focusGeneral`: above 0, the general model picker takes the focus (the run header's model words, a ready run). */
export function StageModels({ rows, choices, onChange, general = {}, onGeneral = () => {}, single = false, focusGeneral = 0, account }: {
  rows: readonly StageModelRow[];
  choices: Readonly<Record<string, StageChoice>>;
  onChange: (choices: Record<string, StageChoice>) => void;
  general?: StageChoice;
  onGeneral?: (general: StageChoice) => void;
  single?: boolean;
  focusGeneral?: number;
  /** "Account" next to Model · Effort, and a column in "Per stage…" (api.md §45.11); absent: none. */
  account?: RunAccountChoice;
}) {
  const [perStage, setPerStage] = useState(false);
  const generalRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusGeneral > 0) generalRow.current?.querySelector('select')?.focus();
  }, [focusGeneral]);

  const one = rows[0];
  if (single) {
    if (!one) return null;
    const choice = choices[one.block] ?? {};
    return (
      <div className={styles.models}>
        <span>Model</span>
        <ModelPicker
          label="Model"
          value={choice.model}
          inherit={one.model === null ? 'default' : `default (${one.model})`}
          onChange={(v) => onChange(chooseStage(choices, one, 'model', v))}
        />
        <span className={styles.modelsLabel}>· Effort</span>
        <EffortPicker
          label="Effort"
          value={'effort' in choice ? choice.effort : undefined}
          inherit={one.effort === null ? 'default' : `default (${one.effort})`}
          onChange={(v) => onChange(chooseStage(choices, one, 'effort', v))}
        />
        {account && (
          <>
            <span className={styles.modelsLabel}>· Account</span>
            <AccountPicker
              label="Account" accounts={account.accounts} value={account.value} inherit={presetWords(account.accounts, account.preset)}
              inheritId={account.preset.id}
              onChange={(v) => account.onChange(v === account.preset.id ? undefined : v)}
            />
          </>
        )}
      </div>
    );
  }
  /** The run's account by name, for a stage's first option. */
  const runAccountName = account ? accountName(account.accounts, account.value ?? account.preset.id) : null;
  if (rows.length === 0) return null;
  const changed = changedWords(choices);
  /** A stage's first option: the general choice when one is made for the field, else its agent file. */
  const inherited = (row: StageModelRow, field: 'model' | 'effort') =>
    field in general ? `as for every stage (${field === 'model' ? choiceWords({ model: general.model }) : general.effort ?? 'none'})` : fromAgentFile(row, field);
  return (
    <div className={styles.modelsAll}>
      <div ref={generalRow} className={styles.models}>
        <span>Model</span>
        <ModelPicker label="Model" value={general.model} inherit="from agent files" onChange={(v) => onGeneral(chooseGeneral(general, 'model', v))} />
        <span className={styles.modelsLabel}>· Effort</span>
        <EffortPicker
          label="Effort"
          value={'effort' in general ? general.effort : undefined}
          inherit="from agent files"
          none="none"
          onChange={(v) => onGeneral(chooseGeneral(general, 'effort', v))}
        />
      </div>
      {account && (
        <div className={styles.models} data-option="account">
          <span>Account</span>
          <AccountPicker
            label="Account" accounts={account.accounts} value={account.value} inherit={presetWords(account.accounts, account.preset)}
              inheritId={account.preset.id}
            onChange={(v) => account.onChange(v === account.preset.id ? undefined : v)}
          />
        </div>
      )}
      <button type="button" className={styles.quietLink} aria-expanded={perStage} onClick={() => setPerStage((o) => !o)}>
        Per stage…{changed !== null && ` · ${changed}`}
      </button>
      {perStage && rows.map((row) => {
        const choice = choices[row.block] ?? {};
        return (
          <div key={row.block} className={`${styles.modelRow} ${row.off ? styles.off : ''}`} data-stage={row.block}>
            <span>{row.block}{row.performer !== null && ` · ${row.performer}`}{row.off && ' · off'}</span>
            <ModelPicker
              label={`Model of ${row.block}`}
              value={choice.model}
              inherit={inherited(row, 'model')}
              onChange={(v) => onChange(chooseStage(choices, row, 'model', v, general))}
            />
            <EffortPicker
              label={`Effort of ${row.block}`}
              value={'effort' in choice ? choice.effort : undefined}
              inherit={inherited(row, 'effort')}
              none="none"
              onChange={(v) => onChange(chooseStage(choices, row, 'effort', v, general))}
            />
            {account && (
              <AccountPicker
                label={`Account of ${row.block}`} accounts={account.accounts} value={choice.account}
                inherit={`as for the run (${runAccountName ?? ''})`}
                inheritId={account.value ?? account.preset.id}
                onChange={(v) => onChange(chooseStageAccount(choices, row.block, v))}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
