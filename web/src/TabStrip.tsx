import type { MouseEvent } from 'react';
import { Badge, OtherBadges } from './Badge';
import type { OtherProject } from './alsoProjects';
import { RunName, runLabel } from './RunName';
import { SmallTicket } from './LinearTicket';
import type { Ticket } from './contract';
import { tabKey, type Tab } from './workspace';
import { useReorder } from './useReorder';
import { tabLabel } from './ownStatus';
import styles from './App.module.css';

/** What a tab shows beside its name: the run's status sign (from E33's row, or the active run's fold). */
export interface TabSign { icon: string; needsYou: boolean; words: string }

/** Your own status on a run's tab (api.md §42.8): the label as shown, and its tooltip (label and note). */
export interface TabStatus { label: string; title: string }

/** The open tabs, like an editor (api.md §18.6): badge · name (its end cut) · status sign · your own status (§42.8) · ×. A preview's name is
 *  in italics. A click activates; a double click keeps; × or a middle click closes. Too many: the strip scrolls. A drag
 *  or Alt+Shift+←/→ moves a tab (`onMove`, api.md §33.3). */
export function TabStrip({
  tabs, active, projectName, projectLabel = projectName, sign, others = () => [], ticket = () => null, runName = () => null, status = () => null,
  onActivate, onKeep, onClose, onMove,
}: {
  tabs: readonly Tab[]; active: number | null;
  /** A project's E13 name, for its badge. */
  projectName: (id: string) => string;
  /** How the tooltip and the tab's name for screen readers name it (api.md §9.1 `label`); the name when not given. */
  projectLabel?: (id: string) => string;
  sign: (t: Tab) => TabSign | null;
  /** A multi-repo run's other projects: their badges follow its name (api.md §19.7). */
  others?: (t: Tab) => readonly OtherProject[];
  /** A run's Linear ticket: its id goes before the run's name (api.md §26.8). */
  ticket?: (t: Tab) => Ticket | null;
  /** A run's own name (api.md §27.3); null: its id without the date. The tooltip keeps the full id. */
  runName?: (t: Tab) => string | null;
  /** A run's own status (api.md §42.8); null: none. */
  status?: (t: Tab) => TabStatus | null;
  onActivate: (i: number) => void; onKeep: (i: number) => void; onClose: (i: number) => void;
  onMove: (from: number, to: number) => void;
}) {
  const ids = tabs.map(tabKey);
  const order = useReorder({ ids, axis: 'x', onMove: (id, to) => onMove(ids.indexOf(id), to) });
  const middle = (i: number) => (ev: MouseEvent) => {
    if (ev.button !== 1) return;
    ev.preventDefault();
    onClose(i);
  };
  return (
    <>
      <div className={styles.tabs} role="tablist" aria-label="Open tabs">
        {tabs.map((t, i) => {
          const s = t.kind === 'run' ? sign(t) : null;
          const also = others(t);
          const name = [projectLabel(t.project), ...also.map((o) => o.name)].join(', ');
          const own = runName(t);
          // Files (api.md §49.8): "Files · <run name>" for a run, "Files · shop" for a project.
          const files = t.kind === 'files' ? `Files · ${t.run === null ? name : runLabel(t.run, own)}` : null;
          const label = t.kind === 'run' ? t.run : t.kind === 'pipeline' ? `pipeline ${t.name}` : files ?? 'Changes';
          const tk = ticket(t);
          const mine = t.kind === 'run' ? status(t) : null;
          return (
            <div
              key={tabKey(t)}
              {...order.item(tabKey(t))}
              {...order.handle(tabKey(t))}
              role="presentation"
              className={`${styles.tab} ${i === active ? styles.tabActive : ''} ${t.kept ? '' : styles.tabPreview}`}
              onMouseDown={(ev) => ev.button === 1 && ev.preventDefault()}
              onAuxClick={middle(i)}
            >
              <button
                type="button"
                role="tab"
                aria-selected={i === active}
                aria-label={`${name} · ${tk ? `${tk.id} ` : ''}${files ?? own ?? label}${t.kept ? '' : ' (preview)'}${s ? ` · ${s.words}` : ''}${mine ? ` · ${mine.label}` : ''}`}
                title={`${name} · ${label}`}
                className={styles.tabOpen}
                onClick={() => onActivate(i)}
                onDoubleClick={() => onKeep(i)}
              >
                <Badge name={projectName(t.project)} small />
                {tk && <SmallTicket ticket={tk} />}
                {t.kind === 'run' ? <RunName id={t.run} name={own} className={styles.tabName} />
                  : t.kind === 'pipeline' ? <span className={styles.tabName}>pipeline {t.name}</span>
                  : files !== null ? <span className={styles.tabName}>{files}</span>
                  : <span className={styles.tabName}>Changes · {name}</span>}
                <OtherBadges projects={also} small />
                {s && (
                  <span aria-hidden="true" className={`${styles.sign} ${styles.tabSign} ${s.needsYou ? styles.tabNeeds : ''}`} data-sign={s.icon}>
                    {s.icon}
                  </span>
                )}
                {mine && <span className={styles.tabStatus} title={mine.title}>{tabLabel(mine.label)}</span>}
              </button>
              <button type="button" className={styles.tabClose} aria-label={`Close ${t.kind === 'git' ? `Changes · ${name}` : label}`} onClick={() => onClose(i)}>×</button>
            </div>
          );
        })}
      </div>
      <span aria-live="polite" className={styles.said}>{order.said}</span>
    </>
  );
}
