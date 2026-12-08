import { useEffect, useId, useRef, useState } from 'react';
import type { ClaudeUsage, DailyBudget, Estimate, EstimateBody, Schedule, ScheduleBody, ScheduleSaved, ScheduleSwitched, Template, Templates } from './contract';
import { Badge } from './Badge';
import { useAccounts } from './AccountPicker';
import { DEFAULT_ACCOUNT, accountName, presetAccount, presetWords, workSeatLine } from './accounts';
import { agentChoices, estimateBody, fieldLabel, newRunDraft, otherParameters, type NewRunDraft } from './newRun';
import { NO_BUDGET, budgetOf, type BudgetDraft } from './budget';
import { EstimateLine, useEstimate } from './EstimateLine';
import { NEW_SCHEDULE, budgetText, draftOf, scheduleBody, type ScheduleDraft } from './schedule';
import { shownError } from './presence';
import styles from './DetailPanel.module.css';
import own from './Schedule.module.css';

/** The Schedule panel's line while the bell is off (ADR-046). */
export const BELL_HINT = 'Turn on the bell (rail foot) to get a banner when it needs you.';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The lines under the form (api.md §44.11), always shown: where the run starts, when it fires, when it is skipped. */
export function scheduleLines(time: string, dailyPause: boolean): string[] {
  return [
    'Starts from your folder as it is then, uncommitted changes included.',
    `At ${time} if your Mac is awake, otherwise once when it next wakes. Tako keeps the Mac awake while the run works; closing the lid still puts it to sleep.`,
    'Skipped while its last run is still open: running, waiting for you, or with a result to merge.',
    ...(dailyPause ? ["When your daily budget pauses new runs, that day's run is skipped."] : []),
  ];
}

/** What was typed in the form: closed (Escape, ×), it waits for the next Schedule… or Edit of the same, as New run's draft. */
export interface ScheduleFormDraft { typed: NewRunDraft | null; when: ScheduleDraft; budget: BudgetDraft }

/** Schedule… (api.md §44.11): New run's form for one pipeline (the task, the parameters, the optional blocks), the days
 *  and the time, a required budget with E38's estimate, and Save schedule (E76). `editing`: Edit, the form filled in and
 *  saved with its id. A 200 with `installed: false` shows launchctl's words and Try again (E77 on). */
export function SchedulePanel({
  project, projectName, pipeline, editing, load, estimate, usage, dailyPause, bellHint = false, save, switchOn, onSaved, onClose, kept = null, onDraft, projectAccount = null, usageOf, dailyBudgetOf,
}: {
  /** An account's daily share setting (api.md §45.6): with two or more accounts, the line about a paused day follows the
   *  setting of the account the schedule's runs use, not `dailyPause`. */
  dailyBudgetOf?: (account: string) => DailyBudget | null;
  /** An account's reading (api.md §45.5): the estimate's "now" when the schedule's runs use another account than `default`. */
  usageOf?: (account: string) => ClaudeUsage | null;
  /** The project's own account (E13, api.md §45.7): a schedule's runs use the pipeline's, else this, else `default`. */
  projectAccount?: string | null;
  /** The draft kept from the last time it closed; null: none. */
  kept?: ScheduleFormDraft | null;
  /** Each change once something was typed or changed: the draft to keep. */
  onDraft?: (draft: ScheduleFormDraft) => void;
  /** E13 id and how it is named. */
  project: string; projectName: string;
  pipeline: string;
  editing: Schedule | null;
  /** E15 of the project. */
  load: () => Promise<Templates>;
  estimate?: (body: EstimateBody) => Promise<Estimate>;
  usage: ClaudeUsage | null;
  /** The daily budget's mode is `pause` (api.md §32.2): one more line. */
  dailyPause: boolean;
  /** The bell could be turned on but is not (ADR-046): one line that says where it is. */
  bellHint?: boolean;
  /** E76; refused, it throws the server's words. */
  save: (body: ScheduleBody) => Promise<ScheduleSaved>;
  /** E77 on: Try again. */
  switchOn: (id: string) => Promise<ScheduleSwitched>;
  /** Saved (installed or not), with its id: the list is read again and the row takes the focus. */
  onSaved: (id: string) => void;
  onClose: () => void;
}) {
  const [templates, setTemplates] = useState<{ list: Templates | null; error: string | null }>({ list: null, error: null });
  const accounts = useAccounts();
  useEffect(() => {
    let live = true;
    load().then((list) => live && setTemplates({ list, error: null }), (err: unknown) => live && setTemplates({ list: null, error: message(err) }));
    return () => {
      live = false;
    };
    // Read once: a new opening is a new panel (its `key`).
  }, []);
  const t: Template | null = templates.list?.templates.find((x) => x.name === pipeline) ?? null;
  /** Whether the runs' account pauses new runs on a day ahead of its pace (api.md §45.6). */
  const runsOn = t === null ? null : presetAccount(t.account, projectAccount).id;
  const pausing = accounts && dailyBudgetOf && runsOn !== null ? dailyBudgetOf(runsOn)?.mode === 'pause' : dailyPause;
  const agents = templates.list?.agents ?? [];
  /** The fields as typed; made once the template is known, from the schedule when editing. */
  const [typed, setTyped] = useState<NewRunDraft | null>(kept?.typed ?? null);
  const draft = typed ?? (t === null ? null : editing ? draftOf(t, editing, newRunDraft(t, agents)) : newRunDraft(t, agents));
  const [firstWhen] = useState<ScheduleDraft>(editing ? { days: editing.days, time: editing.time } : NEW_SCHEDULE);
  const [firstBudget] = useState<BudgetDraft>(editing ? budgetText(editing.budget) : NO_BUDGET);
  const [when, setWhen] = useState<ScheduleDraft>(kept?.when ?? firstWhen);
  const [budgetDraft, setBudgetDraft] = useState<BudgetDraft>(kept?.budget ?? firstBudget);
  const budget = budgetOf(budgetDraft);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  /** A 200 that is not all done: launchctl's words (not installed), or a warning. */
  const [saved, setSaved] = useState<ScheduleSaved | null>(null);
  /** Typed or changed, and not saved yet: kept when the form closes. */
  const dirty = typed !== null || when !== firstWhen || budgetDraft !== firstBudget;
  useEffect(() => {
    if (dirty && saved === null) onDraft?.({ typed, when, budget: budgetDraft });
  }, [dirty, saved, typed, when, budgetDraft, onDraft]);
  const estimated = useEstimate(estimate, t && draft ? estimateBody(t, draft) : null);
  const taskId = useId();

  const setValue = (name: string, value: string) => draft && setTyped({ ...draft, values: { ...draft.values, [name]: value } });
  const setOn = (name: string, on: boolean) =>
    draft && setTyped({ ...draft, skipped: on ? draft.skipped.filter((s) => s !== name) : [...draft.skipped, name] });

  /** E76's body. A template E15 does not list for the project's framework keeps the schedule's own fields (none for a new
   *  one), and the server says why it cannot run, in Run's words. */
  const body = (): ScheduleBody | null => {
    if (budget.budget === null) return null;
    const id = editing?.id ?? saved?.id ?? null;
    if (t && draft) return scheduleBody(project, t, draft, when, budget.budget, id);
    return {
      ...(id === null ? {} : { id }), project, pipeline, parameters: editing?.parameters ?? {}, skipped: editing?.skipped ?? [],
      days: when.days, time: when.time, budget: budget.budget,
    };
  };
  const ready = budget.budget !== null && budget.problem === null && templates.list !== null;
  /** E15 read and the pipeline not in it (Edit of a schedule whose pipeline went, or one the framework does not offer):
   *  said plainly, with the focus on it. Save still sends, and the server says why it cannot run. */
  const missing = templates.list !== null && t === null;
  const missingRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (missing) missingRef.current?.focus();
  }, [missing]);
  const send = () => {
    const b = body();
    if (!ready || sending || b === null) return;
    setSending(true);
    setRefused(null);
    save(b).then(
      (answer) => {
        setSending(false);
        onSaved(answer.id);
        if (answer.installed && answer.warning === null) onClose();
        else setSaved(answer);
      },
      (err: unknown) => {
        setSending(false);
        setRefused(message(err));
      },
    );
  };
  const tryAgain = () => {
    if (saved === null || sending) return;
    setSending(true);
    switchOn(saved.id).then(
      (answer) => {
        setSending(false);
        onSaved(saved.id);
        if (answer.installed) onClose();
        else setSaved({ ...saved, error: answer.error });
      },
      (err: unknown) => {
        setSending(false);
        setSaved({ ...saved, error: message(err) });
      },
    );
  };

  const values = draft?.values ?? {};
  const parameterField = (p: { name: string; kind: 'text' | 'agent' }) => (
    <label key={p.name} className={styles.field}>
      <span>{fieldLabel(p.name)}</span>
      {p.kind === 'agent' ? (
        <select value={values[p.name] ?? ''} onChange={(ev) => setValue(p.name, ev.target.value)}>
          <option value="">—</option>
          {agentChoices(agents).map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
      ) : (
        <input type="text" value={values[p.name] ?? ''} onChange={(ev) => setValue(p.name, ev.target.value)} />
      )}
    </label>
  );

  return (
    <aside className={`${styles.panel} ${styles.newRun}`} data-panel aria-label={`Schedule ${pipeline} in ${projectName}`}>
      <header className={styles.head}>
        <div className={styles.newRunHead}>
          <h2>{editing ? 'edit schedule' : 'schedule'}</h2>
          <span aria-hidden="true">·</span>
          <Badge name={projectName} /> {projectName}
          <span className={styles.where}> · {pipeline}</span>
        </div>
        <button type="button" onClick={onClose} aria-label="Close">×</button>
      </header>
      {shownError(templates.error) && <p role="alert" className={styles.error}>{templates.error}</p>}
      {missing && <p ref={missingRef} tabIndex={-1} className={styles.error}>The pipeline {pipeline} is not available in this project.</p>}
      <form
        className={styles.startForm}
        onSubmit={(ev) => {
          ev.preventDefault();
          send();
        }}
      >
        {t !== null && t.task !== null && (
          <div className={styles.field}>
            <label htmlFor={taskId}>Task</label>
            <textarea id={taskId} rows={3} autoFocus value={values[t.task] ?? ''} onChange={(ev) => setValue(t.task ?? '', ev.target.value)} />
          </div>
        )}
        {t !== null && t.context !== null && (
          <details className={styles.more} open={(values[t.context] ?? '') !== '' || undefined}>
            <summary>+ More information</summary>
            <textarea aria-label="More information" rows={4} value={values[t.context] ?? ''} onChange={(ev) => setValue(t.context ?? '', ev.target.value)} />
          </details>
        )}
        {t !== null && otherParameters(t).map(parameterField)}
        {/* api.md §45.11: a schedule has no account of its own; its runs use the pipeline's, shown as text. */}
        {t !== null && accounts && (
          <p className={styles.hint} data-account>
            Account: {presetWords([...accounts], presetAccount(t.account, projectAccount))}. Change it on the pipeline row.
          </p>
        )}
        {t !== null && accounts && workSeatLine([...accounts], presetAccount(t.account, projectAccount), undefined) !== null && (
          <p className={styles.workSeat} data-work-seat>{workSeatLine([...accounts], presetAccount(t.account, projectAccount), undefined)}</p>
        )}
        {t !== null && t.optional.length > 0 && (
          <>
            <h3>Optional blocks</h3>
            <div className={styles.switches}>
              {t.optional.map(({ name }) => (
                <label key={name} className={styles.switch}>
                  <input type="checkbox" role="switch" checked={!draft?.skipped.includes(name)} onChange={(ev) => setOn(name, ev.target.checked)} />
                  <span>{name}</span>
                </label>
              ))}
            </div>
          </>
        )}

        <div className={own.when}>
          <span>Days:</span>
          <span role="group" aria-label="Days" className={own.days}>
            {([['weekdays', 'Weekdays'], ['daily', 'Every day']] as const).map(([days, label]) => (
              <button key={days} type="button" aria-pressed={when.days === days} onClick={() => setWhen((w) => ({ ...w, days }))}>{label}</button>
            ))}
          </span>
          <span aria-hidden="true">·</span>
          <label>
            Time: <input type="time" aria-label="Time" value={when.time} required onChange={(ev) => setWhen((w) => ({ ...w, time: ev.target.value }))} />
          </label>
        </div>
        <fieldset className={own.budget}>
          <legend>Budget (required):</legend>
          <label className={styles.budgetRow}>
            <input
              type="number" inputMode="decimal" min={1} max={100} aria-label="Pause at % of the 5-hour window"
              value={budgetDraft.percent} onChange={(ev) => setBudgetDraft((d) => ({ ...d, percent: ev.target.value }))}
            />
            % of the 5-hour window
          </label>
          <label className={styles.budgetRow}>
            <input
              type="number" inputMode="decimal" min={0} step={0.01} aria-label="Pause at dollars for this run"
              value={budgetDraft.dollars} onChange={(ev) => setBudgetDraft((d) => ({ ...d, dollars: ev.target.value }))}
            />
            $
          </label>
          {budget.problem !== null && <p role="alert" className={styles.error}>{budget.problem}</p>}
        </fieldset>
        <EstimateLine
          estimate={estimated}
          // The run's account's level only (api.md §45.6): `usage` is `default`'s.
          usage={estimated?.account && estimated.account !== DEFAULT_ACCOUNT ? usageOf?.(estimated.account) ?? null : usage}
          budget={budget.budget}
          nameOf={accounts ? (id) => accountName([...accounts], id) : undefined}
        />
        <div className={own.lines}>
          {scheduleLines(when.time || '…', pausing).map((line) => <p key={line} className={styles.hint}>{line}</p>)}
          {bellHint && <p className={styles.hint} data-bell-hint>{BELL_HINT}</p>}
        </div>
        <div className={styles.footer}>
          {refused !== null && <p role="alert" className={styles.error}>{refused}</p>}
          {saved !== null && saved.warning !== null && <p role="status" className={styles.hint}>{saved.warning}</p>}
          {saved !== null && !saved.installed && (
            <p role="alert" className={styles.error}>
              {saved.error}{' '}
              <button type="button" className={styles.quietLink} aria-busy={sending || undefined} onClick={tryAgain}>Try again</button>
            </p>
          )}
          <div className={styles.startRow}>
            {/* Never disabled while sending (the focus would fall to the page): `send` sends once. */}
            <button type="submit" className={styles.start} disabled={!ready} aria-busy={sending || undefined}>Save schedule</button>
            {budget.budget === null && budget.problem === null && <span className={styles.hint}>Set a budget to save</span>}
          </div>
        </div>
      </form>
    </aside>
  );
}
