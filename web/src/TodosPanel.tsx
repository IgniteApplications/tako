import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Todo, TodoBody } from './contract';
import { moveAfter, ownListWords, todosFoot } from './priority';
import { useReorder } from './useReorder';
import panelStyles from './DetailPanel.module.css';
import styles from './Priority.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The To-dos panel (api.md §48.8), beside the run or the pipeline: per to-do a checkbox, the text and ×, in list order; a
 *  done one stays in place, struck through and muted. Enter in the field at the foot adds; a click on the text edits it
 *  (Enter saves, Escape cancels). Reorder by drag or Alt+Shift+↑/↓. Each change is one op (E87 or E89); the list shows
 *  what the log or the answer says, never a guess. A refusal shows in the server's words. `problem`: pipelines.json does
 *  not parse; its words, and the list is read-only. */
export function TodosPanel({ label, todos, pipeline, problem = null, onOp, onClose }: {
  /** The run's or pipeline's name. */
  label: string;
  todos: readonly Todo[];
  /** A pipeline's panel: its name, for the line that runs start with their own list. */
  pipeline?: string;
  problem?: string | null;
  /** E87 or E89; resolves once written. Refused, it throws the server's words. */
  onOp: (body: TodoBody) => Promise<void>;
  onClose: () => void;
}) {
  const readOnly = problem !== null;
  const [adding, setAdding] = useState('');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const addField = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  /** The text button to focus once its edit closes. */
  const focusText = useRef<string | null>(null);
  const texts = useRef(new Map<string, HTMLButtonElement>());
  // On opening: the field to add, or the heading of a read-only list.
  useEffect(() => {
    if (readOnly) heading.current?.focus();
    else addField.current?.focus();
  }, [readOnly]);
  useEffect(() => {
    if (focusText.current === null || editing !== null) return;
    texts.current.get(focusText.current)?.focus();
    focusText.current = null;
  });

  /** One op at a time, so a double click sends it once; refused, its words under the list. `done` runs once it is
   *  written. */
  const inFlight = useRef(false);
  const send = (body: TodoBody, done?: () => void) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    onOp(body).then(done, (err: unknown) => setError(message(err))).finally(() => {
      inFlight.current = false;
    });
  };
  const ids = todos.map((t) => t.id);
  const order = useReorder({ ids, axis: 'y', onMove: (id, to) => send({ op: 'move', todo: id, after: moveAfter(ids, id, to) }) });
  const closeEdit = (id: string) => {
    focusText.current = id;
    setEditing(null);
  };

  return (
    <aside className={panelStyles.panel} data-panel aria-label={`To-dos of ${label}`}>
      <header className={panelStyles.head}>
        {/* Whose list it is: "To-dos · release" (a long name wraps, never cut). */}
        <h2 ref={heading} tabIndex={-1} className={styles.title}>To-dos · {label}</h2>
        <button type="button" onClick={onClose} aria-label="Close">×</button>
      </header>
      {pipeline !== undefined && <p className={styles.muted}>{ownListWords(pipeline)}</p>}
      {problem !== null && <p role="alert" className={styles.error}>{problem}</p>}
      <ol className={styles.list} aria-label="To-dos" data-reorder-area>
        {todos.map((t, i) => {
          const h = order.handle(t.id);
          return (
            <li
              key={t.id}
              {...(readOnly ? {} : order.item(t.id))}
              {...(readOnly ? {} : h)}
              // A press in the edit field selects text; the row moves from anywhere else.
              onPointerDown={readOnly ? undefined : (ev: PointerEvent<HTMLElement>) => !(ev.target instanceof HTMLInputElement && ev.target.type === 'text') && h.onPointerDown(ev)}
            >
              <input
                type="checkbox"
                checked={t.done}
                disabled={readOnly}
                aria-label={`Done: ${t.text}`}
                onChange={() => send({ op: t.done ? 'uncheck' : 'check', todo: t.id })}
              />
              {editing?.id === t.id ? (
                <form
                  className={styles.edit}
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    if (editing.text.trim() === t.text) closeEdit(t.id);
                    else send({ op: 'edit', todo: t.id, text: editing.text }, () => closeEdit(t.id));
                  }}
                >
                  <input
                    autoFocus
                    className={styles.field}
                    type="text"
                    aria-label={`To-do ${i + 1}`}
                    value={editing.text}
                    maxLength={200}
                    onChange={(ev) => setEditing({ id: t.id, text: ev.target.value })}
                    onKeyDown={(ev) => {
                      if (ev.key !== 'Escape') return;
                      ev.stopPropagation();
                      closeEdit(t.id);
                    }}
                  />
                </form>
              ) : (
                <button
                  ref={(el) => {
                    if (el) texts.current.set(t.id, el);
                    else texts.current.delete(t.id);
                  }}
                  type="button"
                  className={`${styles.text} ${t.done ? styles.done : ''}`}
                  disabled={readOnly}
                  aria-label={`Edit ${t.text}`}
                  onClick={() => setEditing({ id: t.id, text: t.text })}
                >
                  {t.text}
                </button>
              )}
              {!readOnly && (
                <button type="button" className={styles.remove} aria-label={`Delete ${t.text}`} onClick={() => send({ op: 'delete', todo: t.id })}>×</button>
              )}
            </li>
          );
        })}
      </ol>
      <span aria-live="polite" className={styles.said}>{order.said}</span>
      {error !== null && <p role="alert" className={styles.error}>{error}</p>}
      {!readOnly && (
        <input
          ref={addField}
          className={styles.field}
          type="text"
          aria-label="New to-do"
          placeholder="New to-do"
          value={adding}
          maxLength={200}
          onChange={(ev) => setAdding(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key !== 'Enter') return;
            ev.preventDefault();
            send({ op: 'add', text: adding }, () => setAdding(''));
          }}
        />
      )}
      <p className={styles.muted}>{todosFoot(todos)}</p>
    </aside>
  );
}
