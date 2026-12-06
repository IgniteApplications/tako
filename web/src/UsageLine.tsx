import { useId, useState } from 'react';
import { WEEKDAYS, type AccountReading, type AccountUsage, type ClaudeUsage, type DailyBudget, type DailyBudgetMode, type Weekday } from './contract';
import { DEFAULT_ACCOUNT, manyAccounts, usageOrder } from './accounts';
import { MON_FRI, asOf, dayName, paceRow, usageRows } from './usage';
import styles from './App.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

type DaysChoice = 'mon-fri' | 'all' | 'custom';
const sameDays = (a: readonly Weekday[], b: readonly Weekday[]) => a.length === b.length && a.every((d) => b.includes(d));
const choiceOf = (days: readonly Weekday[]): DaysChoice => (sameDays(days, MON_FRI) ? 'mon-fri' : sameDays(days, WEEKDAYS) ? 'all' : 'custom');

/** Claude usage at the foot of the side column (api.md §20, §31.4), in every view. ↻ asks E35 for fresh numbers; the
 *  week row opens Spend (§43.7). With a
 *  daily share (§32.7), a pace row; clicking it folds out the setting, saved with E55. Off: "daily budget off" folds it out.
 *  With two or more accounts (api.md §45.11): one block per account, the one the active tab uses first; ↻ asks E35 for
 *  each logged-in account. ⋯ opens Accounts…, also with one account. */
export function UsageLine({
  usage, refresh, onUsage, dailyBudget = null, onSaveDailyBudget, onSpend, accounts = null, inUse = null, refreshAccount, onAccountUsage, onAccounts,
}: {
  usage: ClaudeUsage | null;
  refresh: () => Promise<ClaudeUsage | null>;
  onUsage: (u: ClaudeUsage | null) => void;
  dailyBudget?: DailyBudget | null;
  /** E55; rejects with the server's words. `account`: another account's setting (api.md §45.6). */
  onSaveDailyBudget?: (b: DailyBudget, account?: string) => Promise<void>;
  /** The week row opens Spend on This week (api.md §43.7). */
  onSpend?: () => void;
  /** E33 `accounts` (api.md §45.5), each with its newest reading; null or one: the line as before. */
  accounts?: readonly AccountUsage[] | null;
  /** The account the active tab uses: its block comes first. */
  inUse?: string | null;
  /** E35 for one account (the button); rejects with the server's words. */
  refreshAccount?: (id: string) => Promise<AccountReading>;
  onAccountUsage?: (r: AccountReading) => void;
  /** ⋯: the Accounts panel (api.md §45.11). */
  onAccounts?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Only logged-in accounts have a window to show (api.md §45.11); with fewer than two, the line as before. */
  const shown = (accounts ?? []).filter((a) => a.loggedIn);
  const many = manyAccounts(shown) && refreshAccount !== undefined;
  /** The account in use (else the first) shows whole; the others fold to one line, a click unfolds one. */
  const ordered = usageOrder(shown, inUse);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setUnfolded((u) => {
    const next = new Set(u);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const click = () => {
    setBusy(true);
    setError(null);
    const asked = many
      ? Promise.all(shown.map((a) => refreshAccount(a.id).then((r) => onAccountUsage?.(r))))
      : refresh().then(onUsage);
    asked.then(() => {}, (err: unknown) => setError(message(err))).finally(() => setBusy(false));
  };

  return (
    <section className={styles.usage} aria-label="Claude usage">
      <div className={styles.usageRows}>
        {many
          ? ordered.map((a, i) => i > 0 && !unfolded.has(a.id) ? (
              <div key={a.id} role="group" aria-label={`${a.name} usage`} className={styles.usageAccount}>
                <button type="button" className={styles.usagePace} aria-expanded={false} onClick={() => toggle(a.id)}>
                  {foldedLine(a.name, a.usage)}
                </button>
              </div>
            ) : (
              <div key={a.id} role="group" aria-label={`${a.name} usage`} className={styles.usageAccount}>
                {i > 0 ? (
                  <button type="button" className={`${styles.usagePace} ${styles.usageAccountName}`} aria-expanded onClick={() => toggle(a.id)}>{a.name}</button>
                ) : (
                  <span className={styles.usageAccountName}>{a.name}</span>
                )}
                <UsageRows
                  usage={a.usage}
                  dailyBudget={a.dailyBudget}
                  onSaveDailyBudget={onSaveDailyBudget && ((b) => onSaveDailyBudget(b, a.id === DEFAULT_ACCOUNT ? undefined : a.id))}
                  onSpend={a.id === DEFAULT_ACCOUNT ? onSpend : undefined}
                />
              </div>
            ))
          : <UsageRows usage={usage} dailyBudget={dailyBudget} onSaveDailyBudget={onSaveDailyBudget} onSpend={onSpend} />}
      </div>
      <div className={styles.usageTools}>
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
        {onAccounts && (
          <button type="button" className={styles.usageRefresh} aria-label="Accounts…" title="Accounts…" onClick={onAccounts}>
            <span aria-hidden="true">⋯</span>
          </button>
        )}
      </div>
      {error !== null && <p className={styles.usageError} role="alert">{error}</p>}
    </section>
  );
}

/** A folded account's one line (api.md §45.11): "Private 5h 3% · week 12%". */
export function foldedLine(name: string, usage: ClaudeUsage | null): string {
  if (usage === null) return `${name} · no reading yet`;
  const rows = usageRows(usage, new Date()).map((r) => `${r.label} ${r.percent}%`);
  return [name, rows.join(' · ')].filter((x) => x !== '').join(' ');
}

/** One reading's rows: 5h and week, the pace row and its setting (api.md §20, §32.7). */
function UsageRows({ usage, dailyBudget, onSaveDailyBudget, onSpend }: {
  usage: ClaudeUsage | null;
  dailyBudget: DailyBudget | null;
  onSaveDailyBudget?: (b: DailyBudget) => Promise<void>;
  onSpend?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const now = new Date();
  const pace = usage === null ? null : paceRow(usage, dailyBudget, now);
  /** No row (mode `off`, or no pace in the reading yet): a quiet way to the setting all the same. */
  const link = pace === null && dailyBudget !== null && onSaveDailyBudget !== undefined;
  return (
    <>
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
      {(pace || link) && open && dailyBudget && onSaveDailyBudget && (
        <DailyBudgetForm budget={dailyBudget} onSave={(b) => onSaveDailyBudget(b).then(() => setOpen(false))} />
      )}
    </>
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
