import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge } from './Badge';
import type { DragHandle, DragItem } from './useReorder';
import styles from './App.module.css';

/** One project's group in the side column (api.md §18.4, style.md "Group head"): chevron · badge · name (path as tooltip)
 *  · count · `! N` when runs need you. The whole head toggles; `onNew` adds a "+" for New run here. `label` names it where
 *  two projects share a name (api.md §9.1); the badge stays the name's. `onRemove` adds a ⋯ menu with "Remove from list"
 *  (E34): refused, it throws the server's words, shown under the head. `onChanges` adds **Changes**: the project's main
 *  folder's git, in its tab (api.md §29.10). `drag`: the head moves the group (api.md §33.4). `onSortByActivity` and
 *  `onDefaultOrder` add their items to ⋯ while an own order is set (api.md §33.7 #4). `sortByPriority` adds the check
 *  item "Sort by priority" next to them, for the whole left list (api.md §48.8). `hidden`: a filter left nothing here. */
export function SideGroup({
  name, label = name, path, count, needs, open, onToggle, onNew, onRemove, onChanges, drag, onSortByActivity, sortWords = 'Sort by activity', onDefaultOrder,
  sortByPriority, hidden, children,
}: {
  name: string; label?: string; path: string; count: number | null; needs: number; open: boolean;
  onToggle: () => void; onNew?: () => void; onRemove?: () => Promise<void>; onChanges?: () => void;
  drag?: { item: DragItem; handle: DragHandle }; onSortByActivity?: () => void; onDefaultOrder?: () => void; children: ReactNode;
  /** The words of `onSortByActivity`'s item: "Default order" for pipelines, which E15 lists by name, not by activity. */
  sortWords?: string;
  sortByPriority?: SortByPriority;
  hidden?: boolean;
}) {
  return (
    <section className={styles.group} aria-label={label} data-reorder-area hidden={hidden} {...drag?.item}>
      <GroupHead
        name={name} label={label} path={path} count={count} needs={needs} open={open} onToggle={onToggle} onNew={onNew} onRemove={onRemove} onChanges={onChanges}
        handle={drag?.handle} onSortByActivity={onSortByActivity} sortWords={sortWords} onDefaultOrder={onDefaultOrder} sortByPriority={sortByPriority}
      />
      {open && <div className={styles.groupBody}>{children}</div>}
    </section>
  );
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** "Sort by priority" (api.md §48.8): on or off, and the switch. */
export interface SortByPriority { on: boolean; onToggle: () => void }

function GroupHead({ name, label, path, count, needs, open, onToggle, onNew, onRemove, onChanges, handle, onSortByActivity, sortWords, onDefaultOrder, sortByPriority }: {
  name: string; label: string; path: string; count: number | null; needs: number; open: boolean;
  onToggle: () => void; onNew?: () => void; onRemove?: () => Promise<void>; onChanges?: () => void;
  handle?: DragHandle; onSortByActivity?: () => void; sortWords: string; onDefaultOrder?: () => void; sortByPriority?: SortByPriority;
}) {
  const [menu, setMenu] = useState(false);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // A click outside or Escape closes the menu; Escape gives the focus back to ⋯.
  useEffect(() => {
    if (!menu) return;
    const onDown = (ev: MouseEvent) => {
      if (ev.target instanceof Node && !menuRef.current?.contains(ev.target)) setMenu(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      setMenu(false);
      toggleRef.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [menu]);
  const remove = () => {
    if (!onRemove || sending) return;
    setSending(true);
    setRefused(null);
    // On 200 the group goes; nothing here to reset.
    onRemove().catch((err: unknown) => {
      setSending(false);
      setMenu(false);
      setRefused(message(err));
    });
  };
  const pick = (f: () => void) => {
    setMenu(false);
    toggleRef.current?.focus();
    f();
  };
  return (
    <>
      <div className={`${styles.groupHead} ${menu ? styles.groupHeadMenu : ''}`} {...handle}>
        <button type="button" className={styles.groupToggle} aria-expanded={open} title={path} onClick={onToggle}>
          <svg aria-hidden="true" className={`${styles.chevron} ${open ? styles.chevronOpen : ''}`} viewBox="0 0 12 12" width="12" height="12">
            <path d="M4.5 3 7.5 6l-3 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <Badge name={name} />
          <span className={styles.groupName}>{label}</span>
          {/* Line 2, under the name (maintainer 2026-12-09): the count and `! N`, Changes at its right; the name never cut. */}
          {(count !== null || needs > 0) && (
            <span className={styles.groupFacts}>
              {count !== null && <span className={styles.groupCount}>{count}</span>}
              {needs > 0 && <span className={styles.groupNeeds}>! {needs}<span className={styles.sep}> waiting for you</span></span>}
            </span>
          )}
        </button>
        {onChanges && (
          <button type="button" className={styles.groupChanges} aria-label={`Open Changes for ${label}`} onClick={onChanges}>Changes</button>
        )}
        {(onRemove || onSortByActivity || onDefaultOrder || sortByPriority) && (
          <div ref={menuRef} className={styles.groupMenuWrap}>
            <button
              ref={toggleRef}
              type="button"
              className={styles.groupMore}
              aria-label={`More for ${label}`}
              aria-haspopup="menu"
              aria-expanded={menu}
              onClick={() => setMenu((m) => !m)}
            >
              ⋯
            </button>
            {menu && (
              <div role="menu" aria-label={label} className={styles.groupMenu}>
                {onSortByActivity && <button type="button" role="menuitem" autoFocus onClick={() => pick(onSortByActivity)}>{sortWords}</button>}
                {sortByPriority && (
                  <button
                    type="button" role="menuitemcheckbox" aria-checked={sortByPriority.on} autoFocus={!onSortByActivity}
                    onClick={() => pick(sortByPriority.onToggle)}
                  >
                    <span aria-hidden="true" className={styles.menuCheck}>{sortByPriority.on ? '✓' : ''}</span>Sort by priority
                  </button>
                )}
                {onDefaultOrder && (
                  <button type="button" role="menuitem" autoFocus={!onSortByActivity && !sortByPriority} onClick={() => pick(onDefaultOrder)}>Default project order</button>
                )}
                {onRemove && (
                  <>
                    <button type="button" role="menuitem" autoFocus={!onSortByActivity && !onDefaultOrder && !sortByPriority} disabled={sending} onClick={remove}>
                      Remove from list
                    </button>
                    <p className={styles.groupMenuNote}>You can add it again with Add project…</p>
                  </>
                )}
              </div>
            )}
          </div>
        )}
        {onNew && <button type="button" className={styles.groupNew} aria-label={`New run in ${label}`} title="New run here" onClick={onNew}>+</button>}
      </div>
      {refused && <p role="alert" className={styles.groupError}>{refused}</p>}
    </>
  );
}
