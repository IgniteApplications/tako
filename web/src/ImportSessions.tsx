import { useEffect, useState } from 'react';
import type { Session, SessionImport, Sessions } from './contract';
import { ageWords } from './labels';
import { runName } from './RunName';
import styles from './DetailPanel.module.css';

export interface ImportSessionsProps {
  /** E36: the newest 50, or all (api.md §22). */
  load: (all: boolean) => Promise<Sessions>;
  /** E37, then the finished run opens in a tab. `name` absent: the server picks one. Refused, it throws the server's words. */
  onImport: (id: string, name: string | undefined) => Promise<SessionImport>;
  onOpenRun: (id: string) => void;
  href: (id: string) => string;
  /** Opens a template in a builder tab. */
  onOpenPipeline: (name: string) => void;
  pipelineHref: (name: string) => string;
  /** Now in ms, for the ages. */
  now?: () => number;
  /** Changed (Refresh): E36 is read again. */
  again?: number;
}

export const NO_CALLS = 'No agent calls to turn into a pipeline';
export const NO_SESSIONS = 'No Claude Code sessions for this project yet.';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A link that opens a tab in place. */
function TabLink({ href, title, onOpen, children }: { href: string; title?: string; onOpen: () => void; children: string }) {
  return (
    <a
      href={href}
      title={title}
      onClick={(ev) => {
        ev.preventDefault();
        onOpen();
      }}
    >
      {children}
    </a>
  );
}

/** One project's Claude Code sessions in the Sessions view (api.md §22, §27.5), newest first, each with Import. E36 is
 *  read when it shows (its group opened), after an import, and when `again` changes; never polled. */
export function ImportSessions({ load, onImport, onOpenRun, href, onOpenPipeline, pipelineHref, now = Date.now, again = 0 }: ImportSessionsProps) {
  const [all, setAll] = useState(false);
  /** Bumped after an import: E36 is read again, so the row says "imported". */
  const [imports, setImports] = useState(0);
  const [list, setList] = useState<{ data: Sessions | null; error: string | null }>({ data: null, error: null });
  const [names, setNames] = useState<Record<string, string>>({});
  const [sending, setSending] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ id: string; text: string } | null>(null);
  const [done, setDone] = useState<SessionImport | null>(null);

  useEffect(() => {
    let live = true;
    load(all).then(
      (data) => live && setList({ data, error: null }),
      (err: unknown) => live && setList((l) => ({ data: l.data, error: message(err) })),
    );
    return () => {
      live = false;
    };
    // `load` is left out: a new function each render would read E36 again each render. The group keys this per project.
  }, [all, again, imports]);

  const importOne = (s: Session) => {
    if (sending !== null || s.calls === 0) return;
    const name = names[s.id]?.trim() ?? '';
    setSending(s.id);
    setRefused(null);
    setDone(null);
    onImport(s.id, name === '' ? undefined : name).then(
      (result) => {
        setSending(null);
        setDone(result);
        setNames((n) => ({ ...n, [s.id]: '' }));
        setImports((n) => n + 1);
      },
      (err: unknown) => {
        setSending(null);
        setRefused({ id: s.id, text: message(err) });
      },
    );
  };

  /** A run: its name without the date, the id as tooltip. */
  const link = (id: string) => <TabLink href={href(id)} title={id} onOpen={() => onOpenRun(id)}>{runName(id)}</TabLink>;
  const data = list.data;

  return (
    <div className={styles.sessions}>
      <section aria-label="Claude Code sessions">
        {done && (
          <p role="status" className={styles.imported}>
            Imported: run {link(done.imported)}, template <TabLink href={pipelineHref(done.template)} onOpen={() => onOpenPipeline(done.template)}>{done.template}</TabLink>, ready run {link(done.ready)}
          </p>
        )}
        {list.error && <p role="alert" className={styles.error}>{list.error}</p>}
        {data?.sessions.length === 0 && <p className={styles.hint}>{NO_SESSIONS}</p>}
        {data && data.sessions.length > 0 && (
          <ul className={styles.sessionList}>
            {data.sessions.map((s) => (
              <li key={s.id} className={styles.session}>
                <div className={styles.sessionText}>
                  <span className={styles.sessionAge} title={s.updated}>{ageWords(s.updated, now())}</span>
                  <span className={styles.sessionMessage} title={s.message}>{s.message}</span>
                </div>
                <div className={styles.sessionFacts}>
                  <span>{s.calls === 1 ? '1 agent call' : `${s.calls} agent calls`}</span>
                  {s.imported.map((id) => (
                    <span key={id}>· imported {link(id)}</span>
                  ))}
                </div>
                <form
                  className={styles.sessionImport}
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    importOne(s);
                  }}
                >
                  <input
                    type="text"
                    aria-label={`Name for session ${s.short}`}
                    placeholder="name (optional)"
                    value={names[s.id] ?? ''}
                    disabled={s.calls === 0}
                    onChange={(ev) => setNames((n) => ({ ...n, [s.id]: ev.target.value }))}
                  />
                  <button type="submit" disabled={s.calls === 0 || sending !== null} title={s.calls === 0 ? NO_CALLS : undefined}>
                    Import
                  </button>
                </form>
                {refused?.id === s.id && <p role="alert" className={styles.error}>{refused.text}</p>}
              </li>
            ))}
          </ul>
        )}
        {data && !all && data.total > data.sessions.length && (
          <button type="button" className={styles.quietLink} onClick={() => setAll(true)}>Show all ({data.total})</button>
        )}
      </section>
    </div>
  );
}
