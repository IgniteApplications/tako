import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Account } from './contract';
import { accountLabel, pickerLabel } from './accounts';
import styles from './App.module.css';

/** The run header's "Account: Work ▾" (api.md §45.11, maintainer 2026-12-08): always there, one account too. Its menu
 *  lists the accounts, then `actions` (New run's and Start's "Save Work for bugfix"), then Add account… and Manage
 *  accounts…. `onPick`: the header can change it (a ready run's Start
 *  account, a chat's next message); absent, the accounts show read-only, per stage when `stages` is given. Checked by
 *  ✓ and `aria-checked`, so it reads without colour. */
export function AccountChip({ accounts, label, title = null, checked, onPick, stages = null, actions = [], above = false, onAdd, onManage }: {
  accounts: readonly Account[];
  /** The account's name, or "mixed". */
  label: string;
  /** Each stage's account when mixed. */
  title?: string | null;
  /** The account in use; null when mixed. */
  checked: string | null;
  onPick?: (id: string) => void;
  /** A started run's stages and their accounts, shown read-only with two or more accounts. */
  stages?: readonly { stage: string; id: string }[] | null;
  /** Items after the accounts, each a plain menu item; `disabled`: shown greyed out, a click does nothing. */
  actions?: readonly { label: string; onSelect: () => void; disabled?: boolean }[];
  /** The menu opens upwards: the chip sits at a panel's bottom. */
  above?: boolean;
  onAdd: () => void;
  onManage: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  /** Which item takes the focus when the menu opens: the first, or the last (ArrowUp on the chip). */
  const [from, setFrom] = useState<'first' | 'last'>('first');

  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
  useEffect(() => {
    if (!open) return;
    const all = items();
    (from === 'last' ? all[all.length - 1] : all.find((el) => el.getAttribute('aria-checked') === 'true') ?? all[0])?.focus();
    // A click outside closes it; Escape closes it and gives the focus back to the chip.
    const onDown = (ev: MouseEvent) => {
      if (ev.target instanceof Node && !wrap.current?.contains(ev.target)) setOpen(false);
    };
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, from]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const run = (f: () => void) => {
    close();
    f();
  };
  /** Arrows, Home and End move between the items, round; Tab leaves and closes. */
  const onMenuKey = (ev: KeyboardEvent<HTMLDivElement>) => {
    if (ev.key === 'Tab') {
      setOpen(false);
      return;
    }
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = ev.key === 'ArrowDown' ? (at + 1) % all.length
      : ev.key === 'ArrowUp' ? (at - 1 + all.length) % all.length
      : ev.key === 'Home' ? 0
      : ev.key === 'End' ? all.length - 1
      : null;
    if (to === null) return;
    ev.preventDefault();
    all[to]?.focus();
  };

  const one = accounts.length < 2;
  /** With two or more, a started run lists each stage's account, read-only. */
  const perStage = !one && !onPick && stages !== null;
  return (
    <span ref={wrap} className={styles.accountChipWrap}>
      <button
        ref={button}
        type="button"
        className={styles.accountChip}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setFrom('first');
          setOpen((o) => !o);
        }}
        onKeyDown={(ev) => {
          if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
          ev.preventDefault();
          setFrom(ev.key === 'ArrowUp' ? 'last' : 'first');
          setOpen(true);
        }}
      >
        <span data-run-account title={title ?? undefined}>Account: {label}</span>
        <span aria-hidden="true"> ▾</span>
      </button>
      {open && (
        <div ref={menu} role="menu" aria-label="Claude account" className={above ? `${styles.accountMenu} ${styles.accountMenuAbove}` : styles.accountMenu} onKeyDown={onMenuKey}>
          {perStage
            ? stages.map((s) => (
                <button key={s.stage} type="button" role="menuitem" tabIndex={-1} aria-disabled="true">
                  {s.stage}: {accountLabel(accounts, s.id)}
                </button>
              ))
            : accounts.map((a) => {
                const on = a.id === checked;
                const off = !one && !a.loggedIn && !on;
                return (
                  <button
                    key={a.id}
                    type="button"
                    role="menuitemradio"
                    tabIndex={-1}
                    aria-checked={on}
                    aria-disabled={off || (!onPick && !on) || undefined}
                    onClick={() => {
                      if (off || (!onPick && !on)) return;
                      run(() => {
                        if (onPick && !on) onPick(a.id);
                      });
                    }}
                  >
                    <span className={styles.accountMenuCheck} aria-hidden="true">{on ? '✓' : ''}</span>
                    {pickerLabel(a)}{a.loggedIn || one ? '' : ' · not logged in'}
                  </button>
                );
              })}
          <hr className={styles.accountMenuRule} />
          {actions.map((a, i) => (
            <button
              key={i} type="button" role="menuitem" tabIndex={-1} aria-disabled={a.disabled || undefined}
              onClick={() => {
                if (!a.disabled) run(a.onSelect);
              }}
            >
              {a.label}
            </button>
          ))}
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => run(onAdd)}>Add account…</button>
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => run(onManage)}>Manage accounts…</button>
        </div>
      )}
    </span>
  );
}
