// The Spend view (api.md §43.7, ADR-042): Tako's estimated share of the weekly window per project and per agent, asked
// from E74 on open, on a range switch and every 60 s while the page is visible. Every number is the server's.
import { Fragment, useEffect, useId, useState, type ReactNode } from 'react';
import { SPEND_RANGES, type Spend, type SpendRange } from './contract';
import {
  ESTIMATE_NOTE, RANGE_WORDS, SPEND_FAILED, SPEND_POLL_MS, agentName, agentWords, gapsLine, projectWords, sortSpend, spendHead,
  type SpendRowWords, type SpendSort,
} from './spend';
import styles from './Spend.module.css';
import { useAccounts } from './AccountPicker';
import { DEFAULT_ACCOUNT } from './accounts';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Opens on This week; mount it anew to open it again (api.md §43.7). With two or more accounts, an account switch at the
 *  top (api.md §45.6): each account's spend against its own window; `default` first, as E74 counts it without one. */
export function SpendView({ load, pollMs = SPEND_POLL_MS, initialAccount = DEFAULT_ACCOUNT }: {
  load: (range: SpendRange, account?: string) => Promise<Spend>; pollMs?: number;
  /** The account it opens on: the usage box's Spend link of that account's block (api.md §45.11). */
  initialAccount?: string;
}) {
  const accounts = useAccounts();
  const [account, setAccount] = useState<string>(initialAccount);
  const [range, setRange] = useState<SpendRange>('week');
  const [answer, setAnswer] = useState<Spend | null>(null);
  /** The latest This week answer's outside share: the other ranges say the bias by it (they have no outside part). */
  const [weekOutside, setWeekOutside] = useState<number | null>(null);
  const [error, setError] = useState<{ range: SpendRange; account: string; text: string } | null>(null);
  const [sort, setSort] = useState<SpendSort>('spend');
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let live = true;
    let asking = false;
    const ask = () => {
      if (asking || document.visibilityState !== 'visible') return;
      asking = true;
      (account === DEFAULT_ACCOUNT ? load(range) : load(range, account))
        .then(
          (s) => {
            if (!live) return;
            setAnswer(s);
            if (s.range.name === 'week' && (s.account ?? DEFAULT_ACCOUNT) === account) setWeekOutside(s.outside?.share ?? null);
            setError(null);
          },
          (err: unknown) => live && setError({ range, account, text: `${SPEND_FAILED} ${message(err)}` }),
        )
        .finally(() => {
          asking = false;
        });
    };
    ask();
    const timer = setInterval(ask, pollMs);
    document.addEventListener('visibilitychange', ask);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [load, range, account, pollMs]);

  // An answer or a refusal for another range or account is not shown under this one's switch.
  const shown = answer !== null && answer.range.name === range && (answer.account ?? DEFAULT_ACCOUNT) === account ? answer : null;
  const problem = error !== null && error.range === range && error.account === account ? error.text : null;
  const gaps = shown === null ? null : gapsLine(shown.gaps);
  const fold = (id: string) =>
    setFolded((f) => {
      const next = new Set(f);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <section className={styles.view} aria-label="Spend">
      {accounts && (
        <div className={styles.switch} role="group" aria-label="Account">
          {accounts.filter((a) => a.loggedIn).map((a) => (
            <button
              key={a.id}
              type="button"
              aria-pressed={account === a.id}
              onClick={() => {
                setAccount(a.id);
                setWeekOutside(null);
              }}
            >
              {a.name}
            </button>
          ))}
        </div>
      )}
      <div className={styles.switch} role="group" aria-label="Range">
        {SPEND_RANGES.map((r) => (
          <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{RANGE_WORDS[r]}</button>
        ))}
      </div>
      {shown && <Headline spend={shown} weekOutside={weekOutside} />}
      {shown && shown.projects.length > 0 && (
        <>
          <div className={styles.switch} role="group" aria-label="Sort">
            <span className={styles.muted}>Sort</span>
            <button type="button" aria-pressed={sort === 'spend'} onClick={() => setSort('spend')}>Spend</button>
            <button type="button" aria-pressed={sort === 'name'} onClick={() => setSort('name')}>Name</button>
          </div>
          <ul className={styles.projects} aria-label="Spend by project">
            {sortSpend(shown.projects, sort).map((p) => {
              const open = !folded.has(p.project);
              return (
                <li key={p.project}>
                  <Row
                    words={projectWords(p, shown.tako.cost, range)}
                    name={
                      <button type="button" className={`${styles.name} ${styles.project}`} aria-expanded={open} onClick={() => fold(p.project)}>
                        <span aria-hidden="true">{open ? '▾' : '▸'}</span> {p.name}
                      </button>
                    }
                  />
                  {open && (
                    <ul className={styles.agents} aria-label={`${p.name} by agent`}>
                      {p.agents.map((a) => (
                        <li key={a.agent}>
                          <Row words={agentWords(a, range)} name={<span className={styles.name}>{agentName(a.agent)}</span>} />
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {gaps !== null && <p className={styles.muted}>{gaps}</p>}
      {problem !== null && <p className={styles.problem} role="alert">{problem}</p>}
    </section>
  );
}

/** One row on two lines that never wrap: the name, the share right-aligned; under them the muted details, cut to the
 *  pane, whole on hover and on focus. */
function Row({ name, words }: { name: ReactNode; words: SpendRowWords }) {
  const details = words.details.join(' · ');
  return (
    <div className={styles.row}>
      {name}{' '}
      <span className={styles.share}>{words.main}</span>{' '}
      {details !== '' && <span className={styles.details} tabIndex={0} title={details}>{details}</span>}
    </div>
  );
}

/** Words with an explanation: shown on hover and on focus, and read as their description. */
function Note({ text, note }: { text: string; note: string | null }) {
  const id = useId();
  if (note === null) return <span>{text}</span>;
  return (
    <span className={styles.noted}>
      <span className={styles.tip} tabIndex={0} aria-describedby={id}>{text}</span>
      <span id={id} role="tooltip" className={styles.note}>{note}</span>
    </span>
  );
}

function Headline({ spend, weekOutside }: { spend: Spend; weekOutside: number | null }) {
  const head = spendHead(spend, new Date(), weekOutside);
  return (
    <div className={styles.head}>
      <p className={styles.headline}>
        {head.parts.map((p, i) => (
          <Fragment key={p.text}>
            {i > 0 && ' · '}
            <Note text={p.text} note={p.note} />
          </Fragment>
        ))}
      </p>
      {head.bar && (
        <>
          <div className={styles.bar} aria-hidden="true">
            <span className={styles.barTako} style={{ width: `${head.bar.tako}%` }} />
            <span className={styles.barOutside} style={{ width: `${head.bar.outside}%` }} />
            <span className={styles.barFree} style={{ width: `${head.bar.free}%` }} />
          </div>
          <p className={styles.legend} aria-hidden="true">
            <span><i className={styles.barTako} /> Tako</span>
            <span><i className={styles.barOutside} /> outside Tako</span>
            <span><i className={styles.barFree} /> free</span>
          </p>
        </>
      )}
      {head.price !== null && (
        <p className={styles.muted}>
          {head.price} · <Note text="an estimate" note={ESTIMATE_NOTE} />
          {head.bias !== null && ` · ${head.bias}`}
          {head.rough && <> · <Note text="rough" note={head.rough.note} /></>}
        </p>
      )}
      {head.split !== null && <p className={styles.muted}>{head.split}</p>}
    </div>
  );
}
