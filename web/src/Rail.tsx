import type { ReactElement } from 'react';
import { VIEWS, type View } from './workspace';
import type { QuitAnswer } from './contract';
import { QuitTako } from './QuitTako';
import { NotifyBell } from './NotifyBell';
import type { Notifier } from './notify';
import styles from './App.module.css';

/** Inline 16px icons: nothing is loaded (style.md "Rail"). */
const ICONS: Record<View, ReactElement> = {
  runs: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M2.5 4h11M2.5 8h11M2.5 12h7" />
    </svg>
  ),
  pipelines: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="1.5" y="5.5" width="4" height="5" rx="1" />
      <rect x="10.5" y="5.5" width="4" height="5" rx="1" />
      <path d="M5.5 8h5" />
    </svg>
  ),
  history: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 4.75V8l2.25 1.5" />
    </svg>
  ),
  sessions: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
      <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" />
    </svg>
  ),
  snippets: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M6 2.5 4.5 13.5M11.5 2.5 10 13.5M2.5 6h11M2 10.5h11" />
    </svg>
  ),
  spend: (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 2.25V8h5.75" />
    </svg>
  ),
};

/** Claude accounts: a person. */
const ACCOUNTS = (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <circle cx="8" cy="5.5" r="2.75" />
    <path d="M2.75 13.75c.75-2.75 2.75-4 5.25-4s4.5 1.25 5.25 4" />
  </svg>
);

const WORDS: Record<View, string> = { runs: 'Runs', pipelines: 'Pipelines', history: 'History', sessions: 'Sessions', snippets: 'Snippets', spend: 'Spend' };
export const viewWord = (v: View) => WORDS[v];

/** The thin rail (api.md §18.5, §27.5, §39.4, §43.7): Runs, Pipelines, History, Sessions, Snippets, Spend; one view at a time. While another view shows, Runs carries
 *  `! N`: the runs that need you over all projects. At its foot the bell (api.md §47.3), where the browser has
 *  notifications, Claude accounts (maintainer 2026-12-08; opens Accounts…), and Quit Tako (api.md §37.6), with a live
 *  server only. */
export function Rail({ view, needs, onView, quit, bell, onAccounts, projectName = (id) => id, runName = (_p, id) => id }: {
  view: View; needs: number; onView: (v: View) => void; quit?: (force: boolean) => Promise<QuitAnswer>; projectName?: (id: string) => string;
  onAccounts?: () => void;
  bell?: { notifier: Notifier; on: boolean; onChange: (on: boolean) => void };
  /** How a run is named (api.md §27.1), for Quit Tako's list of the work. */
  runName?: (project: string, run: string) => string;
}) {
  return (
    <nav className={styles.rail} aria-label="Views">
      <img className={styles.railLogo} src="/favicon.svg" alt="Tako" width="24" height="24" />
      {VIEWS.map((v) => (
        <button
          key={v}
          type="button"
          className={styles.railItem}
          aria-label={v === 'runs' && view !== 'runs' && needs > 0 ? `${WORDS[v]}, ${needs} waiting for you` : WORDS[v]}
          title={WORDS[v]}
          aria-pressed={view === v}
          onClick={() => onView(v)}
        >
          {ICONS[v]}
          {v === 'runs' && view !== 'runs' && needs > 0 && <span className={styles.railNeeds} aria-hidden="true">! {needs}</span>}
        </button>
      ))}
      {(bell || onAccounts || quit) && (
        <div className={styles.railFoot}>
          {bell && <NotifyBell notifier={bell.notifier} on={bell.on} onChange={bell.onChange} />}
          {onAccounts && (
            <button type="button" className={styles.railItem} aria-label="Claude accounts" title="Claude accounts" onClick={onAccounts}>{ACCOUNTS}</button>
          )}
          {quit && <QuitTako quit={quit} projectName={projectName} runName={runName} />}
        </div>
      )}
    </nav>
  );
}
