import { useEffect, useRef } from 'react';
import type { ClaudeUsage, Estimate, EstimateBody, Graph } from './contract';
import { RUN_ICON, blockTitle, blockWorker, runWords } from './labels';
import { optionalBlocks, stageBlocks, startBody, startEstimateBody, type StartDraft } from './start';
import { useEstimate } from './EstimateLine';
import { StageModels } from './StageModels';
import { NO_BUDGET, budgetOf } from './budget';
import { BudgetFields } from './BudgetFields';
import { TicketField, useCursorAtEnd, useTicketTask, type TicketApi } from './LinearTicket';
import { DailyStartGuard } from './BudgetPauseCard';
import { ConductorChoice } from './ConductorChoice';
import { conductRefusal } from './conduct';
import { SaveAccount, useAccounts } from './AccountPicker';
import { DEFAULT_ACCOUNT, defaultChoice, otherAccount, projectChoice, workSeatLine, type Preset } from './accounts';
import styles from './DetailPanel.module.css';

export interface StartPanelProps {
  graph: Graph;
  draft: StartDraft;
  onChange: (draft: StartDraft) => void;
  /** E4 is on its way, or written and its run-started not yet arrived. */
  sending: boolean;
  /** The server's refusal, and the parameter or optional block it names (null: none of them). `anyway`: E4's 409 while
   *  the week is ahead of its pace (api.md §32.5), shown under Start with Start anyway. */
  error: { field: string | null; message: string; anyway?: boolean } | null;
  /** Above 0 when the panel opened by itself with nothing focused: Start takes the focus. */
  focusFirst: number;
  onClose: () => void;
  /** `anyway`: E4 with `daily_budget: false` (api.md §32.5). */
  onStart: (anyway?: boolean) => void;
  /** E38 (api.md §23.3): each stage's agent-file model and effort, for the fold "Model / effort per stage" (§24.6). */
  estimate?: (body: EstimateBody) => Promise<Estimate>;
  /** E44, E40, E45 (api.md §28.8): "From a ticket…" above the parameters; absent, no such field. */
  tickets?: TicketApi;
  /** Above 0 when the run header's model words were clicked: the general model picker takes the focus. */
  focusModel?: number;
  /** E33's reading (api.md §32.4), for the words of a daily budget refusal. */
  usage?: ClaudeUsage | null;
  /** Where the run's account comes from (api.md §45.2): the pipeline's saved one (E15), the project's (E13), or
   *  `default`; null while E15 is read. */
  accountPreset?: Preset | null;
  /** The work-seat line's "Save for this pipeline…" (api.md §45.11): E84, any pipeline; null clears. Rejects with the
   *  server's words. Absent, no such button. */
  onPipelineAccount?: (account: string | null) => Promise<void>;
  /** "Set for this project…": E83; null clears. Absent, no such button. */
  onProjectAccount?: (account: string | null) => Promise<void>;
  /** The project's own account (E13), what "Set for this project…" shows first. */
  projectAccount?: string | null;
  /** An account's reading (api.md §45.6): a daily budget refusal's words for a run on another account than `default`. */
  usageOf?: (account: string) => ClaudeUsage | null;
}

/** A ready run (api.md E4): its parameters, a switch per optional block, and Start. No structure editing. */
export function StartPanel({
  graph, draft, onChange, sending, error, focusFirst, onClose, onStart, estimate, tickets, focusModel = 0, usage = null, accountPreset = null, onPipelineAccount, usageOf, onProjectAccount, projectAccount = null,
}: StartPanelProps) {
  const accounts = useAccounts();
  const seat = accounts && accountPreset ? workSeatLine([...accounts], accountPreset, draft.account) : null;
  const other = accounts && accountPreset ? otherAccount([...accounts], accountPreset.id) : null;
  const runAccountId = draft.account ?? accountPreset?.id ?? 'default';
  const runUsage = accounts && runAccountId !== 'default' && usageOf ? usageOf(runAccountId) : usage;
  const start = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusFirst > 0) start.current?.focus();
  }, [focusFirst]);

  const fieldError = (name: string) =>
    error?.field === name ? <p role="alert" className={styles.error}>{error.message}</p> : null;
  const setValue = (name: string, value: string) => onChange({ ...draft, values: { ...draft.values, [name]: value } });
  const setOn = (id: string, on: boolean) =>
    onChange({ ...draft, skipped: on ? draft.skipped.filter((s) => s !== id) : [...draft.skipped, id] });
  // A ticket (api.md §26.8, §28.8): its line goes into the `task` parameter, the ref into E4's `ticket`.
  const latest = useRef(draft);
  latest.current = draft;
  const task = graph.parameters.find((p) => p.name === 'task' && p.kind === 'text')?.name ?? null;
  const [taskBox, toTaskEnd] = useCursorAtEnd();
  const putTicket = useTicketTask(
    () => (task === null ? null : latest.current.values[task] ?? ''),
    (text) => {
      if (task === null) return;
      latest.current = { ...latest.current, values: { ...latest.current.values, [task]: text } };
      onChange(latest.current);
    },
    toTaskEnd,
  );
  const optional = optionalBlocks(graph);
  const budgetDraft = draft.budget ?? NO_BUDGET;
  // Claude conducts (api.md §34.4): what it cannot take is said before Start, in the server's words.
  const body = startBody(graph, draft);
  const conductProblem = draft.conductor === 'session'
    ? conductRefusal(graph, { stages: body.stages !== undefined, budget: body.budget !== undefined }) : null;
  const budgetProblem = budgetOf(budgetDraft).problem ?? conductProblem;
  // The rows are the run's own stages (its graph is the truth); E38 gives what each one's agent file says.
  const estimated = useEstimate(estimate, startEstimateBody(graph, draft));
  const values = new Map(Object.entries(draft.values));
  const rows = stageBlocks(graph).map((b) => {
    const known = estimated?.stages.find((s) => s.block === b.id);
    return {
      block: b.id, performer: blockWorker(b, null, values), model: known?.model ?? null, effort: known?.effort ?? null,
      off: draft.skipped.includes(b.id),
    };
  });

  return (
    <aside className={styles.panel} data-panel aria-label={`Start ${graph.pipeline}`}>
      <header className={styles.head}>
        <h2>start {graph.pipeline}</h2>
        <button type="button" onClick={onClose} aria-label="Close">×</button>
      </header>
      <p className={styles.status}>
        <span aria-hidden="true">{RUN_ICON.ready}</span> {runWords('ready')}
      </p>
      <form
        className={styles.startForm}
        onSubmit={(ev) => {
          ev.preventDefault();
          if (budgetProblem === null) onStart();
        }}
        onKeyDown={(ev) => {
          if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
            ev.preventDefault();
            if (budgetProblem === null) onStart();
          }
        }}
      >
        {tickets && (
          <TicketField
            api={tickets}
            onTicket={(ticket, ref) => {
              const { ticket: _was, ...rest } = latest.current;
              latest.current = ref === null ? rest : { ...rest, ticket: ref };
              onChange(latest.current);
              putTicket(ticket);
            }}
          />
        )}
        {graph.parameters.length > 0 && <h3>Parameters</h3>}
        {graph.parameters.map((p) => (
          <label key={p.name} className={styles.field}>
            <span>{p.name}</span>
            {p.kind === 'text' ? (
              <textarea
                ref={p.name === task ? taskBox : undefined}
                rows={3}
                value={draft.values[p.name] ?? ''}
                onChange={(ev) => setValue(p.name, ev.target.value)}
              />
            ) : (
              <input type="text" value={draft.values[p.name] ?? ''} onChange={(ev) => setValue(p.name, ev.target.value)} />
            )}
            {fieldError(p.name)}
          </label>
        ))}
        {optional.length > 0 && <h3>Optional blocks</h3>}
        {optional.map((b) => (
          <label key={b.id} className={styles.switch}>
            <input
              type="checkbox"
              role="switch"
              checked={!draft.skipped.includes(b.id)}
              onChange={(ev) => setOn(b.id, ev.target.checked)}
            />
            <span>{blockTitle(b)}</span>
            {fieldError(b.id)}
          </label>
        ))}
        {graph.pipeline !== 'solo' && (
          <ConductorChoice
            value={draft.conductor ?? 'tako'}
            refused={conductRefusal(graph, { stages: false, budget: false })}
            problem={conductProblem}
            onChange={(conductor) => onChange({ ...draft, conductor })}
          />
        )}
        <StageModels
          rows={rows}
          choices={draft.stages ?? {}}
          onChange={(stages) => onChange({ ...draft, stages })}
          general={draft.general ?? {}}
          onGeneral={(general) => onChange({ ...draft, general })}
          focusGeneral={focusModel}
          account={accounts && accountPreset ? {
            accounts, preset: accountPreset, value: draft.account,
            onChange: (account) => {
              const { account: _was, ...rest } = draft;
              onChange(account === undefined ? rest : { ...rest, account });
            },
          } : undefined}
        />
        <BudgetFields draft={budgetDraft} onChange={(budget) => onChange({ ...draft, budget })} problem={budgetOf(budgetDraft).problem} />
        {error && error.field === null && !error.anyway && <p role="alert" className={styles.error}>{error.message}</p>}
        <button ref={start} type="submit" className={styles.start} disabled={sending || budgetProblem !== null}>Start</button>
        {seat !== null && (
          <p className={styles.workSeat} data-work-seat>
            <span>{seat}</span>
            {other && <button type="button" onClick={() => onChange({ ...draft, account: other.id })}>Use {other.name}</button>}
            {accounts && onPipelineAccount && (
              <SaveAccount
                opener="Save for this pipeline…" label={`Saved account of ${graph.pipeline}`} accounts={accounts}
                value={accountPreset?.from === 'pipeline' ? accountPreset.id : undefined} onSave={onPipelineAccount}
                inherit={projectChoice(accounts, projectAccount)} inheritId={projectAccount ?? DEFAULT_ACCOUNT}
              />
            )}
            {accounts && onProjectAccount && (
              <SaveAccount
                opener="Set for this project…" label="Account for the project" accounts={accounts} value={projectAccount ?? undefined}
                inherit={defaultChoice(accounts)} inheritId={DEFAULT_ACCOUNT}
                onSave={onProjectAccount}
              />
            )}
          </p>
        )}
        {error?.anyway && (
          <DailyStartGuard usage={runUsage} refusal={error.message} disabled={sending || budgetProblem !== null} onAnyway={() => onStart(true)} />
        )}
      </form>
    </aside>
  );
}
