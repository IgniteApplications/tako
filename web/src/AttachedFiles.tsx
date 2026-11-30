import { useCallback, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import type { Attachment } from './contract';
import { formatSize, isImageType, readAttachment, refusal } from './attachments';
import styles from './Chat.module.css';

/** An attached file, read and ready to send. */
export interface Attached { file: Attachment; size: number }

const info = (a: Attached) => ({ name: a.file.name, size: a.size, type: a.file.type });

/** Takes text the browser pasted back out of the box it was pasted into. */
export type RemovePasted = (pasted: string) => void;

/** `text` with the last copy of `pasted` taken out; line ends compared as the box keeps them (\n). */
export function withoutPasted(text: string, pasted: string): string {
  const p = pasted.replace(/\r\n?/g, '\n');
  const t = text.replace(/\r\n?/g, '\n');
  const at = t.lastIndexOf(p);
  return at === -1 || p === '' ? text : t.slice(0, at) + t.slice(at + p.length);
}

/** The files of the message being written: added by paste or drop, each checked against api.md §10.2 first.
 *  A paste of text and an image together (Word, Excel, Pages) pastes the text and offers the image instead;
 *  `removePasted` then takes that text out again. */
export function useAttachments(removePasted?: RemovePasted) {
  const [files, setFiles] = useState<Attached[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  /** The last paste had text and files: its text went into the box, its files wait for "Attach as image instead". */
  const [offered, setOffered] = useState<{ files: File[]; text: string } | null>(null);
  /** The files as of now: two pastes read at once must not both fit into the same last free place. */
  const now = useRef<Attached[]>([]);
  const set = useCallback((next: Attached[]) => {
    now.current = next;
    setFiles(next);
  }, []);

  const add = useCallback((list: readonly File[]) => {
    if (list.length === 0) return;
    setProblem(null);
    void (async () => {
      const read: Attached[] = [];
      const problems: string[] = [];
      for (const f of list) {
        // Refused before it is read: a 20 MB image never becomes base64.
        const why = refusal(f, [...now.current, ...read].map(info));
        if (why) {
          problems.push(why);
          continue;
        }
        try {
          read.push({ file: await readAttachment(f), size: f.size });
        } catch (err) {
          problems.push(err instanceof Error ? err.message : String(err));
        }
      }
      // Checked again against the files as they are once read: another paste may have added some meanwhile.
      const kept: Attached[] = [];
      for (const a of read) {
        const why = refusal(info(a), [...now.current, ...kept].map(info));
        if (why) problems.push(why);
        else kept.push(a);
      }
      if (kept.length > 0) set([...now.current, ...kept]);
      setProblem(problems.length > 0 ? problems.join(' ') : null);
    })();
  }, [set]);

  const remove = useCallback((i: number) => set(now.current.filter((_, j) => j !== i)), [set]);
  const clear = useCallback(() => {
    set([]);
    setProblem(null);
    setOffered(null);
  }, [set]);

  /** "Attach as image instead": the pasted files are attached, the pasted text taken out of the box. */
  const attachInstead = offered === null ? null : () => {
    add(offered.files);
    removePasted?.(offered.text);
    setOffered(null);
  };

  /** Paste and drop handlers for the box the message is written in. A paste of text stays text. */
  const handlers = {
    onPaste: (ev: ClipboardEvent<HTMLElement>) => {
      const list = Array.from(ev.clipboardData?.files ?? []);
      const data = ev.clipboardData;
      const text = typeof data?.getData === 'function' ? data.getData('text/plain') : '';
      setOffered(null);
      if (list.length === 0) return;
      if (text.trim() !== '') {
        setOffered({ files: list, text }); // the browser pastes the text; the image is one click away
        return;
      }
      ev.preventDefault();
      add(list);
    },
    onDragOver: (ev: DragEvent<HTMLElement>) => {
      if (ev.dataTransfer?.types && Array.from(ev.dataTransfer.types).includes('Files')) ev.preventDefault();
    },
    onDrop: (ev: DragEvent<HTMLElement>) => {
      const list = Array.from(ev.dataTransfer?.files ?? []);
      if (list.length === 0) return;
      ev.preventDefault();
      add(list);
    },
  };
  return { files, problem, add, remove, clear, handlers, attachInstead };
}

/** The quiet hint in an empty box that takes files. */
export const ATTACH_HINT = 'Paste or drop images, PDFs or files';

/** "Attach…": the browser's file picker, several files at once; the files take the same path as a paste or drop
 *  (`add` of `useAttachments`), so the same limits and the same chips. */
export function AttachButton({ onFiles, quiet = true }: {
  onFiles: (files: File[]) => void;
  /** A link-like button; false: it takes the look of the buttons around it (the chat's Send row). */
  quiet?: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={quiet ? styles.attach : undefined} onClick={() => picker.current?.click()}>Attach…</button>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(ev) => {
          const list = Array.from(ev.target.files ?? []);
          ev.target.value = ''; // the same file picked again is a new pick
          onFiles(list);
        }}
      />
    </>
  );
}

/** The files attached so far: a thumbnail for an image, the name and size otherwise, each removable. */
export function AttachedList({ files, problem, onRemove, attachInstead = null }: {
  files: readonly Attached[]; problem: string | null; onRemove: (i: number) => void;
  /** Set right after a paste of text and an image: offers the image in place of the text. */
  attachInstead?: (() => void) | null;
}) {
  if (files.length === 0 && problem === null && attachInstead === null) return null;
  return (
    <div className={styles.attached}>
      {attachInstead !== null && (
        <button type="button" className={styles.link} onClick={attachInstead}>Attach as image instead</button>
      )}
      {files.length > 0 && (
        <ul aria-label="Attached files">
          {files.map((a, i) => (
            <li key={`${i}-${a.file.name}`}>
              {isImageType(a.file.type) && <img src={`data:${a.file.type};base64,${a.file.data}`} alt={a.file.name} />}
              <span>{a.file.name} · {formatSize(a.size)}</span>
              <button type="button" aria-label={`Remove ${a.file.name}`} onClick={() => onRemove(i)}>×</button>
            </li>
          ))}
        </ul>
      )}
      {problem !== null && <p role="alert" className={styles.problem}>{problem}</p>}
    </div>
  );
}
