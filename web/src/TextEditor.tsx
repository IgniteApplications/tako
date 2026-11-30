import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import type { TemplateFile } from './contract';
import { problemText } from './labels';
import { boxState, useSavedBox, type SaveBox } from './useSavedBox';
import { lineDiff } from './lineDiff';
import styles from './Builder.module.css';

type Editor = typeof import('./takoEditor');

/** The Text panel (api.md §16.4, §16.4a): the whole file in CodeMirror, saved through E30 on blur and 1 s after the last
 *  change, on the builder's one queue. Under it the problems, each with a line a button that puts the cursor there. */
export function TextEditor({ file, save, onStale, onState }: {
  file: TemplateFile; save: SaveBox; onStale: (stale: boolean) => void;
  /** "Saving…", "Saved" or nothing: shown next to the file's name in the panel's header. */
  onState: (words: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const editor = useRef<Editor | null>(null);
  /** The editor's text, kept past its end: a save on close still reads it. Null until CodeMirror is loaded. */
  const doc = useRef<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const read = useCallback(() => doc.current, []);
  const take = useCallback((text: string) => {
    if (view.current && editor.current) editor.current.replaceText(view.current, text);
  }, []);
  const box = useSavedBox({ text: file.text, version: file.version }, read, take, save);
  const on = useRef(box);
  // While the 409 prompt shows, the panel stays open: it is answered first.
  // Before the prompt is painted: no click can leave the builder in between.
  useLayoutEffect(() => {
    onStale(box.stale);
    return () => onStale(false);
  }, [box.stale, onStale]);
  useEffect(() => {
    on.current = box;
  });
  const state = boxState(box);
  useEffect(() => {
    onState(state);
    return () => onState('');
  }, [state, onState]);

  /** While the 409 prompt shows: how many lines differ from the disk, marked in the editor; again after each change. */
  const [differ, setDiffer] = useState(0);
  const stale = useRef(false);
  const markDiffers = useCallback(() => {
    if (!view.current || !editor.current) return;
    const d = stale.current && doc.current !== null ? lineDiff(doc.current, shown.current.text) : { lines: [], count: 0 };
    editor.current.showDiffers(view.current, d.lines);
    setDiffer(d.count);
  }, []);

  const shown = useRef(file);
  useEffect(() => {
    shown.current = file;
  });
  useEffect(() => {
    let live = true;
    import('./takoEditor').then((m) => {
      if (!live || !host.current) return;
      editor.current = m;
      const f = shown.current;
      doc.current = f.text;
      view.current = m.createTakoEditor(host.current, f.text, {
        changed: (text) => {
          doc.current = text;
          on.current.changed();
          if (stale.current) markDiffers();
        },
        blur: () => on.current.blur(),
      });
      m.showProblems(view.current, f.problems, f.file);
    }, (err: unknown) => setLoadError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
      view.current?.destroy();
      view.current = null;
    };
  }, []);

  useEffect(() => {
    stale.current = box.stale;
    markDiffers();
  }, [box.stale, file.text, markDiffers]);

  // Replaced after every answer: Tako's checks run on the server only.
  useEffect(() => {
    if (view.current && editor.current) editor.current.showProblems(view.current, file.problems, file.file);
  }, [file.problems, file.file]);

  return (
    <div className={styles.textPanel}>
      {loadError && <p role="alert" className={styles.notice}>{loadError}</p>}
      {box.stale && <Stale onKeep={box.keepMine} onTake={box.takeFile} differ={differ} />}
      <div ref={host} className={styles.editor} data-testid="text-editor" />
      {box.refused && <p role="alert" className={styles.notice}>{box.refused}</p>}
      {file.problems.length > 0 && (
        <ul className={styles.textProblems} aria-label="Problems in the text">
          {file.problems.map((p, i) => (
            <li key={i}>
              {p.line !== null && p.file === file.file ? (
                <button
                  type="button" className={styles.problemButton}
                  onClick={() => {
                    if (view.current && editor.current && p.line !== null) editor.current.goToLine(view.current, p.line);
                  }}
                >
                  <span aria-hidden="true">!</span> {problemText(p)}
                </button>
              ) : <><span aria-hidden="true">!</span> {problemText(p)}</>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A 409 (api.md §16.4): what was typed stays, and the user picks. */
export function Stale({ onKeep, onTake, differ }: { onKeep: () => void; onTake: () => void; differ?: number }) {
  return (
    <div role="alert" className={styles.boxStale}>
      <span><span aria-hidden="true">!</span> Not saved — the file changed on disk</span>
      {differ !== undefined && <span className={styles.differ}>{differ === 1 ? '1 line differs' : `${differ} lines differ`}</span>}
      <span className={styles.row}>
        <button type="button" onClick={onKeep}>Keep mine</button>
        <button type="button" onClick={onTake}>Take the file</button>
      </span>
    </div>
  );
}
