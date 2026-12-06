import { useEffect, useId, useMemo, useRef, useState, type ClipboardEvent, type ReactNode } from 'react';
import type { ClaudeUsage, Conductor, Estimate, EstimateBody, EstimateStage, FolderQuery, Folders, Framework, NewRunBody, Project, StageChoice, Template, Templates } from './contract';
import { Badge } from './Badge';
import { Refused } from './data';
import { runHref } from './url';
import {
  agentChoices, alsoChoices, carried, chosenIn, estimateBody, fieldLabel, missingFields, newRunBody, newRunDraft, optionChips, orderTemplates,
  otherParameters, shownAgents, templateLabel, withProjects, type NewRunDraft, type OptionTarget,
} from './newRun';
import { NO_BUDGET, budgetOf, type BudgetDraft } from './budget';
import { BudgetFields } from './BudgetFields';
import { EstimateLine, useEstimate } from './EstimateLine';
import { StageModels } from './StageModels';
import { stageAccountsField, stageRows, sessionChoice, stagesField, withGeneral, type StageRow } from './models';
import { errorField } from './start';
import { shownError } from './presence';
import { DailyStartGuard } from './BudgetPauseCard';
import { frameworkOption } from './framework';
import { ATTACH_HINT, AttachButton, AttachedList, useAttachments, withoutPasted } from './AttachedFiles';
import { AddProjects, useFocusBack, type AddedBy } from './AddProjects';
import { TicketField, TicketOpener, useCursorAtEnd, useTicketTask, type TicketApi } from './LinearTicket';
import { loadLastStarts, saveLastStarts, withStart } from './lastStart';
import { useSnippetPicker } from './useSnippetPicker';
import snippetStyles from './Snippets.module.css';
import styles from './DetailPanel.module.css';
import { ConductorChoice } from './ConductorChoice';
import { choicesRefusal } from './conduct';
import { SaveAccount, useAccounts } from './AccountPicker';
import { DEFAULT_ACCOUNT, accountName, defaultChoice, otherAccount, presetAccount, projectChoice, workSeatLine } from './accounts';

export interface NewRunPanelProps {
  projectId: string;
  /** How it is named (E13 `label`, api.md §9.1: the name unless two projects share it). */
  project: string;
  /** Every E13 project: the header's picker (api.md §18.8). */
  projects: readonly Project[];
  /** Another project chosen: its E15 is read. */
  onProject: (id: string) => void;
  /** "Add project…", the project list's last item (E14); added, New run is on it. Refused, it throws the server's words. */
  onAddProject: (path: string) => Promise<void>;
  /** E14 for "Add projects" without moving New run (api.md §35.4): the projects added, as E13 lists them now. */
  onAddProjects: (paths: string[], by: AddedBy) => Promise<Project[]>;
  /** E56. */
  folders: (query: FolderQuery) => Promise<Folders>;
  /** Under Options, with the framework: its framework readiness (api.md §18.8, §27.5). */
  children?: ReactNode;
  /** Its folder: the tooltip on its name in the header (api.md §15.5 a). */
  projectPath: string | null;
  /** E15; null while it loads. */
  templates: Templates | null;
  /** E15 could not be read. */
  loadError: string | null;
  /** E24; null while it loads. Those with a `problem` cannot be chosen. */
  frameworks: Framework[] | null;
  /** E24 could not be read. */
  frameworksError: string | null;
  /** The framework the run gets, and `templates` are for (api.md §12.5). */
  framework: string;
  /** The project's default framework (E13). */
  projectFramework: string;
  /** Another framework chosen: E15 is read again for it. */
  onFramework: (name: string) => void;
  /** E23; refused, it throws the server's words. */
  onMakeDefault: (name: string) => Promise<void>;
  /** The run whose block works in a project's main tree (E13 id), or null: a new run in the main tree (Just Claude) there,
   *  or working there as "Also work in", would be refused (409) until it ends. A pipeline gets its own worktree and is never
   *  held (api.md §11.2, §19.5). */
  busyIn: (projectId: string) => string | null;
  /** E11; refused, it throws the server's words with the status. */
  onCreate: (body: NewRunBody) => Promise<void>;
  /** Opens a busy run; `project`: the 409's `run_project` (api.md §11.2), absent when the server does not say. */
  onOpenRun: (id: string, project?: string) => void;
  /** The project a busy run is listed under: another one when a multi-repo chat holds a main folder (api.md §19.5). */
  runProject?: (id: string) => string;
  onClose: () => void;
  /** Whether anything was typed or changed: closed then, New run keeps the draft for its next opening. */
  onDirty?: (dirty: boolean) => void;
  /** "Discard draft": a fresh New run on the project. */
  onDiscard?: () => void;
  /** The template chosen when the panel opens (Run in the builder); null: Just Claude. */
  preferred?: string | null;
  /** Run in the builder again while open: that pipe is chosen, the task and fields typed stay. */
  pick?: PipePick | null;
  /** Put away for the builder: not shown, the draft kept. */
  hidden?: boolean;
  /** The chosen pipe in the builder: "Edit" for the project's own, "Copy and edit" for a shipped or home one (its first
   *  change copies it). Refused, it throws the server's words. Absent, no link. */
  onEdit?: (t: Template) => Promise<void>;
  /** E38 (api.md §23.3): the line under Start; absent, no line. */
  estimate?: (body: EstimateBody) => Promise<Estimate>;
  /** E33's `usage` (api.md §20): the line's "now 43%". */
  usage?: ClaudeUsage | null;
  /** E44, E40, E45 (api.md §28.8): "From a ticket…" on the Task line; absent, no such link. */
  tickets?: TicketApi;
  /** An account's reading (api.md §45.5): the estimate line's "now" for a run on another account than `default`. */
  usageOf?: (account: string) => ClaudeUsage | null;
  /** The project's own account (E13 `account`, api.md §45.7): the picker's preset after the pipeline's. */
  projectAccount?: string | null;
  /** E83: the project's account, next to the framework; null clears it. Refused, it throws the server's words. */
  onProjectAccount?: (account: string | null) => Promise<void>;
  /** E84 from "Save for this pipeline…" (api.md §45.7, §45.11), any pipeline, built-in ones too; null clears it.
   *  Refused, it throws the server's words. */
  onPipelineAccount?: (name: string, account: string | null) => Promise<void>;
}

/** Run in the builder while New run is open on that project: choose pipe `name`; `n` counts the asks. */
export interface PipePick { name: string; n: number }

/** `busy`: the run a 409 names; `busyProject`: its project when the server says (`run_project`). */
/** `anyway`: E11's 409 while the week is ahead of its pace (api.md §32.5): Start anyway sends `daily_budget: false`. */
interface Problem { field: string | null; message: string; busy: string | null; busyProject?: string | null; anyway?: boolean }

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The project list's last option: not a project id (ids are folder paths with `-` for `/`). */
const ADD_PROJECT = '#add';

/** One line: the server's words, the run it names as a link (a 409: another run is busy in this project). */
function BusyLine({ problem, projectOf, onOpenRun }: {
  problem: Problem; projectOf: (id: string) => string; onOpenRun: (id: string, project?: string) => void;
}) {
  const id = problem.busy;
  const where = problem.busyProject ?? undefined;
  const at = id === null ? -1 : problem.message.indexOf(id);
  if (id === null || at === -1) return <p role="alert" className={styles.error}>{problem.message}</p>;
  return (
    <p role="alert" className={styles.error}>
      {problem.message.slice(0, at)}
      <a
        href={runHref(where ?? projectOf(id), id)}
        onClick={(ev) => {
          ev.preventDefault();
          onOpenRun(id, where);
        }}
      >
        {id}
      </a>
      {problem.message.slice(at + id.length)}
    </p>
  );
}

/** A new run in the chosen project (api.md §9.2, §9.3), decluttered (new-run-declutter.md): on its face the project and
 *  where the run works, the pipe, the task, more information, the agent fields Start waits for, and Start with a chip for
 *  each setting that is not its default. Everything else is under Options; a chip opens it at its field. */
export function NewRunPanel({
  projectId, project, projects, onProject, onAddProject, onAddProjects, folders, children, projectPath, templates, loadError, frameworks, frameworksError, framework, projectFramework, onFramework,
  onMakeDefault, busyIn, onCreate, onOpenRun, runProject = () => projectId, onClose, onDirty, onDiscard, preferred = null, pick = null, hidden = false, onEdit, estimate, usage = null, tickets,
  projectAccount = null, onProjectAccount, onPipelineAccount, usageOf,
}: NewRunPanelProps) {
  /** Two or more accounts (api.md §45.11); else no account item shows. */
  const accounts = useAccounts();
  /** The run's account changed here, for one template: sent as E11's `account`, never saved (api.md §45.7). */
  const [accountChange, setAccountChange] = useState<{ template: string; id: string } | null>(null);
  /** Edit on its way, or what it was refused with. */
  const [editing, setEditing] = useState<{ name: string; error: string | null } | null>(null);
  const edit = (x: Template) => {
    if (!onEdit || editing?.error === null) return;
    setEditing({ name: x.name, error: null });
    onEdit(x).then(() => setEditing(null), (err: unknown) => setEditing({ name: x.name, error: message(err) }));
  };
  const [chosen, setChosen] = useState<{ template: Template; draft: NewRunDraft } | null>(null);
  /** "Add project…" chosen: its path field shows under the header. */
  const [adding, setAdding] = useState(false);
  /** "+ Add repo…" in "Also work in…" chosen: the panel shows there. */
  const [addingRepo, setAddingRepo] = useState(false);
  const projectOpener = useFocusBack<HTMLSelectElement>(adding);
  const repoOpener = useFocusBack<HTMLButtonElement>(addingRepo);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  /** "Also work in": the other projects ticked (E13 ids), for a template in the main tree (api.md §19.7). */
  const [also, setAlso] = useState<string[]>([]);
  /** The budget fields (api.md §23.5): empty, no budget. */
  const [budgetDraft, setBudgetDraft] = useState<BudgetDraft>(NO_BUDGET);
  const budget = budgetOf(budgetDraft);
  /** Who conducts a pipeline run (api.md §34.4): Tako unless switched. */
  const [conductor, setConductor] = useState<Conductor>('tako');
  const alsoOffered = alsoChoices(projects, projectId);
  /** E23 on its way, or what it was refused with. */
  const [defaulting, setDefaulting] = useState<{ sending: boolean; error: string | null }>({ sending: false, error: null });
  /** Options ▾ is open; and the field a chip asked for, to focus once it shows. */
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [focusOption, setFocusOption] = useState<{ target: OptionTarget; n: number } | null>(null);
  const optionsRef = useRef<HTMLDetailsElement>(null);
  const taskId = useId();
  /** Files for the task, every template (E11 `attachments`): a chat's first message takes them, a pipeline names
   *  them in its context. Pasted or dropped into Task or More information. */
  const pastedInto = useRef<string | null>(null);
  const attach = useAttachments((pasted) => setChosen((c) => {
    const field = pastedInto.current;
    if (!c || field === null) return c;
    return { ...c, draft: { ...c.draft, values: { ...c.draft.values, [field]: withoutPasted(c.draft.values[field] ?? '', pasted) } } };
  }));
  /** Paste and drop for one box; "Attach as image instead" then takes the text out of that box. */
  const filesInto = (field: string) => ({
    ...attach.handlers,
    onPaste: (ev: ClipboardEvent<HTMLElement>) => {
      pastedInto.current = field;
      attach.handlers.onPaste(ev);
    },
  });

  // Just Claude is chosen until the user picks another pipe, and again when the framework no longer offers it.
  const kinds = templates ? orderTemplates(templates.templates) : [];
  const agents = templates?.agents ?? [];
  /** Per project, the pipe last started and per pipe its agent fields (lastStart.ts): read once when the panel opens. */
  const lastStarts = useMemo(loadLastStarts, []);
  const last = lastStarts[projectId] ?? null;
  const picked = (pipe: string) => last?.agents[pipe] ?? {};
  /** Run in the builder's pipe holds until another project is chosen with no task typed; that one's last start then applies. */
  const [fromBuilder, setFromBuilder] = useState(true);
  const current = chosenIn(kinds, agents, chosen, (fromBuilder ? preferred : null) ?? last?.pipe ?? null, picked);

  /** The agent fields on the panel's face: read when a template becomes the chosen one, so a field picked stays. A field
   *  filled from the last start stays where it was picked (the face is read from the defaults). */
  const shownFor = useRef<{ template: string; names: string[] } | null>(null);
  if (current && shownFor.current?.template !== current.template.name) {
    shownFor.current = { template: current.template.name, names: shownAgents(current.template, newRunDraft(current.template, agents)) };
  }
  const shown = current ? shownFor.current?.names ?? [] : [];

  /** E38's stages for the template, the fold's rows (api.md §24.6); a switched-off stage stays. */
  const [rows, setRows] = useState<{ template: string; rows: StageRow[] }>({ template: '', rows: [] });
  /** The model and effort chosen for one template. `general`: the one choice for every stage of a pipeline; `choices` per
   *  stage override it, only those that differ from the agent file. */
  const [models, setModels] = useState<{ template: string; general: StageChoice; choices: Record<string, StageChoice> }>(
    { template: '', general: {}, choices: {} },
  );
  /** E38 takes the accounts as E11 does (api.md §45.6): the run's change and each stage's own. */
  /** With two or more accounts the resolved account always goes, so E38 is asked again whenever it changes: picked here,
   *  saved for the pipeline or the project, or another project (api.md §45.6). */
  const accountsBody = (name: string) => ({
    ...(accountChange?.template === name ? { account: accountChange.id }
      : accounts && current ? { account: presetAccount(current.template.account, projectAccount).id } : {}),
    ...stageAccountsField(models.template === name ? models.choices : {}),
  });
  const estimated = useEstimate(estimate, current ? { ...estimateBody(current.template, current.draft), ...accountsBody(current.template.name) } : null, (body, e) =>
    setRows((r) => ({ template: body.template, rows: stageRows(r.template === body.template ? r.rows : [], e.stages, body.skipped) })));

  /** The ticket picked (api.md §26.8, §28.8): the ref as typed, sent as E11's `ticket`; its line goes into the task. */
  const [ticketRef, setTicketRef] = useState<string | null>(null);
  /** "From a ticket…" clicked: the field opens under the task. */
  const [ticketOpen, setTicketOpen] = useState(false);
  const [taskBox, toTaskEnd] = useCursorAtEnd();
  const latest = useRef(current);
  latest.current = current;
  const putTicket = useTicketTask(
    () => {
      const c = latest.current;
      return c && c.template.task !== null ? c.draft.values[c.template.task] ?? '' : null;
    },
    (text) => {
      const c = latest.current;
      if (!c || c.template.task === null) return;
      setChosen({ ...c, draft: { ...c.draft, values: { ...c.draft.values, [c.template.task]: text } } });
    },
    toTaskEnd,
  );

  const choose = (name: string) => {
    const t = kinds.find((x) => x.name === name);
    if (!t) return;
    setProblem(null);
    setChosen({ template: t, draft: newRunDraft(t, agents, current ? carried(current.template, current.draft) : undefined, picked(t.name)) });
  };
  // Run in the builder while open: the pipe is chosen once it is listed (its list may be read anew first).
  const [pickDone, setPickDone] = useState(pick?.n ?? 0);
  if (pick && pick.n !== pickDone && kinds.some((x) => x.name === pick.name)) {
    setPickDone(pick.n);
    if (current?.template.name !== pick.name) choose(pick.name);
  }
  const setValue = (name: string, value: string) => {
    if (!current) return;
    setChosen({ ...current, draft: { ...current.draft, values: { ...current.draft.values, [name]: value } } });
  };
  const setOn = (name: string, on: boolean) => {
    if (!current) return;
    const { skipped } = current.draft;
    setChosen({ ...current, draft: { ...current.draft, skipped: on ? skipped.filter((s) => s !== name) : [...skipped, name] } });
  };

  const missing = current ? missingFields(current.template, current.draft) : [];
  /** Where the run's account comes from (api.md §45.2): the pipeline's saved one, the project's, or `default`. */
  const preset = presetAccount(current?.template.account ?? null, projectAccount);
  const chosenAccount = accountChange !== null && accountChange.template === current?.template.name ? accountChange.id : undefined;
  const chooseAccount = (id: string | undefined) => {
    if (!current) return;
    setAccountChange(id === undefined ? null : { template: current.template.name, id });
  };
  /** "Runs on Work (Corp, Team): …" (api.md §45.11), when only the fallback puts it on a managed seat. */
  const seat = accounts ? workSeatLine([...accounts], preset, chosenAccount) : null;
  const other = accounts ? otherAccount([...accounts], preset.id) : null;
  /** The run's account's reading (api.md §45.6): a daily budget refusal says its words from it. */
  const runAccountId = chosenAccount ?? preset.id;
  const runUsage = accounts && runAccountId !== 'default' && usageOf ? usageOf(runAccountId) : usage;
  /** Claude conducts a pipeline (api.md §34.4): not Just Claude, which is one session already. What it cannot take is
   *  said before Start, in the server's words: a model per stage, a budget. */
  const conducts = current !== null && current.template.tree === 'worktree' && conductor === 'session';
  const conductProblem = conducts && current ? choicesRefusal({
    stages: models.template === current.template.name && stagesField(models.choices).stages !== undefined,
    budget: budget.budget !== null,
  }) : null;
  // A template that does not parse (E15 `problem`) cannot start: E11 refuses it in the server's words.
  const ready = current !== null && missing.length === 0 && current.template.problem === null && budget.problem === null && conductProblem === null;
  const start = (anyway = false) => {
    if (!current || !ready || sending) return;
    const t = current.template;
    setSending(true);
    setProblem(null);
    const files = attach.files.map((a) => a.file);
    const plain = withProjects(newRunBody(t, current.draft), t, alsoOffered, also);
    // Claude conducting switches the optional interactive stages off (api.md §34.4).
    const body = conducts
      ? { ...plain, conductor: 'session' as const, skipped: [...new Set([...plain.skipped, ...t.optional.filter((b) => b.interactive).map((b) => b.name)])] }
      : plain;
    const more = {
      ...(files.length > 0 ? { attachments: files } : {}), ...(budget.budget ? { budget: budget.budget } : {}),
      // A conducted run's general choice is its one `model` and `effort` (api.md §34.4).
      ...(models.template !== t.name ? {}
        : conducts ? { ...sessionChoice(models.general), ...stagesField(models.choices) }
        : stagesField(withGeneral(models.general, models.choices, rows.template === t.name ? rows.rows.map((r) => r.stage.block) : []))),
      ...(ticketRef !== null ? { ticket: ticketRef } : {}),
      ...(anyway ? { daily_budget: false as const } : {}),
      // api.md §45.7: a change here applies to this run only.
      ...(chosenAccount !== undefined ? { account: chosenAccount } : {}),
    };
    const draft = current.draft;
    onCreate({ ...body, framework, ...more }).then(() => saveLastStarts(withStart(loadLastStarts(), projectId, t, draft)), (err: unknown) => {
      setSending(false);
      const text = message(err);
      if (err instanceof Refused && err.status === 409 && err.code === 'daily_budget') {
        setProblem({ field: null, message: text, busy: null, anyway: true });
        return;
      }
      if (err instanceof Refused && err.status === 409) {
        setProblem({ field: null, message: text, busy: err.run, busyProject: err.runProject });
        return;
      }
      const fields = [...t.parameters.map((p) => p.name), ...t.optional.map((b) => b.name)];
      const field = errorField(text, fields, t.name);
      setProblem({ field, message: text, busy: null });
      // A refusal about a field under Options opens it, so the words show next to their field.
      if (field !== null && field !== t.task && field !== t.context && !shown.includes(field)) setOptionsOpen(true);
    });
  };

  /** A chip: Options opens and the chip's field takes the focus. */
  const openOption = (target: OptionTarget) => {
    setOptionsOpen(true);
    setFocusOption((f) => ({ target, n: (f?.n ?? 0) + 1 }));
  };
  useEffect(() => {
    if (focusOption === null) return;
    const body = optionsRef.current;
    if (!body) return;
    // Per stage… is StageModels' own fold, under the general row.
    const field = focusOption.target === 'stages'
      ? body.querySelector<HTMLElement>('[data-option="model"] button[aria-expanded]')
      : (() => {
          const place = body.querySelector(`[data-option="${focusOption.target}"]`);
          return place?.querySelector<HTMLElement>('select, input, textarea') ?? place?.querySelector<HTMLElement>('button, summary') ?? null;
        })();
    field?.focus();
  }, [focusOption]);

  // A refusal shows next to its field and, with Start, in the footer that stays in view.
  const fieldError = (name: string | null) =>
    name !== null && problem?.field === name ? <p className={styles.error}>{problem.message}</p> : null;
  /** The first main folder this run would work in that a run holds: the project's own, then each ticked one (api.md §19.5). */
  const held = current?.template.tree !== 'main' ? null
    : [{ id: projectId, name: project }, ...alsoOffered.filter((p) => also.includes(p.id))]
      .map((p) => ({ name: p.name, run: busyIn(p.id) })).find((h) => h.run !== null) ?? null;
  const busyShown: Problem | null =
    problem ?? (held?.run ? { field: null, message: `Claude is working in ${held.name}'s main folder (${held.run}). Wait for its turn to end, or press Stop.`, busy: held.run } : null);
  const t = current?.template ?? null;
  /** The files attached so far, under Task (under More information when there is no Task), never hidden in a closed section. */
  const attached = <AttachedList files={attach.files} problem={attach.problem} onRemove={attach.remove} attachInstead={attach.attachInstead} />;
  const values = current?.draft.values ?? {};
  /** `#` in Task and More information (api.md §39.5): snippets only; a leading `/name` is no command in a stage's prompt. */
  const taskPicker = useSnippetPicker({
    ref: taskBox, value: t?.task ? values[t.task] ?? '' : '', setValue: (x) => t?.task && setValue(t.task, x), project: projectId,
    place: 'task', onDrop: attach.handlers.onDrop,
  });
  const moreBox = useRef<HTMLTextAreaElement>(null);
  const morePicker = useSnippetPicker({
    ref: moreBox, value: t?.context ? values[t.context] ?? '' : '', setValue: (x) => t?.context && setValue(t.context, x), project: projectId,
    onDrop: attach.handlers.onDrop,
  });
  /** The model choice's rows (api.md §24.6): E38's for this template. Just Claude's one stage is `work` until E38 names it. */
  const solo = t?.name === 'solo';
  const known: EstimateStage[] = t !== null && rows.template === t.name ? rows.rows.map((r) => r.stage) : [];
  const shownRows = (solo && known.length === 0 ? [{ block: 'work', performer: null, model: null, effort: null }] : known)
    .map((s) => ({ block: s.block, performer: solo ? null : s.performer, model: s.model, effort: s.effort, off: current?.draft.skipped.includes(s.block) ?? false }));
  const choices = t !== null && models.template === t.name ? models.choices : {};
  const general = t !== null && models.template === t.name ? models.general : {};
  /** Typed or changed: a task, a pipe, a field, a file, a ticket, a repo, a model, a budget, the conductor, the account. */
  const dirty = chosen !== null || attach.files.length > 0 || ticketRef !== null || also.length > 0 || models.template !== ''
    || budgetDraft !== NO_BUDGET || conductor !== 'tako' || accountChange !== null;
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  const chips = current === null ? [] : [
    ...(conducts ? [{ target: 'conductor' as const, text: 'Claude conducts' }] : []),
    ...optionChips({
      template: current.template, draft: current.draft, shown, general, choices, single: solo,
      budget: budget.budget, framework, projectFramework,
    }).filter((c) => !(conducts && current.template.optional.some((b) => b.interactive && c.target === `optional:${b.name}`))),
    ...(accounts && chosenAccount !== undefined ? [{ target: solo ? 'model' as const : 'account' as const, text: `account ${accountName(accounts, chosenAccount)}` }] : []),
  ];

  const chooseFramework = (name: string) => {
    setProblem(null);
    setDefaulting({ sending: false, error: null });
    onFramework(name);
  };
  const makeDefault = () => {
    if (defaulting.sending) return;
    setDefaulting({ sending: true, error: null });
    onMakeDefault(framework).then(
      () => setDefaulting({ sending: false, error: null }),
      (err: unknown) => setDefaulting({ sending: false, error: message(err) }),
    );
  };
  // A stored default that E24 no longer lists is still shown (api.md §12.2); E15 and E11 then say why it cannot be used.
  // While E24 loads or when it failed, nothing is known to be missing: the choice is shown by its name alone.
  const listed = frameworks ?? [];
  const options = frameworks === null || listed.some((f) => f.name === framework) ? listed : [...listed, null];

  /** A parameter's field (an agent's select, or a text input), wherever it shows. */
  const parameterField = (p: { name: string; kind: 'text' | 'agent' }) => (
    <label key={p.name} className={styles.field} data-option={`param:${p.name}`}>
      <span>{fieldLabel(p.name)}</span>
      {p.kind === 'agent' ? (
        <select value={values[p.name] ?? ''} onChange={(ev) => setValue(p.name, ev.target.value)}>
          <option value="">—</option>
          {agentChoices(agents).map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
      ) : (
        <input type="text" value={values[p.name] ?? ''} onChange={(ev) => setValue(p.name, ev.target.value)} />
      )}
      {fieldError(p.name)}
    </label>
  );
  const others = t ? otherParameters(t) : [];

  const frameworkField = (
    <div className={styles.framework} data-option="framework">
      <label className={styles.field}>
        <span>Framework</span>
        <select value={framework} onChange={(ev) => chooseFramework(ev.target.value)}>
          {frameworks === null && <option value={framework}>{framework}</option>}
          {options.map((f) =>
            f === null ? (
              <option key={framework} value={framework} disabled>{framework} (not found)</option>
            ) : (
              <option key={f.name} value={f.name} disabled={f.problem !== null} title={f.problem ?? undefined}>
                {frameworkOption(f)}
              </option>
            ))}
        </select>
      </label>
      {framework !== projectFramework && (
        <button type="button" onClick={makeDefault} disabled={defaulting.sending}>Always use {framework} for {project}</button>
      )}
      {shownError(defaulting.error) && <p role="alert" className={styles.error}>{defaulting.error}</p>}
    </div>
  );

  return (
    <aside className={`${styles.panel} ${styles.newRun}`} data-panel hidden={hidden || undefined} aria-label={`New run in ${project}`}>
      {/* "new run · [project ▾] · own worktree": the header's picker is the project field (new-run-declutter.md #1). */}
      <header className={styles.head}>
        <div className={styles.newRunHead}>
          <h2>new run</h2>
          <span aria-hidden="true">·</span>
          <span className={styles.projectPick} title={projectPath ?? undefined}>
            <Badge name={projects.find((p) => p.id === projectId)?.name ?? project} />
            <select
              ref={projectOpener}
              aria-label="Project"
              value={projectId}
              onChange={(ev) => {
                if (ev.target.value === ADD_PROJECT) {
                  setAdding(true);
                  return;
                }
                setAdding(false);
                setProblem(null);
                setDefaulting({ sending: false, error: null });
                // No task typed yet: the other project's last start (lastStart.ts). Typed: the pipe stays if it is there.
                const task = current?.template.task ?? null;
                if (task === null || (current?.draft.values[task] ?? '').trim() === '') {
                  setChosen(null);
                  setFromBuilder(false);
                }
                onProject(ev.target.value);
              }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id} title={p.path}>{p.label}</option>
              ))}
              <option value={ADD_PROJECT}>Add project…</option>
            </select>
          </span>
          {t && (
            <span className={styles.where} title={t.tree === 'main' ? 'Works in your main folder' : 'Runs in its own worktree; you merge the result'}>
              · {t.tree === 'main' ? 'main folder' : 'own worktree'}
            </span>
          )}
        </div>
        <button type="button" onClick={onClose} aria-label="Close">×</button>
      </header>
      {adding && (
        <AddProjects
          className={styles.addProject}
          projects={projects}
          next={projectId}
          folders={folders}
          siblingsFirst
          onClose={() => setAdding(false)}
          onAdd={async (paths, by) => {
            if (by === 'siblings') return onAddProjects(paths, by);
            await onAddProject(paths[0]);
            setAdding(false);
          }}
        />
      )}
      {frameworksError && <p role="alert" className={styles.error}>{frameworksError}</p>}
      {loadError && <p role="alert" className={styles.error}>{loadError}</p>}
      <form
        className={styles.startForm}
        onSubmit={(ev) => {
          ev.preventDefault();
          start();
        }}
        onKeyDown={(ev) => {
          if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
            ev.preventDefault();
            start();
          }
        }}
      >
        {/* One pipe left (the framework offers only Just Claude): nothing to choose; the framework's words say why. */}
        {t && kinds.length > 1 && (
          <div className={styles.pipeRow}>
            <label className={styles.pipeLabel}>
              <span>Pipe</span>
              <select value={t.name} onChange={(ev) => choose(ev.target.value)}>
                {kinds.map((x) => (
                  <option key={x.name} value={x.name}>{templateLabel(x)}{x.problem !== null ? ' (problem)' : ''}</option>
                ))}
              </select>
            </label>
            {onEdit && (
              <button
                type="button"
                className={styles.quietLink}
                aria-label={`${t.source === 'repository' ? 'Edit' : 'Copy and edit'} ${templateLabel(t)}`}
                disabled={editing?.error === null}
                onClick={() => edit(t)}
              >
                {t.source === 'repository' ? 'Edit' : 'Copy and edit'}
              </button>
            )}
            {t.problem !== null
              ? <span className={styles.kindProblem} title={t.problem}><span aria-hidden="true">!</span> problem</span>
              : <span className={styles.purpose}>{t.purpose}</span>}
          </div>
        )}
        {t && editing?.name === t.name && shownError(editing.error) && <p role="alert" className={styles.error}>{editing.error}</p>}

        {t !== null && t.task !== null && (
          <div className={styles.field}>
            <span className={styles.taskHead}>
              <label htmlFor={taskId}>Task</label>
              <span className={styles.taskTools}>
                {tickets && !ticketOpen && <TicketOpener onOpen={() => setTicketOpen(true)} />}
                <AttachButton onFiles={attach.add} />
              </span>
            </span>
            <div className={snippetStyles.anchor}>
              {taskPicker.picker}
              <textarea
                id={taskId}
                ref={taskBox}
                rows={3}
                required
                autoFocus
                value={values[t.task] ?? ''}
                onChange={(ev) => setValue(t.task ?? '', ev.target.value)}
                placeholder={`What should Claude do? ${ATTACH_HINT}`}
                {...filesInto(t.task)}
                {...taskPicker.boxProps}
                onKeyDown={(ev) => void taskPicker.keyDown(ev)}
              />
            </div>
            {/* Opened, the ticket field, its chip and forms sit under the task, not between its label and the box. */}
            {tickets && ticketOpen && (
              <TicketField
                api={tickets}
                startOpen
                onTicket={(ticket, ref) => {
                  setTicketRef(ref);
                  putTicket(ticket);
                }}
              />
            )}
            {attached}
            {fieldError(t.task)}
          </div>
        )}
        {t !== null && t.context !== null && (
          <details className={styles.more} open={(values[t.context] ?? '') !== '' || problem?.field === t.context || undefined}>
            <summary>+ More information</summary>
            <div className={snippetStyles.anchor}>
              {morePicker.picker}
              <textarea
                ref={moreBox}
                aria-label="More information"
                rows={6}
                value={values[t.context] ?? ''}
                onChange={(ev) => setValue(t.context ?? '', ev.target.value)}
                {...filesInto(t.context)}
                {...morePicker.boxProps}
                onKeyDown={(ev) => void morePicker.keyDown(ev)}
              />
            </div>
            {t.task === null && <AttachButton onFiles={attach.add} />}
            {t.task === null && attached}
            {fieldError(t.context)}
          </details>
        )}
        {others.filter((p) => shown.includes(p.name)).map(parameterField)}

        {/* The other repos a Just Claude chat also works in (api.md §19.7), on its face: Just Claude has no other field. */}
        {t?.tree === 'main' && (
          <fieldset className={styles.also} data-option="also">
            <legend>Also work in…</legend>
            {alsoOffered.map((p) => (
              <label key={p.id} className={styles.switch} title={p.path}>
                <input
                  type="checkbox"
                  checked={also.includes(p.id)}
                  onChange={(ev) => {
                    setProblem(null);
                    setAlso((a) => (ev.target.checked ? [...a, p.id] : a.filter((x) => x !== p.id)));
                  }}
                />
                <Badge name={p.name} /> {p.name}
              </label>
            ))}
            {/* api.md §35.4: added here, the new repos are ticked. */}
            {addingRepo ? (
              <AddProjects
                projects={projects}
                next={projectId}
                folders={folders}
                siblingsFirst
                preTick
                onClose={() => setAddingRepo(false)}
                onAdd={async (paths, by) => {
                  const added = await onAddProjects(paths, by);
                  setProblem(null);
                  setAlso((a) => [...a, ...added.map((p) => p.id).filter((id) => !a.includes(id))]);
                  setAddingRepo(false);
                }}
              />
            ) : (
              <button ref={repoOpener} type="button" className={styles.addRepo} onClick={() => setAddingRepo(true)}>+ Add repo…</button>
            )}
            <p className={styles.hint}>Claude also sees these repos and their agents, and works in their main folders.</p>
          </fieldset>
        )}
        {/* Always in the same place, so the framework is where it was while E15 loads; open by itself when E15 failed. */}
        <details
          ref={optionsRef}
          className={styles.options}
          open={optionsOpen || loadError !== null}
          onToggle={(ev) => {
            const isOpen = ev.currentTarget.open;
            // Closed with an agent field emptied in it: that field joins the face, where Start waits for it.
            if (!isOpen && current && shownFor.current) {
              const names = [...new Set([...shownFor.current.names, ...shownAgents(current.template, current.draft)])];
              shownFor.current = { ...shownFor.current, names };
            }
            setOptionsOpen(isOpen);
          }}
        >
          <summary>Options</summary>
          <div className={styles.optionsBody}>
            {t && (
              <div data-option="model">
                <StageModels
                  rows={shownRows}
                  choices={choices}
                  single={solo}
                  general={general}
                  onChange={(c) => setModels((m) => ({ template: t.name, general: m.template === t.name ? m.general : {}, choices: c }))}
                  onGeneral={(g) => setModels((m) => ({ template: t.name, general: g, choices: m.template === t.name ? m.choices : {} }))}
                  account={accounts ? { accounts, preset, value: chosenAccount, onChange: chooseAccount } : undefined}
                />
                {/* Any pipeline can save its account (api.md §45.7 E84); on the work-seat line instead while that shows. */}
                {accounts && onPipelineAccount && seat === null && (
                  <SaveAccount
                    opener="Save for this pipeline…" label={`Saved account of ${t.name}`} accounts={accounts} value={t.account ?? undefined}
                    inherit={projectChoice(accounts, projectAccount)} inheritId={projectAccount ?? DEFAULT_ACCOUNT}
                    onSave={(id) => onPipelineAccount(t.name, id)}
                  />
                )}
              </div>
            )}
            {t?.tree === 'worktree' && (
              <ConductorChoice value={conductor} refused={null} problem={conductProblem} onChange={setConductor} />
            )}
            {t && t.optional.length > 0 && (
              <>
                <h3>Optional blocks</h3>
                {/* Side by side, wrapping: one short line instead of one line each. */}
                <div className={styles.switches}>
                  {t.optional.map(({ name, interactive }) => {
                    // Claude conducting switches the optional chats off (api.md §34.4): you talk to the conductor.
                    const off = conducts && interactive;
                    return (
                      <label key={name} className={styles.switch} data-option={`optional:${name}`}>
                        <input
                          type="checkbox"
                          role="switch"
                          checked={!off && !current?.draft.skipped.includes(name)}
                          disabled={off}
                          onChange={(ev) => setOn(name, ev.target.checked)}
                        />
                        <span>{name}</span>
                        {fieldError(name)}
                      </label>
                    );
                  })}
                </div>
                {conducts && t.optional.some((b) => b.interactive) && (
                  <p className={styles.hint}>Chat blocks are off when Claude conducts: you talk to the conductor instead.</p>
                )}
              </>
            )}
            {others.filter((p) => !shown.includes(p.name)).map(parameterField)}
            {t && (
              <div data-option="budget">
                <BudgetFields draft={budgetDraft} onChange={setBudgetDraft} problem={budget.problem} />
              </div>
            )}
            {frameworkField}
            {children}
          </div>
        </details>

        {templates && t && (
          <div className={styles.footer}>
            {busyShown && !busyShown.anyway && <BusyLine problem={busyShown} projectOf={runProject} onOpenRun={onOpenRun} />}
            {missing.length > 0 && <p className={styles.hint}>To start, fill in: {missing.join(', ')}</p>}
            {conductProblem !== null && !optionsOpen && <p className={styles.error}>{conductProblem}</p>}
            {/* Options closed: why Start waits for the budget stays in view (its own alert is under Options). */}
            {budget.problem !== null && !optionsOpen && loadError === null && <p className={styles.error}>{budget.problem}</p>}
            <div className={styles.startRow}>
              <button type="submit" className={styles.start} disabled={!ready || sending}>Start</button>
              {chips.map((c) => (
                <button key={`${c.target}:${c.text}`} type="button" className={styles.chip} onClick={() => openOption(c.target)}>
                  {c.text}
                </button>
              ))}
              {dirty && onDiscard && (
                <button type="button" className={styles.discard} onClick={onDiscard}>Discard draft</button>
              )}
            </div>
            {busyShown?.anyway && (
              <DailyStartGuard usage={runUsage} refusal={busyShown.message} disabled={!ready || sending} onAnyway={() => start(true)} />
            )}
            {seat !== null && (
              <p className={styles.workSeat} data-work-seat>
                <span>{seat}</span>
                {other && <button type="button" onClick={() => chooseAccount(other.id)}>Use {other.name}</button>}
                {accounts && onPipelineAccount && (
                  <SaveAccount
                    opener="Save for this pipeline…" label={`Saved account of ${t.name}`} accounts={accounts} value={t.account ?? undefined}
                    inherit={projectChoice(accounts, projectAccount)} inheritId={projectAccount ?? DEFAULT_ACCOUNT}
                    onSave={(id) => onPipelineAccount(t.name, id)}
                  />
                )}
                {accounts && onProjectAccount && (
                  <SaveAccount
                    opener="Set for this project…" label={`Account for ${project}`} accounts={accounts} value={projectAccount ?? undefined}
                    inherit={defaultChoice(accounts)} inheritId={DEFAULT_ACCOUNT}
                    onSave={onProjectAccount}
                  />
                )}
              </p>
            )}
            {estimate && current && (
              <EstimateLine
                estimate={estimated}
                usage={estimated?.account && estimated.account !== 'default' && usageOf ? usageOf(estimated.account) : usage}
                budget={budget.budget}
                nameOf={accounts ? (id) => accountName(accounts, id) : undefined}
              />
            )}
          </div>
        )}
      </form>
    </aside>
  );
}
