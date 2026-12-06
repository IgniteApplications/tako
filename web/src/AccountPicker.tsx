import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { Account } from './contract';
import { accountLabel, manyAccounts, pickerLabel } from './accounts';

/** E80 as last read (api.md §45.7), for every picker and mark; null before it answers, and from a server before it. */
export const AccountsContext = createContext<readonly Account[] | null>(null);

/** The accounts when there are two or more (api.md §45.11 "One account: nothing changes"); else null, and no account
 *  item shows. */
export function useAccounts(): readonly Account[] | null {
  const list = useContext(AccountsContext);
  return manyAccounts(list) && list ? list : null;
}

const INHERIT = '#inherit';

/** `[Private · Max ▾]` (api.md §45.11). An account that is not logged in is greyed out with "not logged in": a run there
 *  would fail before its first call (§45.10). `value` undefined: the first option, `inherit`'s words. An id the registry
 *  no longer has stays shown by its id. */
export function AccountPicker({ label, accounts, value, inherit, inheritId, onChange, disabled = false, title, autoFocus = false }: {
  label: string;
  accounts: readonly Account[];
  value: string | undefined;
  /** The first option's words ("Work (pipeline)", "as for the run"); absent, no such option. */
  inherit?: string;
  /** The account the first option stands for: it is not listed again (one account, once), unless it is the value. */
  inheritId?: string;
  onChange: (id: string | undefined) => void;
  disabled?: boolean;
  /** Why it is greyed out, when it is. */
  title?: string;
  autoFocus?: boolean;
}) {
  const known = value === undefined || accounts.some((a) => a.id === value);
  return (
    <select
      aria-label={label}
      disabled={disabled}
      title={title}
      autoFocus={autoFocus}
      value={value ?? INHERIT}
      onChange={(ev) => onChange(ev.target.value === INHERIT ? undefined : ev.target.value)}
    >
      {inherit !== undefined && <option value={INHERIT}>{inherit}</option>}
      {accounts.filter((a) => inherit === undefined || a.id !== inheritId || a.id === value).map((a) => (
        <option key={a.id} value={a.id} disabled={!a.loggedIn}>
          {pickerLabel(a)}{a.loggedIn ? '' : ' · not logged in'}
        </option>
      ))}
      {/* A saved id the registry no longer has (E85): shown, so the row says what its runs will refuse. */}
      {!known && <option value={value}>{accountLabel(accounts, value)}</option>}
    </select>
  );
}

/** "Save for this pipeline…" and "Set for this project…" (api.md §45.11): a quiet button that opens one picker in its
 *  place, focused; a choice saves at once (E84, E83) and closes it. Escape closes it and gives the focus back. */
export function SaveAccount({ opener, label, accounts, value, onSave, inherit, inheritId }: {
  opener: string;
  label: string;
  accounts: readonly Account[];
  /** The "nothing saved" choice's words, "Project's account (Work)", and the account it stands for. */
  inherit: string;
  inheritId: string;
  /** What is saved now; undefined: nothing. */
  value: string | undefined;
  /** Rejects with the server's words. */
  onSave: (id: string | null) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useEffect(() => {
    if (!open && back.current) {
      back.current = false;
      button.current?.focus();
    }
  }, [open]);
  const close = () => {
    back.current = true;
    setOpen(false);
  };
  if (!open) {
    return <button ref={button} type="button" onClick={() => { setError(null); setOpen(true); }}>{opener}</button>;
  }
  return (
    <span
      onKeyDown={(ev) => {
        if (ev.key !== 'Escape') return;
        ev.stopPropagation();
        close();
      }}
    >
      <AccountPicker
        label={label}
        accounts={accounts}
        value={value}
        inherit={inherit}
        inheritId={inheritId}
        disabled={sending}
        autoFocus
        onChange={(id) => {
          setSending(true);
          setError(null);
          onSave(id ?? null).then(
            () => {
              setSending(false);
              close();
            },
            (err: unknown) => {
              setSending(false);
              setError(err instanceof Error ? err.message : String(err));
            },
          );
        }}
      />
      {error !== null && <span role="alert"> {error}</span>}
    </span>
  );
}
