import { createContext, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { loadDrafts, saveDrafts, NO_DRAFTS, type Drafts, type LineComment } from './comments';
import styles from './DetailPanel.module.css';

/** In the whole-run diff: which stage a file's comments go to, and the stages to choose from. */
export interface CommentTargets {
  choices: readonly string[];
  of: (path: string) => string | null;
  set: (path: string, stage: string) => void;
}

/** What a diff needs to take comments. No provider: the diff shows line numbers only. */
export interface CommentsApi {
  drafts: readonly LineComment[];
  add: (c: Omit<LineComment, 'id'>) => void;
  edit: (id: string, text: string) => void;
  remove: (id: string) => void;
  /** Cmd+Enter in a comment box: sends every comment (the one typed is added first). */
  sendAll?: () => void;
  targets?: CommentTargets;
  /** No new comments, no Edit, no target change: the drafts can only be read or deleted (the worktree is gone). */
  readOnly?: boolean;
}

export const CommentsContext = createContext<CommentsApi | null>(null);

export interface DraftStore {
  drafts: Drafts;
  /** The drafts right now, also just after an add in the same event (Cmd+Enter adds, then sends). */
  current: () => Drafts;
  add: (c: Omit<LineComment, 'id'>) => void;
  edit: (id: string, text: string) => void;
  remove: (id: string) => void;
  /** After a send: the comments that went. */
  removeIds: (ids: readonly string[]) => void;
  /** As a send starts: the comments leave the drafts at once, everywhere, so nothing can send them twice. */
  take: (ids: readonly string[]) => LineComment[];
  /** A refused send: they come back. */
  restore: (list: readonly LineComment[]) => void;
  /** All drafts dropped (Merge and drop). */
  clear: () => void;
  setTarget: (path: string, stage: string) => void;
}

let made = 0;
const newId = () => `${Date.now().toString(36)}-${(made++).toString(36)}`;

/** One store per key, shared by every panel showing it: a send in one is seen in all, also in a panel drawn anew while
 *  the send is on its way. Kept in the browser; an entry nobody shows is dropped, and read from the browser again. */
const shared = new Map<string, { drafts: Drafts; persist: boolean; listeners: Set<() => void> }>();

function entry(key: string, persist: boolean) {
  let e = shared.get(key);
  if (!e) {
    e = { drafts: persist ? loadDrafts(key) : NO_DRAFTS, persist, listeners: new Set() };
    shared.set(key, e);
  }
  return e;
}

function changeDrafts(key: string, persist: boolean, f: (d: Drafts) => Drafts) {
  const e = entry(key, persist);
  e.drafts = f(e.drafts);
  if (persist) saveDrafts(key, e.drafts);
  e.listeners.forEach((l) => l());
  if (e.listeners.size === 0) shared.delete(key);
}

/** Drafts under `key` (per run and block), kept in the browser; null keeps them only while shown. */
export function useDrafts(key: string | null): DraftStore {
  const local = useRef<string | null>(null);
  if (key === null && local.current === null) local.current = `\u0000local:${made++}`;
  const k = key ?? local.current ?? '';
  const persist = key !== null;
  const subscribe = useCallback((listener: () => void) => {
    const e = entry(k, persist);
    e.listeners.add(listener);
    return () => {
      e.listeners.delete(listener);
      if (e.listeners.size === 0 && shared.get(k) === e) shared.delete(k);
    };
  }, [k, persist]);
  const drafts = useSyncExternalStore(subscribe, () => entry(k, persist).drafts);
  const change = useCallback((f: (d: Drafts) => Drafts) => changeDrafts(k, persist, f), [k, persist]);
  return useMemo(() => {
    const without = (d: Drafts, ids: readonly string[]): Drafts => {
      const comments = d.comments.filter((c) => !ids.includes(c.id));
      return comments.length === 0 ? NO_DRAFTS : { ...d, comments };
    };
    return {
      drafts,
      current: () => entry(k, persist).drafts,
      add: (c) => change((d) => ({ ...d, comments: [...d.comments, { ...c, id: newId() }] })),
      edit: (id, text) => change((d) => ({ ...d, comments: d.comments.map((c) => (c.id === id ? { ...c, text } : c)) })),
      remove: (id) => change((d) => without(d, [id])),
      removeIds: (ids) => change((d) => without(d, ids)),
      take: (ids) => {
        const taken = entry(k, persist).drafts.comments.filter((c) => ids.includes(c.id));
        change((d) => without(d, ids));
        return taken;
      },
      restore: (list) => change((d) => ({ ...d, comments: [...d.comments, ...list.filter((c) => !d.comments.some((x) => x.id === c.id))] })),
      clear: () => change(() => NO_DRAFTS),
      setTarget: (path, stage) => change((d) => ({ ...d, targets: { ...d.targets, [path]: stage } })),
    };
  }, [drafts, change, k, persist]);
}

/** The box a comment is typed in. Enter adds it, Shift+Enter is a new line, Cmd+Enter adds it and sends all, Esc
 *  cancels. */
export function CommentBox({ initial, label, saveWord, onSave, onCancel, onSendAll }: {
  initial: string; label: string; saveWord: string; onSave: (text: string) => void; onCancel: () => void; onSendAll?: () => void;
}) {
  const [text, setText] = useState(initial);
  const field = useRef<HTMLTextAreaElement>(null);
  // Focused with the caret at the end, so Edit goes on where the comment stops.
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <div className={styles.commentBox}>
      <textarea
        ref={field}
        rows={2}
        value={text}
        aria-label={label}
        onChange={(ev) => setText(ev.target.value)}
        onKeyDown={(ev) => {
          if (ev.key === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation(); // Esc closes the box, not the panel
            onCancel();
            return;
          }
          if (ev.key !== 'Enter' || ev.shiftKey || ev.nativeEvent.isComposing) return;
          ev.preventDefault();
          if (text.trim()) onSave(text.trim());
          else onCancel();
          if (ev.metaKey || ev.ctrlKey) onSendAll?.();
        }}
      />
      <span className={styles.commentActions}>
        <button type="button" disabled={!text.trim()} onClick={() => onSave(text.trim())}>{saveWord}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </span>
    </div>
  );
}

/** Below a diff with comments: Send (one button per destination), or why it can't, and a warning when what is sent
 *  reaches no agent. */
export function CommentBar({ buttons, blocked, warning, error }: {
  buttons: { label: string; onSend: () => void; busy?: boolean }[];
  /** Why nothing can be sent now; the buttons are then off. */
  blocked: string | null;
  warning?: string | null;
  error?: string | null;
}) {
  return (
    <div className={styles.commentBar} role="group" aria-label="Comments">
      {warning && <p className={styles.warn}>{warning}</p>}
      {blocked && <p className={styles.none}>{blocked}</p>}
      <span className={styles.commentActions}>
        {buttons.map((b) => (
          <button key={b.label} type="button" disabled={blocked !== null || b.busy} onClick={b.onSend}>{b.label}</button>
        ))}
      </span>
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </div>
  );
}
