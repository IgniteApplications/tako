import { useCallback, useEffect, useState } from 'react';
import type { ArchivedTemplate, RunSummary } from './contract';
import type { Server, Source } from './data';
import { archivedDay } from './archive';
import { formatCost } from './labels';
import { RunName } from './RunName';
import { OtherBadges } from './Badge';
import type { OtherProject } from './alsoProjects';
import { runStatus } from './status';
import styles from './App.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** One project's History (api.md §17.7, §18.5), shown while its group is open: E1 `?archived=1` and E15's `archived`,
 *  read at once and again every `pollMs` while the page shows. Each row has Restore, one click, no confirmation; a
 *  refusal shows under the row. A run's row opens the run (a double click keeps its tab); a pipeline has no open (restore
 *  it first). Read again when `again` changes. `restoreRun`: E31 restore, rejecting with the server's words. */
export function HistoryList({ server, source, project, home, again, current, pollMs, others, onOpen, onKeep, restoreRun, onPipelineRestored }: {
  server: Server; source: Source; project: string; again: string; current: string | null; pollMs: number;
  /** The project's handle, naming its result beside another project's in a row's words (api.md §19.12). */
  home?: string;
  /** A multi-repo run's other projects (its row's `projects`), for their badges after its name (api.md §19.7). */
  others: (ids: readonly string[]) => readonly OtherProject[];
  onOpen: (id: string) => void; onKeep: (id: string) => void; restoreRun: (id: string) => Promise<void>; onPipelineRestored: () => void;
}) {
  const [pipelines, setPipelines] = useState<ArchivedTemplate[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  /** A refused Restore, under its row: the run id or the pipeline's file. */
  const [refused, setRefused] = useState<{ key: string; message: string } | null>(null);
  const [sending, setSending] = useState<string | null>(null);

  const read = useCallback((live: () => boolean) => {
    source.listArchived().then((list) => live() && setRuns(list.runs), () => {});
    server.templates(project, 'full').then((t) => live() && setPipelines(t.archived), () => {});
  }, [server, source, project]);
  useEffect(() => {
    let live = true;
    read(() => live);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') read(() => live);
    }, pollMs);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [read, pollMs, again]);

  const restore = (key: string, act: () => Promise<unknown>) => {
    if (sending !== null) return;
    setSending(key);
    setRefused(null);
    act().catch((err: unknown) => setRefused({ key, message: message(err) })).finally(() => setSending(null));
  };
  const refusal = (key: string) => refused?.key === key && <p role="alert" className={styles.rowError}>{refused.message}</p>;

  return (
    <div className={styles.history}>
      {runs.length === 0 && pipelines.length === 0 ? null : (
        <>
          {runs.length > 0 && (
            <>
              <h2>Runs</h2>
              <ul aria-label="Runs in History">
                {runs.map((r) => {
                  const status = runStatus({ state: r.state, waits: r.waits, worktrees: r.worktrees, problems: r.problems, home });
                  return (
                    <li key={r.id} className={styles.rowWithAction}>
                      <button type="button" aria-current={r.id === current ? 'true' : undefined} onClick={() => onOpen(r.id)} onDoubleClick={() => onKeep(r.id)}>
                        <span className={styles.runName}>
                          <RunName id={r.id} name={r.name} className={styles.runId} />
                          <OtherBadges projects={others(r.projects)} small />
                        </span>
                        <span className={styles.runMeta}>
                          <span aria-hidden="true" className={styles.sign} data-sign={status.icon}>{status.icon}</span> {status.words}
                          {' · '}{r.cost === null ? 'cost unknown' : formatCost(r.cost)}
                          {r.archived && ` · ${archivedDay(r.archived)}`}
                        </span>
                      </button>
                      <button
                        type="button"
                        className={styles.rowAction}
                        aria-label={`Restore ${r.id}`}
                        disabled={sending === r.id}
                        onClick={() => restore(r.id, () => restoreRun(r.id))}
                      >
                        Restore
                      </button>
                      {refusal(r.id)}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {pipelines.length > 0 && (
            <>
              <h2>Pipelines</h2>
              <ul aria-label="Pipelines in History">
                {pipelines.map((p) => {
                  const file = p.file.slice(p.file.lastIndexOf('/') + 1);
                  return (
                    <li key={p.file} className={styles.rowWithAction}>
                      <span className={styles.historyName} title={p.purpose || undefined}>{p.name}</span>
                      <button
                        type="button"
                        className={styles.rowAction}
                        aria-label={`Restore ${p.name} (${file})`}
                        disabled={sending === p.file}
                        onClick={() => restore(p.file, () => server.restoreTemplate(project, file).then(onPipelineRestored))}
                      >
                        Restore
                      </button>
                      {refusal(p.file)}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
