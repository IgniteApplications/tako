import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Send } from './data';
import { Stale } from './TextEditor';
import { boxState, useSavedBox, type BoxSaved } from './useSavedBox';
import styles from './Builder.module.css';

/** A block's text on its card's panel (api.md §16.4): a stage's task, a gate's message, a run's command, saved with
 *  `set-text` when the box loses focus and 1 s after the last change. Enter is a line break. `placeholder`: a stage
 *  without a text shows its agent's standard task. */
export function TaskBox({ label, text, version, placeholder, save, onStale }: {
  label: string; text: string; version: string; placeholder: string | null;
  save: (text: string, send: Send) => Promise<BoxSaved>;
  /** The 409 prompt shows or is gone: the panel stays open while it shows. */
  onStale: (stale: boolean) => void;
}) {
  const id = useId();
  const [value, setValue] = useState(text);
  const holds = useRef(text);
  const read = useCallback(() => holds.current, []);
  const take = useCallback((t: string) => {
    holds.current = t;
    setValue(t);
  }, []);
  // `set-text` goes on the file as it is then: the version only says which text the box was made on.
  const box = useSavedBox({ text, version }, read, take, (t, _version, send) => save(t, send));
  // Before the prompt is painted: no click can leave the builder in between.
  useLayoutEffect(() => {
    onStale(box.stale);
    return () => onStale(false);
  }, [box.stale, onStale]);
  return (
    <div className={styles.field}>
      <span className={styles.row}>
        <label htmlFor={id}>{label}</label>
        <span className={styles.boxState} aria-live="polite">{boxState(box)}</span>
      </span>
      <textarea
        id={id}
        className={styles.taskBox}
        value={value}
        rows={4}
        placeholder={placeholder ?? undefined}
        onChange={(ev) => {
          holds.current = ev.target.value;
          setValue(ev.target.value);
          box.changed();
        }}
        onBlur={box.blur}
      />
      {box.stale && <Stale onKeep={box.keepMine} onTake={box.takeFile} />}
      {box.refused && <p role="alert" className={styles.notice}>{box.refused}</p>}
    </div>
  );
}
