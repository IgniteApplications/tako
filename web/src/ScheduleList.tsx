import { useEffect, useRef, useState } from 'react';
import type { Schedule, ScheduleEntry, ScheduleSwitched } from './contract';
import { NEEDS_YOU, scheduleNeedsYou, type RunStatusView } from './status';
import { StatusText } from './StatusText';
import { budgetLine, entryTime, entryView, lastStatus, nextLine, whenWords } from './schedule';
import { localWhen } from './usage';
import { runHref } from './url';
import styles from './Schedule.module.css';
import appStyles from './App.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** §15.1's marks on a schedule that needs you (api.md §46.3): `!` and "waiting for you" in bold, before what it is. */
const NEEDS: RunStatusView = { icon: '!', words: NEEDS_YOU, needsYou: true, problem: false };
const Needs = () => <><StatusText status={NEEDS} />{' · '}</>;

/** An entry's words, with Open run: one click to the run's tab. */
function EntryWords({ entry, status, project, onOpenRun }: {
  entry: ScheduleEntry; status: RunStatusView | null; project: string; onOpenRun: (project: string, run: string) => void;
}) {
  const v = entryView(entry, status);
  return (
    <>
      {v.status ? <StatusText status={v.status} /> : v.words}
      {v.run !== null && (
        <>
          {' · '}
          <a
            href={runHref(project, v.run)}
            onClick={(ev) => {
              ev.preventDefault();
              onOpenRun(project, v.run ?? '');
            }}
          >
            Open run
          </a>
        </>
      )}
    </>
  );
}

/** Schedules (api.md §44.11): a group at the top of the Pipelines view, every project's, one row each: what, where, when,
 *  the budget and On/Off; the next fire; the last result. Clicking the row folds out its history. Every word of an outcome
 *  comes from E75; nothing here decides one. */
export function ScheduleList({ schedules, error, projectName, statusOf, onOpenRun, onEdit, onSwitch, onDelete, focus = null, now = new Date() }: {
  /** A schedule just saved: once its row is listed, it is scrolled into view and takes the focus; `n` counts the asks. */
  focus?: { id: string; n: number } | null;
  schedules: readonly Schedule[];
  /** E75 could not be read: the server's words. */
  error: string | null;
  projectName: (id: string) => string;
  /** A fired run's words from its row in the run list (E33); null when not listed. */
  statusOf: (project: string, run: string) => RunStatusView | null;
  onOpenRun: (project: string, run: string) => void;
  onEdit: (s: Schedule) => void;
  /** E77; refused, it throws the server's words. */
  onSwitch: (id: string, on: boolean) => Promise<ScheduleSwitched>;
  /** E78; refused, it throws the server's words. */
  onDelete: (id: string) => Promise<void>;
  now?: Date;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  /** Per schedule: a refusal, or launchctl's words after E77 on. */
  const [said, setSaid] = useState<{ id: string; text: string } | null>(null);
  /** Delete's question takes the focus on its Cancel; cancelled, the focus goes back to the row's Delete (as Rules' Remove). */
  const askedFrom = useRef<HTMLButtonElement | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking !== null) cancel.current?.focus();
  }, [asking]);
  /** Deleted: once its row is gone, the focus goes to the row that took its place (or the one before), else the view's
   *  heading; never to the page. */
  const [deleted, setDeleted] = useState<{ id: string; next: string | null } | null>(null);
  const whats = useRef(new Map<string, HTMLButtonElement>());
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (deleted === null || schedules.some((s) => s.id === deleted.id)) return;
    const to = deleted.next === null ? null : whats.current.get(deleted.next) ?? null;
    // The last one gone, the group goes too: the view's own heading takes the focus.
    const view = schedules.length === 0 ? heading.current?.closest('nav')?.querySelector<HTMLElement>('h2') ?? null : null;
    if (view && !view.hasAttribute('tabindex')) view.tabIndex = -1;
    (to ?? view ?? heading.current)?.focus();
    setDeleted(null);
  }, [deleted, schedules]);
  /** The rows' On/Off buttons: Install again gone (installed), its row's On/Off takes the focus. */
  const toggles = useRef(new Map<string, HTMLButtonElement>());
  const [installing, setInstalling] = useState<string | null>(null);
  useEffect(() => {
    if (installing === null || !schedules.some((s) => s.id === installing && s.installed)) return;
    toggles.current.get(installing)?.focus();
    setInstalling(null);
  }, [installing, schedules]);
  const focused = useRef(0);
  /** The row the last focus ask landed on: marked as a selected run row is, so a mouse click shows it too. */
  const [landed, setLanded] = useState<string | null>(null);
  useEffect(() => {
    if (focus === null || focus.n === focused.current) return;
    const el = whats.current.get(focus.id);
    if (!el) return;
    focused.current = focus.n;
    setLanded(focus.id);
    el.scrollIntoView?.({ block: 'nearest' });
    el.focus();
  }, [focus, schedules]);
  if (schedules.length === 0 && error === null && deleted === null) return null;

  const act = (id: string, call: () => Promise<string | null>) => {
    if (sending !== null) return;
    setSending(id);
    setSaid(null);
    call().then(
      (text) => setSaid(text === null ? null : { id, text }),
      (err: unknown) => setSaid({ id, text: message(err) }),
    ).finally(() => setSending(null));
  };
  const switchTo = (id: string, on: boolean, install = false) => act(id, async () => {
    const answer = await onSwitch(id, on);
    if (install && answer.installed) setInstalling(id);
    return answer.on && !answer.installed ? answer.error : null;
  });
  const remove = (id: string) => act(id, async () => {
    const at = schedules.findIndex((s) => s.id === id);
    const next = schedules[at + 1]?.id ?? schedules[at - 1]?.id ?? null;
    await onDelete(id);
    setAsking(null);
    setDeleted({ id, next });
    return null;
  });
  const fold = (id: string) => setOpen((o) => {
    const next = new Set(o);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <section className={styles.schedules} aria-label="Schedules">
      <h3 ref={heading} tabIndex={-1} className={styles.head}>Schedules</h3>
      {/* The file does not read (api.md §46.3): the same `!` and bold words as its line atop Runs, readable without colour. */}
      {error !== null && <p role="alert" className={`${styles.error} ${appStyles.runWaiting}`}><Needs />{error}</p>}
      <ul aria-label="Schedules">
        {schedules.map((s) => {
          const last = s.last;
          const next = nextLine(s, now);
          /** What a screen reader names it by: the pipeline, its days and time. */
          const name = `${s.pipeline} ${whenWords(s.days, s.time)}`;
          /** Needs you (api.md §46.1): the mark goes on the line that says why, "not installed" before the last fire. */
          const needs = scheduleNeedsYou(s);
          const notInstalled = s.on && !s.installed;
          return (
            <li
              key={s.id}
              className={needs ? `${styles.row} ${styles.needs} ${appStyles.runWaiting}` : styles.row}
              aria-current={landed === s.id || undefined}
              aria-label={`${s.pipeline} · ${projectName(s.project)} · ${whenWords(s.days, s.time)}`}>
              <div className={styles.top}>
                <button
                  ref={(el) => {
                    if (el) whats.current.set(s.id, el);
                    else whats.current.delete(s.id);
                  }}
                  type="button"
                  className={styles.what}
                  aria-expanded={open.has(s.id)}
                  onClick={() => fold(s.id)}
                >
                  <strong>{s.pipeline}</strong> · {whenWords(s.days, s.time)}
                </button>
                <button
                  ref={(el) => {
                    if (el) toggles.current.set(s.id, el);
                    else toggles.current.delete(s.id);
                  }}
                  type="button"
                  className={styles.toggle}
                  // One name whatever the state; `aria-pressed` says on or off ("Schedule docs weekdays 07:00, pressed").
                  aria-label={`Schedule ${name}`}
                  aria-pressed={s.on}
                  // Never disabled while sending (the focus would fall to the page): a second click waits in `act`.
                  aria-busy={sending === s.id || undefined}
                  onClick={() => switchTo(s.id, !s.on)}
                >
                  <span aria-hidden="true">{s.on ? '●' : '○'}</span> {s.on ? 'On' : 'Off'}
                </button>
                <button type="button" className={styles.action} onClick={() => onEdit(s)}>Edit</button>
                <button
                  type="button"
                  className={styles.action}
                  onClick={(ev) => {
                    askedFrom.current = ev.currentTarget;
                    setAsking(s.id);
                  }}
                >
                  Delete
                </button>
              </div>
              <p className={styles.line}>{projectName(s.project)} · {budgetLine(s.budget)}</p>
              <p className={styles.line}>
                {!s.on ? 'off' : !s.installed ? (
                  <>
                    {needs && <Needs />}not installed ·{' '}
                    <button type="button" className={styles.link} aria-busy={sending === s.id || undefined} onClick={() => switchTo(s.id, true, true)}>
                      Install again
                    </button>
                  </>
                ) : next}
              </p>
              <p className={styles.line}>
                {needs && !notInstalled && <Needs />}last:{' '}
                {last === null ? 'not run yet' : (
                  <>
                    {localWhen(last.time, now) ?? last.time} ·{' '}
                    <EntryWords entry={last} status={lastStatus(last, now)} project={s.project} onOpenRun={onOpenRun} />
                  </>
                )}
              </p>
              {asking === s.id && (
                <p
                  role="alertdialog"
                  aria-label={`Delete ${name}`}
                  className={styles.confirm}
                  onKeyDown={(ev) => {
                    // Escape closes the question only (not the panel beside it); the focus goes back to Delete.
                    if (ev.key !== 'Escape') return;
                    ev.stopPropagation();
                    setAsking(null);
                    askedFrom.current?.focus();
                  }}
                >
                  Delete this schedule? Runs it started stay.{' '}
                  <button type="button" disabled={sending === s.id} onClick={() => remove(s.id)}>Delete</button>{' '}
                  <button
                    ref={cancel}
                    type="button"
                    onClick={() => {
                      setAsking(null);
                      askedFrom.current?.focus();
                    }}
                  >
                    Cancel
                  </button>
                </p>
              )}
              {said?.id === s.id && <p role="alert" className={styles.error}>{said.text}</p>}
              {open.has(s.id) && (
                <ul aria-label={`History of ${s.id}`} className={styles.history}>
                  {s.history.map((e) => (
                    <li key={`${e.time}:${e.outcome}`}>
                      {entryTime(e.time)} ·{' '}
                      <EntryWords
                        entry={e}
                        status={e.outcome !== 'fired' ? null : last?.outcome === 'fired' && last.run === e.run ? lastStatus(last, now) : statusOf(s.project, e.run)}
                        project={s.project}
                        onOpenRun={onOpenRun}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
