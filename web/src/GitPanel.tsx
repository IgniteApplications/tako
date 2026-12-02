import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { GitFile, GitStatus } from './contract';
import { GitRefused, type GitApi } from './data';
import { DiffText } from './DiffText';
import { ageWords } from './labels';
import {
  EMPTY_COMMIT_BOX, allClick, allTick, askClaudeTask, canClick, canCommit, commitOffWhy, committed, diffsOf, divergedTask, draftArrived, draftCost, fetchedWords, gitCommand, stagedCount,
  skippedWords, stagesOnClick, stateWords, tickOf, type CommitBox,
} from './git';
import styles from './Git.module.css';
import { STOPPED, shownError } from './presence';
import { useAgain } from './useBack';

/** E46 again while the tab shows and the page is visible (api.md §29.10). */
export const GIT_REFRESH_MS = 5000;

type Busy = 'stage' | 'commit' | 'fetch' | 'pull' | 'push' | 'draft';
/** Where a refusal shows: under the header's buttons, the file list, or the commit box. */
type Where = 'head' | 'files' | 'commit';
/** `task`: what Ask Claude asks Just Claude, when git said something to look into (api.md §29.10); else null. */
interface Said { where: Where; message: string; output: string | null; task: string | null }

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
// "Tako is stopped" is the page's one line (api.md §37.5): never repeated here; E46's poll reads again by itself.
/** `command`: the git command the action ran; `diverged`: the branch and upstream, for a diverged pull's task. */
function said(where: Where, err: unknown, command: string | null = null, diverged: { branch: string; upstream: string } | null = null): Said {
  const refusal = err instanceof GitRefused ? err.refusal : null;
  const output = refusal?.output ?? null;
  const task = refusal?.diverged && diverged ? divergedTask(diverged.branch, diverged.upstream)
    : output !== null && command !== null ? askClaudeTask(command, output) : null;
  return { where, message: message(err), output, task };
}

/** The Changes tab of one project (api.md §29.10): its main folder's branch, changed files, commit box and last commits.
 *  Git is the truth: every view comes from E46 or a POST's answer, never kept. `fresh`: an answer of the background
 *  fetch; `fetchFailed`: its quiet line. `box` and `onBox`: the commit box kept by the page, per project, so it outlives
 *  this panel; without them the panel keeps its own. */
export function GitPanel({
  api, project, label, pollMs = GIT_REFRESH_MS, fresh = null, fetchFailed = null, onFetched, chatName, onOpenRun, runHref, onAskClaude, box: keptBox, onBox,
}: {
  api: GitApi; project: string; label: string; pollMs?: number;
  fresh?: { status: GitStatus; n: number } | null; fetchFailed?: string | null; onFetched?: () => void;
  chatName: (project: string, run: string) => string; onOpenRun: (project: string, run: string) => void; runHref: (project: string, run: string) => string;
  /** Ask Claude: starts Just Claude in the main folder with `task` (E11, `solo`) and opens it; refused, it throws. */
  onAskClaude?: (task: string) => Promise<void>;
  box?: CommitBox; onBox?: (change: (b: CommitBox) => CommitBox) => void;
}) {
  const [status, setStatus] = useState<GitStatus | null>(null);
  /** The "Claude is working" line: the reason Pull is off. */
  const workingId = useId();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy | null>(null);
  const busyRef = useRef(false);
  const [refusal, setRefusal] = useState<Said | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  /** After "All": how many files Claude is changing it left out. */
  const [skipped, setSkipped] = useState(0);
  /** Bumped after each write: the shown diff is read again. */
  const [written, setWritten] = useState(0);
  const [ownBox, setOwnBox] = useState<CommitBox>(EMPTY_COMMIT_BOX);
  const { text, pending, drafted } = keptBox ?? ownBox;
  /** Changes go through an updater: a draft or commit that ends after typing went on, or after this panel closed, sees
   *  the box as it is then. */
  const change = onBox ?? setOwnBox;
  const setText = (t: string) => change((b) => ({ ...b, text: t }));
  /** Answers in the order they were asked: a read answered late never replaces a newer answer. */
  const seq = useRef({ asked: 0, shown: 0 });
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const show = useCallback((n: number, s: GitStatus) => {
    if (!live.current || n < seq.current.shown) return;
    seq.current.shown = n;
    setStatus(s);
    setLoadError(null);
  }, []);

  const refresh = useCallback(() => {
    const n = ++seq.current.asked;
    api.status(project).then((s) => show(n, s), (err: unknown) => {
      if (live.current && n >= seq.current.shown) setLoadError(message(err));
    });
  }, [api, project, show]);

  // E46 on open, on window focus, and every few seconds while the page is visible.
  useEffect(() => {
    refresh();
    const tick = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, pollMs);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener('focus', refresh);
    };
  }, [refresh, pollMs]);

  // A background fetch's answer is the freshest status too; one that came before this panel opened is older than E46's.
  const freshSeen = useRef(fresh?.n ?? 0);
  useEffect(() => {
    if (!fresh || fresh.n <= freshSeen.current) return;
    freshSeen.current = fresh.n;
    show(++seq.current.asked, fresh.status);
  }, [fresh, show]);

  /** One panel action at a time; its answer is the new status, numbered when it comes (git as it is after the action:
   *  newer than any read asked while it ran). Refused, the status is read again; the refusal shows under `where`. */
  const act = async (what: Busy, where: Where, call: () => Promise<GitStatus>, command: string | null = null): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(what);
    setRefusal(null);
    setSkipped(0);
    try {
      const s = await call();
      show(++seq.current.asked, s);
      setWritten((w) => w + 1);
      return true;
    } catch (err) {
      const diverged = status?.branch && status.upstream ? { branch: status.branch, upstream: status.upstream } : null;
      if (live.current) {
        setRefusal(said(where, err, command, diverged));
        refresh();
      }
      return false;
    } finally {
      busyRef.current = false;
      if (live.current) setBusy(null);
    }
  };

  const draft = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy('draft');
    setRefusal(null);
    try {
      const d = await api.draft(project);
      change((b) => draftArrived(b, d));
    } catch (err) {
      if (live.current) setRefusal(said('commit', err));
    } finally {
      busyRef.current = false;
      if (live.current) setBusy(null);
    }
  };

  const commit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!status || !canCommit(status, text)) return;
    const sent = text;
    if (await act('commit', 'commit', () => api.commit(project, sent), gitCommand('commit'))) {
      // Typed on while it committed: the new words stay.
      change((b) => committed(b, sent));
    }
  };

  if (!status) {
    return (
      <section className={styles.panel} aria-label={`Changes · ${label}`}>
        {shownError(loadError) ? <p role="alert" className={styles.refused}>{loadError}</p> : <p className={styles.muted}>Reading git…</p>}
      </section>
    );
  }

  const file = selected === null ? null : status.files.find((f) => f.path === selected) ?? null;
  const staged = stagedCount(status);
  const runProject = status.runProject ?? project;
  const refusalAt = (where: Where) => (refusal?.where === where && shownError(refusal.message) ? <Refusal key={refusal.task ?? refusal.message} said={refusal} onAskClaude={onAskClaude} /> : null);

  return (
    <section className={styles.panel} aria-label={`Changes · ${label}`}>
      <header className={styles.head}>
        <span className={styles.branch}>{status.detached ? `detached at ${status.head ?? ''}` : status.branch}</span>
        {status.upstream === null || status.ahead === null || status.behind === null ? (
          <span className={styles.muted}>No upstream</span>
        ) : (
          <span title={`against ${status.upstream}`}>
            <span aria-hidden="true">↑{status.ahead} ↓{status.behind}</span>
            <span className={styles.sr}>{status.ahead} ahead, {status.behind} behind {status.upstream}</span>
          </span>
        )}
        <span className={styles.muted} title={status.fetchedAt ?? undefined}>{fetchedWords(status.fetchedAt, Date.now())}</span>
        <span className={styles.headActions}>
          <button type="button" className={styles.button} disabled={busy !== null} onClick={async () => {
            if (await act('fetch', 'head', () => api.fetch(project), gitCommand('fetch'))) onFetched?.();
          }}>
            {busy === 'fetch' ? 'Fetching…' : 'Fetch'}
          </button>
          {/* Pull waits for a turn in the main folder (api.md §29.3); the "Claude is working" line says why. */}
          <button
            type="button" className={styles.button} disabled={busy !== null || status.run !== null}
            aria-describedby={status.run !== null ? workingId : undefined}
            onClick={() => act('pull', 'head', () => api.pull(project), gitCommand('pull'))}
          >
            {busy === 'pull' ? 'Pulling…' : 'Pull'}
          </button>
          <button type="button" className={styles.button} disabled={busy !== null} onClick={() => act('push', 'head', () => api.push(project), gitCommand('push'))}>
            {busy === 'push' ? 'Pushing…' : 'Push'}
          </button>
        </span>
      </header>
      {shownError(fetchFailed) && <p className={styles.quiet}>{fetchFailed}</p>}
      {shownError(loadError) && <p role="alert" className={styles.refused}>{loadError}</p>}
      {refusalAt('head')}
      {status.run !== null && (
        <p id={workingId} className={styles.working}>
          <span aria-hidden="true" className={styles.workingSign}>◐</span>{' '}
          Claude is working in this folder (chat{' '}
          <a
            href={runHref(runProject, status.run)}
            onClick={(ev) => {
              ev.preventDefault();
              if (status.run !== null) onOpenRun(runProject, status.run);
            }}
          >
            {chatName(runProject, status.run)}
          </a>
          ). Files it is changing wait for its turn to end. Pull waits too.
        </p>
      )}

      <div className={styles.body}>
        <div className={styles.left}>
          {status.files.length === 0 ? (
            <p className={styles.muted}>No changes.</p>
          ) : (
            <>
            <AllBox
              files={status.files}
              off={busy !== null}
              onClick={async (all) => {
                if (await act('stage', 'files', () => api.stage(project, all.paths, all.staged), gitCommand(all.staged ? 'stage' : 'unstage'))) setSkipped(all.skipped);
              }}
            />
            <ul className={styles.files} aria-label="Changed files">
              {status.files.map((f) => (
                <FileRow
                  key={f.path}
                  file={f}
                  chosen={f.path === selected}
                  off={busy !== null}
                  onTick={() => act('stage', 'files', () => api.stage(project, [f.path], stagesOnClick(f)), gitCommand(stagesOnClick(f) ? 'stage' : 'unstage'))}
                  onOpen={() => setSelected(f.path)}
                />
              ))}
            </ul>
            </>
          )}
          {skipped > 0 && <p className={styles.muted}>{skippedWords(skipped)}</p>}
          {status.truncated && <p className={styles.muted}>Showing the first 2000 changed files.</p>}
          {refusalAt('files')}

          <form className={styles.commit} onSubmit={commit}>
            <textarea
              aria-label="Commit message"
              placeholder="Commit message"
              rows={4}
              value={text}
              onChange={(ev) => setText(ev.target.value)}
            />
            {pending !== null && (
              <p className={styles.replace}>
                Replace your message?{' '}
                <button type="button" className={styles.button} onClick={() => change((b) => ({ ...b, text: b.pending ?? b.text, pending: null }))}>
                  Replace
                </button>{' '}
                <button type="button" className={styles.button} onClick={() => change((b) => ({ ...b, pending: null }))}>Keep mine</button>
              </p>
            )}
            <div className={styles.commitBar}>
              <button type="button" className={styles.button} disabled={busy !== null || staged === 0} onClick={draft}>
                {busy === 'draft' ? 'Drafting…' : 'Draft with Claude'}
              </button>
              <span className={styles.muted}>
                {drafted ? `drafted for ${draftCost(drafted.cost)}${drafted.cut ? ' · diff cut to 40 KB' : ''}` : 'Haiku, about $0.01'}
              </span>
              <button type="submit" className={`${styles.button} ${styles.primary}`} disabled={busy !== null || !canCommit(status, text)}>
                {busy === 'commit' ? 'Committing…' : 'Commit'}
              </button>
            </div>
            {busy === null && commitOffWhy(status, text) !== null && <p className={styles.why}>{commitOffWhy(status, text)}</p>}
            {refusalAt('commit')}
          </form>

          {status.log.length > 0 && (
            <section aria-label="Last commits">
              <h3 className={styles.title}>Last commits</h3>
              <ol className={styles.log}>
                {status.log.map((c) => (
                  <li key={c.commit}>
                    <code className={styles.short}>{c.short}</code>
                    <span className={styles.subject}>{c.subject}</span>
                    <span className={styles.muted} title={c.time}>{c.author} · {ageWords(c.time, Date.now())}</span>
                    {c.pushed === false && <span className={styles.unpushed} role="img" aria-label="not pushed" title="not pushed">↑</span>}
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>

        {file && <FileDiff key={file.path} api={api} project={project} file={file} written={written} />}
      </div>
    </section>
  );
}

/** "All" over the list: one E48 call for every listed file (`allClick`); a dash when some are staged. */
function AllBox({ files, off, onClick }: {
  files: readonly GitFile[]; off: boolean; onClick: (all: NonNullable<ReturnType<typeof allClick>>) => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  const tick = allTick(files);
  // Every render: a click on the box clears `indeterminate` by itself, even when the answer leaves it partly staged.
  // A layout effect: set with `checked` in the same commit, so the box is never ticked and dashed at once.
  useLayoutEffect(() => {
    if (box.current) box.current.indeterminate = tick === 'partly';
  });
  const all = allClick(files);
  return (
    <label className={styles.all}>
      <input ref={box} type="checkbox" aria-label="Stage all files" checked={tick === 'on'} disabled={off || all === null} onChange={() => all && onClick(all)} />
      All
    </label>
  );
}

/** One changed file: its checkbox (git's real index), its path (opens its diff), its state in words. */
function FileRow({ file: f, chosen, off, onTick, onOpen }: {
  file: GitFile; chosen: boolean; off: boolean; onTick: () => void; onOpen: () => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  const tick = tickOf(f);
  // Every render: a click on the box clears `indeterminate` by itself, even when the answer leaves it partly staged.
  // A layout effect: set with `checked` in the same commit, so the box is never ticked and dashed at once.
  useLayoutEffect(() => {
    if (box.current) box.current.indeterminate = tick === 'partly';
  });
  const can = canClick(f);
  return (
    <li className={`${styles.file} ${chosen ? styles.fileChosen : ''}`}>
      <input
        ref={box}
        type="checkbox"
        aria-label={`Stage ${f.path}`}
        checked={tick === 'on'}
        disabled={off || !can}
        title={can ? undefined : 'Claude is changing this. Tick it when its turn ends.'}
        onChange={onTick}
      />
      <button type="button" className={styles.path} aria-current={chosen ? 'true' : undefined} onClick={onOpen}>{f.path}</button>
      <span className={styles.muted}>
        {stateWords(f)}{tick === 'partly' && ' · partly staged'}
      </span>
      {f.changing && <span className={styles.changing}><span aria-hidden="true">◐</span> Claude is changing this</span>}
    </li>
  );
}

/** E47's diff of the chosen file: "Staged" and "Not staged" when it is partly staged. Read again after each write. */
function FileDiff({ api, project, file, written }: { api: GitApi; project: string; file: GitFile; written: number }) {
  const parts = diffsOf(file);
  const shape = parts.map((p) => p.label).join('+');
  const [texts, setTexts] = useState<{ label: string; text: string | null; error: string | null }[] | null>(null);
  const textsBack = useAgain(texts?.some((t) => t.error === STOPPED) ?? false);
  useEffect(() => {
    let on = true;
    Promise.all(diffsOf(file).map(({ staged, label }) => api.diff(project, file.path, staged).then(
      (text) => ({ label, text, error: null }),
      (err: unknown) => ({ label, text: null, error: message(err) }),
    ))).then((t) => on && setTexts(t));
    return () => {
      on = false;
    };
    // The file's state, not the object: a poll answers a new object for the same file.
  }, [api, project, file.path, shape, file.index, file.tree, written, textsBack]);
  return (
    <section className={styles.right} aria-label={`Diff of ${file.path}`}>
      {texts === null ? <p className={styles.muted}>Reading the diff…</p> : texts.map((t) => (
        <div key={t.label}>
          {texts.length > 1 && <h3 className={styles.title}>{t.label}</h3>}
          {t.error !== null ? (shownError(t.error) && <p role="alert" className={styles.refused}>{t.error}</p>) : <DiffText text={t.text ?? ''} />}
        </div>
      ))}
    </section>
  );
}

/** Git said no: the server's words, and git's own in a monospace box under them, never a toast (api.md §29.10). Ask
 *  Claude under them starts Just Claude in the main folder to find out why; its refusal shows under it. */
function Refusal({ said: s, onAskClaude }: { said: Said; onAskClaude?: (task: string) => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const task = s.task;
  return (
    <div className={styles.refusal}>
      <div role="alert" className={styles.refusal}>
        <p className={styles.refused}>{s.message}</p>
        {s.output !== null && <pre className={styles.output}>{s.output}</pre>}
      </div>
      {task !== null && onAskClaude && (
        <p className={styles.ask}>
          <button type="button" className={styles.button} disabled={asking} onClick={() => {
            setAsking(true);
            setAskError(null);
            onAskClaude(task).catch((err: unknown) => setAskError(message(err))).finally(() => setAsking(false));
          }}>
            Ask Claude
          </button>
          {shownError(askError) && <span className={styles.refused}> {askError}</span>}
        </p>
      )}
    </div>
  );
}
