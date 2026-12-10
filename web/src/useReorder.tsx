// Your own order by drag and by keyboard (api.md §33.4, §33.5): one hook for tabs, rows and group heads. Pointer events
// with a 4 px start, so a click, a double click and a middle click work as before; no HTML5 drag, no library. The drop
// maths is pure (sideList.ts); here only the measuring, the gesture and the spoken line.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { dropRange, insertionAt } from './sideList';

/** How far the pointer moves, held down, before it is a drag: less is a click. */
export const DRAG_START_PX = 4;
/** How near the edge of the scrolling list the pointer scrolls it, and by how much per frame. */
const EDGE_PX = 24;
const SCROLL_PX = 8;

export interface DragItem { ref: (el: HTMLElement | null) => void; 'data-drop'?: 'before' | 'after'; 'data-dragging'?: true }
export interface DragHandle {
  onPointerDown: (ev: PointerEvent<HTMLElement>) => void;
  onPointerMove: (ev: PointerEvent<HTMLElement>) => void;
  onPointerUp: (ev: PointerEvent<HTMLElement>) => void;
  onPointerCancel: () => void;
  onClickCapture: (ev: MouseEvent<HTMLElement>) => void;
  onKeyDown: (ev: KeyboardEvent<HTMLElement>) => void;
}
export interface Reorder {
  /** The element that is measured and shows the drop line. */
  item: (id: string) => DragItem;
  /** Where the drag starts and the keys are read; the item itself for rows and tabs, the head for a group. */
  handle: (id: string) => DragHandle;
  /** "Moved to 2 of 5" after a key move, for an `aria-live` line. */
  said: string;
}

/** Edge scrolling (api.md §33.4): -px, 0 or px for a pointer at `pos` in a view from `view[0]` (below a sticky head) to
 *  `view[1]`, near one of its edges; never past the dragged item's own list (`own`: its first item's start, its last
 *  item's end), so the list stops at its own group. */
export function edgeSpeed(pos: number, view: readonly [number, number], own: readonly [number, number], edge = EDGE_PX, px = SCROLL_PX): number {
  if (pos < view[0] + edge && own[0] < view[0]) return -px;
  if (pos > view[1] - edge && own[1] > view[1]) return px;
  return 0;
}

/** `ids`: the list as shown. `parts`: per item, needs you (api.md §33.2 drop limits), or its part while sorted by priority
 *  (§48.8); none: one part. `onMove`: `id` goes to
 *  index `to` of the shown list. `limitWords`: said when a key move meets the needs-you part's edge. */
export function useReorder({ ids, parts, axis, onMove, limitWords }: {
  ids: readonly string[]; parts?: readonly (boolean | string)[]; axis: 'x' | 'y'; onMove: (id: string, to: number) => void; limitWords?: string;
}): Reorder {
  const els = useRef(new Map<string, HTMLElement>());
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const start = useRef<{ id: string; x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ id: string; at: number | null } | null>(null);
  const dragging = useRef(false);
  const suppress = useRef(false);
  const scroll = useRef<{ box: HTMLElement; speed: number; frame: number | null } | null>(null);
  const refocus = useRef<HTMLElement | null>(null);
  const [said, setSaid] = useState('');
  /** The same words again still change the live line (a no-break space comes and goes), so they are read again. */
  const say = (words: string) => setSaid((now) => (now === words ? `${words}\u00a0` : words));

  const partsOf = parts ?? ids.map(() => false);
  /** The insertion place for the pointer, held inside the item's own part (needs you or the rest); null outside its
   *  group (`data-reorder-area`, head included), where the next project's list begins (§33.2). */
  const placeFor = (id: string, pos: number): number | null => {
    const from = ids.indexOf(id);
    if (from === -1) return null;
    const rects = ids.map((x) => els.current.get(x)?.getBoundingClientRect());
    const area = els.current.get(id)?.parentElement?.closest('[data-reorder-area]')?.getBoundingClientRect();
    if (area && (axis === 'y' ? pos < area.top || pos > area.bottom : pos < area.left || pos > area.right)) return null;
    const middles = rects.map((r) => (r ? (axis === 'y' ? r.top + r.height / 2 : r.left + r.width / 2) : 0));
    const at = insertionAt(middles, pos);
    const [lo, hi] = dropRange(partsOf, from);
    return Math.max(lo, Math.min(hi, at));
  };
  /** The own list's extent along the axis: its first item's start, its last item's end. */
  const ownExtent = (): [number, number] => {
    const rects = ids.flatMap((x) => els.current.get(x)?.getBoundingClientRect() ?? []);
    if (rects.length === 0) return [0, 0];
    return axis === 'y'
      ? [Math.min(...rects.map((r) => r.top)), Math.max(...rects.map((r) => r.bottom))]
      : [Math.min(...rects.map((r) => r.left)), Math.max(...rects.map((r) => r.right))];
  };
  // The scroll step runs between pointer moves: it measures again with the latest render's list and the last position.
  const latest = useRef({ placeFor, pos: 0 });
  latest.current.placeFor = placeFor;
  const stopScroll = () => {
    const s = scroll.current;
    if (s?.frame != null) cancelAnimationFrame(s.frame);
    scroll.current = null;
  };
  const end = () => {
    start.current = null;
    dragging.current = false;
    stopScroll();
    setDrag(null);
  };
  /** Near the edge of the list that scrolls, it scrolls, frame by frame, until the pointer leaves the edge. */
  const edgeScroll = (el: HTMLElement, pos: number) => {
    const box = scroller(el, axis);
    const r = box?.getBoundingClientRect();
    const size = r ? (axis === 'y' ? r.height : r.width) : 0;
    if (!box || !r || size === 0) return stopScroll();
    const view = visible(box, r, axis);
    const speed = edgeSpeed(pos, view, ownExtent());
    if (speed === 0) return stopScroll();
    if (scroll.current) {
      scroll.current.speed = speed;
      return;
    }
    const s = { box, speed, frame: null as number | null };
    scroll.current = s;
    const step = () => {
      if (scroll.current !== s) return;
      // Its own list's end is in view: no further.
      const own = ownExtent();
      const view = visible(s.box, s.box.getBoundingClientRect(), axis);
      if ((s.speed < 0 && own[0] >= view[0]) || (s.speed > 0 && own[1] <= view[1])) {
        scroll.current = null;
        return;
      }
      if (axis === 'y') s.box.scrollTop += s.speed;
      else s.box.scrollLeft += s.speed;
      // The rows moved under a still pointer: the drop line follows.
      const id = start.current?.id;
      if (id !== undefined) setDrag({ id, at: latest.current.placeFor(id, latest.current.pos) });
      s.frame = requestAnimationFrame(step);
    };
    s.frame = requestAnimationFrame(step);
  };

  // Escape puts it back.
  const active = drag !== null;
  useEffect(() => {
    if (!active) return;
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      suppress.current = true;
      end();
    };
    // The release or the cancel never reached the item (it left the page mid-drag, the window lost the focus): no drag
    // stays behind, holding Escape.
    const lost = () => end();
    // A grabbing hand over the whole page while it drags (no grip on the items).
    document.documentElement.setAttribute('data-reordering', '');
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerup', lost);
    window.addEventListener('pointercancel', lost);
    window.addEventListener('blur', lost);
    return () => {
      document.documentElement.removeAttribute('data-reordering');
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerup', lost);
      window.removeEventListener('pointercancel', lost);
      window.removeEventListener('blur', lost);
    };
  }, [active]);
  useEffect(() => stopScroll, []);
  // A key move re-renders the list: the focus stays on the moved item.
  useLayoutEffect(() => {
    const el = refocus.current;
    refocus.current = null;
    if (el && el.isConnected && document.activeElement !== el) el.focus();
  });

  const item = (id: string): DragItem => {
    let ref = refs.current.get(id);
    if (!ref) {
      ref = (el) => {
        if (el) els.current.set(id, el);
        else els.current.delete(id);
      };
      refs.current.set(id, ref);
    }
    const out: DragItem = { ref };
    if (drag?.id === id) out['data-dragging'] = true;
    const at = drag?.at ?? null;
    const from = drag ? ids.indexOf(drag.id) : -1;
    if (at === null || at === from || at === from + 1) return out;
    if (ids[at] === id) out['data-drop'] = 'before';
    else if (at === ids.length && ids[ids.length - 1] === id) out['data-drop'] = 'after';
    return out;
  };

  const handle = (id: string): DragHandle => ({
    onPointerDown: (ev) => {
      if (ev.button !== 0 || !ev.isPrimary) return;
      suppress.current = false;
      start.current = { id, x: ev.clientX, y: ev.clientY };
    },
    onPointerMove: (ev) => {
      const s = start.current;
      if (!s || s.id !== id) return;
      // The button was let go where the item did not hear it: a hover is never a drag.
      if ((ev.buttons & 1) === 0) {
        end();
        return;
      }
      if (!dragging.current) {
        if (Math.hypot(ev.clientX - s.x, ev.clientY - s.y) < DRAG_START_PX) return;
        dragging.current = true;
        // Only now: a capture from the press would send the click to this element instead of the button under it.
        try {
          ev.currentTarget.setPointerCapture(ev.pointerId);
        } catch {
          // Not captured (an old browser, jsdom): the moves still reach it while the pointer is over it.
        }
      }
      ev.preventDefault();
      const pos = axis === 'y' ? ev.clientY : ev.clientX;
      latest.current.pos = pos;
      setDrag({ id, at: placeFor(id, pos) });
      edgeScroll(ev.currentTarget, pos);
    },
    onPointerUp: (ev) => {
      const s = start.current;
      if (!s || s.id !== id || !dragging.current) {
        start.current = null;
        // After Escape: only the click of this release is swallowed, never a later one (Enter on a focused button).
        if (suppress.current) window.setTimeout(() => (suppress.current = false), 0);
        return;
      }
      // Ids, not indexes: rows that moved underneath (the 5 s poll) do not move the wrong one.
      const at = placeFor(id, axis === 'y' ? ev.clientY : ev.clientX);
      const from = ids.indexOf(id);
      end();
      // The click that follows this release is the drop, not a click on the row; the next one is a click again.
      suppress.current = true;
      window.setTimeout(() => {
        suppress.current = false;
      }, 0);
      if (at === null || from === -1) return;
      const to = at > from ? at - 1 : at;
      if (to !== from) onMove(id, to);
    },
    onPointerCancel: end,
    onClickCapture: (ev) => {
      if (!suppress.current) return;
      suppress.current = false;
      ev.preventDefault();
      ev.stopPropagation();
    },
    onKeyDown: (ev) => {
      if (!ev.altKey || !ev.shiftKey || ev.ctrlKey || ev.metaKey || typing(ev.target)) return;
      const step = axis === 'y'
        ? (ev.key === 'ArrowUp' ? -1 : ev.key === 'ArrowDown' ? 1 : 0)
        : (ev.key === 'ArrowLeft' ? -1 : ev.key === 'ArrowRight' ? 1 : 0);
      if (step === 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      const from = ids.indexOf(id);
      const [lo, hi] = dropRange(partsOf, from);
      const to = from + step;
      if (from === -1 || to < 0 || to > ids.length - 1) return;
      // Inside the list but past its part: why it does not move, said once.
      if (to < lo || to > hi - 1) {
        if (limitWords) say(limitWords);
        return;
      }
      if (ev.target instanceof HTMLElement) refocus.current = ev.target;
      onMove(id, to);
      say(`Moved to ${to + 1} of ${ids.length}`);
    },
  });

  return { item, handle, said };
}

/** `useReorder` where a hook cannot go: inside a list's `map`. */
export function Reorderable({ children, ...props }: Parameters<typeof useReorder>[0] & { children: (r: Reorder) => ReactNode }) {
  return <>{children(useReorder(props))}</>;
}

/** A text field or an editor: there Alt+Shift+arrows select words (api.md §33.5). */
function typing(t: EventTarget): boolean {
  // A checkbox types nothing: a to-do's moves from its box too (api.md §48.8).
  const field = t instanceof HTMLInputElement && t.type !== 'checkbox';
  return t instanceof HTMLElement && (t.isContentEditable || field || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement);
}

/** The part of `box` (its rect `r`) that shows the list: below a sticky head (the side column's), along `axis`. */
function visible(box: HTMLElement, r: DOMRect, axis: 'x' | 'y'): [number, number] {
  if (axis === 'x') return [r.left, r.right];
  const sticky = [...box.children].find((c) => getComputedStyle(c).position === 'sticky');
  return [r.top + (sticky?.getBoundingClientRect().height ?? 0), r.bottom];
}

/** The nearest ancestor that scrolls along `axis`. */
function scroller(el: HTMLElement, axis: 'x' | 'y'): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p)[axis === 'y' ? 'overflowY' : 'overflowX'];
    if ((o === 'auto' || o === 'scroll') && (axis === 'y' ? p.scrollHeight > p.clientHeight : p.scrollWidth > p.clientWidth)) return p;
  }
  return null;
}
