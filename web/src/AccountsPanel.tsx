import { useEffect, useRef, useState } from 'react';
import type { Account } from './contract';
import type { AccountsApi } from './data';
import { DEFAULT_ACCOUNT, accountRow } from './accounts';
import { shownError } from './presence';
import styles from './DetailPanel.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The words under a login command (api.md §45.11). */
export const LOGIN_HINT = 'Run this once in a terminal, then press Check.';

/** Accounts… (api.md §45.11), from the usage line's ⋯ and New run's project settings: each account as
 *  `name · email · plan`, "not logged in" when so, and what E82 found wrong in the server's words. [Rename] per account
 *  and [Add account…]: a name, then the one terminal command that logs it in, with [Copy] and [Check]. [Remove] (E85)
 *  with a confirm, never on the default. E82 runs when it opens; `onChange` gets every new list, so the pickers follow. */
const clipboard = (text: string): Promise<void> =>
  typeof navigator !== 'undefined' && navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('No clipboard here.'));

export function AccountsPanel({ api, onChange, onClose, copy = clipboard, addAsked = 0 }: {
  api: AccountsApi;
  /** Counts "Add account…" from the run header's chip: above 0, Add's name field shows and takes the focus. */
  addAsked?: number;
  onChange: (accounts: Account[]) => void;
  onClose: () => void;
  /** The clipboard; a test passes its own. */
  copy?: (text: string) => Promise<void>;
}) {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The account whose name is being changed, and the name typed. */
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  /** Add account…: the name typed; null while closed. */
  const [adding, setAdding] = useState<string | null>(addAsked > 0 ? '' : null);
  const addField = useRef<HTMLInputElement>(null);
  /** Add was asked for: its field takes the focus once it shows (after the heading's, on open). */
  const focusAdd = useRef(addAsked > 0);
  const askedAdd = useRef(addAsked);
  useEffect(() => {
    if (addAsked === askedAdd.current) return;
    askedAdd.current = addAsked;
    if (addAsked === 0) return;
    focusAdd.current = true;
    setAdding((a) => a ?? '');
  }, [addAsked]);
  /** The account just added: its login command shows first. */
  const [added, setAdded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const changed = useRef(onChange);
  changed.current = onChange;

  const show = (list: Account[]) => {
    setAccounts(list);
    changed.current(list);
  };
  /** One request at a time; refused, the server's words under the list. */
  const send = (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    work().catch((err: unknown) => setError(message(err))).finally(() => setBusy(false));
  };
  useEffect(() => {
    if (!focusAdd.current) heading.current?.focus();
    // E82 for all of them when the panel opens (api.md §45.7); E80 first, so the list shows while it checks.
    let live = true;
    // E80 answering after E82 would put back the unchecked list: it fills only an empty panel.
    api.list().then((l) => live && setAccounts((was) => was ?? l), () => {});
    api.check().then((l) => live && show(l), (err: unknown) => live && setError(message(err)));
    return () => {
      live = false;
    };
  }, [api]);

  useEffect(() => {
    if (!focusAdd.current || !addField.current) return;
    focusAdd.current = false;
    addField.current.focus();
  });
  /** After Rename's Save or Cancel, the focus goes back to that row's Rename, never the page body. */
  const backToRename = useRef<string | null>(null);
  useEffect(() => {
    const id = backToRename.current;
    if (id === null) return;
    const button = [...document.querySelectorAll<HTMLElement>('[data-account]')].find((li) => li.dataset.account === id)?.querySelector<HTMLElement>('[data-rename]');
    if (!button) return;
    backToRename.current = null;
    button.focus();
  });
  const stopRenaming = (id: string) => {
    backToRename.current = id;
    setRenaming(null);
  };
  const check = (id: string) => send(async () => show(await api.check(id)));
  const rename = (id: string, name: string) =>
    send(async () => {
      await api.save({ id, name });
      show(await api.list());
      stopRenaming(id);
    });
  /** Added: the focus goes into the new account's row, to its Copy (the next thing to do). */
  const focusAdded = useRef<string | null>(null);
  useEffect(() => {
    const id = focusAdded.current;
    if (id === null) return;
    const copyButton = [...document.querySelectorAll<HTMLElement>('[data-account]')].find((li) => li.dataset.account === id)?.querySelector<HTMLElement>('[data-copy]');
    if (!copyButton) return;
    focusAdded.current = null;
    copyButton.focus();
  });
  const add = (name: string) =>
    send(async () => {
      const a = await api.save({ name });
      show(await api.list());
      setAdding(null);
      setAdded(a.id);
      focusAdded.current = a.id;
    });
  /** Remove asked for: the row shows its confirm (api.md §45.7 E85). */
  const [removing, setRemoving] = useState<string | null>(null);
  /** Keep (or Escape): the confirm goes and that row's Remove takes the focus back. */
  const backToRemove = useRef<string | null>(null);
  useEffect(() => {
    const id = backToRemove.current;
    if (id === null) return;
    const button = [...document.querySelectorAll<HTMLElement>('[data-account]')].find((li) => li.dataset.account === id)?.querySelector<HTMLElement>('[data-remove]');
    if (!button) return;
    backToRemove.current = null;
    button.focus();
  });
  const keepAccount = (id: string) => {
    backToRemove.current = id;
    setRemoving(null);
  };
  const remove = (id: string) =>
    send(async () => {
      show(await api.remove(id));
      setRemoving(null);
      heading.current?.focus();
    });
  // The opener (the usage line's ⋯) takes the focus back when the panel closes; read in the first render, before the
  // heading takes the focus.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null));
  useEffect(() => () => {
    if (opener?.isConnected) opener.focus();
  }, [opener]);

  /** In the registry's order: the default first, new accounts after it (api.md §45.1). */
  const ordered = accounts ?? [];
  return (
    <aside className={styles.panel} data-panel aria-label="Accounts">
      <header className={styles.head}>
        <h2 ref={heading} tabIndex={-1}>Accounts</h2>
        <button type="button" onClick={onClose} aria-label="Close">×</button>
      </header>
      <ul className={styles.accounts} aria-label="Claude accounts">
        {ordered.map((a) => (
          <li key={a.id} data-account={a.id}>
            {renaming?.id === a.id ? (
              <form
                className={styles.accountRename}
                onSubmit={(ev) => {
                  ev.preventDefault();
                  rename(a.id, renaming.name);
                }}
              >
                <input
                  aria-label={`Name of ${a.name}`} value={renaming.name} autoFocus onChange={(ev) => setRenaming({ id: a.id, name: ev.target.value })}
                  onKeyDown={(ev) => {
                    if (ev.key !== 'Escape') return;
                    ev.stopPropagation();
                    stopRenaming(a.id);
                  }}
                />
                <button type="submit" disabled={busy}>Save</button>
                <button type="button" onClick={() => stopRenaming(a.id)}>Cancel</button>
              </form>
            ) : (
              <p className={styles.accountLine}>
                {/* One run of text, "·" bound to the name: a narrow panel never starts a line with it. */}
                <span data-account-name>
                  {accountRow(a)}{a.id === DEFAULT_ACCOUNT ? ' (default)' : ''}
                  {!a.loggedIn && <span className={styles.accountOff}>{'\u00a0· not logged in'}</span>}
                </span>
                <button type="button" className={styles.quietLink} data-rename aria-label={`Rename ${a.name}`} onClick={() => setRenaming({ id: a.id, name: a.name })}>
                  Rename
                </button>
                {/* Never the default: it is Claude Code's own login (api.md §45.1). */}
                {a.id !== DEFAULT_ACCOUNT && removing !== a.id && (
                  <button type="button" className={styles.quietLink} data-remove aria-label={`Remove ${a.name}`} onClick={() => setRemoving(a.id)}>Remove</button>
                )}
              </p>
            )}
            {removing === a.id && (
              <p
                className={styles.accountRename}
                role="group"
                aria-label={`Remove ${a.name}?`}
                onKeyDown={(ev) => {
                  // Escape cancels the confirm only; the panel stays and Remove takes the focus back.
                  if (ev.key !== 'Escape') return;
                  ev.stopPropagation();
                  keepAccount(a.id);
                }}
              >
                <span>Remove {a.name}? Its login folder stays. Pipelines and projects saved on it will not start until another is saved.</span>
                <button type="button" disabled={busy} autoFocus onClick={() => remove(a.id)}>Remove {a.name}</button>
                <button type="button" onClick={() => keepAccount(a.id)}>Keep</button>
              </p>
            )}
            {a.problem !== null && <p className={styles.error}>{a.problem}</p>}
            {(!a.loggedIn || a.id === added) && (
              <div className={styles.accountLogin}>
                <code>{a.login}</code>
                <button
                  type="button"
                  data-copy
                  aria-label={`Copy the login command of ${a.name}`}
                  onClick={() => void copy(a.login).then(() => setCopied(a.id), () => setCopied(null))}
                >
                  {copied === a.id ? 'Copied' : 'Copy'}
                </button>
                <button type="button" aria-label={`Check ${a.name}`} disabled={busy} onClick={() => check(a.id)}>Check</button>
                <p className={styles.hint}>{LOGIN_HINT}</p>
              </div>
            )}
          </li>
        ))}
      </ul>
      {adding === null ? (
        <button type="button" onClick={() => setAdding('')}>Add account…</button>
      ) : (
        <form
          className={styles.accountRename}
          onSubmit={(ev) => {
            ev.preventDefault();
            if (adding.trim() !== '') add(adding.trim());
          }}
        >
          {/* A visible label and no placeholder: a grey example name read as a value already there. */}
          <label className={styles.accountName}>
            Name
            <input
              ref={addField} aria-label="Account name" value={adding} autoFocus onChange={(ev) => setAdding(ev.target.value)}
              onKeyDown={(ev) => {
                if (ev.key !== 'Escape') return;
                ev.stopPropagation();
                setAdding(null);
              }}
            />
          </label>
          <button type="submit" disabled={busy || adding.trim() === ''}>Add</button>
          <button type="button" onClick={() => setAdding(null)}>Cancel</button>
        </form>
      )}
      {shownError(error) && <p role="alert" className={styles.error}>{error}</p>}
    </aside>
  );
}
