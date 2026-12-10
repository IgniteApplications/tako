import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { PRIORITIES, type Priority } from './contract';
import { PRIORITY_TOKENS, PRIORITY_WORDS } from './priority';
import styles from './Priority.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

const CLASS: Readonly<Record<Priority, string>> = { high: styles.prioHigh, medium: styles.prioMedium, low: styles.prioLow };

/** A level's word in its colour (api.md §48.1): the word always, so it reads without colour. */
export function PriorityWord({ level }: { level: Priority }) {
  return <span className={CLASS[level]} style={{ color: `var(${PRIORITY_TOKENS[level]})` }} data-priority={level}>{PRIORITY_WORDS[level]}</span>;
}

/** The priority picker (api.md §48.8): High, Medium, Low, None, the current one checked. Arrows move, Enter sets, Escape
 *  closes; one click sets (E86 or E88) and closes. Refused, the server's words show in it. Its opener carries
 *  `data-priority-opener`, which toggles it itself. */
export function PriorityPicker({ label, level, onSet, onClose, place = 'head' }: {
  /** The run's or pipeline's name, for the dialog's name. */
  label: string;
  level: Priority | null;
  /** E86 or E88; resolves once written. Refused, it throws the server's words. */
  onSet: (level: Priority | null) => Promise<void>;
  onClose: () => void;
  place?: 'row' | 'head';
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const choices: (Priority | null)[] = [...PRIORITIES, null];
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  const closeBack = useCallback(() => {
    onClose();
    if (opener?.isConnected) opener.focus();
  }, [onClose, opener]);

  // Opens on the current level: arrows move from there. Only when it opens.
  const [first] = useState(() => Math.max(0, choices.indexOf(level)));
  useEffect(() => buttons.current[first]?.focus(), [first]);

  useEffect(() => {
    const onDown = (ev: MouseEvent) => {
      if (ev.target instanceof Element && ev.target.closest('[data-priority-opener]')) return;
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

  const set = (to: Priority | null) => {
    if (sending) return;
    setSending(true);
    setError(null);
    onSet(to).then(closeBack, (err: unknown) => {
      setSending(false);
      setError(message(err));
    });
  };
  const onArrow = (ev: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = choices.length;
    const to = ev.key === 'ArrowDown' ? (i + 1) % n : ev.key === 'ArrowUp' ? (i - 1 + n) % n : null;
    if (to === null) return;
    ev.preventDefault();
    buttons.current[to]?.focus();
  };

  return (
    // Inside a row, a press here never starts the row's drag.
    <div
      ref={box} role="dialog" aria-label={`Priority of ${label}`} className={`${styles.picker} ${place === 'row' ? styles.underRow : ''}`}
      onPointerDown={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}
    >
      <div role="group" aria-label="Priorities">
        {choices.map((c, i) => (
          <button
            key={c ?? 'none'}
            ref={(el) => { buttons.current[i] = el; }}
            type="button"
            aria-pressed={c === level}
            disabled={sending}
            onKeyDown={(ev) => onArrow(ev, i)}
            onClick={() => set(c)}
          >
            <span aria-hidden="true" className={styles.check}>{c === level ? '✓' : ''}</span>
            {c === null ? 'None' : <PriorityWord level={c} />}
          </button>
        ))}
      </div>
      {error !== null && <p role="alert" className={styles.error}>{error}</p>}
    </div>
  );
}
