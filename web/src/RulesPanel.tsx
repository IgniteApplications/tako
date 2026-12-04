import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { RuleSwitchName, RuleSwitches, RulesAnswer, RulesBody } from './contract';
import { MustDialog } from './MustDialog';
import { Refused, type RulesApi } from './data';
import { STOPPED, shownError } from './presence';
import { useAgain } from './useBack';
import {
  CHANGED_WORDS, MADE_FOR_NEW, MAKE_MUST, NEW_RUNS, REMOVED_FOR_NEW, REMOVE_QUESTION, RULES_TOP_LINE, SWITCH_ACTIONS, SWITCH_ORDER, fromWords,
  ruleGroups, rowsHeading, textParts, type RuleView,
} from './rules';
import panel from './DetailPanel.module.css';
import styles from './Rules.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export interface RulesPanelProps {
  api: RulesApi;
  /** The E13 id, and how the UI names it. */
  project: string;
  projectName: string;
  /** The project's main folder: a source in it shows as the project sees it. */
  projectPath?: string | null;
  /** The run is a chat (Just Claude): the rows are "this chat's". */
  chat?: boolean;
  /** The run (a chat is a run) whose frozen rules show; null: what a new run in `project` would get now. */
  run: string | null;
  /** A block id as its name, for `where`. */
  nameOf?: (id: string) => string;
  onClose: () => void;
  /** After E67 changed a switch, or E69 or E70 a must: New run's lines read again. */
  onChanged?: () => void;
}

/** The Rules panel (api.md §40.7, §41.8): every rule the run, or a new run, is under, Enforced first, then Advice only;
 *  Make it a must on an advice row, Remove on a must; then the switches for new runs, for you and for the project. */
export function RulesPanel({ api, project, projectName, projectPath = null, chat = false, run, nameOf, onClose, onChanged }: RulesPanelProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const [shown, setShown] = useState<{ answer: RulesAnswer | null; error: string | null }>({ answer: null, error: null });
  const readBack = useAgain(shown.error === STOPPED);
  /** Bumped after E67: a new run's rows follow the switches; a run's are frozen and stay. After E69 and E70 always: a
   *  run's boundary lines say which were made a must. */
  const [changes, setChanges] = useState(0);
  /** Bumped when the guard is turned on from Make it a must: New runs' toggles read again. */
  const [switchesAgain, setSwitchesAgain] = useState(0);
  /** The row whose Make it a must is open; one at a time. */
  const [making, setMaking] = useState<string | null>(null);
  /** Musts E70 removed: a run keeps its frozen row, "Removed for new runs" in place of Remove. */
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  /** Rows a must was made from here: "Made a must for new runs" in place of the button. */
  const [made, setMade] = useState<ReadonlySet<string>>(new Set());
  /** A row that had the focus may be gone after E69 or E70 (a new run's rows read again): the rows' heading takes it. */
  const rowsTitle = useRef<HTMLHeadingElement>(null);
  const keepFocus = useRef(false);
  useEffect(() => {
    if (!keepFocus.current || shown.answer === null) return;
    keepFocus.current = false;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (lost) rowsTitle.current?.focus();
  }, [shown]);
  useEffect(() => {
    let live = true;
    api.read(project, run).then(
      (answer) => live && setShown({ answer, error: null }),
      (err: unknown) => live && setShown({ answer: null, error: message(err) }),
    );
    return () => {
      live = false;
    };
  }, [api, project, run, readBack, changes]);
  const changed = () => {
    if (run === null) setChanges((n) => n + 1);
    onChanged?.();
  };
  const mustChanged = () => {
    keepFocus.current = true;
    setChanges((n) => n + 1);
    onChanged?.();
  };
  const rule = (r: RuleView) => (
    <Rule
      key={r.key} row={r} api={api} project={project} removed={r.must !== null && removed.has(r.must.id)} made={made.has(r.key)}
      onRemoved={(id) => {
        setRemoved((s) => new Set([...s, id]));
        mustChanged();
      }}
      onMake={() => setMaking(making === r.key ? null : r.key)} open={making === r.key}
    >
      {making === r.key && (
        <MustDialog
          api={api} project={project} projectName={projectName} line={r.line} inRun={run !== null} chat={chat}
          onClose={() => setMaking(null)}
          onSaved={() => {
            setMade((m) => new Set([...m, r.key]));
            setMaking(null);
            mustChanged();
          }}
          onSwitched={() => {
            setSwitchesAgain((n) => n + 1);
            changed();
          }}
        />
      )}
    </Rule>
  );

  const answer = shown.answer;
  return (
    <aside className={panel.panel} data-panel aria-label={run === null ? `Rules for new runs in ${projectName}` : `Rules of ${run}`}>
      <header className={panel.head}>
        <h2 ref={heading} tabIndex={-1}>Rules</h2>
        <button type="button" onClick={onClose} aria-label="Close">×</button>
      </header>
      <p className={styles.top}>{RULES_TOP_LINE}</p>
      {shownError(shown.error) && <p role="alert" className={styles.problem}>{shown.error}</p>}
      {answer === null && shown.error === null && <p className={styles.muted}>Reading the rules…</p>}
      {answer && (
        <section aria-label={rowsHeading(run, answer.frozen, chat, projectName)} className={styles.these}>
          <h3 ref={rowsTitle} tabIndex={-1} className={styles.heading}>{rowsHeading(run, answer.frozen, chat, projectName)}</h3>
          {answer.problem !== null && <p role="alert" className={styles.problem}>{answer.problem}</p>}
          {ruleGroups(answer, { projectPath, projectName, nameOf }).map((g) => (
            <section key={g.title} aria-label={g.title}>
              <h4>{g.title}</h4>
              {g.rows.length > 0 && (
                <ul className={styles.rows}>
                  {g.rows.map(rule)}
                </ul>
              )}
              {g.sub && (
                <section aria-label={g.sub.title}>
                  <h5 className={styles.sub}>{g.sub.title}</h5>
                  <ul className={styles.rows}>
                    {g.sub.rows.map(rule)}
                  </ul>
                </section>
              )}
            </section>
          ))}
        </section>
      )}
      <ChangeForNewRuns api={api} project={project} projectName={projectName} again={switchesAgain} onChanged={changed} />
    </aside>
  );
}

/** Server words with the user's own values (in backticks) as code. */
function Words({ parts }: { parts: { text: string; code: boolean }[] }) {
  return <>{parts.map((p, i) => (p.code ? <code key={i} className={styles.code}>{p.text}</code> : <span key={i}>{p.text}</span>))}</>;
}

function Rule({ row, api, project, removed, made, onRemoved, onMake, open, children }: {
  row: RuleView; api: RulesApi; project: string; removed: boolean; made: boolean; onRemoved: (id: string) => void; onMake: () => void;
  open: boolean; children?: ReactNode;
}) {
  const item = useRef<HTMLLIElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  /** The button to focus once the next render shows it: the question's Cancel, or Remove again. */
  const focusNext = useRef<'cancel' | 'remove' | null>(null);
  const foot = [row.where, row.source].filter((x) => x !== null && x !== '');
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  /** "in N of M stages ▸" opened to the names. */
  const [showNames, setShowNames] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const must = row.must;
  const remove = () => {
    if (must === null || removing) return;
    setRemoving(true);
    setError(null);
    const gone = () => {
      // The confirming Remove goes away: the focus stays on the row, which says what happened.
      item.current?.focus();
      setAsking(false);
      onRemoved(must.id);
    };
    api.removeMust(must.id, must.scope, project).then(gone, (err: unknown) => {
      setRemoving(false);
      // 404: the file has no such must any more (another tab removed it); the rows read again.
      if (err instanceof Refused && err.status === 404) gone();
      else setError(message(err));
    });
  };
  // Make it a must closed (Cancel, Escape, saved): the focus goes back to its button, or to the row once a must was
  // made from it; never to the page.
  const make = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (wasOpen.current && !open && lost) (make.current ?? item.current)?.focus();
    wasOpen.current = open;
  }, [open]);
  useEffect(() => {
    const next = focusNext.current;
    focusNext.current = null;
    if (next === 'cancel') cancelButton.current?.focus();
    else if (next === 'remove') removeButton.current?.focus();
  }, [asking]);
  const ask = (on: boolean) => {
    focusNext.current = on ? 'cancel' : 'remove';
    setAsking(on);
  };
  return (
    <li ref={item} tabIndex={-1} className={styles.row}>
      {/* The headline is the server's plain text; a value in backticks is the user's own, as code. */}
      <span className={styles.text}><Words parts={row.parts} /></span>
      {row.changed && <> <span className={styles.changed}>{CHANGED_WORDS}</span></>}
      {row.status !== null && <p className={styles.caveat}><Words parts={textParts(row.status)} /></p>}
      {row.caveat !== null && <p className={styles.caveat}><Words parts={textParts(row.caveat)} /></p>}
      {/* The exact setting: one line, cut with an ellipsis; all of it on hover (title) or focus. */}
      {row.detail !== null && <p className={`${styles.muted} ${styles.detail}`} title={row.detail} tabIndex={0}>{row.detail}</p>}
      {row.from !== null && <p className={styles.muted}>{row.from}</p>}
      {foot.length > 0 && (
        <p className={styles.muted}>
          {row.where !== null && (
            <>
              {row.where.names === null ? row.where.line : (
                <button type="button" className={styles.where} aria-expanded={showNames} onClick={() => setShowNames((v) => !v)}>
                  {row.where.line} {showNames ? '▾' : '▸'}
                </button>
              )}
              {row.source !== '' && ' · '}
            </>
          )}
          {row.source !== '' && <span className={row.sourceIsPath ? styles.code : undefined}>{row.source}</span>}
        </p>
      )}
      {row.where !== null && row.where.names !== null && showNames && <p className={styles.muted}>{row.where.names}</p>}
      {row.canMust && !made && (
        <button ref={make} type="button" className={styles.act} aria-expanded={open} onClick={onMake}>
          {MAKE_MUST}
        </button>
      )}
      {row.canMust && made && <p className={styles.muted}>{MADE_FOR_NEW}</p>}
      {must !== null && removed && <p className={styles.muted}>{REMOVED_FOR_NEW}</p>}
      {must !== null && !removed && !asking && (
        <button ref={removeButton} type="button" className={styles.act} onClick={() => ask(true)}>Remove</button>
      )}
      {must !== null && !removed && asking && (
        <p className={styles.caveat}>
          {REMOVE_QUESTION}{' '}
          <button type="button" className={styles.act} disabled={removing} onClick={remove}>Remove</button>{' '}
          <button ref={cancelButton} type="button" className={styles.act} onClick={() => ask(false)}>Cancel</button>
        </p>
      )}
      {shownError(error) && <p role="alert" className={styles.problem}>{error}</p>}
      {children}
    </li>
  );
}

/** The two E66 reads New runs shows: yours (no project) and the project's. */
const both = (m: RulesAnswer, p: RulesAnswer) => ({
  mine: m.switches, project: p.switches, caveatOn: { mine: m.sandboxCaveatOn, project: p.sandboxCaveatOn },
});

/** "New runs": per switch, For me and For <project> (E67), and Reset for the project (E67 `null`). Both
 *  values from E66: without `project` the personal one, with it what the project resolves to. */
function ChangeForNewRuns({ api, project, projectName, again, onChanged }: {
  api: RulesApi; project: string; projectName: string; again: number; onChanged?: () => void;
}) {
  /** Each scope's switches, and its sandbox caveat for when it is on (E66's `caveat_on`: each file's allow lists). */
  const [now, setNow] = useState<{ mine: RuleSwitches; project: RuleSwitches; caveatOn: { mine: string; project: string } } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const readBack = useAgain(error === STOPPED);
  const read = useCallback(
    () => Promise.all([api.read(null, null), api.read(project, null)]).then(([m, p]) => setNow(both(m, p))),
    [api, project],
  );
  useEffect(() => {
    let live = true;
    Promise.all([api.read(null, null), api.read(project, null)]).then(
      ([m, p]) => live && setNow(both(m, p)),
      (err: unknown) => live && setError(message(err)),
    );
    return () => {
      live = false;
    };
  }, [api, project, readBack, again]);

  const set = (body: RulesBody) => {
    setSending(true);
    setError(null);
    api.set(body).then(read).then(
      () => {
        setSending(false);
        onChanged?.();
      },
      (err: unknown) => {
        setSending(false);
        setError(message(err));
      },
    );
  };

  return (
    <section aria-label={NEW_RUNS} className={styles.change}>
      <h3 className={styles.heading}>{NEW_RUNS}</h3>
      {shownError(error) && <p role="alert" className={styles.problem}>{error}</p>}
      {now && SWITCH_ORDER.map((name) => (
        <SwitchToggles
          key={name} name={name} mine={now.mine} project={now.project} caveatOn={now.caveatOn} projectName={projectName} sending={sending}
          onMine={(on) => set({ scope: 'mine', [name]: on })}
          onProject={(on) => set({ scope: 'project', project, [name]: on })}
        />
      ))}
    </section>
  );
}

function SwitchToggles({ name, mine, project, caveatOn, projectName, sending, onMine, onProject }: {
  name: RuleSwitchName; mine: RuleSwitches; project: RuleSwitches; caveatOn: { mine: string; project: string };
  projectName: string; sending: boolean;
  onMine: (on: boolean) => void; onProject: (on: boolean | null) => void;
}) {
  const m = mine[name];
  const p = project[name];
  /** The sandbox shows what it means before it goes on (api.md §41.8): any action that turns it on waits for Turn on.
   *  `send`: the E67 value the action sends (`null`: Use mine). */
  const [asking, setAsking] = useState<{ who: 'mine' | 'project'; send: true | null } | null>(null);
  const confirmFirst = name === 'sandbox';
  /** After Turn on or Cancel the line goes away: the focus goes back to the switch it was about, once E67 is done. */
  const boxes = { mine: useRef<HTMLInputElement>(null), project: useRef<HTMLInputElement>(null) };
  const refocus = useRef<'mine' | 'project' | null>(null);
  useEffect(() => {
    if (sending || refocus.current === null) return;
    boxes[refocus.current].current?.focus();
    refocus.current = null;
  });
  const done = (who: 'mine' | 'project') => {
    refocus.current = who;
    setAsking(null);
  };
  const toggle = (who: 'mine' | 'project', on: boolean) => {
    if (on && confirmFirst) setAsking({ who, send: true });
    else if (who === 'mine') onMine(on);
    else onProject(on);
  };
  /** Use mine turns the sandbox on here when yours is on and the project's own value is off. */
  const useMine = () => {
    if (confirmFirst && m.on && !p.on) setAsking({ who: 'project', send: null });
    else onProject(null);
  };
  return (
    <fieldset className={styles.switch} aria-label={SWITCH_ACTIONS[name]}>
      <legend>{SWITCH_ACTIONS[name]}</legend>
      <span className={styles.line}>
        <label>
          <input ref={boxes.mine} type="checkbox" role="switch" checked={m.on} disabled={sending} onChange={(ev) => toggle('mine', ev.target.checked)} />
          {' '}For me
        </label>{' '}
        <span className={styles.muted}>{fromWords(m.from, projectName)}</span>
      </span>
      <span className={styles.line}>
        <label>
          <input ref={boxes.project} type="checkbox" role="switch" checked={p.on} disabled={sending} onChange={(ev) => toggle('project', ev.target.checked)} />
          {' '}For {projectName}
        </label>{' '}
        <span className={styles.muted}>{fromWords(p.from, projectName)}</span>{' '}
        {/* Removes the project's own value: yours (or the default) applies to new runs here. */}
        <button
          type="button"
          className={styles.reset}
          disabled={sending || p.from !== 'project'}
          aria-label={`Use mine for ${projectName}: ${SWITCH_ACTIONS[name]}`}
          onClick={useMine}
        >
          Use mine
        </button>
      </span>
      {asking !== null && (
        <span className={styles.ask}>
          <span className={styles.caveat}>{caveatOn[asking.who]}</span>{' '}
          <button
            type="button" className={styles.act} disabled={sending}
            onClick={() => {
              done(asking.who);
              if (asking.who === 'mine') onMine(true);
              else onProject(asking.send);
            }}
          >
            Turn on {asking.who === 'mine' ? 'for me' : `for ${projectName}`}
          </button>{' '}
          <button type="button" className={styles.act} onClick={() => done(asking.who)}>Cancel</button>
        </span>
      )}
    </fieldset>
  );
}
