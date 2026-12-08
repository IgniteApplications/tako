import { createContext, useContext, useState } from 'react';
import type { Account } from './contract';
import { accountLabel, manyAccounts, pickerLabel } from './accounts';
import { AccountChip } from './AccountChip';

/** E80 as last read (api.md §45.7), for every picker and mark; null before it answers, and from a server before it. */
export const AccountsContext = createContext<readonly Account[] | null>(null);

/** The accounts when there are two or more (api.md §45.11 "One account: nothing changes"); else null, and no account
 *  item shows. */
export function useAccounts(): readonly Account[] | null {
  const list = useContext(AccountsContext);
  return manyAccounts(list) && list ? list : null;
}

/** A chat run's account for its next message (api.md §45.8) when the run header's chip picks it: one control, not two. */
export interface ChatAccountChoice { block: string; chosen: string | undefined; choose: (id: string | undefined) => void }
export const ChatAccountContext = createContext<ChatAccountChoice | null>(null);

/** The chat's chosen account, its setter, and `inHeader`: the run header's chip picks it, so the chat shows no picker of
 *  its own. Else (a pipeline stage's chat) the chat keeps its own choice and picker. */
export function useChatAccount(block: string): { chosen: string | undefined; choose: (id: string | undefined) => void; inHeader: boolean } {
  const shared = useContext(ChatAccountContext);
  const [own, setOwn] = useState<string | undefined>(undefined);
  return shared?.block === block
    ? { chosen: shared.chosen, choose: shared.choose, inHeader: true }
    : { chosen: own, choose: setOwn, inHeader: false };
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

/** One of the run chip's saves (api.md §45.11): "Save Work for bugfix" (E84) or "Set Work for Tako" (E83), the account the
 *  chip shows. */
export interface SaveChoice {
  /** The verb and what it saves for: "Save" and the pipeline's name, "Set" and the project's. */
  verb: 'Save' | 'Set';
  target: string;
  /** What is saved now; undefined: nothing. The same as the chip: greyed out, "Saved for bugfix". */
  value: string | undefined;
  /** Rejects with the server's words. */
  onSave: (id: string) => Promise<void>;
}

/** New run's and Start's "Account: Work ▾" (maintainer 2026-12-08), the run header's chip: a pick sets this run's account
 *  (`undefined`: the preset, no change); with two or more accounts its menu also has `saves`, each saving the account the
 *  chip shows at once (E84, E83); a refusal shows the server's words under the chip. The focus goes back to the chip. */
export function RunAccountChip({ accounts, preset, value, onPick, saves, onAdd, onManage, className }: {
  /** E80's list, one account too. */
  accounts: readonly Account[];
  preset: string;
  value: string | undefined;
  onPick: (id: string | undefined) => void;
  saves: readonly SaveChoice[];
  onAdd: () => void;
  onManage: () => void;
  className?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const id = value ?? preset;
  /** Only an account the registry has can be saved. */
  const name = accounts.find((a) => a.id === id)?.name ?? null;
  const save = (s: SaveChoice) => {
    setError(null);
    s.onSave(id).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };
  return (
    <div className={className} data-account-line>
      <AccountChip
        accounts={accounts} label={accountLabel(accounts, id)} checked={id} above onAdd={onAdd} onManage={onManage}
        onPick={(to) => {
          setError(null);
          onPick(to === preset ? undefined : to);
        }}
        actions={manyAccounts(accounts) && name !== null
          ? saves.map((s) => s.value === id
            ? { label: `Saved for ${s.target}`, onSelect: () => {}, disabled: true }
            : { label: `${s.verb} ${name} for ${s.target}`, onSelect: () => save(s) })
          : []}
      />
      {error !== null && <span role="alert"> {error}</span>}
    </div>
  );
}
