import { useId, useState } from 'react';
import { WEEKDAYS, type ClaudeUsage, type DailyBudget, type DailyBudgetMode, type Weekday } from './contract';
import { MON_FRI, asOf, dayName, paceRow, usageRows } from './usage';
import styles from './App.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

type DaysChoice = 'mon-fri' | 'all' | 'custom';
const sameDays = (a: readonly Weekday[], b: readonly Weekday[]) => a.length === b.length && a.every((d) => b.includes(d));
const choiceOf = (days: readonly Weekday[]): DaysChoice => (sameDays(days, MON_FRI) ? 'mon-fri' : sameDays(days, WEEKDAYS) ? 'all' : 'custom');

/** Claude usage at the foot of the side column (api.md §20, §31.4), in every view. ↻ asks E35 for fresh numbers; the
 *  week row opens Spend (§43.7). With a
 *  daily share (§32.7), a pace row; clicking it folds out the setting, saved with E55. Off: "daily budget off" folds it out. */
export function UsageLine({ usage, refresh, onUsage, dailyBudget = null, onSaveDailyBudget, onSpend }: {
  usage: ClaudeUsage | null;
  refresh: () => Promise<ClaudeUsage | null>;
  onUsage: (u: ClaudeUsage | null) => void;
  dailyBudget?: DailyBudget | null;
  /** E55; rejects with the server's words. */
  onSaveDailyBudget?: (b: DailyBudget) => Promise<void>;
  /** The week row opens Spend on This week (api.md §43.7). */
  onSpend?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const now = new Date();
  const pace = usage === null ? null : paceRow(usage, dailyBudget, now);
  /** No row (mode `off`, or no pace in the reading yet): a quiet way to the setting all the same. */
  const link = pace === null && dailyBudget !== null && onSaveDailyBudget !== undefined;

  const click = () => {
    setBusy(true);
    setError(null);
    refresh()
      .then(onUsage, (err: unknown) => setError(message(err)))
      .finally(() => setBusy(false));
  };

  return (
    <section className={styles.usage} aria-label="Claude usage">
      <div className={styles.usageRows} title={usage ? asOf(usage, now) : undefined}>
        {usage === null ? (
          <p className={styles.usageNone}>Usage: shown after Tako's first Claude call</p>
        ) : (
          usageRows(usage, now).map((r) => (
            <div key={r.label} className={styles.usageRow} data-high={r.high || undefined}>
              {r.label === 'week' && onSpend ? (
                <button type="button" className={styles.usagePace} aria-label={`${r.text} · open Spend`} onClick={onSpend}>
                  <span>{r.text}</span> · Spend ›
                </button>
              ) : (
                <span>{r.text}</span>
              )}
              <span className={styles.usageBar} aria-hidden="true">
                <span style={{ width: `${r.percent}%` }} />
              </span>
            </div>
          ))
        )}
        {pace && (
          <div className={styles.usageRow} data-high={pace.ahead || undefined}>
            <button type="button" className={styles.usagePace} title={pace.title} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {pace.text}
            </button>
            <span className={styles.usageBar} aria-hidden="true">
              <span style={{ width: `${pace.percent}%` }} />
            </span>
          </div>
        )}
        {link && (
          <div className={styles.usageRow}>
            <button type="button" className={styles.usagePace} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {dailyBudget.mode === 'off' ? 'daily budget off' : 'daily budget'}
            </button>
          </div>
        )}
      </div>
      <button
        type="button"
        className={styles.usageRefresh}
        aria-label="Refresh usage"
        title="Fetches fresh numbers from Claude Code's /usage (free)"
        aria-busy={busy}
        disabled={busy}
        onClick={click}
      >
        <span className={busy ? styles.spin : undefined} aria-hidden="true">↻</span>
      </button>
      {error !== null && <p className={styles.usageError} role="alert">{error}</p>}
      {(pace || link) && open && dailyBudget && onSaveDailyBudget && (
        <DailyBudgetForm budget={dailyBudget} onSave={(b) => onSaveDailyBudget(b).then(() => setOpen(false))} />
      )}
    </section>
  );
}

/** The fold-out under the pace row (api.md §32.7): which days count, and whether being ahead only warns or pauses. */
function DailyBudgetForm({ budget, onSave }: { budget: DailyBudget; onSave: (b: DailyBudget) => Promise<void> }) {
  const [choice, setChoice] = useState<DaysChoice>(() => choiceOf(budget.days));
  const [custom, setCustom] = useState<Weekday[]>(budget.days);
  const [mode, setMode] = useState<DailyBudgetMode>(budget.mode);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = useId();
  const days = choice === 'mon-fri' ? [...MON_FRI] : choice === 'all' ? [...WEEKDAYS] : WEEKDAYS.filter((d) => custom.includes(d));

  const toggle = (d: Weekday, on: boolean) => setCustom((c) => (on ? [...c, d] : c.filter((x) => x !== d)));
  const save = () => {
    setSending(true);
    setError(null);
    onSave({ days, mode }).catch((err: unknown) => {
      setSending(false);
      setError(message(err));
    });
  };

  return (
    <form
      className={styles.usageForm}
      aria-label="Daily budget"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (days.length > 0 && !sending) save();
      }}
    >
      <fieldset>
        <legend>Days</legend>
        <label><input type="radio" name={`${name}-days`} checked={choice === 'mon-fri'} onChange={() => setChoice('mon-fri')} /> Weekdays</label>
        <label><input type="radio" name={`${name}-days`} checked={choice === 'all'} onChange={() => setChoice('all')} /> Every day</label>
        <label><input type="radio" name={`${name}-days`} checked={choice === 'custom'} onChange={() => setChoice('custom')} /> Custom</label>
        {choice === 'custom' && (
          <span className={styles.usageDays}>
            {WEEKDAYS.map((d) => (
              <label key={d}>
                <input type="checkbox" checked={custom.includes(d)} onChange={(ev) => toggle(d, ev.target.checked)} /> {dayName(d)}
              </label>
            ))}
          </span>
        )}
      </fieldset>
      <fieldset>
        <legend>When over the daily budget</legend>
        <label><input type="radio" name={`${name}-mode`} checked={mode === 'warn'} onChange={() => setMode('warn')} /> Warn only</label>
        <label><input type="radio" name={`${name}-mode`} checked={mode === 'pause'} onChange={() => setMode('pause')} /> Pause stages and new runs</label>
        <label><input type="radio" name={`${name}-mode`} checked={mode === 'off'} onChange={() => setMode('off')} /> Off</label>
      </fieldset>
      <button type="submit" className={styles.control} disabled={sending || days.length === 0}>Save</button>
      {error !== null && <p className={styles.usageError} role="alert">{error}</p>}
    </form>
  );
}
