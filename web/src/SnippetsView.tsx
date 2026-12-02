// The Snippets view (api.md §39.4): search, click to insert into the last message box, drag into any box; New snippet,
// Edit, Rename and Delete in place; Save as snippet from text selected in a chat message.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Snippet, SnippetList, SnippetScope } from './contract';
import { Refused, StaleSnippet, type SnippetApi } from './data';
import { NameEdit } from './NameEdit';
import { shownError } from './presence';
import { SEARCH_MS, SNIPPET_DRAG, firstLine, shortFolder, snippetName, titleFrom } from './snippets';
import { ScopeTag, clickTarget, useSnippetHub } from './useSnippetPicker';
import styles from './Snippets.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const keyOf = (s: Pick<Snippet, 'scope' | 'name'>) => `${s.scope}/${s.name}`;

export const NO_BOX = 'Click in a message box first, or drag the snippet.';
export const NO_PROJECT = "Open a run or a pipeline to see its project's snippets.";
/** A 409 on a new or renamed title: the server names the file; the user knows the title typed. */
export const takenWords = (title: string) => `The title "${title.trim()}" is taken. Choose another.`;
/** A 409 on a new or renamed title names the snippet already there (E60 on the name the title makes); any other refusal
 *  in the server's words. */
async function takenOr(err: unknown, api: SnippetApi, scope: SnippetScope, title: string, project: string | null): Promise<string> {
  if (!(err instanceof Refused) || err.status !== 409 || err instanceof StaleSnippet) return message(err);
  const name = snippetName(title);
  if (name === null) return takenWords(title);
  return api.get(scope, name, project).then((there) => `There is already a snippet ${there.title}.`, () => takenWords(title));
}

/** New snippet (Title, Text, Scope) or Edit (Text only, on the version it was opened at). A refusal shows under it in
 *  the server's words; a stale version takes the one on disk now, so Save again replaces it. */
export function SnippetForm({ api, editing = null, text: startText = '', title: startTitle = '', project, projectName, onDone }: {
  api: SnippetApi;
  /** The snippet edited (fresh from E60); null: a new one. */
  editing?: Snippet | null;
  text?: string;
  title?: string;
  project: string | null;
  projectName: string | null;
  /** Saved (the snippet as the server answered it) or cancelled (null). */
  onDone: (saved: Snippet | null) => void;
}) {
  const [title, setTitle] = useState(startTitle);
  const [text, setText] = useState(editing?.text ?? startText);
  const [scope, setScope] = useState<SnippetScope>('mine');
  const [version, setVersion] = useState(editing?.version ?? '');
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const id = useId();
  const canSave = !sending && text.trim() !== '' && (editing !== null || title.trim() !== '');
  const save = () => {
    if (!canSave) return;
    setSending(true);
    setRefused(null);
    const on = editing?.scope ?? scope;
    const asked = editing === null
      ? api.create(on, { title: title.trim(), text }, project)
      : api.save(editing.scope, editing.name, { text, version }, project);
    asked.then(
      (saved) => {
        setSending(false);
        onDone(saved);
      },
      (err: unknown) => {
        setSending(false);
        if (err instanceof StaleSnippet) setVersion(err.now.version);
        if (editing !== null) setRefused(message(err));
        else void takenOr(err, api, on, title, project).then(setRefused);
      },
    );
  };
  return (
    <form
      className={styles.form}
      aria-label={editing === null ? 'New snippet' : `Edit ${editing.title}`}
      onSubmit={(ev) => {
        ev.preventDefault();
        save();
      }}
      onKeyDown={(ev) => {
        if (ev.key !== 'Escape') return;
        ev.stopPropagation();
        onDone(null);
      }}
    >
      {editing === null ? (
        <label className={styles.formField}>
          Title
          <input type="text" autoFocus value={title} onChange={(ev) => setTitle(ev.target.value)} />
        </label>
      ) : <p className={styles.formTitle}>{editing.title}</p>}
      <label className={styles.formField} htmlFor={`${id}-text`}>Text</label>
      <textarea id={`${id}-text`} rows={6} autoFocus={editing !== null} value={text} onChange={(ev) => setText(ev.target.value)} />
      {editing === null && project !== null && (
        <label className={styles.formField}>
          Scope
          <select value={scope} onChange={(ev) => setScope(ev.target.value === 'project' ? 'project' : 'mine')}>
            <option value="mine">Mine</option>
            <option value="project">Project · {projectName ?? project}</option>
          </select>
        </label>
      )}
      <span className={styles.formButtons}>
        <button type="submit" className={styles.primary} disabled={!canSave}>Save</button>
        <button type="button" onClick={() => onDone(null)}>Cancel</button>
      </span>
      {shownError(refused) !== null && <p role="alert" className={styles.problem}>{refused}</p>}
    </form>
  );
}

/** The side column's Snippets view. `project`: the active tab's (New run's while it shows); null: personal only.
 *  `newAsked` is bumped by the head's New snippet; `again` by a snippet saved elsewhere (Save as snippet). */
export function SnippetsView({ api, project, projectName, newAsked, again }: {
  api: SnippetApi; project: string | null; projectName: string | null; newAsked: number; again: number;
}) {
  const hub = useSnippetHub();
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), SEARCH_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const [list, setList] = useState<SnippetList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);
  const load = useCallback(() => {
    const n = ++asked.current;
    api.list(project, q).then(
      (l) => {
        if (n !== asked.current) return;
        setList(l);
        setError(null);
      },
      (err: unknown) => n === asked.current && setError(message(err)),
    );
  }, [api, project, q]);
  useEffect(load, [load, again]);
  useEffect(() => {
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);

  /** `project`: an edit stays on the project it was opened in, whatever tab is active by Save. */
  const [form, setForm] = useState<{ editing: Snippet | null; project: string | null } | null>(null);
  // Only a New snippet asked while the view shows: one asked before it was last closed does not open the form again.
  const askedAt = useRef(newAsked);
  useEffect(() => {
    if (newAsked === askedAt.current) return;
    askedAt.current = newAsked;
    setForm({ editing: null, project: null });
  }, [newAsked]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  /** The row whose E64 is in flight: Delete is sent once. */
  const [removing, setRemoving] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ key: string; text: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const insert = (s: Snippet) => {
    const box = hub ? clickTarget(hub) : null;
    if (box === null) {
      setNote(NO_BOX);
      return;
    }
    setNote(null);
    box.insert(s.text);
  };
  const edit = (s: Snippet) => {
    setRowError(null);
    api.get(s.scope, s.name, project).then(
      (fresh) => setForm({ editing: fresh, project }),
      (err: unknown) => setRowError({ key: keyOf(s), text: message(err) }),
    );
  };
  const remove = (s: Snippet) => {
    if (removing !== null) return;
    setRemoving(keyOf(s));
    setRowError(null);
    api.remove(s.scope, s.name, project).then(
      () => {
        setRemoving(null);
        setDeleting(null);
        load();
      },
      (err: unknown) => {
        setRemoving(null);
        setRowError({ key: keyOf(s), text: message(err) });
      },
    );
  };

  if (form !== null) {
    return (
      <div className={styles.view}>
        <SnippetForm
          key={form.editing === null ? 'new' : keyOf(form.editing)}
          api={api}
          editing={form.editing}
          project={form.editing === null ? project : form.project}
          projectName={projectName}
          onDone={(saved) => {
            setForm(null);
            if (saved !== null) load();
          }}
        />
      </div>
    );
  }

  const snippets = list?.snippets ?? [];
  const folder = (path: string, of: string | null = null) => <code title={path}>{shortFolder(path, of)}</code>;
  let body: ReactNode = null;
  if (list !== null && snippets.length === 0) {
    body = q === '' ? (
      <p className={styles.empty}>
        No snippets yet. Select text in a chat and choose <strong>Save as snippet</strong>, use <strong>New snippet</strong>, or
        put a <code>.md</code> file in {folder(list.folders.mine)}
        {list.folders.project !== null && <> or {folder(list.folders.project, projectName ?? project)}</>}. Its first line is the title.
      </p>
    ) : <p className={styles.empty}>No snippet has "{q}".</p>;
  } else if (snippets.length > 0) {
    body = (
      <ul className={styles.rows} aria-label="Snippets">
        {snippets.map((s) => {
          const key = keyOf(s);
          return (
            <li
              key={key}
              className={styles.row}
              draggable={renaming !== key}
              onDragStart={(ev) => {
                ev.dataTransfer.setData('text/plain', s.text);
                ev.dataTransfer.setData(SNIPPET_DRAG, JSON.stringify({ scope: s.scope, name: s.name }));
                ev.dataTransfer.effectAllowed = 'copy';
              }}
            >
              {renaming === key ? (
                <NameEdit
                  text={s.title}
                  label="Snippet title"
                  startOpen
                  onClose={() => setRenaming(null)}
                  onSave={async (title) => {
                    try {
                      await api.rename(s.scope, s.name, title, project);
                    } catch (err) {
                      throw new Error(await takenOr(err, api, s.scope, title, project));
                    }
                    load();
                  }}
                />
              ) : (
                <button type="button" className={styles.insert} title="Click to insert, or drag into a message box" onClick={() => insert(s)}>
                  <span className={styles.rowHead}>
                    <span className={styles.rowTitle}>{s.title}</span> <ScopeTag scope={s.scope} />
                  </span>
                  <span className={styles.muted}>{firstLine(s.text)}</span>
                </button>
              )}
              {deleting === key ? (
                <span className={styles.confirm} role="group" aria-label={`Delete ${s.title}`}>
                  <span>Delete {s.title}? This cannot be undone.</span>
                  <button type="button" disabled={removing === key} onClick={() => remove(s)}>Delete</button>
                  <button type="button" autoFocus onClick={() => setDeleting(null)}>Cancel</button>
                </span>
              ) : renaming !== key && (
                <span className={styles.actions}>
                  <button type="button" aria-label={`Edit ${s.title}`} onClick={() => edit(s)}>Edit</button>
                  <button type="button" aria-label={`Rename ${s.title}`} onClick={() => setRenaming(key)}>Rename</button>
                  <button type="button" aria-label={`Delete ${s.title}`} onClick={() => setDeleting(key)}>Delete</button>
                </span>
              )}
              {rowError?.key === key && shownError(rowError.text) !== null && <p role="alert" className={styles.problem}>{rowError.text}</p>}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className={styles.view}>
      <input
        type="search"
        // Opening the view puts the focus here, so typing searches at once.
        autoFocus
        className={styles.search}
        aria-label="Search snippets"
        placeholder="Search"
        value={typed}
        onChange={(ev) => setTyped(ev.target.value)}
      />
      {project === null && <p className={styles.note}>{NO_PROJECT}</p>}
      {note !== null && <p role="status" className={styles.note}>{note}</p>}
      {shownError(error) !== null && <p role="alert" className={styles.problem}>{error}</p>}
      {body}
      {list?.skipped.map((s) => (
        <p key={`${s.scope}/${s.file}`} className={styles.skipped}>Skipped {s.file}: {s.why}</p>
      ))}
    </div>
  );
}

/** The chat message holding `node`, inside `root`: an element marked `data-message`. */
function messageOf(node: Node | null, root: HTMLElement): Element | null {
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  const m = el?.closest('[data-message]') ?? null;
  return m !== null && root.contains(m) ? m : null;
}

/** Text selected inside one chat message (api.md §39.4): a small Save as snippet button by the selection; it opens the
 *  form as a dialog, Text the selection, Title its first line cut to 60. Nothing without a server. */
export function SaveAsSnippet({ within, onClosed }: {
  within: RefObject<HTMLElement | null>;
  /** The dialog closed, saved or not: the chat's message box takes the focus back. */
  onClosed?: () => void;
}) {
  const hub = useSnippetHub();
  const [picked, setPicked] = useState<{ text: string; x: number; y: number } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  useEffect(() => {
    if (hub === null) return;
    const read = () => {
      const s = document.getSelection();
      const root = within.current;
      const text = s?.toString() ?? '';
      if (!s || s.isCollapsed || s.rangeCount === 0 || !root || text.trim() === '') {
        setPicked(null);
        return;
      }
      const at = messageOf(s.anchorNode, root);
      if (at === null || at !== messageOf(s.focusNode, root)) {
        setPicked(null);
        return;
      }
      const r = s.getRangeAt(0).getBoundingClientRect();
      setPicked({ text, x: r.left, y: r.bottom });
    };
    document.addEventListener('selectionchange', read);
    return () => document.removeEventListener('selectionchange', read);
  }, [hub, within]);
  if (hub === null) return null;
  return (
    <>
      {picked !== null && asking === null && (
        <button
          type="button"
          className={styles.saveAs}
          style={{ left: Math.max(4, picked.x), top: picked.y + 4 }}
          // The selection stays while the button is pressed.
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => setAsking(picked.text)}
        >
          Save as snippet
        </button>
      )}
      {asking !== null && (
        <div className={styles.back}>
          <div role="dialog" aria-modal="true" aria-label="Save as snippet" className={styles.dialog}>
            <SnippetForm
              api={hub.api}
              text={asking}
              title={titleFrom(asking)}
              project={hub.project}
              projectName={hub.project === null ? null : hub.projectName(hub.project)}
              onDone={(saved) => {
                setAsking(null);
                setPicked(null);
                if (saved !== null) hub.saved();
                onClosed?.();
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}
