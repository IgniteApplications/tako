import { useEffect, useRef, useState } from 'react';
import type { Priority, Template, TemplateMove } from './contract';
import type { Server } from './data';
import { pipelineState } from './builderRules';
import { ownOrder, ownShown, placeIn } from './sideList';
import { byPriority, marksOf, matchesPriority, priorityPart, todoCounts, todosChip, type PipelineMarks, type PriorityFilter } from './priority';
import { PriorityPicker, PriorityWord } from './PriorityPicker';
import { useReorder } from './useReorder';
import { schedulable } from './schedule';
import { AccountPicker, useAccounts } from './AccountPicker';
import { DEFAULT_ACCOUNT, accountLabel, projectChoice } from './accounts';
import styles from './App.module.css';

/** `offered`: whether the project's framework offers it (E15 with `?framework=`); null while unknown. */
interface Own { template: Template; state: { ready: boolean; words: string } | null; offered: boolean | null }

/** The project's own pipelines (E15, source `repository`), each with its state from E27: click opens it in a builder tab,
 *  Run (when ready) opens New run with it chosen. Listed whatever the project's framework (E15 under `full`, which
 *  offers all); one the framework does not offer says so and has no Run. Read again when `again` changes. Shipped ones
 *  stay in New run. Archive (E32, api.md §17.5) moves the file to History, one click; `onArchived` gets E32's answer.
 *  `order`: your own order (api.md §33.2), new ones on top; a drag or Alt+Shift+↑/↓ gives `onOrder` the whole list as
 *  shown. `onNames`: the names E15 lists now, so gone ones leave the order. `onSchedule` adds Schedule… beside Run, for a
 *  pipeline in its own worktree (api.md §44.11); `scheduled` gives a row's "scheduled · weekdays 07:00". With two or
 *  more accounts (api.md §45.11): a muted "· Work" for a saved account, and Account… saves it (E84), the one place that
 *  does, with New run's and Start's "Save Work for <pipeline>". Escape closes Account….
 *  Priority and to-dos (api.md §48.8): the priority word after the name, Priority… (E88) and To-dos 2/5 (the panel) in
 *  the action line; `marks` holds the entries as E15, E88 and E89 last said them; `readMarks` starts an E15 read and
 *  answers the function that shows the project's, which drops it when an E88 or E89 answered meanwhile. `priorityFilter` shows only the matching rows; `sorted` puts High, Medium, Low, none in that order, each
 *  in your own order, and a move stays within its level. */
export function PipelineList({
  server, project, framework, again, current, order, onOpen, onKeep, onRun, onArchived, onOrder, onNames, onSchedule, scheduled, onAccount, projectAccount = null,
  marks, readMarks, priorityFilter = null, sorted = false, onPriority, onTodos, todosOpen = null, onFiles,
}: {
  /** Files (api.md §49.8): the project's main folder, one click from the action line. */
  onFiles?: () => void;
  marks?: PipelineMarks; readMarks?: () => (marks: PipelineMarks) => void;
  priorityFilter?: PriorityFilter | null; sorted?: boolean;
  /** E88; resolves once written. Refused, it throws the server's words. */
  onPriority?: (name: string, level: Priority | null) => Promise<void>;
  /** To-dos 2/5: opens (or closes) the pipeline's panel. `todosOpen`: the pipeline whose panel is open. */
  onTodos?: (name: string) => void; todosOpen?: string | null;
  /** The project's own account (E13): what a pipeline with none saved falls to. */
  projectAccount?: string | null;
  server: Server; project: string; framework: string; again: string; current: string | null; order?: readonly string[];
  onOpen: (t: Template) => void; onKeep: (t: Template) => void; onRun: (name: string) => void; onArchived: (moved: TemplateMove) => void;
  onOrder: (names: string[]) => void; onNames?: (names: string[]) => void;
  onSchedule?: (name: string) => void; scheduled?: (name: string) => string | null;
  /** After E84 saved a pipeline's account. */
  onAccount?: (name: string, account: string | null) => void;
}) {
  const accounts = useAccounts();
  /** The row whose Account… is open, and E84 on its way or refused. */
  const [accountFor, setAccountFor] = useState<string | null>(null);
  /** Account… closed with Escape: its button takes the focus back. */
  const focusOpener = useRef<string | null>(null);
  useEffect(() => {
    const name = focusOpener.current;
    if (name === null || accountFor !== null) return;
    focusOpener.current = null;
    [...document.querySelectorAll<HTMLElement>('button[aria-label^="Account of "]')].find((b) => b.getAttribute('aria-label') === `Account of ${name}`)?.focus();
  });
  const saveAccount = (name: string, id: string | null) => {
    if (sending !== null) return;
    setSending(name);
    setRefused(null);
    server.accounts.setPipeline(project, name, id).then(
      (saved) => {
        setOwn((o) => o.map((x) => (x.template.name === saved.pipeline ? { ...x, template: { ...x.template, account: saved.account } } : x)));
        setAccountFor(null);
        onAccount?.(saved.pipeline, saved.account);
      },
      (err: unknown) => setRefused({ name, message: err instanceof Error ? err.message : String(err) }),
    ).finally(() => setSending(null));
  };
  const [own, setOwn] = useState<Own[]>([]);
  /** The row whose Priority… is open. */
  const [prioFor, setPrioFor] = useState<string | null>(null);
  const entryOf = (t: Template) => marks?.entries[t.name] ?? { priority: t.priority, todos: t.todos };
  /** The other templates the last Archive took with it (a file that declares several, api.md §17.5). */
  const [also, setAlso] = useState<string[]>([]);
  /** A refused Archive, under its row. */
  const [refused, setRefused] = useState<{ name: string; message: string } | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const archive = (name: string) => {
    if (sending !== null) return;
    setSending(name);
    setRefused(null);
    setAlso([]);
    server.archiveTemplate(project, name).then(
      (moved) => {
        // Gone at once, not after E15 is read again: a second click would only get a 404.
        setOwn((o) => o.filter((x) => !moved.names.includes(x.template.name)));
        setAlso(moved.names.filter((n) => n !== name));
        onArchived(moved);
      },
      (err: unknown) => setRefused({ name, message: err instanceof Error ? err.message : String(err) }),
    ).finally(() => setSending(null));
  };
  useEffect(() => {
    let live = true;
    const showMarks = readMarks?.();
    const offeredNow = server.templates(project, framework).then((o) => new Set(o.templates.map((t) => t.name)), () => null);
    server.templates(project, 'full').then(async (list) => {
      const { templates } = list;
      const mine = templates.filter((t) => t.source === 'repository');
      const [offered, files] = await Promise.all([
        offeredNow, Promise.all(mine.map((t) => server.template(project, t.name).catch(() => null))),
      ]);
      if (live) {
        onNames?.(mine.map((t) => t.name));
        showMarks?.(marksOf(list));
        setOwn(mine.map((template, i) => ({
          template, state: files[i] ? pipelineState(files[i]) : null, offered: offered ? offered.has(template.name) : null,
        })));
      }
    }, () => {});
    return () => {
      live = false;
    };
  }, [server, project, framework, again]);

  const inOwnOrder = ownShown(own, (x) => x.template.name, () => false, order);
  const levelOf = (x: Own) => priorityPart(false, entryOf(x.template).priority);
  const shown = (sorted ? byPriority(inOwnOrder, levelOf) : inOwnOrder).filter((x) => matchesPriority(priorityFilter, entryOf(x.template).priority));
  const names = shown.map((x) => x.template.name);
  // Sorted, a move stays within its level, and your own order keeps every pipeline, the filtered ones too.
  const parts = sorted ? shown.map(levelOf) : undefined;
  const drag = useReorder({
    ids: names, parts, axis: 'y', limitWords: sorted ? 'Sorted by priority: a pipeline moves within its level' : undefined,
    onMove: (name, to) => onOrder(placeIn(ownOrder(own.map((x) => x.template.name), order), names, name, to, (o) => parts === undefined || parts[names.indexOf(o)] === parts[names.indexOf(name)])),
  });

  if (own.length === 0 && also.length === 0) return null;
  return (
    <section className={styles.pipelines} aria-label="Pipelines">
      <ul aria-label="Pipelines">
        {shown.map(({ template: t, state, offered }) => {
          // Run shows for a ready pipeline the framework offers that parses; Schedule… only beside it (api.md §44.11).
          const runnable = state?.ready === true && offered !== false && t.problem === null;
          const entry = entryOf(t);
          return (
          <li
            key={t.name}
            className={`${styles.rowWithAction} ${t.name === current ? styles.pipelineCurrent : ''}`}
            {...drag.item(t.name)}
            {...drag.handle(t.name)}
          >
            {/* Line 1 (maintainer 2026-12-09): the whole name, wrapped, never cut, and its saved account as a quiet
                "· Work"; why it cannot run below it. The purpose is the tooltip. Right of it, its priority and to-dos as
                two small chips (api.md §48.8). Line 2: the actions, on one line. */}
            <button
              type="button"
              className={styles.pipelineOpen}
              title={t.purpose || undefined}
              aria-current={t.name === current ? 'true' : undefined}
              onClick={() => onOpen(t)}
              onDoubleClick={() => onKeep(t)}
            >
              <span className={styles.pipelineName}>
                {t.name}
                {/* The saved account, only when it is not the default (api.md §45.11): it stands out. */}
                {accounts && t.account !== null && t.account !== DEFAULT_ACCOUNT && (
                  <span className={styles.pipelineAccount}> · <span data-pipeline-account>{accountLabel(accounts, t.account)}</span></span>
                )}
              </span>
              {/* A file that does not parse (E15 `problem`): it opens in the builder, where Text fixes it. */}
              {t.problem !== null ? (
                <span className={styles.pipelineState} title={t.problem}><span aria-hidden="true">!</span> problem</span>
              ) : offered === false ? (
                <span className={styles.pipelineState}><span aria-hidden="true">✎</span> not offered under {framework}</span>
              ) : state && !state.ready && (
                <span className={styles.pipelineState}><span aria-hidden="true">✎</span> {state.words}</span>
              )}
            </button>
            {(onPriority || onTodos) && (
              <span className={styles.pipelineChips}>
                {onPriority && (
                  <button
                    type="button"
                    aria-label={`Priority of ${t.name}`}
                    aria-expanded={prioFor === t.name}
                    aria-haspopup="dialog"
                    data-priority-opener
                    onClick={() => setPrioFor((f) => (f === t.name ? null : t.name))}
                  >
                    {entry.priority ? <PriorityWord level={entry.priority} /> : 'Priority'} ▾
                  </button>
                )}
                {onTodos && (
                  <button type="button" aria-label={`To-dos of ${t.name}`} aria-pressed={todosOpen === t.name} onClick={() => onTodos(t.name)}>
                    {todosChip(todoCounts(entry.todos))}
                  </button>
                )}
              </span>
            )}
            <div className={styles.pipelineActions}>
            {runnable && (
              <button type="button" className={styles.pipelineRun} aria-label={`Run ${t.name}`} onClick={() => onRun(t.name)}>
                <span aria-hidden="true">▶</span> Run
              </button>
            )}
            {onSchedule && runnable && schedulable(t) && (
              <button type="button" className={styles.rowAction} aria-label={`Schedule ${t.name}`} onClick={() => onSchedule(t.name)}>
                Schedule…
              </button>
            )}
            {accounts && (
              <button
                type="button"
                className={styles.rowAction}
                aria-label={`Account of ${t.name}`}
                aria-expanded={accountFor === t.name}
                onClick={() => setAccountFor((f) => (f === t.name ? null : t.name))}
              >
                Account…
              </button>
            )}
            {onFiles && (
              <button type="button" className={styles.rowAction} aria-label={`Files of ${t.name}`} onClick={onFiles}>Files</button>
            )}
            <button
              type="button"
              className={styles.rowAction}
              aria-label={`Archive ${t.name}`}
              disabled={sending === t.name}
              onClick={() => archive(t.name)}
            >
              Archive
            </button>
            </div>
            {onPriority && prioFor === t.name && (
              <PriorityPicker
                place="row"
                label={t.name}
                level={entry.priority}
                onSet={(level) => onPriority(t.name, level)}
                onClose={() => setPrioFor(null)}
              />
            )}
            {scheduled?.(t.name) && <p className={styles.pipelineScheduled}>{scheduled(t.name)}</p>}
            {accounts && accountFor === t.name && (
              <p
                className={styles.pipelineScheduled}
                onKeyDown={(ev) => {
                  if (ev.key !== 'Escape') return;
                  ev.stopPropagation();
                  setAccountFor(null);
                  focusOpener.current = t.name;
                }}
              >
                <AccountPicker
                  label={`Saved account of ${t.name}`}
                  accounts={accounts}
                  value={t.account ?? undefined}
                  inherit={projectChoice(accounts, projectAccount)}
                  inheritId={projectAccount ?? DEFAULT_ACCOUNT}
                  autoFocus
                  disabled={sending === t.name}
                  onChange={(id) => saveAccount(t.name, id ?? null)}
                />
              </p>
            )}
            {refused?.name === t.name && <p role="alert" className={styles.rowError}>{refused.message}</p>}
          </li>
          );
        })}
      </ul>
      <span aria-live="polite" className={styles.said}>{drag.said}</span>
      {also.length > 0 && <p className={styles.alsoArchived}>Also archived: {also.join(', ')}</p>}
    </section>
  );
}
