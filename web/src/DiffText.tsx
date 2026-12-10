import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { DiffTarget } from './files';
import { diffLines, type DiffLine } from './diff';
import { commentPlace, type LineComment } from './comments';
import { CommentBox, CommentsContext, type CommentsApi } from './DiffComments';
import styles from './DetailPanel.module.css';

/** The diff a Files "changed by" line opened (api.md §49.8), for the block panel it is in: the diff of that execution or
 *  turn opens by itself and scrolls to the file. */
export const DiffTargetContext = createContext<DiffTarget | null>(null);

/** The number a comment on the line uses: the new one, the old one on a deleted line; null for no line. */
const numberOf = (l: DiffLine) => (l.kind === 'del' ? l.oldLine : l.kind === 'add' || l.kind === 'same' ? l.newLine : null);

/** A selection being made is not a click on the line. */
const selecting = () => (window.getSelection?.()?.toString() ?? '') !== '';

/** A unified diff, monospace, each line keeping its + or - sign; the colour only repeats it. Each line has its number
 *  from the hunk header. Inside a CommentsContext and given an `id`, a click on a line or its number opens a comment box
 *  under it; its drafts show there. `repo`: the project its paths are in, when the diffs shown span several (ADR-020). */
export function DiffText({ text, id, repo, scrollTo = null }: {
  text: string; id?: string; repo?: string;
  /** Scrolled to this file's first line once shown (a Files "changed by" line); `at` tells two clicks apart. */
  scrollTo?: { path: string; at: number } | null;
}) {
  const api = useContext(CommentsContext);
  const lines = useMemo(() => diffLines(text), [text]);
  /** The open box: under line `at`, new (`edit` null) or editing a draft. */
  const [box, setBox] = useState<{ at: number; edit: string | null } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const toPath = scrollTo?.path ?? null;
  const toAt = scrollTo?.at ?? null;
  useEffect(() => {
    if (toPath === null || !root.current) return;
    const head = [...root.current.querySelectorAll<HTMLElement>('[data-file]')].find((e) => e.dataset.file === toPath);
    (head ?? root.current).scrollIntoView?.({ block: 'start' });
  }, [toPath, toAt, lines]);
  if (!text.trim()) return <p className={styles.none}>no changes</p>;
  const on: CommentsApi | null = id === undefined ? null : api;
  /** The box closed (added, saved or cancelled): the focus goes back to its line's number. */
  const close = (at: number) => {
    setBox(null);
    root.current?.querySelector<HTMLElement>(`[data-num="${at}"]`)?.focus();
  };

  return (
    <div ref={root} className={styles.diff} data-diff>
      {lines.map((l, i) => {
        const n = numberOf(l);
        const can = on !== null && !on.readOnly && l.path !== null && n !== null;
        const shows = on !== null && l.path !== null && n !== null;
        const place = shows ? commentPlace({ repo, path: l.path ?? '', line: n ?? 0, deleted: l.kind === 'del' }) : '';
        const open = () => setBox({ at: i, edit: null });
        const drafts = shows && on ? on.drafts.filter((d) => d.where === id && d.path === l.path && d.line === n && d.deleted === (l.kind === 'del') && d.code === l.text.slice(1)) : [];
        const groupStart = l.kind === 'file' && (i === 0 || lines[i - 1].kind !== 'file');
        const targets = on?.targets;
        return (
          <div key={i}>
            <div className={`${styles.row} ${can ? styles.rowCan : ''}`} data-kind={l.kind} data-file={groupStart && l.path !== null ? l.path : undefined}>
              {can ? (
                <button type="button" className={styles.num} data-num={i} aria-label={`Comment on ${place}`} onClick={open}>{n}</button>
              ) : (
                <span className={styles.num} aria-hidden="true">{n ?? ''}</span>
              )}
              <span
                className={`${styles.code} ${styles[l.kind]} ${can ? styles.canComment : ''}`}
                onClick={can ? () => selecting() || open() : undefined}
              >
                {l.text}{'\n'}
              </span>
              {/* One stage to choose from: nothing to choose; the Send button names it. */}
              {groupStart && targets && l.path !== null && targets.choices.length > 1 && (
                <Target path={l.path} targets={targets} off={on?.readOnly === true} />
              )}
            </div>
            {on && drafts.map((d) => (box?.edit === d.id ? (
              <CommentBox
                key={d.id}
                initial={d.text}
                label={`Comment on ${place}`}
                saveWord="Save"
                onSave={(t) => {
                  on.edit(d.id, t);
                  close(i);
                }}
                onCancel={() => close(i)}
                onSendAll={on.sendAll}
              />
            ) : (
              <Draft
                key={d.id} comment={d} place={place} onDelete={() => on.remove(d.id)}
                onEdit={on.readOnly ? null : () => setBox({ at: i, edit: d.id })}
              />
            )))}
            {on && box?.at === i && box.edit === null && l.path !== null && n !== null && (
              <CommentBox
                initial=""
                label={`Comment on ${place}`}
                saveWord="Add comment"
                onSave={(t) => {
                  on.add({ where: id ?? '', ...(repo === undefined ? {} : { repo }), path: l.path ?? '', line: n, deleted: l.kind === 'del', code: l.text.slice(1), text: t });
                  close(i);
                }}
                onCancel={() => close(i)}
                onSendAll={on.sendAll}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** "to <stage>" on a file's first line in the whole-run diff: who gets its comments; changeable. */
function Target({ path, targets, off }: { path: string; targets: NonNullable<CommentsApi['targets']>; off: boolean }) {
  const now = targets.of(path) ?? '';
  return (
    <label className={styles.target}>
      to{' '}
      <select aria-label={`Comments on ${path} go to`} value={now} disabled={off} onChange={(ev) => targets.set(path, ev.target.value)}>
        {targets.choices.map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
    </label>
  );
}

/** A draft under its line: its text, Edit (none when it can no longer go anywhere) and Delete. Not sent yet. */
function Draft({ comment, place, onEdit, onDelete }: { comment: LineComment; place: string; onEdit: (() => void) | null; onDelete: () => void }) {
  return (
    <div className={styles.comment} data-comment>
      <p>{comment.text}</p>
      <span className={styles.commentActions}>
        {onEdit && <button type="button" aria-label={`Edit comment on ${place}`} onClick={onEdit}>Edit</button>}
        <button type="button" aria-label={`Delete comment on ${place}`} onClick={onDelete}>Delete</button>
      </span>
    </div>
  );
}
