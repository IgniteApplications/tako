import { useEffect, useRef, useState } from 'react';
import type { Template, TemplateMove } from './contract';
import type { Server } from './data';
import { pipelineState } from './builderRules';
import { moveIn, ownShown } from './sideList';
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
 *  does, with New run's and Start's "Save Work for <pipeline>". Escape closes Account…. */
export function PipelineList({
  server, project, framework, again, current, order, onOpen, onKeep, onRun, onArchived, onOrder, onNames, onSchedule, scheduled, onAccount, projectAccount = null,
}: {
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
    const offeredNow = server.templates(project, framework).then((o) => new Set(o.templates.map((t) => t.name)), () => null);
    server.templates(project, 'full').then(async ({ templates }) => {
      const mine = templates.filter((t) => t.source === 'repository');
      const [offered, files] = await Promise.all([
        offeredNow, Promise.all(mine.map((t) => server.template(project, t.name).catch(() => null))),
      ]);
      if (live) {
        onNames?.(mine.map((t) => t.name));
        setOwn(mine.map((template, i) => ({
          template, state: files[i] ? pipelineState(files[i]) : null, offered: offered ? offered.has(template.name) : null,
        })));
      }
    }, () => {});
    return () => {
      live = false;
    };
  }, [server, project, framework, again]);

  const shown = ownShown(own, (x) => x.template.name, () => false, order);
  const names = shown.map((x) => x.template.name);
  const drag = useReorder({ ids: names, axis: 'y', onMove: (name, to) => onOrder(moveIn(names, name, to)) });

  if (own.length === 0 && also.length === 0) return null;
  return (
    <section className={styles.pipelines} aria-label="Pipelines">
      <ul aria-label="Pipelines">
        {shown.map(({ template: t, state, offered }) => {
          // Run shows for a ready pipeline the framework offers that parses; Schedule… only beside it (api.md §44.11).
          const runnable = state?.ready === true && offered !== false && t.problem === null;
          return (
          <li
            key={t.name}
            className={`${styles.rowWithAction} ${t.name === current ? styles.pipelineCurrent : ''}`}
            {...drag.item(t.name)}
            {...drag.handle(t.name)}
          >
            {/* Line 1 (maintainer 2026-12-09): the whole name, wrapped, never cut, and its saved account as a quiet
                "· Work"; why it cannot run below it. The purpose is the tooltip. Line 2: the actions. */}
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
