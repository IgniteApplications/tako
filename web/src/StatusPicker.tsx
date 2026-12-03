import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { OwnStatus, RunStatusEvent, StatusChoice, StatusListBody, StatusLists } from './contract';
import { dayTimeWords, endingLabel, keepWords, listFor } from './ownStatus';
import { moveIn } from './sideList';
import { useReorder } from './useReorder';
import styles from './Status.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** At most this many statuses in one list (api.md §42.1); the server refuses a 13th too. */
export const MAX_STATUSES = 12;

export interface StatusPickerProps {
  /** The run's name, for the dialog's name. */
  runLabel: string;
  project: string;
  projectName: string;
  /** The run's status as folded (the header) or as E33 sends it (a row). */
  status: OwnStatus | null;
  /** E72 as last read; null before. */
  lists: StatusLists | null;
  /** E72 again: the picker reads it when it opens (api.md §42.5). */
  onRead: () => Promise<StatusLists>;
  /** E71; resolves once written. The status shows when its event arrives. Refused, it throws the server's words. */
  onSet: (status: string | null, note: string | null) => Promise<void>;
  /** E73; answers as E72. Refused, it throws the server's words. */
  onSaveList: (body: StatusListBody) => Promise<StatusLists>;
  /** How many listed runs carry status `id` under the list of `scope` (E33's rows). */
  usedBy: (id: string, scope: 'project' | 'default') => number;
  /** The header's picker: every run-status of the run, newest first. A row's picker has none. */
  history?: readonly RunStatusEvent[];
  /** Where it opens: under a row's actions, or under the header's button. */
  place?: 'row' | 'head';
  onClose: () => void;
}

/** The status picker (api.md §42.8): the note, one button per status of the list in force (the current one checked), No
 *  status, then Edit statuses…; in the header, the history under them. A click sets it with the note and closes. */
export function StatusPicker(props: StatusPickerProps) {
  const { runLabel, project, status, lists, onRead, onSet, onClose, history, place = 'row' } = props;
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(status?.note ?? '');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const list = lists === null ? null : listFor(lists, project);
  /** What had the focus when it opened (its opener): Escape and a set give the focus back to it. */
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  const closeBack = useCallback(() => {
    onClose();
    if (opener?.isConnected) opener.focus();
  }, [onClose, opener]);
  /** E72 answered since it opened: only then does the editor start from the list, so a Save never replaces an edit made in
   *  another tab with the list read before it. */
  const [read, setRead] = useState(false);

  // E72 on opening: a list changed elsewhere shows here, and a stale id is not sent.
  useEffect(() => {
    onRead().then(() => setRead(true), (err: unknown) => setError(message(err)));
  }, [onRead]);

  // Opens on the current status (else the first): arrows move from there.
  const current = list === null ? -1 : list.findIndex((s) => s.id === status?.id);
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current || list === null || editing) return;
    focused.current = true;
    buttons.current[current === -1 ? (status === null ? list.length : 0) : current]?.focus();
  }, [list, current, status, editing]);

  // A click outside or Escape closes it.
  useEffect(() => {
    const onDown = (ev: MouseEvent) => {
      // Its opener toggles it itself.
      if (ev.target instanceof Element && ev.target.closest('[data-status-opener]')) return;
      if (ev.target instanceof Node && !box.current?.contains(ev.target)) onClose();
    };
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      closeBack();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [onClose, closeBack]);

  const set = (id: string | null) => {
    if (sending) return;
    setSending(true);
    setError(null);
    const trimmed = note.trim();
    onSet(id, id === null || trimmed === '' ? null : trimmed).then(closeBack, (err: unknown) => {
      setSending(false);
      setError(message(err));
    });
  };
  /** Arrows move between the status buttons (No status included). */
  const onArrow = (ev: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const count = (list?.length ?? 0) + 1;
    const to = ev.key === 'ArrowDown' ? (i + 1) % count : ev.key === 'ArrowUp' ? (i - 1 + count) % count : null;
    if (to === null) return;
    ev.preventDefault();
    buttons.current[to]?.focus();
  };

  return (
    // Inside a row, a press here never starts the row's drag.
    <div
      ref={box} role="dialog" aria-label={`Status of ${runLabel}`} className={`${styles.picker} ${place === 'head' ? styles.underHead : styles.underRow}`}
      onPointerDown={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}
    >
      {editing && lists !== null ? (
        <StatusEditor
          {...props}
          lists={lists}
          onDone={() => {
            // Back in the picker, the focus goes to its current status again.
            focused.current = false;
            setEditing(false);
          }}
        />
      ) : (
        <>
          {/* statuses.json does not parse (E72 `problem`): said at once, in the server's words. */}
          {lists?.problem && <p role="alert" className={styles.error}>{lists.problem}</p>}
          <label className={styles.note}>
            <span>Note</span>
            <input
              type="text"
              value={note}
              maxLength={120}
              onChange={(ev) => setNote(ev.target.value)}
              onKeyDown={(ev) => {
                // Enter keeps the status and saves the note with it.
                if (ev.key !== 'Enter' || status === null) return;
                ev.preventDefault();
                set(status.id);
              }}
            />
          </label>
          {list !== null && (
            <div role="group" aria-label="Statuses" className={styles.choices}>
              {list.map((s, i) => (
                <button
                  key={s.id}
                  ref={(el) => { buttons.current[i] = el; }}
                  type="button"
                  aria-pressed={s.id === status?.id}
                  disabled={sending}
                  onKeyDown={(ev) => onArrow(ev, i)}
                  onClick={() => set(s.id)}
                >
                  {/* The last status sends the run to History once nothing is left (api.md §42.1): said before the click. */}
                  <span aria-hidden="true" className={styles.check}>{s.id === status?.id ? '✓' : ''}</span>{i === list.length - 1 ? endingLabel(s.label) : s.label}
                </button>
              ))}
              <button
                ref={(el) => { buttons.current[list.length] = el; }}
                type="button"
                aria-pressed={status === null}
                disabled={sending}
                onKeyDown={(ev) => onArrow(ev, list.length)}
                onClick={() => set(null)}
              >
                <span aria-hidden="true" className={styles.check}>{status === null ? '✓' : ''}</span>No status
              </button>
            </div>
          )}
          {error !== null && <p role="alert" className={styles.error}>{error}</p>}
          {history !== undefined && history.length > 0 && (
            <ol aria-label="Status history" className={styles.history}>
              {history.map((e) => (
                <li key={e.seq}>
                  {e.label ?? 'No status'}{e.note !== null && ` · ${e.note}`} · <span className={styles.muted}>{dayTimeWords(e.time)}</span>
                </li>
              ))}
            </ol>
          )}
          <div className={styles.foot}>
            <button type="button" disabled={lists === null || !read} onClick={() => setEditing(true)}>Edit statuses…</button>
          </div>
        </>
      )}
    </div>
  );
}

interface Line { key: string; id?: string; label: string }

const linesOf = (list: readonly StatusChoice[]): Line[] => list.map((s) => ({ key: s.id, id: s.id, label: s.label }));

/** Edit statuses… (api.md §42.8): the list in force for the scope, one row per status (label, ×), reordered by drag or
 *  Alt+Shift+↑/↓, Add status; Save sends E73 with the whole list. */
function StatusEditor({ project, projectName, lists, onSaveList, usedBy, onDone }: StatusPickerProps & { lists: StatusLists; onDone: () => void }) {
  const own = lists.projects[project] !== undefined;
  const [scope, setScope] = useState<'project' | 'default'>(own ? 'project' : 'default');
  const start = (s: 'project' | 'default') => linesOf(s === 'project' ? lists.projects[project] ?? lists.default : lists.default);
  const [lines, setLines] = useState<Line[]>(() => start(scope));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const added = useRef(0);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  /** The field to focus once its row is drawn: a new status's. */
  const focusKey = useRef<string | null>(null);
  const fields = useRef(new Map<string, HTMLInputElement>());
  useEffect(() => {
    if (focusKey.current === null) return;
    fields.current.get(focusKey.current)?.focus();
    focusKey.current = null;
  });

  const ids = lines.map((l) => l.key);
  const order = useReorder({
    ids, axis: 'y', onMove: (key, to) => setLines((now) => moveIn(now.map((l) => l.key), key, to).map((k) => now.find((l) => l.key === k)!)),
  });
  const pick = (s: 'project' | 'default') => {
    setScope(s);
    setLines(start(s));
    setError(null);
  };
  const before = start(scope);
  const removed = before.filter((b) => !lines.some((l) => l.id === b.id)).map((b) => ({ label: b.label, count: usedBy(b.id ?? '', scope) }))
    .filter((r) => r.count > 0);
  const save = (statuses: StatusListBody['statuses']) => {
    if (sending) return;
    setSending(true);
    setError(null);
    const body: StatusListBody = scope === 'project' ? { scope, project, statuses } : { scope, statuses };
    onSaveList(body).then(onDone, (err: unknown) => {
      setSending(false);
      setError(message(err));
    });
  };

  return (
    <div className={styles.editor} role="group" aria-label="Edit statuses">
      <div role="radiogroup" aria-label="Which list" className={styles.scope}>
        <label><input type="radio" name="status-scope" checked={scope === 'project'} onChange={() => pick('project')} /> For {projectName}</label>
        <label><input type="radio" name="status-scope" checked={scope === 'default'} onChange={() => pick('default')} /> Default for all projects</label>
      </div>
      <ol className={styles.lines} data-reorder-area>
        {lines.map((l, i) => {
          const h = order.handle(l.key);
          return (
            <li
              key={l.key}
              {...order.item(l.key)}
              {...h}
              // A press in the label field selects text; the row moves from anywhere else.
              onPointerDown={(ev: PointerEvent<HTMLElement>) => !(ev.target instanceof HTMLInputElement) && h.onPointerDown(ev)}
            >
              <span aria-hidden="true" className={styles.grip}>⠿</span>
              <input
                ref={(el) => {
                  if (i === 0) first.current = el;
                  if (el) fields.current.set(l.key, el);
                  else fields.current.delete(l.key);
                }}
                type="text"
                aria-label={`Status ${i + 1}`}
                value={l.label}
                maxLength={30}
                onChange={(ev) => setLines((now) => now.map((x) => (x.key === l.key ? { ...x, label: ev.target.value } : x)))}
              />
              <button type="button" aria-label={`Remove ${l.label || `status ${i + 1}`}`} onClick={() => setLines((now) => now.filter((x) => x.key !== l.key))}>×</button>
            </li>
          );
        })}
      </ol>
      <span aria-live="polite" className={styles.said}>{order.said}</span>
      <button
        type="button"
        disabled={lines.length >= MAX_STATUSES}
        onClick={() => {
          // Above the last status: the last one ends the work, and a new one must not take its place unasked.
          added.current += 1;
          const key = `new-${added.current}`;
          focusKey.current = key;
          setLines((now) => (now.length === 0 ? [{ key, label: '' }] : [...now.slice(0, -1), { key, label: '' }, now[now.length - 1]]));
        }}
      >
        Add status
      </button>
      {lists.problem && <p role="alert" className={styles.error}>{lists.problem}</p>}
      <p className={styles.muted}>The last status ends the work: a run with it goes to History once nothing is left to do.</p>
      {removed.map((r) => <p key={r.label} className={styles.muted}>{keepWords(r.count, r.label)}</p>)}
      {error !== null && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.foot}>
        <button type="button" disabled={sending} onClick={() => save(lines.map((l) => (l.id === undefined ? { label: l.label } : { id: l.id, label: l.label })))}>Save</button>
        {scope === 'project' && own && <button type="button" disabled={sending} onClick={() => save(null)}>Use the default</button>}
      </div>
    </div>
  );
}
