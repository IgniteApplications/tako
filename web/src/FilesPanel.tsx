import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { EditorView } from '@codemirror/view';
import type { Compartment } from '@codemirror/state';
import type { ChangedBy, ChangedFile, FileChange, FileContent, FileFolder, FileNow, FileSearch, TakoEvent } from './contract';
import { FilesGoneError, type FilesApi, type FilesRoot, type GitApi, type Source } from './data';
import {
  WORKING_TIP, byHasDiff, byWords, changeMark, diffTarget, editorHref, entryOf, fileMoved, gitChanged, languageOf, matchColumn,
  matchGroups, matchSnippet, opens, parentOf, reads, refreshesFiles, runHandles, searchable, setupLinks, shortTarget, treeKey,
  visibleRows, type DiffTarget, type Folders,
} from './files';
import styles from './Files.module.css';

/** E90 and E94 (or E46) again while the tab shows and the page is visible (api.md §49.7), as the Changes tab (§29.10). */
export const FILES_REFRESH_MS = 5000;
/** A search is sent 300 ms after typing stops, or on Enter (api.md §49.5). */
export const SEARCH_WAIT_MS = 300;

type Editor = typeof import('./fileEditor');
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The open file: its E91 answer once read, and the line to show (a search match: its columns too). */
interface Open {
  path: string; content: FileContent | null; error: string | null;
  at: { line: number; from: number; to: number } | null;
}

/** What a Files tab keeps while another tab shows, for this session only (as a run tab's view, api.md §18.6): the
 *  project picked, Changed only, the open folders, the open file with its line and the position scrolled to (`top`, a
 *  document position), and the search. */
export interface FilesView {
  other: string | null; changedOnly: boolean; open: readonly string[];
  file: { path: string; at: Open['at']; top: number | null } | null;
  q: string; caseSensitive: boolean;
}

/** The Files tab (api.md §49.8): a run's worktree or main folder (`run`), or the project's main folder (`run` null).
 *  Read only: the tree on the left (lazy folders, changed files marked), search on top, the file on the right in a
 *  read-only CodeMirror, with who changed it and "Open in editor". A run with no tree shows E94's list only. Fresh by
 *  polling (api.md §49.7), never by watching. `source`: the run's events, so a finished block reads it again.
 *  `working`: Claude works in this run now. `onOpenDiff`: a "changed by" line opens that diff in the run. */
export function FilesPanel({
  api, project, run, label, source = null, git = null, working = false, pollMs = FILES_REFRESH_MS, searchMs = SEARCH_WAIT_MS,
  onOpenDiff, onOpenMain, mainHref, view = null, onView,
}: {
  api: FilesApi; project: string; run: string | null; label: string;
  source?: Source | null; git?: GitApi | null; working?: boolean; pollMs?: number; searchMs?: number;
  onOpenDiff?: (target: DiffTarget) => void;
  /** The tab's view as it was left (null: first opened); `onView` gets it when the tab hides. */
  view?: FilesView | null; onView?: (view: FilesView) => void;
  /** The project's own Files tab (a merged run's "see the files in the main folder"). */
  onOpenMain?: () => void; mainHref?: string;
}) {
  /** Another project of a multi-repo run, by its handle (api.md §49.1); null: home. */
  const [other, setOther] = useState<string | null>(view?.other ?? null);
  const [handles, setHandles] = useState<string[]>([]);
  const root: FilesRoot = { project, run, other };
  const rootKey = `${project}\u0000${run ?? ''}\u0000${other ?? ''}`;

  const [folders, setFolders] = useState<Folders>(new Map());
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(view?.open ?? []));
  const openRef = useRef(open);
  openRef.current = open;
  const [gone, setGone] = useState<FilesGoneError | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** E94's list (a run), or E46's as `now` only (a pipeline); null before the first answer. */
  const [changed, setChanged] = useState<ChangedFile[] | null>(null);
  const [changesGone, setChangesGone] = useState(false);
  /** E46 names a chat that works in the main folder (a pipeline's tab). */
  const [gitWorking, setGitWorking] = useState(false);
  const [changedOnly, setChangedOnly] = useState(view?.changedOnly ?? false);
  /** A run's Files opened for the first time starts with Changed only on when the run has changes (E94's first answer). */
  const changedFirst = useRef(view === null && run !== null);
  const [file, setFile] = useState<Open | null>(null);
  const fileRef = useRef(file);
  fileRef.current = file;
  /** The open file's first line shown, as a document position, while it scrolls; restored once (`restoreTop`). */
  const topRef = useRef<number | null>(null);
  const restoreTop = useRef<number | null>(view?.file?.top ?? null);
  /** The `worktree-created` events read so far: the folders Tako linked in (runner.md §12). */
  const [made, setMade] = useState<readonly TakoEvent[]>([]);
  const [focusPath, setFocusPath] = useState<string | null>(null);

  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  /** Each read numbered: an answer for another tree, or older than one shown, is dropped. */
  const asked = useRef(0);
  /** The read still out, by its number: a tick or an event while it runs asks for one more after it (`again`), never
   *  a second read alongside, so a slow server never gets a pile of them. */
  const out = useRef<number | null>(null);
  const again = useRef(false);
  const refreshRef = useRef<() => void>(() => {});

  const readFile = useCallback((path: string, at: Open['at'], keep = false) => {
    if (!keep) setFile({ path, content: null, error: null, at });
    api.file(root, path).then(
      (content) => {
        if (live.current && fileRef.current?.path === path) setFile((f) => (f?.path === path ? { ...f, content, error: null } : f));
      },
      (err: unknown) => {
        if (live.current && fileRef.current?.path === path) setFile((f) => (f?.path === path ? { ...f, content: null, error: message(err) } : f));
      },
    );
  }, [api, rootKey]);

  const refresh = useCallback(() => {
    if (out.current !== null && out.current === asked.current) {
      again.current = true;
      return;
    }
    const n = ++asked.current;
    out.current = n;
    again.current = false;
    const dirs = ['', ...openRef.current];
    const lists = Promise.all(dirs.map((d) => api.list(root, d).then((f): [string, FileFolder | unknown] => [d, f], (err: unknown): [string, unknown] => [d, err])))
      .then((answers) => {
        if (!live.current || n !== asked.current) return;
        const goneNow = answers.map(([, a]) => a).find((a): a is FilesGoneError => a instanceof FilesGoneError);
        if (goneNow) {
          setGone(goneNow);
          return;
        }
        setGone(null);
        const top = answers[0][1];
        if (!isFolder(top)) {
          setLoadError(message(top));
          return;
        }
        setLoadError(null);
        const next = new Map<string, FileFolder>();
        for (const [d, a] of answers) if (isFolder(a)) next.set(d, a);
        // A folder opened while this read was out keeps what its own read gave.
        setFolders((m) => new Map([...[...m].filter(([d]) => !dirs.includes(d)), ...next]));
        // A folder that is gone closes.
        const missing = dirs.filter((d) => !next.has(d));
        if (missing.length > 0) setOpen((o) => new Set([...o].filter((d) => !missing.includes(d))));
        // The open file is read again only when its size or modified time changed (api.md §49.7).
        const f = fileRef.current;
        if (f?.content && f.content.kind === 'file' && fileMoved(f.content, entryOf(next, f.path))) readFile(f.path, f.at, true);
      });
    const changes = run !== null
      ? api.changes(root).then((c) => {
        if (!live.current || n !== asked.current) return;
        setChanged(c.files);
        if (changedFirst.current) {
          changedFirst.current = false;
          if (c.files.length > 0) setChangedOnly(true);
        }
        setChangesGone(c.gone !== null && c.gone !== 'missing');
      }, () => {})
      : git?.status(project).then((s) => {
        if (!live.current || n !== asked.current) return;
        setChanged(gitChanged(s.files));
        setGitWorking(s.run !== null);
      }, () => {});
    void Promise.allSettled([lists, changes]).then(() => {
      if (out.current !== n) return;
      out.current = null;
      if (again.current && live.current) refreshRef.current();
    });
  }, [api, git, rootKey, readFile]);

  // Another tree (a project picked): everything read anew; a read still out for the old one no longer holds it up. Not
  // on the first showing: a view kept from before stays.
  const shownRoot = useRef(rootKey);
  useLayoutEffect(() => {
    if (shownRoot.current === rootKey) return;
    shownRoot.current = rootKey;
    asked.current += 1;
    setFolders(new Map());
    setOpen(new Set());
    setGone(null);
    setLoadError(null);
    setChanged(null);
    setChangesGone(false);
    setFile(null);
    setFocusPath(null);
  }, [rootKey]);

  // On open, on window focus, and every few seconds while the page is visible (api.md §49.7).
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

  // A run's events (E2): a finished block, a chat's turn ending, and any worktree step read the tree again (api.md
  // §49.7). Followed from the last event, so the past does not count; run-started names the other projects.
  refreshRef.current = refresh;
  useEffect(() => {
    if (source === null || run === null) return;
    let stop = () => {};
    let on = true;
    source.loadRun(run).then((d) => {
      if (!on) return;
      setHandles(runHandles(d.events));
      setMade(d.events.filter((e) => e.type === 'worktree-created'));
      stop = source.follow(run, d.events.at(-1)?.seq ?? 0, (e) => {
        if (e.type === 'worktree-created') setMade((m) => [...m, e]);
        if (refreshesFiles(e)) refreshRef.current();
      }, () => {});
    }, () => {});
    return () => {
      on = false;
      stop();
    };
  }, [source, run]);

  const toggle = useCallback((path: string) => {
    if (openRef.current.has(path)) {
      setOpen((o) => new Set([...o].filter((d) => d !== path && !d.startsWith(`${path}/`))));
      return;
    }
    setOpen((o) => new Set([...o, path]));
    api.list(root, path).then((f) => {
      if (live.current) setFolders((m) => new Map(m).set(path, f));
    }, (err: unknown) => {
      if (!live.current) return;
      if (err instanceof FilesGoneError) setGone(err);
      else setLoadError(message(err));
    });
  }, [api, rootKey]);

  const openFile = useCallback((path: string, at: Open['at'] = null) => {
    setFocusPath((p) => p ?? path);
    topRef.current = null;
    restoreTop.current = null;
    readFile(path, at);
  }, [readFile]);

  // The file left open when the tab hid opens again, at its line and position.
  useEffect(() => {
    const f = view?.file;
    if (f) {
      setFocusPath(f.path);
      readFile(f.path, f.at);
    }
  }, []);

  // ---- Search (api.md §49.5) ----
  const searchBox = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState(view?.q ?? '');
  const [caseSensitive, setCaseSensitive] = useState(view?.caseSensitive ?? false);
  const [found, setFound] = useState<FileSearch | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searched = useRef(0);
  const search = useCallback((text: string, exact: boolean) => {
    const n = ++searched.current;
    if (!searchable(text)) {
      setFound(null);
      setSearchError(null);
      return;
    }
    api.search(root, text, exact).then((s) => {
      if (!live.current || n !== searched.current) return;
      setFound(s);
      setSearchError(null);
    }, (err: unknown) => {
      if (!live.current || n !== searched.current) return;
      setFound(null);
      setSearchError(message(err));
    });
  }, [api, rootKey]);
  // 300 ms after typing stops; Enter sends at once (and this wait then finds the same text already asked).
  const sent = useRef<string | null>(null);
  useEffect(() => {
    const key = `${caseSensitive ? 1 : 0}${q}`;
    if (sent.current === key) return;
    const t = window.setTimeout(() => {
      sent.current = key;
      search(q, caseSensitive);
    }, searchMs);
    return () => window.clearTimeout(t);
  }, [q, caseSensitive, search, searchMs]);
  useEffect(() => {
    sent.current = null;
    setFound(null);
  }, [rootKey]);
  // Cmd+Shift+F (Ctrl on other systems): the search field (api.md §49.8).
  useEffect(() => {
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.shiftKey && ev.key.toLowerCase() === 'f') {
        ev.preventDefault();
        searchBox.current?.focus();
        searchBox.current?.select();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const searching = q !== '' && (found !== null || searchError !== null);

  // The view as it is, handed over when the tab hides (unmounts).
  const kept = useRef<() => FilesView>(() => view ?? { other, changedOnly, open: [], file: null, q, caseSensitive });
  kept.current = () => {
    const f = fileRef.current;
    return {
      other, changedOnly, open: [...openRef.current], q, caseSensitive,
      file: f === null ? null : { path: f.path, at: f.at, top: topRef.current ?? restoreTop.current },
    };
  };
  const onViewRef = useRef(onView);
  onViewRef.current = onView;
  useEffect(() => () => onViewRef.current?.(kept.current()), []);
  const linked = useMemo(() => setupLinks(made, other), [made, other]);
  const openDiff = onOpenDiff ? (path: string) => (by: ChangedBy) => {
    const t = diffTarget(by, other, path, Date.now());
    if (t !== null) onOpenDiff(t);
  } : undefined;

  const treeRoot = folders.get('')?.root ?? null;
  const isWorking = working || gitWorking || (changed?.some((c) => c.by.some((b) => b.kind === 'working')) ?? false);
  const byOf = (path: string) => changed?.find((c) => c.path === path)?.by ?? [];
  const nowOf = (path: string) => changed?.find((c) => c.path === path)?.now ?? null;

  // A project picker for a multi-repo run (api.md §49.8).
  const picker = handles.length > 0 && (
    <label className={styles.picker}>
      Project{' '}
      <select aria-label="Project" value={other ?? ''} onChange={(ev) => setOther(ev.target.value === '' ? null : ev.target.value)}>
        <option value="">{project}</option>
        {handles.map((h) => <option key={h} value={h}>{h}</option>)}
      </select>
    </label>
  );

  // ---- A run with no tree: 49.1's text and E94's list only ----
  if (gone !== null || (changesGone && run !== null)) {
    return (
      <section className={styles.panel} aria-label={`Files · ${label}`}>
        <header className={styles.head}>
          <h2 className={styles.title}>Files · {label}</h2>
          {picker}
        </header>
        <div className={styles.goneBody}>
          {gone !== null && <p className={styles.gone}>{gone.message}</p>}
          {gone?.gone === 'merged' && (
            <p>
              Merged into main ·{' '}
              <a href={mainHref} onClick={(ev) => {
                if (!onOpenMain) return;
                ev.preventDefault();
                onOpenMain();
              }}>see the files in the main folder</a>
            </p>
          )}
          {changed !== null && changed.length > 0 && (
            <ChangedList files={changed} onOpenDiff={openDiff} />
          )}
        </div>
      </section>
    );
  }

  const rows = visibleRows(folders, open);
  const onTreeKey = (ev: KeyboardEvent) => {
    const move = treeKey(rows, open, focusPath, ev.key);
    if (move === null) return;
    ev.preventDefault();
    if ('focus' in move) setFocusPath(move.focus);
    else if ('toggle' in move) toggle(move.toggle);
    else openFile(move.open);
  };
  const top = folders.get('');

  return (
    <section className={styles.panel} aria-label={`Files · ${label}`}>
      <header className={styles.head}>
        <h2 className={styles.title}>Files · {label}</h2>
        {picker}
        <form
          role="search"
          className={styles.search}
          onSubmit={(ev) => {
            ev.preventDefault();
            sent.current = `${caseSensitive ? 1 : 0}${q}`;
            search(q, caseSensitive);
          }}
        >
          <input
            ref={searchBox}
            type="search"
            aria-label="Search files"
            placeholder="Search files (⌘⇧F)"
            value={q}
            maxLength={200}
            onChange={(ev) => setQ(ev.target.value)}
          />
          <label className={styles.case}>
            <input type="checkbox" checked={caseSensitive} onChange={(ev) => setCaseSensitive(ev.target.checked)} /> Match case
          </label>
        </form>
        <label className={styles.switch}>
          <input type="checkbox" role="switch" checked={changedOnly} onChange={(ev) => setChangedOnly(ev.target.checked)} />
          {' '}Changed only{top ? ` · ${top.changedTotal}` : ''}
        </label>
      </header>
      {loadError && <p role="alert" className={styles.error}>{loadError}</p>}
      <div className={styles.body}>
        <div className={styles.side}>
          {searching ? (
            <Results
              found={found} error={searchError}
              onOpen={(path, line, text, s) => {
                const col = matchColumn(text, s.q, s.caseSensitive);
                openFile(path, { line, from: Math.max(col, 0), to: col < 0 ? 0 : col + s.q.length });
              }}
            />
          ) : changedOnly ? (
            changed === null ? null : (
              <ChangedList files={changed} current={file?.path ?? null} onOpen={(path) => openFile(path)} onOpenDiff={openDiff} />
            )
          ) : (
            <>
              <div role="tree" aria-label="Files" className={styles.tree} onKeyDown={onTreeKey}>
                {rows.map((r, i) => (
                  <TreeItem
                    key={r.path}
                    row={r}
                    linked={linked.has(r.path)}
                    target={r.entry.kind === 'link' ? shortTarget(r.entry.target, treeRoot, parentOf(r.path)) : null}
                    open={open.has(r.path)}
                    selected={file?.path === r.path}
                    focusable={focusPath === null ? i === 0 : focusPath === r.path}
                    focused={focusPath === r.path}
                    onFocus={() => setFocusPath(r.path)}
                    onClick={() => {
                      setFocusPath(r.path);
                      if (opens(r.entry)) toggle(r.path);
                      else if (reads(r.entry)) openFile(r.path);
                    }}
                  />
                ))}
              </div>
              {[...folders.values()].some((f) => f.truncated) && <p className={styles.muted}>First 5,000 entries of a folder only.</p>}
            </>
          )}
        </div>
        {file && (
          <FileView
            key={file.path}
            file={file}
            root={treeRoot}
            now={nowOf(file.path)}
            by={run === null ? [] : byOf(file.path)}
            working={isWorking}
            imageUrl={api.imageUrl(root, file.path)}
            onOpenDiff={openDiff?.(file.path)}
            top={restoreTop.current}
            onTop={(top) => {
              topRef.current = top;
            }}
          />
        )}
      </div>
    </section>
  );
}

const isFolder = (v: unknown): v is FileFolder => typeof v === 'object' && v !== null && 'entries' in v && 'root' in v;

/** A changed file's mark: bold name and one letter, the word as tooltip and for screen readers. */
function Mark({ change }: { change: FileChange | FileNow }) {
  const m = changeMark(change);
  return <span className={styles.mark} title={m.word} aria-label={m.word} role="img">{m.letter}</span>;
}

/** One row of the tree. A link Tako made itself (`linked`, a worktree's linked folder) says "(linked)" and no target; any
 *  other link "→ target", shortened (`target`). */
function TreeItem({ row, linked, target, open, selected, focusable, focused, onFocus, onClick }: {
  row: ReturnType<typeof visibleRows>[number]; linked: boolean; target: string | null; open: boolean; selected: boolean;
  focusable: boolean; focused: boolean; onFocus: () => void; onClick: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused && ref.current && ref.current !== document.activeElement && ref.current.closest('[role="tree"]')?.contains(document.activeElement)) {
      ref.current.focus();
    }
  }, [focused]);
  const { entry, depth } = row;
  const indent = { paddingLeft: `${8 + depth * 14}px` };
  const common = {
    ref, role: 'treeitem', 'aria-level': depth + 1, 'aria-selected': selected, tabIndex: focusable ? 0 : -1, onFocus, onClick,
    'data-path': row.path, style: indent,
  } as const;
  if (entry.kind === 'folder') {
    return (
      <div
        {...common}
        aria-expanded={entry.ignored ? undefined : open}
        aria-disabled={entry.ignored || undefined}
        className={`${styles.row} ${entry.ignored ? styles.ignored : ''}`}
        title={entry.ignored ? 'Ignored by git' : undefined}
      >
        <span aria-hidden="true" className={styles.twisty}>{entry.ignored ? ' ' : open ? '▾' : '▸'}</span>
        <span className={styles.name}>
          {entry.name}
          {entry.changed > 0 && <span className={styles.count}> · {entry.changed}</span>}
        </span>
      </div>
    );
  }
  if (entry.kind === 'link') {
    return (
      <div {...common} className={styles.row} title={linked ? undefined : entry.target}>
        <span aria-hidden="true" className={styles.twisty}> </span>
        <span className={styles.name}>{linked ? `${entry.name} (linked)` : `${entry.name} → ${target ?? entry.target}`}</span>
      </div>
    );
  }
  if (entry.ignored) {
    return (
      <div {...common} aria-disabled="true" className={`${styles.row} ${styles.ignored}`} title="Ignored by git">
        <span aria-hidden="true" className={styles.twisty}> </span>
        <span className={styles.name}>{entry.name}</span>
      </div>
    );
  }
  return (
    <div {...common} className={`${styles.row} ${entry.change ? styles.changed : ''} ${selected ? styles.current : ''}`}>
      <span aria-hidden="true" className={styles.twisty}> </span>
      <span className={styles.name}>{entry.name}</span>
      {entry.change && <Mark change={entry.change} />}
    </div>
  );
}

/** "Changed only" (E94, or E46 for a pipeline) and a gone run's list: flat, deleted files struck through, each file's
 *  "changed by" lines under it (none for a pipeline), each with a diff opening it. */
function ChangedList({ files, current = null, onOpen, onOpenDiff }: {
  files: readonly ChangedFile[]; current?: string | null;
  onOpen?: (path: string) => void; onOpenDiff?: (path: string) => (by: ChangedBy) => void;
}) {
  return (
    <ul className={styles.changedList} aria-label="Changed files">
      {files.map((f) => {
        const name = <span className={f.now === 'deleted' ? styles.deleted : styles.name}>{f.path}</span>;
        return (
          <li key={f.path} className={f.path === current ? styles.current : undefined}>
            {onOpen ? (
              <button type="button" className={styles.link} onClick={() => onOpen(f.path)}>{name}</button>
            ) : name}
            {f.now !== null && <Mark change={f.now} />}
            <ByLines by={f.by} onOpenDiff={onOpenDiff?.(f.path)} />
          </li>
        );
      })}
    </ul>
  );
}

/** Who changed a file, in words (api.md §49.6), each a link to that diff; a line with no diff behind it (`after`,
 *  `unknown`, `working`, `uncommitted`) is plain text. */
function ByLines({ by, onOpenDiff }: { by: readonly ChangedBy[]; onOpenDiff?: (by: ChangedBy) => void }) {
  if (by.length === 0) return null;
  return (
    <ul className={styles.by} aria-label="Changed by">
      {by.map((b, i) => (
        <li key={i}>
          {onOpenDiff && byHasDiff(b) ? <button type="button" className={styles.link} onClick={() => onOpenDiff(b)}>{byWords(b)}</button> : byWords(b)}
        </li>
      ))}
    </ul>
  );
}

function Results({ found, error, onOpen }: {
  found: FileSearch | null; error: string | null; onOpen: (path: string, line: number, text: string, found: FileSearch) => void;
}) {
  if (error !== null) return <p role="alert" className={styles.error}>{error}</p>;
  if (found === null) return null;
  return (
    <div className={styles.results} aria-label="Search results" role="region">
      {found.matches.length === 0 && <p className={styles.muted}>No matches.</p>}
      {matchGroups(found.matches).map((g) => (
        <section key={g.path} aria-label={g.path}>
          <h3 className={styles.resultFile}>{g.path}</h3>
          <ul>
            {g.matches.map((m) => (
              <li key={m.line}>
                <button type="button" className={styles.match} onClick={() => onOpen(m.path, m.line, m.text, found)}>
                  <span className={styles.lineNo}>line {m.line}</span> <Snippet text={m.text} q={found.q} caseSensitive={found.caseSensitive} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {found.truncated === 'limit' && <p className={styles.muted}>First 500 matches only.</p>}
      {found.truncated === 'time' && <p className={styles.muted}>Stopped after 10 s: the matches so far.</p>}
    </div>
  );
}

/** A result's line from a few characters before the match, the match in bold: a narrow column never hides it. */
function Snippet({ text, q, caseSensitive }: { text: string; q: string; caseSensitive: boolean }) {
  const s = matchSnippet(text, q, caseSensitive);
  return <code>{s.cut && '…'}{s.pre}{s.hit !== '' && <strong>{s.hit}</strong>}{s.post}</code>;
}

/** The right side: the path, who changed it, "Open in editor", then the file. */
function FileView({ file, root, now, by, working, imageUrl, onOpenDiff, top, onTop }: {
  file: Open; root: string | null; now: FileNow | null; by: readonly ChangedBy[]; working: boolean; imageUrl: string;
  onOpenDiff?: (by: ChangedBy) => void; top: number | null; onTop: (top: number) => void;
}) {
  const c = file.content;
  const change = c?.change ?? now;
  const line = file.at?.line ?? null;
  return (
    <div className={styles.file} aria-label={`File ${file.path}`} role="region">
      <div className={styles.fileHead}>
        <span className={`${styles.path} ${change ? styles.changed : ''} ${now === 'deleted' ? styles.deleted : ''}`}>{file.path}</span>
        {change && <Mark change={change} />}
        {root !== null && now !== 'deleted' && (
          <a className={styles.editor} href={editorHref(root, file.path, line)} title={working ? WORKING_TIP : undefined}>
            Open in editor
          </a>
        )}
        <ByLines by={by} onOpenDiff={onOpenDiff} />
      </div>
      {file.error !== null && now !== 'deleted' && <p role="alert" className={styles.error}>{file.error}</p>}
      {c === null ? null : c.kind === 'link' ? (
        <p className={styles.oneLine}>A link to {c.target}; Tako does not follow it.</p>
      ) : c.image !== null ? (
        <div className={styles.image}><img src={imageUrl} alt={file.path} /></div>
      ) : c.tooLarge ? (
        <p className={styles.oneLine}>Over 1 MiB: too large to show here.</p>
      ) : c.binary || c.text === null ? (
        <p className={styles.oneLine}>A binary file: Tako shows only text and images.</p>
      ) : (
        <>
          {c.lossy && <p className={styles.muted}>Not valid UTF-8: each bad byte shows as �.</p>}
          <TextView path={file.path} text={c.text} at={file.at} top={top} onTop={onTop} />
        </>
      )}
    </div>
  );
}

/** The builder's CodeMirror, read only (api.md §49.8), loaded on first use; the language pack too. `top`: the position
 *  scrolled to when the tab hid, shown again once; `onTop` hears where it is scrolled to. */
function TextView({ path, text, at, top, onTop }: {
  path: string; text: string; at: Open['at']; top: number | null; onTop: (top: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<{ m: Editor; view: EditorView; language: Compartment } | null>(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const first = useRef(text);
  const restore = useRef(top);
  const onTopRef = useRef(onTop);
  onTopRef.current = onTop;
  useEffect(() => {
    let on = true;
    import('./fileEditor').then((m) => {
      if (!on || !host.current) return;
      const { view, language } = m.createFileView(host.current, first.current, `Text of ${path}`);
      editor.current = { m, view, language };
      view.scrollDOM.addEventListener('scroll', () => onTopRef.current(m.topOf(view)));
      setReady(true);
      const lang = languageOf(path);
      if (lang !== null) {
        m.loadLanguage(lang).then((ext) => {
          if (on) view.dispatch({ effects: language.reconfigure(ext) });
        }, () => {});
      }
    }, (err: unknown) => setLoadError(message(err)));
    return () => {
      on = false;
      editor.current?.view.destroy();
      editor.current = null;
    };
  }, [path]);
  // The file read again: its new text, the line kept.
  useEffect(() => {
    const e = editor.current;
    if (!ready || !e || e.view.state.doc.toString() === text) return;
    e.m.showText(e.view, text);
    if (at) e.m.showLine(e.view, at.line, at.from, at.to);
  }, [ready, text, at]);
  useEffect(() => {
    const e = editor.current;
    if (!ready || !e) return;
    const back = restore.current;
    restore.current = null;
    if (at) e.m.showLine(e.view, at.line, at.from, at.to, back === null);
    if (back !== null) e.m.scrollToTop(e.view, back);
  }, [ready, at]);
  return (
    <>
      {loadError && <p role="alert" className={styles.error}>{loadError}</p>}
      <div ref={host} className={styles.text} data-testid="file-text" />
    </>
  );
}

