// `#` in a message box (api.md §39.5), and the box a click on a snippet inserts into (§39.4). One hook on three boxes:
// the chat message, New run's Task and More information; never the builder.
import {
  createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type DragEvent, type KeyboardEvent, type ReactNode, type RefObject,
} from 'react';
import type { ClaudeCommand, Snippet } from './contract';
import type { SnippetApi } from './data';
import {
  PICKER_SNIPPETS, SEARCH_MS, boxTrigger, firstLine, insertAt, insertCommand, matchingCommands, openTrigger, pickerKey, pickerPlace,
} from './snippets';
import styles from './Snippets.module.css';

/** A message box a snippet can go into: at its cursor (or over its selection), and it takes the focus. `shown`: it is on
 *  the page and not put away (New run hidden for the builder). */
export interface SnippetBox { insert(text: string): void; shown(): boolean }

/** Before any box was used, a click goes to the one in view: the chat's message box first, then New run's Task. */
export type BoxPlace = 'chat' | 'task';

/** What the page shares with the Snippets view, the boxes and the chat (api.md §39.4). */
export interface SnippetHub {
  api: SnippetApi;
  /** The active tab's project and run: the chat box's picker (E65's `run`) and Save as snippet. */
  project: string | null;
  run: string | null;
  projectName: (id: string) => string;
  /** The last message box used: a click on a snippet inserts there. */
  last: { current: SnippetBox | null };
  /** The boxes a click may fall back to, by place (`BoxPlace`). */
  boxes: { current: Map<SnippetBox, BoxPlace> };
  /** A snippet written outside the view (Save as snippet): the view reads E59 again. */
  saved: () => void;
}

export const SnippetsContext = createContext<SnippetHub | null>(null);
export const useSnippetHub = () => useContext(SnippetsContext);

/** Where a click on a snippet inserts: the last box used while it shows, else the chat's box in view, else New run's Task. */
export function clickTarget(hub: Pick<SnippetHub, 'last' | 'boxes'>): SnippetBox | null {
  const last = hub.last.current;
  if (last !== null && last.shown()) return last;
  const shown = [...hub.boxes.current].filter(([b]) => b.shown());
  return shown.find(([, p]) => p === 'chat')?.[0] ?? shown.find(([, p]) => p === 'task')?.[0] ?? null;
}

type Row = { kind: 'snippet'; snippet: Snippet } | { kind: 'command'; command: ClaudeCommand };

/** The tag of a row: `mine` or `project`. */
export function ScopeTag({ scope }: { scope: Snippet['scope'] }) {
  return <span className={styles.tag}>{scope}</span>;
}

/** `#` + a letter at a word's start opens a picker above the box; ↑ ↓ move, Enter or Tab insert (Enter never sends
 *  while it is open), Escape closes and keeps the `#query`. A snippet replaces `#query`; with `commands` (the chat box
 *  only) a command removes it and goes to the message's start as `/name `. The box's own key handler calls `keyDown`
 *  first and stops when it answers true. Without a hub (no server), nothing opens. */
export function useSnippetPicker({ ref, value, setValue, project, run = null, commands = false, place, onDrop }: {
  ref: RefObject<HTMLTextAreaElement | null>;
  value: string;
  setValue: (text: string) => void;
  /** E59's and E65's project; null: personal snippets only, no commands. */
  project: string | null;
  run?: string | null;
  commands?: boolean;
  /** A click on a snippet before any box was used goes to this box when it is in view. */
  place?: BoxPlace;
  /** The box's own drop handler (files), run first. */
  onDrop?: (ev: DragEvent<HTMLTextAreaElement>) => void;
}): {
  keyDown: (ev: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  boxProps: {
    'aria-autocomplete': 'list'; 'aria-controls': string | undefined; 'aria-activedescendant': string | undefined;
    onSelect: () => void; onFocus: () => void; onBlur: () => void; onDrop: (ev: DragEvent<HTMLTextAreaElement>) => void;
  };
  picker: ReactNode;
} {
  const hub = useSnippetHub();
  const api = hub?.api ?? null;
  /** The cursor while the box has the focus and nothing is selected; null otherwise. */
  const [cursor, setCursor] = useState<number | null>(null);
  /** The `#` Escape closed the picker at. */
  const [closedAt, setClosedAt] = useState<number | null>(null);
  // Closed only while that `#query` stays: gone (sent, cleared, a space typed), a later `#` at the same place opens again.
  if (closedAt !== null && cursor !== null && boxTrigger(value, cursor, commands)?.start !== closedAt) setClosedAt(null);
  const trigger = api !== null && cursor !== null ? openTrigger(value, cursor, closedAt, commands) : null;
  const query = trigger?.query ?? null;
  /** A leading `/query` lists commands only; E59 is asked for `#query`. */
  const slash = trigger?.kind === '/';
  const snippetQuery = slash ? null : query;
  const latest = useRef({ value, setValue });
  latest.current = { value, setValue };
  /** Where the cursor goes once the inserted text is drawn. */
  const caret = useRef<number | null>(null);

  const [found, setFound] = useState<Snippet[] | null>(null);
  useEffect(() => {
    if (api === null || snippetQuery === null) {
      setFound(null);
      return;
    }
    const q = snippetQuery;
    let live = true;
    const timer = setTimeout(() => {
      api.list(project, q).then(
        (l) => live && setFound(l.snippets.slice(0, PICKER_SNIPPETS)),
        () => live && setFound([]),
      );
    }, SEARCH_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, project, snippetQuery]);

  // E65 once per project and run, the first time the picker opens in the chat box.
  const commandsKey = commands && project !== null ? `${project}\u0000${run ?? ''}` : null;
  const [listed, setListed] = useState<{ key: string; list: ClaudeCommand[] } | null>(null);
  const wantCommands = api !== null && commandsKey !== null && query !== null && listed?.key !== commandsKey;
  useEffect(() => {
    if (!wantCommands || api === null || project === null || commandsKey === null) return;
    let live = true;
    api.commands(project, run).then(
      (list) => live && setListed({ key: commandsKey, list }),
      () => live && setListed({ key: commandsKey, list: [] }),
    );
    return () => {
      live = false;
    };
  }, [wantCommands, api, project, run, commandsKey]);

  const rows: Row[] = query === null ? [] : [
    ...(slash ? [] : found ?? []).map((snippet): Row => ({ kind: 'snippet', snippet })),
    ...(commandsKey !== null && listed?.key === commandsKey ? matchingCommands(listed.list, query) : []).map((command): Row => ({ kind: 'command', command })),
  ];
  // Opens once E59 answered for this `#`, so the snippets never come in above a row already marked.
  const open = trigger !== null && (slash || found !== null) && rows.length > 0;
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [query]);
  const shown = Math.min(active, Math.max(rows.length - 1, 0));
  const listId = useId();
  /** On the side of the box with more room in its panel (within the window), no taller than that room. */
  const [placed, setPlaced] = useState<{ below: boolean; maxHeight: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    const panel = el.closest('[data-panel]')?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const area = { top: Math.max(panel?.top ?? 0, 0), bottom: Math.min(panel?.bottom ?? window.innerHeight, window.innerHeight) };
    const next = pickerPlace(r, area);
    setPlaced((p) => (p && p.below === next.below && p.maxHeight === next.maxHeight ? p : next));
  }, [open, ref, rows.length]);

  const choose = (row: Row) => {
    if (trigger === null || cursor === null) return;
    const r = row.kind === 'snippet' ? insertAt(value, trigger.start, cursor, row.snippet.text) : insertCommand(value, trigger, cursor, row.command.name);
    caret.current = r.cursor;
    setValue(r.text);
  };

  /** The cursor as the box has it now; null while it has no focus or a selection. */
  const track = () => {
    const el = ref.current;
    setCursor(el && document.activeElement === el && el.selectionStart === el.selectionEnd ? el.selectionStart : null);
  };
  // Inserted text drawn: the cursor after it, in the box; after any change, the cursor as it is now.
  useLayoutEffect(() => {
    const el = ref.current;
    const at = caret.current;
    if (el && at !== null) {
      caret.current = null;
      el.focus();
      el.setSelectionRange(at, at);
    }
    track();
  }, [value]);

  /** This box for a click on a snippet in the view (api.md §39.4): at its cursor, or over its selection. */
  const box = useMemo<SnippetBox>(() => ({
    shown() {
      const el = ref.current;
      return el !== null && el.isConnected && el.closest('[hidden]') === null;
    },
    insert(text) {
      const el = ref.current;
      if (!el) return;
      const { value: now, setValue: set } = latest.current;
      const r = insertAt(now, el.selectionStart, el.selectionEnd, text);
      caret.current = r.cursor;
      if (r.text === now) el.focus();
      else set(r.text);
    },
  }), [ref]);
  // Unmounted, the box is no target any more. On `last` (App's one ref), not `hub`: the hub is a new object whenever the
  // page's runs change, and that must not forget the box.
  const last = hub?.last ?? null;
  useEffect(() => () => {
    if (last && last.current === box) last.current = null;
  }, [last, box]);
  const boxes = hub?.boxes ?? null;
  useEffect(() => {
    if (!boxes || place === undefined) return;
    boxes.current.set(box, place);
    return () => void boxes.current.delete(box);
  }, [boxes, box, place]);

  const keyDown = (ev: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || trigger === null) return false;
    const move = pickerKey(ev.key, shown, rows.length, { shift: ev.shiftKey, composing: ev.nativeEvent.isComposing });
    if (move.kind === 'none') return false;
    ev.preventDefault();
    ev.stopPropagation();
    if (move.kind === 'move') setActive(move.active);
    else if (move.kind === 'insert') choose(rows[move.active]);
    else setClosedAt(trigger.start);
    return true;
  };

  const snippetRows = rows.flatMap((r, i) => (r.kind === 'snippet' ? [{ r, i }] : []));
  const commandRows = rows.flatMap((r, i) => (r.kind === 'command' ? [{ r, i }] : []));
  const option = (row: Row, i: number, body: ReactNode) => (
    <div
      key={row.kind === 'snippet' ? `s:${row.snippet.scope}/${row.snippet.name}` : `c:${row.command.scope}/${row.command.name}`}
      id={`${listId}-${i}`}
      role="option"
      aria-selected={i === shown}
      className={styles.option}
      // The box keeps the focus: the list is its own.
      onMouseDown={(ev) => ev.preventDefault()}
      onClick={() => choose(row)}
    >
      {body}
    </div>
  );
  const picker = open ? (
    <div
      role="listbox"
      id={listId}
      aria-label="Insert"
      className={`${styles.picker} ${placed?.below ? styles.below : ''}`}
      style={placed ? { maxHeight: placed.maxHeight } : undefined}
    >
      {snippetRows.length > 0 && (
        <div role="group" aria-label="Snippets">
          <div className={styles.pickerHead} aria-hidden="true">Snippets</div>
          {snippetRows.map(({ r, i }) => r.kind === 'snippet' && option(r, i, (
            <>
              <span className={styles.optionTitle}>{r.snippet.title}</span> <ScopeTag scope={r.snippet.scope} />
              <span className={styles.muted}>{firstLine(r.snippet.text)}</span>
            </>
          )))}
        </div>
      )}
      {commandRows.length > 0 && (
        <div role="group" aria-label="Claude Code commands">
          <div className={styles.pickerHead} aria-hidden="true">Claude Code commands</div>
          {commandRows.map(({ r, i }) => r.kind === 'command' && option(r, i, (
            <>
              <code className={styles.optionTitle}>{r.command.name}</code> <span className={styles.muted}>{r.command.description}</span>{' '}
              <span className={styles.kind}>{r.command.kind}</span> <ScopeTag scope={r.command.scope} />
            </>
          )))}
        </div>
      )}
    </div>
  ) : null;

  return {
    keyDown,
    boxProps: {
      'aria-autocomplete': 'list',
      'aria-controls': open ? listId : undefined,
      'aria-activedescendant': open ? `${listId}-${shown}` : undefined,
      onSelect: track,
      onFocus: () => {
        if (hub) hub.last.current = box;
        track();
      },
      onBlur: () => setCursor(null),
      onDrop: (ev) => {
        onDrop?.(ev);
        if (ev.defaultPrevented) return;
        // The browser drops a text drag at the pointer (api.md §39.4). Should its insertion not reach React as a change,
        // the box's text is taken as it is after the drop.
        const el = ev.currentTarget;
        setTimeout(() => {
          if (el.isConnected && el.value !== latest.current.value) latest.current.setValue(el.value);
        }, 0);
      },
    },
    picker,
  };
}
