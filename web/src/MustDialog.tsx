import { useEffect, useId, useRef, useState } from 'react';
import type { MustPreview, MustTemplate, RuleScope } from './contract';
import type { RulesApi } from './data';
import {
  CANNOT, DUPLICATE, MAKE_MUST, NEW_RUNS, STAYS_ADVICE, TEMPLATE_CHOICES, TYPE_LINE, pickOf, suggestWords, switchDoesWords, switchOfChoice, textParts, whenWords,
  type MustChoice,
} from './rules';
import styles from './Rules.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
/** E68 runs again once typing stops this long (api.md §41.8). */
export const SUGGEST_AFTER_MS = 600;

const isTemplate = (c: MustChoice | null): c is MustTemplate => c !== null && c !== 'cannot' && c !== 'commit-guard' && c !== 'co-author';

/** Make it a must (api.md §41.8), under the advice row it was opened from: the line, E68's pick in a menu of five
 *  templates and Cannot be enforced, the value, E69's preview (words, rules, stages, limit), the scope, then save.
 *  Every sentence of the preview is the server's. */
export function MustDialog({ api, project, projectName, line: first, inRun, chat = false, onClose, onSaved, onSwitched }: {
  api: RulesApi; project: string; projectName: string;
  /** The row's own line (a boundary), or '' (an instructions file: type the one line). */
  line: string;
  /** Opened from a run's rules: "This run keeps its rules."; `chat`: the run is a chat. */
  inRun: boolean;
  chat?: boolean;
  onClose: () => void;
  onSaved: () => void;
  /** Ask before commits was turned on from here (E67). */
  onSwitched: () => void;
}) {
  const name = useId();
  const [line, setLine] = useState(first);
  const [choice, setChoice] = useState<MustChoice | null>(null);
  const [value, setValue] = useState('');
  const [scope, setScope] = useState<RuleScope>('project');
  /** E68's last answer: its `why`, its cost, and what it picked (null: nothing usable). */
  const [suggested, setSuggested] = useState<{ why: string | null; cost: number; pick: MustChoice | null } | null>(null);
  const [preview, setPreview] = useState<{ answer: MustPreview | null; error: string | null }>({ answer: null, error: null });
  const [guardOn, setGuardOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The user picked a template or typed a value since the line last changed: E68's pick, slower, no longer preselects. */
  const chose = useRef(false);
  /** After Turn on, the focus goes to the line that says it is on: the button it was on is gone. */
  const guardLine = useRef<HTMLParagraphElement>(null);
  const turnedOn = useRef(false);
  useEffect(() => {
    if (guardOn && turnedOn.current) {
      turnedOn.current = false;
      guardLine.current?.focus();
    }
  }, [guardOn]);

  // E68 on open, then 600 ms after typing stops; a later line's answer wins.
  useEffect(() => {
    chose.current = false;
    if (line.trim() === '') return undefined;
    const wait = line === first ? 0 : SUGGEST_AFTER_MS;
    let live = true;
    const timer = setTimeout(() => {
      api.suggest(project, line.trim()).then(
        (s) => {
          if (!live) return;
          const pick = pickOf(s);
          setSuggested({ why: s.why, cost: s.cost, pick: pick.choice });
          if (chose.current) return;
          setChoice(pick.choice);
          if (pick.value !== null) setValue(pick.value);
        },
        (err: unknown) => live && setSuggested({ why: message(err), cost: 0, pick: null }),
      );
    }, wait);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, project, line, first]);

  // E69 dry_run on every change of template, value, scope or line. The last preview goes at once: it is of other
  // values, and saving under it would confirm words the user did not see.
  const from = line.trim() === '' ? null : line.trim();
  useEffect(() => {
    setPreview({ answer: null, error: null });
    if (!isTemplate(choice) || value.trim() === '') return undefined;
    let live = true;
    const body = { template: choice, value: value.trim(), from, dryRun: true };
    api.must(scope === 'project' ? { scope, project, ...body } : { scope, ...body }).then(
      (answer) => live && setPreview({ answer, error: null }),
      (err: unknown) => live && setPreview({ answer: null, error: message(err) }),
    );
    return () => {
      live = false;
    };
  }, [api, project, choice, value, scope, from]);

  // A switch already does it (Ask before commits, Remove co-author line): whether it is on, to offer Turn on. The
  // co-author answer hides the scope: it is about this project's switch.
  const switchName = switchOfChoice(choice);
  const switchScope: RuleScope = choice === 'co-author' ? 'project' : scope;
  useEffect(() => {
    setGuardOn(null);
    if (switchName === null) return undefined;
    let live = true;
    api.read(switchScope === 'project' ? project : null, null).then(
      (a) => live && setGuardOn(a.switches[switchName].on),
      (err: unknown) => live && setError(message(err)),
    );
    return () => {
      live = false;
    };
  }, [api, project, switchScope, switchName]);

  const save = () => {
    if (!isTemplate(choice)) return;
    setBusy(true);
    setError(null);
    const body = { template: choice, value: value.trim(), from, dryRun: false };
    api.must(scope === 'project' ? { scope, project, ...body } : { scope, ...body }).then(
      (answer) => {
        setBusy(false);
        if (answer.duplicate) setPreview({ answer, error: null });
        else onSaved();
      },
      (err: unknown) => {
        setBusy(false);
        setError(message(err));
      },
    );
  };
  const turnOnGuard = () => {
    if (switchName === null) return;
    setBusy(true);
    setError(null);
    const on = { [switchName]: true };
    api.set(switchScope === 'project' ? { scope: switchScope, project, ...on } : { scope: switchScope, ...on }).then(
      (switches) => {
        setBusy(false);
        turnedOn.current = true;
        setGuardOn(switches[switchName].on);
        onSwitched();
      },
      (err: unknown) => {
        setBusy(false);
        setError(message(err));
      },
    );
  };

  const pick = (c: MustChoice) => {
    chose.current = true;
    setChoice(c);
  };
  const field = TEMPLATE_CHOICES.find((t) => t.template === choice);
  const who = switchScope === 'project' ? projectName : 'me';
  const shown = preview.answer;
  const canSave = isTemplate(choice) && shown !== null && !shown.duplicate && !busy;
  return (
    <section
      aria-label={MAKE_MUST}
      className={styles.dialog}
      // Escape closes the dialog only, never the Rules panel around it.
      onKeyDown={(ev) => {
        if (ev.key !== 'Escape' || ev.nativeEvent.isComposing) return;
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }}
    >
      <label className={styles.field}>
        <span>Line</span>
        <input type="text" autoFocus value={line} placeholder={TYPE_LINE} onChange={(ev) => setLine(ev.target.value)} />
      </label>
      {suggested !== null && suggested.cost > 0 && <p className={styles.muted}>{suggestWords(suggested.pick !== null, suggested.cost)}</p>}
      <fieldset className={styles.choices}>
        <legend>Template</legend>
        {TEMPLATE_CHOICES.map((t) => (
          <label key={t.template}>
            <input type="radio" name={`${name}-t`} checked={choice === t.template} onChange={() => pick(t.template)} /> {t.label}
          </label>
        ))}
        <label>
          <input type="radio" name={`${name}-t`} checked={choice === 'cannot'} onChange={() => pick('cannot')} /> {CANNOT}
        </label>
      </fieldset>
      {/* No usable pick: why, and nothing preselected; the menu is the way on. */}
      {choice === null && suggested?.pick === null && suggested.why !== null && <p className={styles.caveat}>{suggested.why}</p>}
      {choice === 'cannot' && (
        <p className={styles.caveat}>{suggested?.pick === 'cannot' && suggested.why ? `${suggested.why} ${STAYS_ADVICE}` : STAYS_ADVICE}</p>
      )}
      {/* Already what Ask before commits does: the switch by its name, and Turn on while it is off. */}
      {switchName !== null && guardOn === false && (
        <p className={styles.caveat}>
          {switchDoesWords(switchName, false, who)} <button type="button" disabled={busy} onClick={turnOnGuard}>Turn on</button>
        </p>
      )}
      {switchName !== null && guardOn === true && (
        <p ref={guardLine} tabIndex={-1} className={styles.caveat}>{switchDoesWords(switchName, true, who)}</p>
      )}
      {/* The co-author answer: always the server's why, what each switch does. */}
      {choice === 'co-author' && suggested?.pick === 'co-author' && suggested.why !== null && <p className={styles.muted}>{suggested.why}</p>}
      {field && (
        <label className={styles.field}>
          <span>{field.value}</span>
          <input type="text" className={styles.code} value={value} placeholder={field.example} onChange={(ev) => {
            chose.current = true;
            setValue(ev.target.value);
          }} />
        </label>
      )}
      {isTemplate(choice) && preview.error !== null && <p role="alert" className={styles.problem}>{preview.error}</p>}
      {isTemplate(choice) && shown && (
        <div className={styles.preview}>
          {/* The server's words; the user's own value (in backticks) as code. */}
          <p className={styles.caveat}>
            {textParts(shown.words).map((w, i) => (w.code ? <code key={i} className={styles.code}>{w.text}</code> : <span key={i}>{w.text}</span>))}
          </p>
          <ul className={styles.ruleList} aria-label="Exact rules">
            {shown.rules.map((r) => <li key={r} className={styles.code}>{r}</li>)}
          </ul>
          {shown.stages !== null && <p className={styles.caveat}>{shown.stages}</p>}
          {shown.limit !== null && <p className={styles.caveat}>{shown.limit}</p>}
          {shown.duplicate && <p className={styles.caveat}>{DUPLICATE}</p>}
        </div>
      )}
      {choice !== 'co-author' && <fieldset className={styles.choices}>
        <legend>{NEW_RUNS}</legend>
        <label>
          <input type="radio" name={`${name}-s`} checked={scope === 'project'} onChange={() => setScope('project')} /> For {projectName}
        </label>
        <label>
          <input type="radio" name={`${name}-s`} checked={scope === 'mine'} onChange={() => setScope('mine')} /> For me
        </label>
      </fieldset>}
      <p className={styles.muted}>{whenWords(inRun, chat)}</p>
      {error !== null && <p role="alert" className={styles.problem}>{error}</p>}
      <p className={styles.buttons}>
        {isTemplate(choice) && <button type="button" disabled={!canSave} onClick={save}>{MAKE_MUST}</button>}
        <button type="button" onClick={onClose}>Cancel</button>
      </p>
    </section>
  );
}
