// A ticket on a run, Linear or Jira (api.md §26.8, §28.8): the chip, the field of New run and Start, the Linear key form,
// the Jira sites form, the run header's menu.
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type RefObject } from 'react';
import type { JiraKey, JiraKeyBody, JiraSite, LinearKey, Ticket, TicketInfo, TicketSetup, Tracker } from './contract';
import {
  JIRA_TOKEN_PAGE, KEY_MASK, LINEAR_KEY_PAGE, chipWords, refOf, refreshed, rowTicketWords, ticketHref, ticketLine, ticketSite, trackerName,
  withTicketLine,
} from './linear';
import styles from './LinearTicket.module.css';

/** E44, E40 and E45: the part of the server these take. */
export interface TicketApi {
  ticketSetup(): Promise<TicketSetup>;
  ticket(ref: string): Promise<TicketInfo>;
  saveLinearKey(key: string | null): Promise<LinearKey>;
  saveJiraKey(body: JiraKeyBody): Promise<JiraKey>;
}

/** The field's label, in New run, Start and the header's Change ticket… (api.md §28.8). */
const REF_LABEL = 'Linear or Jira URL, or an id';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The chip (api.md §26.8, §28.8): `SHOP-42 · title · state ↗` as far as known, for both trackers; a link in a new tab
 *  only where `ticketHref` allows one. The state is a word, never only a colour. */
export function TicketChip({ ticket }: { ticket: Ticket }) {
  const words = chipWords(ticket);
  const href = ticketHref(ticket);
  if (href === null) return <span className={styles.chip}>{words}</span>;
  return (
    <a className={styles.chip} href={href} target="_blank" rel="noopener noreferrer" title={`Open ${ticket.id} in ${trackerName(ticket)}`}>
      {words} <span aria-hidden="true">↗</span>
    </a>
  );
}

/** The row's and the tab's words: the id, on the row with the state when known (api.md §26.8). */
export function SmallTicket({ ticket, state = false }: { ticket: Ticket; state?: boolean }) {
  return <span className={styles.small}>{state ? rowTicketWords(ticket) : ticket.id}</span>;
}

/** The key form (E40, api.md §26.8): one password field, Save, and Remove when a key is saved. The key is never shown
 *  back: the browser only learns that there is one. Not a <form>: it sits inside New run's. */
export function LinearKeyForm({ api, onSaved, onClose }: {
  api: TicketApi;
  /** E40 answered: a key saved (true) or removed (false). */
  onSaved: (key: boolean) => void;
  onClose: () => void;
}) {
  const [has, setHas] = useState<boolean | null>(null);
  const [value, setValue] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.ticketSetup().then((i) => live && setHas(i.linear.key), (err: unknown) => live && setError(message(err)));
    return () => {
      live = false;
    };
  }, [api]);
  const send = (key: string | null) => {
    if (sending) return;
    setSending(true);
    setError(null);
    api.saveLinearKey(key).then(
      (r) => {
        setSending(false);
        setValue('');
        setHas(r.key);
        onSaved(r.key);
      },
      (err: unknown) => {
        setSending(false);
        setError(message(err));
      },
    );
  };
  const typed = value.trim();
  return (
    <div className={styles.keyForm} role="group" aria-label="Linear API key">
      {has && <p className={styles.note}>A key is saved: <code>{KEY_MASK}</code></p>}
      <div className={styles.field}>
        <label>
          <span>{has ? 'New Linear API key' : 'Linear API key'}</span>
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            value={value}
            onChange={(ev) => setValue(ev.target.value)}
            onKeyDown={(ev) => {
              // Enter saves here; it never starts the run of the form around it.
              if (ev.key !== 'Enter') return;
              ev.preventDefault();
              if (typed !== '') send(typed);
            }}
          />
        </label>
      </div>
      <div className={styles.buttons}>
        <button type="button" disabled={sending || typed === ''} onClick={() => send(typed)}>Save</button>
        {has && <button type="button" disabled={sending} onClick={() => send(null)}>Remove</button>}
        <button type="button" onClick={onClose}>Close</button>
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <p className={styles.note}>
        Stored only on this computer, in ~/.tako/linear.json. Sent only to Linear.{' '}
        <a href={LINEAR_KEY_PAGE} target="_blank" rel="noopener noreferrer">Create a key in Linear ↗</a> under Settings → Security & access.
      </p>
    </div>
  );
}

/** The Jira sites form (E45, api.md §28.8): one row per saved site (site · email · Remove), then "Add a site": Site,
 *  Email, API token (a password field), Save. The token is never shown back and the field is emptied once saved: the
 *  browser only learns that a site has one. Not a <form>: it sits inside New run's. */
export function JiraKeyForm({ api, site: prefill = '', onChanged, onClose }: {
  api: TicketApi;
  /** The site the pasted URL names, filled in. */
  site?: string;
  /** E45 answered: a site saved (true) or removed (false). */
  onChanged: (saved: boolean) => void;
  onClose: () => void;
}) {
  const [sites, setSites] = useState<JiraSite[] | null>(null);
  const [site, setSite] = useState(prefill);
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    let live = true;
    api.ticketSetup().then((i) => live && setSites(i.jira), (err: unknown) => live && setError(message(err)));
    return () => {
      live = false;
    };
  }, [api, loads]);
  const send = (body: JiraKeyBody) => {
    if (sending) return;
    setSending(true);
    setError(null);
    api.saveJiraKey(body).then(
      (r) => {
        setSending(false);
        if (r.credentials) setToken('');
        setLoads((n) => n + 1);
        onChanged(r.credentials);
      },
      (err: unknown) => {
        setSending(false);
        setError(message(err));
      },
    );
  };
  const typed = { site: site.trim(), email: email.trim(), token: token.trim() };
  const complete = typed.site !== '' && typed.email !== '' && typed.token !== '';
  const save = () => {
    if (complete) send(typed);
  };
  // Enter saves here; it never starts the run of the form around it.
  const onEnter = (ev: KeyboardEvent<HTMLInputElement>) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    save();
  };
  return (
    <div className={styles.keyForm} role="group" aria-label="Jira tokens">
      {sites !== null && sites.length > 0 && (
        <ul className={styles.sites} aria-label="Saved Jira sites">
          {sites.map((s) => (
            <li key={s.site}>
              <span>{s.site} · {s.email}</span>
              <button type="button" disabled={sending} aria-label={`Remove ${s.site}`} onClick={() => send({ site: s.site, token: null })}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className={styles.subhead}>Add a site</p>
      <div className={styles.field}>
        <label>
          <span>Site</span>
          <input
            type="text" autoComplete="off" spellCheck={false} placeholder="example.atlassian.net" autoFocus={prefill === ''}
            value={site} onChange={(ev) => setSite(ev.target.value)} onKeyDown={onEnter}
          />
        </label>
        <label>
          <span>Email</span>
          <input
            type="email" autoComplete="off" spellCheck={false} autoFocus={prefill !== ''}
            value={email} onChange={(ev) => setEmail(ev.target.value)} onKeyDown={onEnter}
          />
        </label>
        <label>
          <span>API token</span>
          <input
            type="password" autoComplete="off" spellCheck={false}
            value={token} onChange={(ev) => setToken(ev.target.value)} onKeyDown={onEnter}
          />
        </label>
      </div>
      <div className={styles.buttons}>
        <button type="button" disabled={sending || !complete} onClick={save}>Save</button>
        <button type="button" onClick={onClose}>Close</button>
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <p className={styles.note}>
        Stored only on this machine, in ~/.tako/jira.json. Sent only to your site. Create a token at{' '}
        <a href={JIRA_TOKEN_PAGE} target="_blank" rel="noopener noreferrer">id.atlassian.com ↗</a> → Security → API tokens (one
        without scopes). It expires after at most a year.
      </p>
    </div>
  );
}

/** A textarea ref, and a call that puts the cursor at the end of its text once React has drawn it. */
export function useCursorAtEnd(): [RefObject<HTMLTextAreaElement | null>, () => void] {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (asked === 0 || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [asked]);
  return [ref, () => setAsked((n) => n + 1)];
}

/** The task line's bookkeeping (api.md §26.8, §28.8): the line put in last, replaced when the ticket changes, taken out when
 *  it goes. `task()` reads the task as it is now, `setTask` writes it; null when the template has no task. */
export function useTicketTask(task: () => string | null, setTask: (text: string) => void, toEnd: () => void) {
  const line = useRef<string | null>(null);
  return (ticket: Ticket | null) => {
    const now = task();
    const next = ticket === null ? null : ticketLine(ticket);
    if (now !== null) {
      setTask(withTicketLine(now, line.current, next));
      if (next !== null) toEnd();
    }
    line.current = next;
  };
}

/** "From a ticket…": the quiet link that opens the ticket field. */
export function TicketOpener({ onOpen }: { onOpen: () => void }) {
  return <button type="button" className={styles.quiet} onClick={onOpen}>From a ticket…</button>;
}

/** "From a ticket…" (api.md §28.8): one field for a Linear or Jira URL or an id. On paste, Enter or leaving it, E44
 *  reads it; the ticket shows as a chip under it. `onTicket`: the ticket and the ref as typed, or null when the field is
 *  empty or not a ticket. Without credentials for that tracker (that Jira site), a quiet line opens its form. */
export function TicketField({ api, onTicket, startOpen = false }: {
  api: TicketApi;
  onTicket: (ticket: Ticket | null, ref: string | null) => void;
  /** The field opened at once: "From a ticket…" sits elsewhere (New run's Task line, `TicketOpener`). */
  startOpen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [info, setInfo] = useState<TicketInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<Tracker | null>(null);
  /** The ref E44 was last asked about, and a count so an older answer never wins. */
  const asked = useRef<string | null>(null);
  const seq = useRef(0);

  const check = (raw: string, again = false) => {
    const ref = raw.trim();
    if (!again && ref === (asked.current ?? '')) return;
    asked.current = ref;
    const n = ++seq.current;
    if (ref === '') {
      setInfo(null);
      setError(null);
      onTicket(null, null);
      return;
    }
    api.ticket(ref).then(
      (i) => {
        if (n !== seq.current) return;
        setInfo(i);
        setError(null);
        onTicket(i.ticket, i.ticket === null ? null : ref);
      },
      (err: unknown) => {
        if (n !== seq.current) return;
        setInfo(null);
        setError(message(err));
        onTicket(null, null);
      },
    );
  };

  if (!open && !startOpen) return <TicketOpener onOpen={() => setOpen(true)} />;
  const site = info?.ticket ? ticketSite(info.ticket) : null;
  const again = () => check(text, true); // now with its title and state, or without
  return (
    <div className={styles.field}>
      <label>
        <span>{REF_LABEL}</span>
        <input
          type="text"
          autoFocus
          spellCheck={false}
          value={text}
          onChange={(ev) => setText(ev.target.value)}
          onPaste={(ev: ClipboardEvent<HTMLInputElement>) => {
            const pasted = ev.clipboardData.getData('text');
            if (pasted.trim() === '') return;
            // The field holds one ref: a paste replaces it and is read at once.
            ev.preventDefault();
            setText(pasted.trim());
            check(pasted);
          }}
          onBlur={() => check(text)}
          onKeyDown={(ev: KeyboardEvent<HTMLInputElement>) => {
            if (ev.key !== 'Enter') return;
            ev.preventDefault(); // Enter reads the ref; it never starts the run
            check(text);
          }}
        />
      </label>
      {info?.ticket && <span><TicketChip ticket={info.ticket} /></span>}
      {info?.error && <p role="status" className={styles.error}>{info.error}</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {/* No credentials, or they failed (refused, expired): the way to add them. */}
      {info && (!info.credentials || info.error !== null) && form === null && (
        <button type="button" className={styles.quiet} onClick={() => setForm(info.tracker)}>
          {info.tracker === 'linear' ? 'Add a Linear API key to see titles' : `Add a Jira token for ${site ?? 'this site'} to see titles`}
        </button>
      )}
      {form === 'linear' && (
        <LinearKeyForm
          api={api}
          onSaved={(key) => {
            setForm(null);
            if (key) again();
          }}
          onClose={() => setForm(null)}
        />
      )}
      {form === 'jira' && (
        <JiraKeyForm
          api={api}
          site={site ?? ''}
          onChanged={(saved) => {
            if (saved) setForm(null);
            again();
          }}
          onClose={() => setForm(null)}
        />
      )}
    </div>
  );
}

/** A click outside `wrap` or Escape closes; Escape gives the focus back to `toggle`. */
function useDismiss(open: boolean, close: () => void, wrap: RefObject<HTMLElement | null>, toggle: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const onDown = (ev: MouseEvent) => {
      if (ev.target instanceof Node && !wrap.current?.contains(ev.target)) close();
    };
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      close();
      toggle.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, close, wrap, toggle]);
}

type Open = null | 'menu' | 'pin' | 'key' | 'jira';

/** The run header's ticket (api.md §26.8, §28.8): the full chip, its title and state fresh from E44 when the tab opens,
 *  and a menu: Pin ticket… or Change ticket… and Remove ticket (E41, started runs only), Linear API key… and Jira tokens…; E44's error, when
 *  there is one, heads the menu. */
export function RunTicket({ ticket, started, api, onPin }: {
  /** The run's ticket as its log has it (src/linear.ts `foldTicket`). */
  ticket: Ticket | null;
  /** E41 takes only a started run; a ready run's ticket goes with Start (E4). */
  started: boolean;
  api: TicketApi;
  /** E41: a URL or id, or null to unpin. Refused, it throws the server's words. */
  onPin: (ticket: string | null) => Promise<void>;
}) {
  const [open, setOpen] = useState<Open>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** E44's answer for a ref; `again` asks once more (credentials were saved or removed). */
  const [fresh, setFresh] = useState<{ ref: string; ticket: Ticket | null; error: string | null } | null>(null);
  const [again, setAgain] = useState(0);
  const wrap = useRef<HTMLSpanElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const close = useRef(() => setOpen(null)).current;
  useDismiss(open !== null, close, wrap, toggle);

  const ref = ticket === null ? null : refOf(ticket);
  useEffect(() => {
    if (ref === null) return;
    let live = true;
    // The server's memo keeps this cheap (5 minutes); a failure leaves the log's words, and its reason heads the menu.
    api.ticket(ref).then(
      (i) => live && setFresh({ ref, ticket: i.ticket, error: i.error }),
      (err: unknown) => live && setFresh({ ref, ticket: null, error: message(err) }),
    );
    return () => {
      live = false;
    };
  }, [api, ref, again]);

  const pin = (value: string | null) => {
    if (sending) return;
    setSending(true);
    setError(null);
    onPin(value).then(
      () => {
        setSending(false);
        setOpen(null);
        setText('');
      },
      (err: unknown) => {
        setSending(false);
        setError(message(err));
      },
    );
  };
  const now = fresh !== null && fresh.ref === ref ? fresh : null;
  const shown = ticket === null ? null : refreshed(ticket, now?.ticket ?? null);
  const choose = (next: Open) => {
    setError(null);
    setOpen(next);
  };

  return (
    <span ref={wrap} className={styles.head}>
      {shown && <TicketChip ticket={shown} />}
      <button
        ref={toggle}
        type="button"
        className={styles.menuButton}
        aria-label="Ticket"
        aria-haspopup="menu"
        aria-expanded={open === 'menu'}
        onClick={() => choose(open === 'menu' ? null : 'menu')}
      >
        Ticket ▾
      </button>
      {open === 'menu' && (
        <div role="menu" aria-label="Ticket" className={styles.menu}>
          {now?.error && <p role="status" className={`${styles.error} ${styles.menuNote}`}>{now.error}</p>}
          {started && (
            <button type="button" role="menuitem" autoFocus onClick={() => choose('pin')}>
              {ticket ? 'Change ticket…' : 'Pin ticket…'}
            </button>
          )}
          {started && ticket && <button type="button" role="menuitem" disabled={sending} onClick={() => pin(null)}>Remove ticket</button>}
          <button type="button" role="menuitem" autoFocus={!started} onClick={() => choose('key')}>Linear API key…</button>
          <button type="button" role="menuitem" onClick={() => choose('jira')}>Jira tokens…</button>
        </div>
      )}
      {open === 'pin' && (
        <form
          className={`${styles.popover} ${styles.field}`}
          onSubmit={(ev) => {
            ev.preventDefault();
            if (text.trim() !== '') pin(text.trim());
          }}
        >
          <label>
            <span>{REF_LABEL}</span>
            <input type="text" autoFocus spellCheck={false} value={text} onChange={(ev) => setText(ev.target.value)} />
          </label>
          <div className={styles.buttons}>
            <button type="submit" disabled={sending || text.trim() === ''}>{ticket ? 'Change' : 'Pin'}</button>
            <button type="button" onClick={() => setOpen(null)}>Cancel</button>
          </div>
          {error && <p role="alert" className={styles.error}>{error}</p>}
        </form>
      )}
      {open === 'key' && (
        <div className={styles.popover}>
          <LinearKeyForm
            api={api}
            onSaved={() => {
              setOpen(null);
              setAgain((n) => n + 1);
            }}
            onClose={() => setOpen(null)}
          />
        </div>
      )}
      {open === 'jira' && (
        <div className={styles.popover}>
          <JiraKeyForm
            api={api}
            site={shown === null ? '' : ticketSite(shown) ?? ''}
            onChanged={(saved) => {
              if (saved) setOpen(null);
              setAgain((n) => n + 1);
            }}
            onClose={() => setOpen(null)}
          />
        </div>
      )}
      {open !== 'pin' && error && <span role="alert" className={styles.error}>{error}</span>}
    </span>
  );
}
