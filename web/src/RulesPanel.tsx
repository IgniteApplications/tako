import { useCallback, useEffect, useRef, useState } from 'react';
import type { RuleSwitchName, RuleSwitches, RulesAnswer, RulesBody } from './contract';
import type { RulesApi } from './data';
import { STOPPED, shownError } from './presence';
import { useAgain } from './useBack';
import {
  CHANGED_WORDS, NEW_RUNS, RULES_TOP_LINE, SWITCH_ACTIONS, SWITCH_ORDER, fromWords, ruleGroups, rowsHeading,
  type RuleView,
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
  /** After E67 changed a switch: New run's lines read again. */
  onChanged?: () => void;
}

/** The Rules panel (api.md §40.7): every rule the run, or a new run, is under, Enforced first, then Advice only; then the
 *  two switches for new runs, for you and for the project. */
export function RulesPanel({ api, project, projectName, projectPath = null, chat = false, run, nameOf, onClose, onChanged }: RulesPanelProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const [shown, setShown] = useState<{ answer: RulesAnswer | null; error: string | null }>({ answer: null, error: null });
  const readBack = useAgain(shown.error === STOPPED);
  /** Bumped after E67: a new run's rows follow the switches; a run's are frozen and stay. */
  const [changes, setChanges] = useState(0);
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
          <h3 className={styles.heading}>{rowsHeading(run, answer.frozen, chat, projectName)}</h3>
          {answer.problem !== null && <p role="alert" className={styles.problem}>{answer.problem}</p>}
          {ruleGroups(answer, { projectPath, projectName, nameOf }).map((g) => (
            <section key={g.title} aria-label={g.title}>
              <h4>{g.title}</h4>
              {g.rows.length > 0 && (
                <ul className={styles.rows}>
                  {g.rows.map((r) => <Rule key={r.key} row={r} />)}
                </ul>
              )}
              {g.sub && (
                <section aria-label={g.sub.title}>
                  <h5 className={styles.sub}>{g.sub.title}</h5>
                  <ul className={styles.rows}>
                    {g.sub.rows.map((r) => <Rule key={r.key} row={r} />)}
                  </ul>
                </section>
              )}
            </section>
          ))}
        </section>
      )}
      <ChangeForNewRuns api={api} project={project} projectName={projectName} onChanged={changed} />
    </aside>
  );
}

function Rule({ row }: { row: RuleView }) {
  const foot = [row.where, row.source].filter((x) => x !== null && x !== '');
  return (
    <li className={styles.row}>
      {row.label !== null && <span className={styles.text}>{row.label}: </span>}
      <span className={row.code ? styles.code : styles.text}>{row.text}</span>
      {row.changed && <> <span className={styles.changed}>{CHANGED_WORDS}</span></>}
      {row.caveat !== null && <p className={styles.caveat}>{row.caveat}</p>}
      {foot.length > 0 && (
        <p className={styles.muted}>
          {row.where !== null && <>{row.where}{row.source !== '' && ' · '}</>}
          {row.source !== '' && <span className={row.sourceIsPath ? styles.code : undefined}>{row.source}</span>}
        </p>
      )}
    </li>
  );
}

/** "New runs": per switch, For me and For <project> (E67), and Reset for the project (E67 `null`). Both
 *  values from E66: without `project` the personal one, with it what the project resolves to. */
function ChangeForNewRuns({ api, project, projectName, onChanged }: {
  api: RulesApi; project: string; projectName: string; onChanged?: () => void;
}) {
  const [now, setNow] = useState<{ mine: RuleSwitches; project: RuleSwitches } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const readBack = useAgain(error === STOPPED);
  const read = useCallback(
    () => Promise.all([api.read(null, null), api.read(project, null)]).then(([m, p]) => setNow({ mine: m.switches, project: p.switches })),
    [api, project],
  );
  useEffect(() => {
    let live = true;
    Promise.all([api.read(null, null), api.read(project, null)]).then(
      ([m, p]) => live && setNow({ mine: m.switches, project: p.switches }),
      (err: unknown) => live && setError(message(err)),
    );
    return () => {
      live = false;
    };
  }, [api, project, readBack]);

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
          key={name} name={name} mine={now.mine} project={now.project} projectName={projectName} sending={sending}
          onMine={(on) => set({ scope: 'mine', [name]: on })}
          onProject={(on) => set({ scope: 'project', project, [name]: on })}
        />
      ))}
    </section>
  );
}

function SwitchToggles({ name, mine, project, projectName, sending, onMine, onProject }: {
  name: RuleSwitchName; mine: RuleSwitches; project: RuleSwitches; projectName: string; sending: boolean;
  onMine: (on: boolean) => void; onProject: (on: boolean | null) => void;
}) {
  const m = mine[name];
  const p = project[name];
  return (
    <fieldset className={styles.switch} aria-label={SWITCH_ACTIONS[name]}>
      <legend>{SWITCH_ACTIONS[name]}</legend>
      <span className={styles.line}>
        <label>
          <input type="checkbox" role="switch" checked={m.on} disabled={sending} onChange={(ev) => onMine(ev.target.checked)} />
          {' '}For me
        </label>{' '}
        <span className={styles.muted}>{fromWords(m.from, projectName)}</span>
      </span>
      <span className={styles.line}>
        <label>
          <input type="checkbox" role="switch" checked={p.on} disabled={sending} onChange={(ev) => onProject(ev.target.checked)} />
          {' '}For {projectName}
        </label>{' '}
        <span className={styles.muted}>{fromWords(p.from, projectName)}</span>{' '}
        {/* Removes the project's own value: yours (or the default) applies to new runs here. */}
        <button
          type="button"
          className={styles.reset}
          disabled={sending || p.from !== 'project'}
          aria-label={`Use mine for ${projectName}: ${SWITCH_ACTIONS[name]}`}
          onClick={() => onProject(null)}
        >
          Use mine
        </button>
      </span>
    </fieldset>
  );
}
