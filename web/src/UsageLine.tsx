import { useId, useState, type ReactNode } from 'react';
import { WEEKDAYS, type AccountReading, type AccountUsage, type ClaudeUsage, type DailyBudget, type DailyBudgetMode, type Weekday } from './contract';
import { DEFAULT_ACCOUNT, manyAccounts, usageOrder } from './accounts';
import { MON_FRI, asOf, dayName, paceRow, usageRows } from './usage';
import styles from './App.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

type DaysChoice = 'mon-fri' | 'all' | 'custom';
const sameDays = (a: readonly Weekday[], b: readonly Weekday[]) => a.length === b.length && a.every((d) => b.includes(d));
const choiceOf = (days: readonly Weekday[]): DaysChoice => (sameDays(days, MON_FRI) ? 'mon-fri' : sameDays(days, WEEKDAYS) ? 'all' : 'custom');

/** Claude usage at the foot of the side column (api.md §20, §31.4), in every view. ↻ asks E35 for fresh numbers; the
 *  week row opens Spend (§43.7). With a daily share (§32.7), a pace row; clicking it folds out the setting, saved with
 *  E55. Off: "daily budget off" folds it out. With two or more accounts (api.md §45.11, maintainer 2026-12-09): one full
 *  block per account in the registry, the one the active tab uses first and marked "in use"; each block has its name,
 *  its rows, its Spend link and its own ↻ (E35 for that account); one not logged in is one line with Log in…. ⋯ opens
 *  Accounts…, also with one account. */
export function UsageLine({
  usage, refresh, onUsage, dailyBudget = null, onSaveDailyBudget, onSpend, accounts = null, inUse = null, refreshAccount, onAccountUsage, onAccounts,
}: {
  usage: ClaudeUsage | null;
  refresh: () => Promise<ClaudeUsage | null>;
  onUsage: (u: ClaudeUsage | null) => void;
  dailyBudget?: DailyBudget | null;
  /** E55; rejects with the server's words. `account`: another account's setting (api.md §45.6). */
  onSaveDailyBudget?: (b: DailyBudget, account?: string) => Promise<void>;
  /** The week row opens Spend on This week (api.md §43.7), on `account` (E74; absent: the default). */
  onSpend?: (account?: string) => void;
  /** E33 `accounts` (api.md §45.5), each with its newest reading; null or one: the line as before. */
  accounts?: readonly AccountUsage[] | null;
  /** The account the active tab uses: its block comes first, marked "in use". */
  inUse?: string | null;
  /** E35 for one account (its block's ↻); rejects with the server's words. */
  refreshAccount?: (id: string) => Promise<AccountReading>;
  onAccountUsage?: (r: AccountReading) => void;
  /** ⋯: the Accounts panel (api.md §45.11). */
  onAccounts?: () => void;
}) {
  const many = manyAccounts(accounts) && refreshAccount !== undefined;
  const more = onAccounts && (
    <button type="button" className={styles.usageRefresh} aria-label="Accounts…" title="Accounts…" onClick={onAccounts}>
      <span aria-hidden="true">⋯</span>
    </button>
  );

  if (many) {
    return (
      <section className={`${styles.usage} ${styles.usageMany}`} aria-label="Claude usage">
        {usageOrder(accounts ?? [], inUse).map((a, i) => !a.loggedIn ? (
          <LoggedOut key={a.id} account={a} inUse={a.id === inUse} onAccounts={onAccounts} more={i === 0 ? more : undefined} />
        ) : (
          <AccountBlock
            key={a.id}
            account={a}
            inUse={a.id === inUse}
            refresh={() => refreshAccount(a.id).then((r) => onAccountUsage?.(r))}
            onSaveDailyBudget={onSaveDailyBudget && ((b) => onSaveDailyBudget(b, a.id === DEFAULT_ACCOUNT ? undefined : a.id))}
            onSpend={onSpend && (() => onSpend(a.id === DEFAULT_ACCOUNT ? undefined : a.id))}
            more={i === 0 ? more : undefined}
          />
        ))}
      </section>
    );
  }
  return (
    <section className={styles.usage} aria-label="Claude usage">
      <div className={styles.usageRows}>
        <UsageRows usage={usage} dailyBudget={dailyBudget} onSaveDailyBudget={onSaveDailyBudget} onSpend={onSpend && (() => onSpend())} />
      </div>
      <Refresh label="Refresh usage" refresh={() => refresh().then(onUsage)} more={more} />
    </section>
  );
}

/** ↻ (and ⋯ below it): fresh numbers from E35; while asked it spins; a refusal shows under the block. */
function Refresh({ label, refresh, more }: { label: string; refresh: () => Promise<void>; more?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const click = () => {
    setBusy(true);
    setError(null);
    refresh().then(() => {}, (err: unknown) => setError(message(err))).finally(() => setBusy(false));
  };
  return (
    <>
      <div className={styles.usageTools}>
        <button
          type="button"
          className={styles.usageRefresh}
          aria-label={label}
          title="Fetches fresh numbers from Claude Code's /usage (free)"
          aria-busy={busy}
          disabled={busy}
          onClick={click}
        >
          <span className={busy ? styles.spin : undefined} aria-hidden="true">↻</span>
        </button>
        {more}
      </div>
      {error !== null && <p className={styles.usageError} role="alert">{error}</p>}
    </>
  );
}

/** One account's full block (api.md §45.11): its name as the heading ("· in use" for the active tab's), its rows, its
 *  daily budget and Spend link, and its own ↻; "no reading yet" until E35 or E33 has one. */
function AccountBlock({ account: a, inUse, refresh, onSaveDailyBudget, onSpend, more }: {
  account: AccountUsage; inUse: boolean; refresh: () => Promise<void>;
  onSaveDailyBudget?: (b: DailyBudget) => Promise<void>; onSpend?: () => void; more?: ReactNode;
}) {
  return (
    <div role="group" aria-label={`${a.name} usage`} className={styles.usageAccount} data-in-use={inUse || undefined}>
      {/* The head line: the name, then ↻ (and the box's ⋯ on the first block) at its right; the rows below, full width. */}
      <h3 className={styles.usageAccountName}>
        {inUse && <span aria-hidden="true">▸ </span>}
        {a.name}
        {inUse && <span className={styles.usageInUse}> · in use</span>}
      </h3>
      <Refresh label={`Refresh usage of ${a.name}`} refresh={refresh} more={more} />
      <div className={styles.usageRows}>
        <UsageRows usage={a.usage} dailyBudget={a.dailyBudget} onSaveDailyBudget={onSaveDailyBudget} onSpend={onSpend} none={NO_READING} />
      </div>
    </div>
  );
}

/** An account that is not logged in (conductor 2026-12-09, api.md §45.11): one line, "<name> · not logged in", and
 *  Log in… to the Accounts panel; no ↻, as E35 would only refuse. */
function LoggedOut({ account: a, inUse, onAccounts, more }: {
  account: AccountUsage; inUse: boolean; onAccounts?: () => void; more?: ReactNode;
}) {
  return (
    <div role="group" aria-label={`${a.name} usage`} className={styles.usageAccount} data-in-use={inUse || undefined}>
      <p className={styles.usageNone}>
        {inUse && <span aria-hidden="true">▸ </span>}
        <span className={styles.usageAccountName}>{a.name}</span> · not logged in
        {onAccounts && <>{' '}<button type="button" className={styles.usagePace} onClick={onAccounts}>Log in…</button></>}
      </p>
      {more && <div className={styles.usageTools}>{more}</div>}
    </div>
  );
}

/** An account's block before its first reading. */
export const NO_READING = 'no reading yet';

/** One reading's rows: 5h and week, the pace row and its setting (api.md §20, §32.7). */
function UsageRows({ usage, dailyBudget, onSaveDailyBudget, onSpend, none = "Usage: shown after Tako's first Claude call" }: {
  usage: ClaudeUsage | null;
  /** The words while there is no reading. */
  none?: string;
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
          <p className={styles.usageNone}>{none}</p>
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
