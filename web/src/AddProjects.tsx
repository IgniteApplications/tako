import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { Folder, FolderQuery, Folders, Project } from './contract';
import { addedWords, completedPath, completionQuery, markListed, siblingPrefix, siblingsQuery, startPoints, tabCompletion } from './projectPaths';
import styles from './AddProjects.module.css';
import { STOPPED, shownError } from './presence';
import { useAgain } from './useBack';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** How long after the last key the path field asks E56 (api.md §35.4). */
export const COMPLETION_MS = 150;

/** How the paths came: `path` one typed or picked in the list, `siblings` the ticked ones. */
export type AddedBy = 'path' | 'siblings';

/** A door's opener: once its panel closes, the focus goes back to it, unless something else took the focus (New run's task
 *  after an add). So a second Escape lands on the door, not on New run. */
export function useFocusBack<T extends HTMLElement>(open: boolean): RefObject<T | null> {
  const opener = useRef<T>(null);
  const was = useRef(open);
  useEffect(() => {
    const closed = was.current && !open;
    was.current = open;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (closed && lost) opener.current?.focus();
  }, [open]);
  return opener;
}

type Item = { kind: 'start'; path: string } | { kind: 'folder'; folder: Folder };

/** "Add projects" (api.md §35.4): a path field that completes from E56, and the git repos next to a listed project, ticked
 *  and added in one E14. The door decides what follows an add; a refusal shows in the server's words where it was asked. */
export function AddProjects({ projects, next, folders, onAdd, onClose, siblingsFirst = false, preTick = false, className = '' }: {
  projects: readonly Project[];
  /** The E13 id whose siblings show first; null: none until one is chosen. */
  next: string | null;
  /** E56. */
  folders: (query: FolderQuery) => Promise<Folders>;
  /** E14. Resolves with the projects added (nothing when the door moves on); refused, it throws the server's words. */
  onAdd: (paths: string[], by: AddedBy) => Promise<readonly Project[] | void>;
  onClose?: () => void;
  /** Opened for a project (New run, "Also work in…"): the repos next to it come first. */
  siblingsFirst?: boolean;
  /** "+ Add repo…": the unlisted repos of the project's family (its name prefix) come ticked, "Add selected" focused. */
  preTick?: boolean;
  className?: string;
}) {
  // The door's E56 may be a new function each render: read it when asked, so a render does not ask again.
  const ask = useRef(folders);
  useLayoutEffect(() => {
    ask.current = folders;
  });
  // Siblings (api.md §35.4 #2): git repos in the chosen project's parent, by its name prefix unless switched off.
  /** Chosen in "Next to"; until then the door's project, as it is now. */
  const [chosen, setChosen] = useState<string | null>(null);
  // "—" only while nothing is listed: else the door's project, or the first one.
  const anchor = chosen ?? next ?? projects[0]?.id ?? '';
  const [all, setAll] = useState(false);
  const [ticked, setTicked] = useState<string[]>([]);
  /** Bumped after an add: the repos just added read as listed. */
  const [siblingsAgain, setSiblingsAgain] = useState(0);
  const [siblings, setSiblings] = useState<{ near: string; folders: Folder[]; error: string | null } | null>(null);
  const near = projects.find((p) => p.id === anchor) ?? null;
  const prefix = near ? siblingPrefix(near.name) : null;
  const nearName = near?.name ?? null;
  const nearPath = near?.path ?? null;
  /** The project whose family was ticked by `preTick`: once per project. */
  const preTicked = useRef<string | null>(null);
  const addSelected = useRef<HTMLButtonElement>(null);
  const [focusAdd, setFocusAdd] = useState(false);
  /** E56 next to the project failed while Tako was stopped: read again once it is back (api.md §37.5). */
  const siblingsBack = useAgain(siblings?.error === STOPPED);
  useEffect(() => {
    if (nearName === null || nearPath === null) return;
    let live = true;
    const q = siblingsQuery({ name: nearName, path: nearPath }, all);
    ask.current(q).then(
      (f) => {
        if (!live) return;
        setSiblings({ near: nearPath, folders: f.folders, error: null });
        if (preTick && q.prefix !== undefined && preTicked.current !== nearPath) {
          preTicked.current = nearPath;
          const family = f.folders.filter((x) => x.listed === null).map((x) => x.path);
          setTicked(family);
          setFocusAdd(family.length > 0);
        }
      },
      (err: unknown) => live && setSiblings({ near: nearPath, folders: [], error: message(err) }),
    );
    return () => {
      live = false;
    };
  }, [nearName, nearPath, all, siblingsAgain, siblingsBack]);
  useEffect(() => {
    if (focusAdd) addSelected.current?.focus();
  }, [focusAdd]);
  // The switch keeps the last rows until E56 answers: nothing jumps.
  const rows = siblings?.near === nearPath ? siblings : null;
  const picked = (rows?.folders ?? []).filter((f) => f.listed === null && ticked.includes(f.path)).map((f) => f.path);

  const listId = useId();
  const [typed, setTyped] = useState('');
  const [answer, setAnswer] = useState<{ path: string; folders: Folder[]; error: string | null } | null>(null);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ by: AddedBy; text: string } | null>(null);
  /** After an add, what was added; or that a path chosen is listed already. */
  const [said, setSaid] = useState<{ text: string; added: boolean } | null>(null);

  const query = completionQuery(typed);
  const answerBack = useAgain(answer?.error === STOPPED);
  useEffect(() => {
    if (query === null) return;
    let live = true;
    const timer = setTimeout(() => {
      ask.current(query).then(
        (f) => live && setAnswer({ path: query.path, folders: f.folders, error: null }),
        (err: unknown) => live && setAnswer({ path: query.path, folders: [], error: message(err) }),
      );
    }, COMPLETION_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query?.path, query?.prefix, answerBack]); // asked again only when the folder or the prefix changes, or Tako is back

  // The last answer for this folder, narrowed at once by what is typed since; E56 answers the rest 150 ms later.
  const current = query !== null && answer?.path === query.path ? answer : null;
  const items: Item[] = typed === ''
    ? startPoints(projects).map((path) => ({ kind: 'start', path }))
    : (current?.folders ?? [])
      .filter((f) => f.name.toLowerCase().startsWith(query?.prefix.toLowerCase() ?? ''))
      .map((folder) => ({ kind: 'folder', folder }));
  const shown = active < items.length ? active : -1;

  const type = (value: string) => {
    setTyped(value);
    setActive(-1);
    setError(null);
    setSaid(null);
  };
  const add = (paths: string[], by: AddedBy) => {
    if (busy || paths.length === 0) return;
    setBusy(true);
    setError(null);
    setSaid(null);
    onAdd(paths, by).then(
      (added) => {
        setBusy(false);
        if (by === 'path') type('');
        else setTicked([]);
        if (added && added.length > 0) {
          setSaid({ text: addedWords(added.map((p) => p.label)), added: true });
          // Listed at once, from E14's answer; E56 is read again for the rest.
          setSiblings((x) => (x === null ? x : { ...x, folders: markListed(x.folders, added) }));
          setAnswer((x) => (x === null ? x : { ...x, folders: markListed(x.folders, added) }));
        }
        setSiblingsAgain((n) => n + 1);
      },
      (err: unknown) => {
        setBusy(false);
        setError({ by, text: message(err) });
      },
    );
  };
  /** A path chosen that E13 lists already: said, not added again. */
  const alreadyListed = (path: string): boolean => {
    const real = path.replace(/\/+$/, '');
    const shownHere = current?.folders.find((f) => f.listed !== null && (f.path === real || f.name === query?.prefix));
    const p = projects.find((x) => x.path === real || x.id === shownHere?.listed);
    if (!p) return false;
    setError(null);
    setSaid({ text: `${p.label} is already listed`, added: false });
    return true;
  };
  const addTyped = () => {
    const path = typed.trim();
    if (path && !alreadyListed(path)) add([path], 'path');
  };
  /** Enter or a click on an item: a start point or a folder is entered, a repo added. */
  const choose = (item: Item) => {
    if (item.kind === 'start') type(item.path);
    else if (item.folder.git) {
      if (!alreadyListed(item.folder.path)) add([item.folder.path], 'path');
    } else type(`${completedPath(typed, item.folder.name)}/`);
  };
  const keys = (ev: KeyboardEvent<HTMLInputElement>) => {
    // An input method's Enter or arrows pick its characters, not a path.
    if (ev.nativeEvent.isComposing) return;
    if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && items.length > 0) {
      ev.preventDefault();
      const step = ev.key === 'ArrowDown' ? 1 : -1;
      setActive((shown + step + items.length + (shown < 0 && step < 0 ? 1 : 0)) % items.length);
    } else if (ev.key === 'Tab' && !ev.shiftKey) {
      // As a shell: the part all matches share; adding nothing, the focus moves on.
      const starts = items.flatMap((i) => (i.kind === 'start' ? [i.path] : []));
      const to = typed === '' ? (starts.length === 1 ? starts[0] : null)
        : tabCompletion(typed, items.flatMap((i) => (i.kind === 'folder' ? [i.folder] : [])));
      if (to === null) return;
      ev.preventDefault();
      type(to);
    } else if (ev.key === 'Enter' && !ev.metaKey && !ev.ctrlKey) {
      // Not a form: the panel may sit inside New run's, whose Enter would start a run.
      ev.preventDefault();
      if (shown >= 0) choose(items[shown]);
      else addTyped();
    } else if (ev.key === 'Escape' && shown >= 0) {
      ev.preventDefault();
      ev.stopPropagation();
      setActive(-1);
    }
  };

  const pathPart = (
    <>
      <div className={styles.pathRow}>
        <input
          autoFocus
          role="combobox"
          aria-label="Add project by path"
          aria-autocomplete="list"
          aria-expanded={items.length > 0}
          aria-controls={listId}
          aria-activedescendant={shown >= 0 ? `${listId}-${shown}` : undefined}
          placeholder="Add project by path"
          spellCheck={false}
          autoComplete="off"
          value={typed}
          onChange={(ev) => type(ev.target.value)}
          onKeyDown={keys}
        />
        <button type="button" disabled={!typed.trim() || busy} onClick={addTyped}>Add</button>
      </div>
      {items.length > 0 && (
        <ul role="listbox" id={listId} aria-label="Folders" className={styles.list}>
          {items.map((item, i) => (
            <li
              key={item.kind === 'start' ? item.path : item.folder.path}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === shown}
              className={`${styles.item} ${item.kind === 'folder' && item.folder.listed !== null ? styles.listed : ''}`}
              title={item.kind === 'start' ? item.path : item.folder.path}
              // The field keeps the focus: the list is its own.
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={() => choose(item)}
            >
              {item.kind === 'start' ? item.path : (
                <>
                  <span>{item.folder.name}{item.folder.git ? '' : '/'}</span>
                  {item.folder.git && <span className={styles.mark}> repo</span>}
                  {item.folder.listed !== null && <span className={styles.mark}> listed</span>}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {shownError(current?.error ?? null) && <p className={styles.note}>{current?.error}</p>}
      {error?.by === 'path' && shownError(error.text) && <p role="alert" className={styles.error}>{error.text}</p>}

    </>
  );
  const siblingsPart = (
      <div className={`${styles.siblings} ${siblingsFirst ? styles.first : ''}`}>
        <div className={styles.siblingsHead}>
          <label>
            Next to{' '}
            <select
              aria-label="Next to"
              value={anchor}
              onChange={(ev) => {
                setChosen(ev.target.value);
                setTicked([]);
                setError(null);
              }}
            >
              {projects.length === 0 && <option value="">—</option>}
              {projects.map((p) => <option key={p.id} value={p.id} title={p.path}>{p.label}</option>)}
            </select>
          </label>
          {prefix !== null && (
            <label className={styles.switch}>
              <input type="checkbox" role="switch" checked={!all} onChange={(ev) => setAll(!ev.target.checked)} />
              Only <code>{prefix}*</code>
            </label>
          )}
        </div>
        {near && rows && (
          <ul aria-label={`Repos next to ${near.label}`} className={styles.rows}>
            {rows.folders.map((f) => (
              <li key={f.path}>
                <label className={f.listed !== null ? styles.listed : undefined} title={f.path}>
                  <input
                    type="checkbox"
                    checked={f.listed !== null || ticked.includes(f.path)}
                    disabled={f.listed !== null || busy}
                    onChange={(ev) => setTicked((t) => (ev.target.checked ? [...t, f.path] : t.filter((x) => x !== f.path)))}
                  />
                  {f.name}
                  {f.listed !== null && <span className={styles.mark}> listed</span>}
                </label>
              </li>
            ))}
          </ul>
        )}
        {shownError(rows?.error ?? null) && <p className={styles.note}>{rows?.error}</p>}
        {near && (
          <button ref={addSelected} type="button" className={styles.addSelected} disabled={picked.length === 0 || busy} onClick={() => add(picked, 'siblings')}>
            Add selected ({picked.length})
          </button>
        )}
        {error?.by === 'siblings' && shownError(error.text) && <p role="alert" className={styles.error}>{error.text}</p>}
      </div>
  );

  return (
    <section
      className={`${styles.panel} ${className}`}
      aria-label="Add projects"
      // Escape anywhere in the panel closes the panel only: never New run, never what is typed there.
      onKeyDown={(ev) => {
        if (ev.key !== 'Escape' || ev.nativeEvent.isComposing) return;
        ev.preventDefault();
        ev.stopPropagation();
        onClose?.();
      }}
    >
      <header className={styles.head}>
        <h3>Add projects</h3>
        {onClose && <button type="button" className={styles.close} aria-label="Close Add projects" onClick={onClose}>×</button>}
      </header>
      {siblingsFirst ? <>{siblingsPart}{pathPart}</> : <>{pathPart}{siblingsPart}</>}
      {said && <p role="status" className={said.added ? styles.said : styles.note}>{said.text}</p>}
    </section>
  );
}
