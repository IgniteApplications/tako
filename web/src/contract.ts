// The API contract (docs/api.md) and the event format (docs/runner.md §3) as types.
// Values are built only by src/parse.ts, never by casting JSON.

/** The five states of runner.md §4, plus `stopped`: display only, for a block still running or
 *  waiting when the run was stopped (api.md §6). No event ever writes it. */
export type BlockStatus = 'pending' | 'running' | 'waiting' | 'done' | 'skipped' | 'stopped';

export const RUN_STATUSES = ['ready', 'running', 'waiting', 'paused', 'finished', 'stopped'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const WAIT_REASONS = ['gate', 'question', 'failure', 'permission', 'loop-limit', 'turn', 'tool'] as const;
export type WaitReason = (typeof WAIT_REASONS)[number];

export const CHOICES = [
  'approve', 'reject', 'answer', 'accept', 'retry', 'afresh', 'skip', 'another-round', 'allow', 'always', 'deny',
] as const;
export type Choice = (typeof CHOICES)[number];

export const EVENT_TYPES = [
  'run-started', 'block-started', 'block-continued', 'block-finished', 'block-skipped',
  'block-failed', 'block-waiting', 'human-answered', 'loop-round', 'limit-wait',
  'run-paused', 'run-resumed', 'run-stopped', 'run-finished', 'recovered', 'block-interrupted',
  'run-archived', 'run-restored', 'run-ticket', 'run-renamed', 'run-rewound', 'run-status', 'run-priority', 'run-todo',
  'worktree-created', 'worktree-committed', 'worktree-merged', 'worktree-discarded', 'worktree-removed', 'worktree-failed',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

// ---- Events (runner.md §3, api.md §5) ----

interface EventBase {
  seq: number;
  time: string;
  exec?: number;
  /** The whole line as written in events.jsonl, for display. */
  raw: Readonly<Record<string, unknown>>;
}

export interface Usage { input: number; output: number }

/** A chat's permission mode (api.md §10.1): `manual` asks before edits and commands. */
export const CHAT_MODES = ['manual', 'acceptEdits', 'plan'] as const;
export type ChatMode = (typeof CHAT_MODES)[number];

/** The efforts Claude Code takes (api.md §24.2). The UI offers these; a value outside them is still read and shown. */
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
/** The model aliases the pickers offer; any other name is a full id, typed in "Other…" (api.md §24.6). */
export const MODEL_ALIASES = ['opus', 'sonnet', 'haiku'] as const;

/** What a launch was asked to run (api.md §24.3), on `block-started` and on a chat's turn-starting `block-continued`.
 *  `modelRequested`: the `--model` value; absent on runs from before (then the UI shows none). `effortRequested`: the
 *  `--effort` value, null for none. */
interface AskedFields { modelRequested?: string; effortRequested?: string | null }

/** One block's choice for this run (api.md §24.2 `stages`), keys as on the wire. A key left out: from the agent file.
 *  `effort` null: none, even if the agent file has one. */
export interface StageChoice { model?: string; effort?: string | null; /** api.md §45.2: the block's account id. */ account?: string }

/** Chat fields (api.md §10.1), on the events that begin a turn or answer in one. `attachments`: file names in
 *  the run's attachments/ folder (E18). */
interface ChatFields { turn?: number; mode?: ChatMode; stream?: number; attachments?: string[] }

/** api.md §45.4: the account id a launch uses, on `block-started` and a chat's turn-starting `block-continued`; absent on
 *  runs from before (they ran on `default`). */
interface AccountFields { account?: string }

/** Chat waits (api.md §10.1): `turn` ends a turn with its `cost` and `duration`; `verdicts` when the pipeline tests the
 *  block. `tool` asks to use `tool` with `input`; `text` is Claude's description (the plan, for ExitPlanMode).
 *  `model` (a `turn` wait, api.md §24.3): what Claude really ran, null when the stream named none; absent before. */
export type BlockWaitingEvent = EventBase & {
  type: 'block-waiting'; block: string; reason: WaitReason; text?: string; choices: Choice[];
  turn?: number; cost?: number; duration?: number; verdicts?: string[]; model?: string | null;
  tool?: string; input?: Readonly<Record<string, unknown>>;
  /** A `tool` wait from inside a subagent (api.md §25.4): its `agent_id`, and its `subagent_type` when the stream names
   *  one. Both absent when the main thread asks. */
  subagent?: string; subagentType?: string;
};
export type HumanAnsweredEvent = EventBase & {
  type: 'human-answered'; block: string; waiting: number; choice: Choice; text?: string;
  attachments?: string[]; mode?: ChatMode; verdict?: string; answers?: Answers;
  /** As E5 sent them (api.md §24.3); absent when not sent. */
  model?: string; effort?: string | null;
  /** api.md §45.4: as E5 sent it; absent when not sent. */
  account?: string;
};
/** The user pressed Stop in a chat (E17). The block stays running until its turn wait. */
export type BlockInterruptedEvent = EventBase & { type: 'block-interrupted'; block: string };
/** `model`: what Claude really ran (api.md §24.3), null when the stream named none; absent before. `files`: the files
 *  the execution changed in its tree; `project_files`: per other project of a multi-repo chat (api.md §19.6). */
export type BlockFinishedEvent = EventBase & {
  type: 'block-finished'; block: string; cost?: number; duration?: number; usage?: Usage; verdict?: string; model?: string | null;
  files?: string[]; project_files?: Record<string, string[]>;
};
/** `verdict`: the verdict that caused the new round. */
export type LoopRoundEvent = EventBase & { type: 'loop-round'; block: string; round: number; verdict?: string };
/** `performer`: the agent or skill actually started; `command`: a run's command; `round`: inside a loop. */
/** `tree`: the snapshot of the worktree before the stage (api.md §30.3); absent in the main tree and on older runs. */
/** `message`: an imported stage's prompt, as the session sent it (api.md §8.1). */
/** `project`: the handle of the other project the stage works in (api.md §19.11); absent: the home tree. */
export type BlockStartedEvent = EventBase & ChatFields & AskedFields & AccountFields & {
  type: 'block-started'; block: string; performer?: string; command?: string; round?: number; message?: string; project?: string;
  tree?: string;
};
/** In a chat: `reason` `answer` or `chat` begins turn `turn` with the user's `message`; `allow`, `always`, `deny` go on after a tool answer. */
/** api.md §45.4, §45.8: a turn on another account than the chat's last names the old one in `accountFrom`, with
 *  `transcript` `copy`; reason `session-lost` with `detail` when that copy failed. */
export type BlockContinuedEvent = EventBase & ChatFields & AskedFields & AccountFields & {
  type: 'block-continued'; block: string; reason?: string; message?: string; accountFrom?: string; transcript?: string; detail?: string;
};
export type BlockFailedEvent = EventBase & { type: 'block-failed'; block: string; class?: string; detail?: string };
export type BlockSkippedEvent = EventBase & { type: 'block-skipped'; block: string; reason?: string };
/** `until`: when the usage limit resets, as the runner writes it (Runner.rakumod: local time, ISO 8601). */
export type LimitWaitEvent = EventBase & { type: 'limit-wait'; block?: string; until?: string };
/** api.md §8.1: where an imported run was read from. `file` keeps `~` for the home folder. */
export interface Imported { session: string; file: string; at: string }

/** `imported`: present only in a run `tako import` wrote (api.md §8); Tako never conducted it. */
/** `parameters`: the run's values, defaults included (a chat's first message is its `task`). */
/** `framework`: what the run's Claude processes see, frozen at start (api.md §12.3); absent: the run runs as `legacy`. */
/** `projects`: every other project the run works in, handle -> real path, frozen at start (api.md §19.2); absent: one repository. */
/** `budget`: the run's budget as E11 or E4 gave it (api.md §23.4); absent: none. */
/** `stages`: this run's model and effort per block, as E11 or E4 gave them (api.md §24.2); absent: none. */
/** `ticket`: the Linear or Jira ticket frozen at start (api.md §26.5, §28.7); absent: none. */
/** `conductor`: who conducts the run (api.md §34.4); absent: Tako. `conductorPrompt`: `conductor.md` in the run folder. */
export type RunStartedEvent = EventBase & {
  type: 'run-started'; block?: string; imported?: Imported; parameters?: Readonly<Record<string, string>>; framework?: RunFramework;
  projects?: Readonly<Record<string, string>>; budget?: Budget; stages?: Readonly<Record<string, StageChoice>>; ticket?: Ticket;
  conductor?: Conductor; conductorPrompt?: { file: string; hash: string };
  /** api.md §44.5: the schedule that started it, written only by E79; absent: started by hand. */
  schedule?: RunSchedule;
  /** api.md §45.2: the run's account, resolved once at start, and which source gave it; absent: `default` (from before). */
  account?: RunAccount;
};
/** Where a run's account came from (api.md §45.2): the body at New run or Start, the pipeline's saved one (E84), the
 *  project's (E83), or the fallback. */
export const ACCOUNT_FROM = ['run', 'pipeline', 'project', 'default'] as const;
export type AccountFrom = (typeof ACCOUNT_FROM)[number];
export interface RunAccount { id: string; from: AccountFrom }
/** Who conducts a run (api.md §34.4): Tako's runner, or one Claude session. */
export type Conductor = 'tako' | 'session';
/** The trackers a ticket comes from (api.md §28.1). */
export const TRACKERS = ['linear', 'jira'] as const;
export type Tracker = (typeof TRACKERS)[number];
/** A ticket (api.md §26.1, §28.1). `tracker`: absent in a log before §28, which means `linear`. `url`: null for a bare
 *  Linear id without a key; a Jira ticket always has one. `title`, `state`: from the tracker, only with credentials. */
export interface Ticket { tracker?: Tracker; id: string; url: string | null; title?: string; state?: string }
/** E41 (api.md §26.6): pins, changes or (null) unpins the run's ticket. Changes no block and no run state. */
export type RunTicketEvent = EventBase & { type: 'run-ticket'; block?: undefined; ticket: Ticket | null };
/** E42 (api.md §27.1): the run's shown name, or null (back to the default). Changes no block and no run state. */
export type RunRenamedEvent = EventBase & { type: 'run-renamed'; block?: undefined; name: string | null };
/** E71 (api.md §42.2): your own status for the run, or null (none). `label` and `end` are frozen as they were in the
 *  list when set, so the log alone tells the state; `note`: one line or null. Changes no block and no run state. */
export type RunStatusEvent = EventBase & {
  type: 'run-status'; block?: undefined; status: string | null; label: string | null; end: boolean; note: string | null;
};
/** The fixed levels (api.md §48.1), highest first. None is `null`. */
export const PRIORITIES = ['high', 'medium', 'low'] as const;
export type Priority = (typeof PRIORITIES)[number];
/** E86 and the copy at start (api.md §48.2, §48.3): the run's priority, or null (none). `from: "pipeline"` only on the
 *  copy a start makes. Changes no block and no run state. */
export type RunPriorityEvent = EventBase & { type: 'run-priority'; block?: undefined; priority: Priority | null; from?: 'pipeline' };
/** The six to-do changes (api.md §48.2). */
export const TODO_OPS = ['add', 'edit', 'check', 'uncheck', 'move', 'delete'] as const;
export type TodoOp = (typeof TODO_OPS)[number];
/** E87 (api.md §48.2): one change to one to-do, keyed by its server-made id. `text` with `add` and `edit`; `after` with
 *  `move`: an id, or null for the top. Changes no block and no run state. */
export type RunTodoEvent = EventBase & { type: 'run-todo'; block?: undefined; op: TodoOp; todo: string; text?: string; after?: string | null };
/** E54 (api.md §30.1): the run opens again from stage `from`. `blocks`: the ids set back to `pending`, computed by the
 *  server; `tree`: the snapshot the worktree is put back to; `text`: the note, absent when none. */
export type RunRewoundEvent = EventBase & { type: 'run-rewound'; block?: undefined; from: string; blocks: string[]; tree: string; text?: string };
/** api.md §12.3. `promptFile` is `framework.md` in the run folder, or null with no prompt (`promptSource` and `hash` then too). */
export interface RunFramework {
  name: string; promptSource: string | null; promptFile: string | null; hash: string | null;
  userClaudeMd: boolean; userSkills: boolean; autoMemory: boolean;
}
/** `run-archived`, `run-restored` (api.md §17.1): written only by E31; they change no state, only `archived`. */
export type RunEvent = EventBase & {
  type: 'run-stopped' | 'run-finished' | 'recovered' | 'run-archived' | 'run-restored';
  block?: string;
};

/** A run's budget (api.md §23.4), as sent in E4, E7, E11 and written in the log, so its keys stay as on the wire.
 *  `five_hour`: a level of the 5-hour window, 0 < x ≤ 1; `cost`: dollars for this run. At least one is given. */
export interface Budget { five_hour?: number; cost?: number }

/** What reached a budget (api.md §23.4 `reached`): the window's level with when it was read, or the run's cost. For a
 *  daily budget (§32.5): the week's `used` and the pace's `allowed`, with when it was read. */
export interface BudgetReached { fiveHour?: number; seenAt?: string; cost?: number; used?: number; allowed?: number }

/** A pause without `reason` came from E6. With `reason` `budget` (api.md §23.4): the budget in force, what reached it, the
 *  stage that did not start, and when a `five_hour` pause resumes by itself (null for `cost`). */
export type RunPausedEvent = EventBase & {
  type: 'run-paused'; block?: string; reason?: string; budget?: Budget; reached?: BudgetReached; next?: string; resumesAt?: string | null;
  /** api.md §45.4: whose reading reached the budget. */
  account?: string;
};
/** `budget`: the new budget, null for none; absent: unchanged. `reason` `window reset`: the server resumed it (§23.4). */
export type RunResumedEvent = EventBase & { type: 'run-resumed'; block?: string; reason?: string; budget?: Budget | null };

// ---- Worktree events (api.md §11.3): run events, never about a block ----
// Each carries `project`, the handle of the other project whose worktree it is (api.md §19.11); absent: the home worktree.

export const SETUP_HOWS = ['copy', 'clone', 'link'] as const;
/** `head`: the commit `base` sits on; null on an unborn branch. `setup`: what is copied, cloned or linked in. */
export type WorktreeCreatedEvent = EventBase & {
  type: 'worktree-created'; block?: undefined; project?: string; path: string; branch: string; base: string; head: string | null;
  setup: { path: string; how: (typeof SETUP_HOWS)[number] }[];
};
/** The end state committed on the branch; `files` changed base -> end (a rename as two names). */
/** `reason` "hand edits": E21 committed what the user changed by hand in the worktree, before the merge. */
export type WorktreeCommittedEvent = EventBase & {
  type: 'worktree-committed'; block?: undefined; project?: string; commit: string; files: string[]; reason?: string;
};
/** E21: `into` the user's branch, `onto` its commit before, `commit` the new one on it. */
export type WorktreeMergedEvent = EventBase & { type: 'worktree-merged'; block?: undefined; project?: string; into: string; onto: string; commit: string };
export const WORKTREE_STEPS = ['merge', 'remove'] as const;
export type WorktreeFailedEvent = EventBase & {
  type: 'worktree-failed'; block?: undefined; project?: string; step: (typeof WORKTREE_STEPS)[number]; detail: string;
};
export type WorktreeMarkEvent = EventBase & { type: 'worktree-discarded' | 'worktree-removed'; block?: undefined; project?: string };
export type WorktreeEvent = WorktreeCreatedEvent | WorktreeCommittedEvent | WorktreeMergedEvent | WorktreeFailedEvent | WorktreeMarkEvent;

export type TakoEvent =
  | BlockWaitingEvent | HumanAnsweredEvent | BlockFinishedEvent | LoopRoundEvent
  | BlockStartedEvent | BlockContinuedEvent | BlockFailedEvent | BlockSkippedEvent | LimitWaitEvent | RunStartedEvent | RunEvent
  | RunPausedEvent | RunResumedEvent
  | BlockInterruptedEvent | WorktreeEvent | RunTicketEvent | RunRenamedEvent | RunRewoundEvent | RunStatusEvent
  | RunPriorityEvent | RunTodoEvent;

// ---- Stage graph (api.md §4) ----

export interface Parameter { name: string; kind: 'text' | 'agent'; default: string | null; line: number }
export interface Input { ref: string; result: 'diff' | 'output' | 'verdict' | 'question' | null; maybe: boolean }
export interface Test { block: string; not: boolean; value: string }
/** `project`: an agent named `shop-web/frontend-engineer` comes from that project and works there (api.md §19.9);
 *  null when not prefixed, and for a skill or parameter. */
export interface Performer { kind: 'agent' | 'skill' | 'parameter'; name: string; project: string | null }
export type Command = { kind: 'text'; value: string } | { kind: 'parameter'; name: string };

interface BlockBase { id: string; name: string | null; line: number; optional: boolean }

export type StageBlock = BlockBase & {
  kind: 'stage'; interactive: boolean; performer: Performer; inputs: Input[]; task: string | null; when: Test | null;
};
export type RunBlock = BlockBase & { kind: 'run'; command: Command; when: Test | null };
export type GateBlock = BlockBase & { kind: 'gate'; inputs: Input[]; message: string | null; when: Test | null };
/** `file`: where the used pipeline was read from; the `line` of every block in `children` refers to it. */
export type UseBlock = BlockBase & {
  kind: 'use'; pipeline: string; file: string; inputs: Input[]; when: Test | null; children: Block[];
};
export type LoopBlock = BlockBase & { kind: 'loop'; until: Test; max: number; children: Block[] };
export type ParallelBlock = BlockBase & { kind: 'parallel'; children: Block[] };

export type LeafBlock = StageBlock | RunBlock | GateBlock;
export type ContainerBlock = UseBlock | LoopBlock | ParallelBlock;
export type Block = LeafBlock | ContainerBlock;

export interface Graph {
  pipeline: string; file: string; line: number; parameters: Parameter[]; blocks: Block[];
}

// ---- Endpoints ----

/** The state of a run's worktree (api.md §11.3). */
export const WORKTREE_STATES = ['open', 'committed', 'merged', 'discarded'] as const;
export type WorktreeState = (typeof WORKTREE_STATES)[number];

/** One worktree of an E1 or E33 row (api.md §19.12): `project` the handle, null for home. `files`: what its end commit
 *  changed (null: not sent, a server before it; read as changes). */
export interface RowWorktree { project: string | null; branch: string; state: WorktreeState; files: string[] | null }

/** One open wait of a run (api.md §15.1): `reason` from its `block-waiting`; `tool` for reason `tool`, else null. */
export interface Wait { block: string; reason: WaitReason; tool: string | null }

/** api.md §17.1: a run in History, since `at`; `by` `user` (a run-archived) or `auto` (nothing is left to do). */
export const ARCHIVED_BY = ['user', 'auto'] as const;
export interface Archived { at: string; by: (typeof ARCHIVED_BY)[number] }

/** A run's own status (api.md §42.2): the last `run-status`, its `label` and `end` frozen, `at` its time. */
export interface OwnStatus { id: string; label: string; end: boolean; note: string | null; at: string }

/** Where a next message would resume, and until when Claude Code keeps the conversation (api.md §42.6). Sent only for a
 *  run whose status is set and not `end`. `until`: a day (YYYY-MM-DD), null when `gone`. `from`: `settings` or `default`. */
export interface Resume { block: string; until: string | null; days: number; from: 'settings' | 'default'; gone: boolean }

/** One status of a list (api.md §42.1). */
export interface StatusChoice { id: string; label: string }

/** E72 (api.md §42.5): the default list (`defaultFrom`: `mine`, the file has one, or `built-in`) and the projects with a
 *  list of their own, by E13 id. `problem`: the file does not parse (the built-in list is served), else null. */
export interface StatusLists {
  default: StatusChoice[]; defaultFrom: 'mine' | 'built-in'; projects: Record<string, StatusChoice[]>; problem: string | null;
}

/** One to-do (api.md §48.2, §48.5), in list order. */
export interface Todo { id: string; text: string; done: boolean }
/** A row's `todos` (api.md §48.7): how many are open and done; a row with an empty list has null. */
export interface TodoCounts { open: number; done: number }
/** The fold of a run's priority (api.md §48.2): the last `run-priority`, `from` "pipeline" for the copy at start. */
export interface RunPriority { level: Priority; from: 'pipeline' | null; at: string }
/** E87's and E89's body (api.md §48.4): one op. */
export type TodoBody =
  | { op: 'add'; text: string }
  | { op: 'edit'; todo: string; text: string }
  | { op: 'check' | 'uncheck' | 'delete'; todo: string }
  | { op: 'move'; todo: string; after: string | null };
/** E88's and E89's answer (api.md §48.6): the pipeline's whole entry, the truth for the page. `todo`: E89's id. */
export interface PipelineEntry { pipeline: string; priority: Priority | null; todos: Todo[]; todo: string | null }

/** E73's body (api.md §42.5): one whole list replaced; an entry without `id` is new. `statuses: null` removes the list. */
export type StatusListBody =
  | { scope: 'default'; statuses: { id?: string; label: string }[] | null }
  | { scope: 'project'; project: string; statuses: { id?: string; label: string }[] | null };

/** E1, one row. */
/** `pipeline`: null when run.tako does not say which (it does not parse); `problems` then counts why.
 *  `waits`: every open wait, in block id order (api.md §15.2).
 *  `cost`: null when unknown (an imported run). `imported`: the `imported` of its run-started; null for every run Tako conducted. */
export interface RunSummary {
  id: string; pipeline: string | null; state: RunStatus; waits: Wait[];
  started: string | null; updated: string | null; cost: number | null; imported: Imported | null;
  /** E1 counts them; E33 sends null for a started run, not checked (api.md §18.1). Only a `ready` run's are read. */
  problems: number | null;
  /** One per repository, home first (api.md §19.12); [] for a run in the main tree (api.md §11.1). A server before
   *  §19.12 sends only `worktree`: it is read as the home entry. */
  worktrees: RowWorktree[];
  /** api.md §17.3: null in E1's default list; set in `?archived=1`. */
  archived: Archived | null;
  /** api.md §19.7: the E13 ids of the other projects the run works in; [] for one repository. */
  projects: string[];
  /** api.md §23.4: null unless the run is `paused`; null too from a server before it. */
  pause: RunPause | null;
  /** api.md §26.7: the run's ticket; null when none, and from a server before it. */
  ticket: Ticket | null;
  /** api.md §27.3: the run's own name (the last `run-renamed`); null when none, and from a server before it. */
  name: string | null;
  /** api.md §42.6: your own status (the last `run-status`); null when none, and from a server before it. */
  status: OwnStatus | null;
  /** api.md §42.6: null unless the status is set and not `end`; null too from a server before it. */
  resume: Resume | null;
  /** api.md §44.10: the run's `run-started.schedule`; null when started by hand, and from a server before it. */
  schedule: RunSchedule | null;
  /** api.md §45.5: the account in use; null from a server before it. */
  account: string | null;
  /** api.md §48.7: the run's priority; null when none, and from a server before it. */
  priority: Priority | null;
  /** api.md §48.7: open and done to-dos; null for an empty list, and from a server before it. */
  todos: TodoCounts | null;
}

/** Why a run is paused (api.md §23.4): `you` pressed Pause (E6), or it reached its `budget`. `next`: the stage that did not
 *  start, known from the log only (E1 rows leave it out). `resumesAt`: a `five_hour` pause resumes by itself then. */
export type RunPause =
  | { reason: 'you' }
  | { reason: 'budget'; budget: Budget; reached: BudgetReached; next: string | null; resumesAt: string | null }
  /** api.md §32.5: the week ahead of its pace in `pause` mode; it resumes by itself at `resumesAt` (the next day). */
  | { reason: 'daily-budget'; reached: DailyReached; next: string | null; resumesAt: string | null };

/** What reached the daily budget (api.md §32.5 `reached`): the week's level, the pace's allowed share, when read. */
export interface DailyReached { used: number; allowed: number; seenAt: string | null }

/** E1, read entry by entry: an entry that breaks the contract is left out and named in `unreadable`,
 *  so one bad run never hides the others. `archived`: how many runs are in History (api.md §17.3). */
export interface RunList { runs: RunSummary[]; unreadable: string[]; archived: number }

/** E33 (api.md §18.1): one project with a `.tako/`, its live runs as E1 rows (History left out), and History's counts.
 *  `unreadable`: rows that break the contract, left out and named, as E1's. */
export interface AllRunsProject {
  id: string; name: string; path: string;
  history: { runs: number; pipelines: number };
  runs: RunSummary[];
  unreadable: string[];
}

/** One Claude usage window (api.md §20): `used` from 0 to 1; `resetsAt` ISO 8601, null when the reading lacks it. */
export interface UsageWindow { used: number; resetsAt: string | null }

/** The week's pace (api.md §32.3, §32.4): the share of the weekly window allowed by the end of today, the share per
 *  working day, and when `allowed` next rises (ISO 8601). The server computes it; the UI never does. */
export interface UsagePace { allowed: number; perDay: number; next: string }

/** E33's `usage` and E35's answer (api.md §20, §31): account-wide, as of `seenAt` (Tako's last reading). A window is
 *  null when the reading lacks it. `pace` (§32.4): null without a weekly `resets_at` or when it is past; absent from a
 *  server before §32. Not a block's token `Usage`. */
export interface ClaudeUsage { fiveHour: UsageWindow | null; sevenDay: UsageWindow | null; seenAt: string; pace?: UsagePace | null }

/** The days of `~/.tako/daily-budget.json` (api.md §32.2), Monday first. */
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const DAILY_BUDGET_MODES = ['warn', 'pause', 'off'] as const;
export type DailyBudgetMode = (typeof DAILY_BUDGET_MODES)[number];

/** The daily share setting (api.md §32.2): working days (at least one) and what being ahead does. E33's and E55's body. */
export interface DailyBudget { days: Weekday[]; mode: DailyBudgetMode }

/** E33 (api.md §18.1): the projects, the newest usage reading (null before Tako's first reading), and the daily share
 *  setting (§32.4; null from a server before it). */
export interface AllRuns {
  projects: AllRunsProject[]; usage: ClaudeUsage | null; dailyBudget: DailyBudget | null;
  /** api.md §45.5: one entry per account, in registry order; null from a server before it. */
  accounts: AccountUsage[] | null;
  /** api.md §46.2: every schedule's facts, E75's order; [] from a server before it, and when the file does not read. */
  schedules: AllRunsSchedule[];
  /** api.md §46.2: E75's 409 text when `schedules.json` does not read; else null. */
  schedulesError: string | null;
}

/** E33 `accounts`, one entry (api.md §45.5): the account's newest reading (null before its first), its pace inside it,
 *  and its daily share setting. */
export interface AccountUsage {
  id: string; name: string; plan: string | null; managed: boolean; loggedIn: boolean; usage: ClaudeUsage | null; dailyBudget: DailyBudget | null;
}

/** `line`: null when the problem is about the whole file. */
export interface Problem { check: string; file: string; line: number | null; block: string | null; message: string }

/** The `start` declaration as written (api.md §4). */
export interface StartValue { name: string; kind: 'text' | 'name'; value: string; line: number }
export interface Start {
  pipeline: string; line: number; values: StartValue[]; skip: { name: string; line: number }[]; conductor: 'tako' | 'session';
}

/** E2. `source` is the text of run.tako, unchanged. */
export interface RunDetail {
  id: string; state: RunStatus; source: string; graph: Graph | null; start: Start | null; problems: Problem[]; events: TakoEvent[];
  /** api.md §17.3; the page folds it again from `events` as they arrive (src/archive.ts). */
  archived: Archived | null;
  /** api.md §42.6; null without an open status, and from a server before it. */
  resume: Resume | null;
}

/** E9, E10. */
export type BlockFileKind = 'output' | 'diff';

/** E4 body: the values and switches of the start panel. Named as `run-started` records them (runner.md §3).
 *  `parameters` leaves out blank fields: the pipeline's default applies. `skipped`: optional blocks switched off. */
export interface StartBody {
  parameters: Record<string, string>; skipped: string[]; budget?: Budget; stages?: Record<string, StageChoice>;
  /** api.md §26.5, §28.7: a pasted Linear or Jira URL, or an id; absent: none. */
  ticket?: string;
  /** api.md §32.5: `false` starts it although the week is ahead of its pace (Start anyway); absent: checked. */
  daily_budget?: false;
  /** api.md §34.4: who conducts; absent: the run file's `start` setting, else Tako. */
  conductor?: Conductor;
  /** api.md §34.4: a conducted run's one model and effort (its one session); absent: Claude Code's default. */
  model?: string; effort?: string | null;
  /** api.md §45.7: a change at Start, for this run only; absent: the pipeline's, else the project's, else `default`. */
  account?: string;
}

/** E7 body (api.md §23.4, §32.6): `budget` the new one, null for none; absent on a pause from E6. `daily_budget: false`:
 *  go on anyway past a daily budget pause, unchecked to the run's end. */
export interface ResumeBody { budget?: Budget | null; daily_budget?: false }

/** E54 (api.md §30.5): run again from stage `block`. `text`: the note; `force`: lose the worktree's hand edits, sent only
 *  after the user confirmed that (its 409 `dirty_worktree`). */
export interface RerunBody { block: string; text?: string; force?: boolean }

/** A file sent with a chat message (api.md §10.2): `data` is base64. */
export interface Attachment { name: string; type: string; data: string }

/** What an answer carries besides its wait and choice. A chat adds `attachments` and `mode` (with `answer`, `allow`,
 *  `always`) and `verdict` (with `accept`), api.md §10.3; `model` and `effort` only with `answer` on a turn wait
 *  (api.md §24.2; effort null: back to none). */
export interface AnswerMore {
  text?: string; attachments?: Attachment[]; mode?: ChatMode; verdict?: string; answers?: Answers; model?: string; effort?: string | null;
  /** api.md §45.7, §45.8: a chat's next turn on another account (`answer` on a turn wait only). */
  account?: string;
}

/** E5 `answers` on an `AskUserQuestion` wait (api.md §10.7): each question's text to the chosen label, the labels of a
 *  `multiSelect` joined by `, ` (a list when a label itself holds `, `), or the "Other" text as typed. */
export type Answers = Record<string, string | string[]>;

/** One question of an `AskUserQuestion` wait's `input` (api.md §10.7). */
export interface Question {
  question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[];
}

/** E5 body. */
export type AnswerBody = AnswerMore & { waiting: number; choice: Choice };

/** E16 body: continue a finished stage as a chat. */
export interface ChatBody { text: string; attachments?: Attachment[]; mode?: ChatMode; model?: string; effort?: string | null; account?: string }

/** E20: whether E21 would merge now (api.md §11.4). Asked from git on every call, never in the log.
 *  `into`: the main tree's branch (null on a detached or unborn HEAD); `run`: a run working in the main tree. */
export const GIT_OPERATIONS = ['merge', 'rebase', 'cherry-pick', 'revert', 'bisect'] as const;
export type GitOperation = (typeof GIT_OPERATIONS)[number];
/** `busy_git`: the git operation the main tree is in the middle of, else null. */
export interface MergeCheck {
  into: string | null; busyGit: GitOperation | null; conflicts: string[]; dirty: string[]; run: string | null; applied: boolean; can: boolean;
  /** `run_project`: the E13 id of the project `run` belongs to (api.md §11.4, §19.5); null without `run` or from an older server. */
  runProject: string | null;
}

/** E6 to E8: what the run header can tell a run to do. */
export type RunCommand = 'pause' | 'resume' | 'stop';

export function isContainer(block: Block): block is ContainerBlock {
  return block.kind === 'loop' || block.kind === 'parallel' || block.kind === 'use';
}

// ---- Projects, new runs, live text (api.md §9) ----

/** E13, one row; E14's `project`. `id` is the `{p}` of every run path. `used`: null without a session. */
export interface Project {
  id: string; name: string; path: string; source: 'serve' | 'added' | 'claude'; used: string | null;
  /** How the UI names it (api.md §9.1): `name`, or `"repo · live16"` when two listed projects share a name. `name` when
   *  the server sends none. */
  label: string;
  /** Its name in `.tako` text (api.md §19.1); null when Tako cannot name it (a clash, a digit first). */
  handle: string | null;
  /** Worktree folders (as the server names them) and tako/* branches whose run folder is gone (api.md E13). Tako never removes them. */
  orphans: Orphans;
  /** Its default framework for new runs (api.md §12.2); `full` when none is set. A stored name may no longer exist. */
  framework: string;
  /** Whether it is framework ready (api.md §14.2); null from a server before readiness. */
  readiness: Readiness | null;
  /** Its own account (api.md §45.7 E83), an id; null when none is set, and from a server before it. */
  account: string | null;
}
/** E56 (api.md §35.2), one subfolder: `git` when it has a `.git` folder; `listed` its E13 id when listed, else null. */
export interface Folder { name: string; path: string; git: boolean; listed: string | null }
/** E56: the real path of the folder read, its subfolders sorted by name, at most 200; `more` when cut. */
export interface Folders { path: string; more: boolean; folders: Folder[] }
/** E56's query: `path` absolute, `~` or `~/…`; `prefix` case-blind; `repos` only git repos. */
export interface FolderQuery { path: string; prefix?: string; repos?: boolean }
/** E13 `orphans` (api.md §9.1). `pins`: the `refs/tako/<run-id>/` prefixes of gone runs that still have a folder or branch
 *  (§30.3 "Leftover pins"); [] from a server before them. `count` counts entries of all three. */
export interface Orphans { count: number; folders: string[]; branches: string[]; pins: string[] }

/** api.md §14.2: facts read from the disk on every E13. `agents`: names of `.claude/agents/*.md` per folder.
 *  `skills`: the fixed three, `found` where (null: nowhere). `templates`: per template, its `agent` defaults without an
 *  agent file; `missing` null when the template does not parse. */
export const SKILL_PLACES = ['repository', 'home'] as const;
export interface Readiness {
  ready: boolean;
  agents: { repository: string[]; home: string[] };
  skills: { name: string; found: (typeof SKILL_PLACES)[number] | null }[];
  templates: { name: string; source: (typeof TEMPLATE_SOURCES)[number]; missing: { name: string; parameter: string }[] | null }[];
}

/** E15, one template. `task`: the parameter of the "Task" box (null if none); `context`: of "More information". */
export interface TemplateParameter { name: string; kind: 'text' | 'agent'; default: string | null }
/** `interactive` ones start switched off: Tako cannot run them yet. */
export interface OptionalBlock { name: string; interactive: boolean }
export const TEMPLATE_SOURCES = ['repository', 'home', 'shipped'] as const;
export const TEMPLATE_TREES = ['main', 'worktree'] as const;
/** `source`: where the template file was found. `tree`: where its runs work (api.md §9.2, §11.1): `main` for one
 *  interactive stage and nothing else (Just Claude), else its own `worktree`. `problem`: a `.tako/` file that does not
 *  parse, why (`line 5: …`); it is listed with no parameters, and E11 refuses it (api.md §16.1). */
export interface Template {
  name: string; source: (typeof TEMPLATE_SOURCES)[number]; purpose: string; parameters: TemplateParameter[];
  optional: OptionalBlock[]; task: string | null; context: string | null; tree: (typeof TEMPLATE_TREES)[number];
  problem: string | null;
  /** The pipeline's saved account (api.md §45.7 E84), an id; null when none is saved, and from a server before it. */
  account: string | null;
  /** api.md §48.6: the pipeline's priority; null when none, and from a server before it. */
  priority: Priority | null;
  /** api.md §48.6: the pipeline's to-dos in order; [] when none, and from a server before it. */
  todos: Todo[];
}
/** One pipeline in History (api.md §17.6): `name` is where Restore puts it, `file` its path in `.tako/archive/`. */
export interface ArchivedTemplate { name: string; file: string; purpose: string }
/** E15. `agents`: what an `agent` parameter can name, `claude` first. `archived`: the project's pipelines in History. */
export interface Templates {
  templates: Template[]; agents: string[]; archived: ArchivedTemplate[];
  /** api.md §48.6: `~/.tako/pipelines.json` does not parse, the 409's words; else null, and from a server before it. */
  pipelinesProblem: string | null;
}

/** E32's answer (api.md §17.5): where the file is now, and every template that moved with it. */
export interface TemplateMove { file: string; names: string[] }

/** E11 body: `parameters` and `skipped` mean what they mean in E4. `attachments` go with the task (api.md §9.3).
 *  `framework`: absent means the project's default (api.md §12.4). */
export interface NewRunBody {
  template: string; parameters: Record<string, string>; skipped: string[]; attachments?: Attachment[]; framework?: string;
  /** E13 ids of the other projects a Just Claude chat also works in (api.md §19.3); absent: none. */
  projects?: string[];
  /** api.md §23.4; absent: no budget. */
  budget?: Budget;
  /** api.md §24.2: model and effort per block, only those that differ from the agent file; absent: none. */
  stages?: Record<string, StageChoice>;
  /** api.md §26.5, §28.7: a pasted Linear or Jira URL, or an id; absent: none. */
  ticket?: string;
  /** api.md §32.5: `false` starts it although the week is ahead of its pace (Start anyway); absent: checked. */
  daily_budget?: false;
  /** api.md §34.4: who conducts; absent: Tako. */
  conductor?: Conductor;
  /** api.md §34.4: a conducted run's one model and effort (its one session); absent: Claude Code's default. */
  model?: string; effort?: string | null;
  /** api.md §45.7: a change at New run, for this run only; absent: the pipeline's, else the project's, else `default`. */
  account?: string;
}

// ---- Tickets: Linear and Jira (api.md §26, §28) ----

/** A saved Jira site as E44 lists it (api.md §28.5). The token itself never comes back: only that there is one. */
export interface JiraSite { site: string; email: string; token: boolean }
/** E44's 200 without `ref`: which trackers and Jira sites are set up. */
export interface TicketSetup { linear: { key: boolean }; jira: JiraSite[] }
/** E44's 200 with `ref`: the tracker the ref names, whether that tracker (that site) has credentials, the ticket, when
 *  it was last asked (`checked`, null without credentials or a fresh answer) and why the call failed (`error`). */
export interface TicketInfo { tracker: Tracker; credentials: boolean; ticket: Ticket | null; checked: string | null; error: string | null }
/** E40's 200: a key saved (with its owner's name in Linear) or removed. The key itself never comes back. */
export interface LinearKey { key: boolean; name: string | null }
/** E45's body (api.md §28.6): a site's email and token, or `token: null` to remove that site. */
export interface JiraKeyBody { site: string; email?: string; token: string | null }
/** E45's 200: the site saved (with your display name in Jira) or removed. The token itself never comes back. */
export interface JiraKey { credentials: boolean; site: string; name: string | null }

// ---- Usage estimate (api.md §23.3) ----

/** E38 body: E11's; only agent parameters, `skipped` and the accounts change the answer. `account` and `stages`
 *  (api.md §45.6): the run's account change and each stage's own account, as E11 takes them. */
export type EstimateBody = Pick<NewRunBody, 'template' | 'parameters' | 'skipped'> & { account?: string; stages?: Record<string, StageChoice> };
export interface Range { low: number; high: number }
export const ESTIMATE_BASES = ['history', 'guess', 'partly-guess'] as const;
export const ESTIMATE_FROM = ['project', 'all', 'guess'] as const;
/** One stage that costs, per execution; `from`: whose past runs, or a guess. `chat`: it costs what you talk.
 *  `model`, `effort`: what the agent file (else the fallback) gives the stage (api.md §24.2); null from a server before
 *  §24, and `effort` null when none. */
export interface EstimateStage {
  block: string; performer: string | null; low: number; high: number; from: (typeof ESTIMATE_FROM)[number]; chat: boolean;
  model: string | null; effort: string | null;
  /** api.md §45.6: the account the stage runs on; null from a server before it. */
  account: string | null;
}
/** A loop's rounds and the `runs` of history behind them (0: the defaults). */
export interface EstimateLoop { block: string; low: number; high: number; max: number; runs: number }
/** E38's 200. `cost` in dollars, all stages; `fiveHour` the run's share of its account's window, 0 to 1, null while
 *  `perDollar` is unknown. With stages on other accounts (api.md §45.6), `fiveHour` and `perDollar` count the run's
 *  account's stages only, and `otherAccounts` the others, each with its own window share. */
export interface Estimate {
  cost: Range; fiveHour: Range | null; perDollar: number | null; basis: (typeof ESTIMATE_BASES)[number];
  stages: EstimateStage[]; loops: EstimateLoop[];
  /** The run's account; null from a server before §45. */
  account: string | null;
  otherAccounts: OtherAccountEstimate[];
}
/** E38 `other_accounts`, one entry (api.md §45.6). */
export interface OtherAccountEstimate { account: string; cost: Range; fiveHour: Range | null; perDollar: number | null }

// ---- Frameworks (api.md §12) ----

export const FRAMEWORK_SOURCES = ['shipped', 'home'] as const;
export const FRAMEWORK_TEMPLATES = ['all', 'shipped', 'none-but-solo'] as const;
/** E24, one entry. `prompt`: the resolved absolute path, or null. `problem`: why it cannot be used now; E11, E4 and E23 refuse it. */
export interface Framework {
  name: string; source: (typeof FRAMEWORK_SOURCES)[number]; prompt: string | null;
  userClaudeMd: boolean; userSkills: boolean; autoMemory: boolean; templates: (typeof FRAMEWORK_TEMPLATES)[number]; problem: string | null;
}

/** E12: one assistant message, in order: text as written, a tool by its name and one short line `about` it.
 *  `call`: an `Agent` or `Task` tool's `tool_use` id, which its subagent's `started` names (api.md §25.2). */
export type LivePart = { text: string } | { tool: string; about?: string; call?: string };

/** E12 `started` (api.md §25.2): the `Agent` call it answers, `subagent_type`, `description`, the prompt's first 2,000
 *  characters. Null where the stream named none. `parent`: the `agent_id` of the subagent that made the call, null when
 *  the main thread did; `depth`: 1 at the top, 1 when the line has none (api.md §34.3). */
export interface SubagentStarted {
  call: string | null; agent: string | null; job: string | null; prompt: string | null; parent: string | null; depth: number;
}
/** E12 `progress`: what it is doing now, and its usage so far. Null where the stream named none. */
export interface SubagentProgress { doing: string | null; tokens: number | null; tools: number | null; ms: number | null }
/** E12 `ended`: `status` as Claude Code sent it (`completed` is done), the summary and the usage. No cost (§25.3). */
export interface SubagentEnded { status: string; summary: string | null; tokens: number | null; tools: number | null; ms: number | null }

/** `id`: the SSE id, the message's line in the stream file. `turn`: a chat's turn (api.md §9.4). A `delta` is a piece of
 *  the text Claude is writing: deltas build a draft, which the next `parts` message replaces. A message with `subagent`
 *  (its `agent_id`) is a subagent's own (api.md §25.2): it belongs in its card, never in the main thread. */
export type LiveMessage =
  | { id: number; turn?: number; parts: LivePart[] }
  | { id: number; turn?: number; delta: string }
  | SubagentMessage;
export type SubagentMessage =
  | { id: number; turn?: number; subagent: string; started: SubagentStarted }
  | { id: number; turn?: number; subagent: string; parts: LivePart[] }
  | { id: number; turn?: number; subagent: string; progress: SubagentProgress }
  | { id: number; turn?: number; subagent: string; ended: SubagentEnded };

// ---- Building a pipeline (api.md §13) ----

export const AGENT_SOURCES = ['builtin', 'repository', 'home'] as const;
/** E25 `projects` (api.md §19.9): another project with a handle and agents of its own; each named `handle/name`. */
export interface ProjectAgents { id: string; handle: string; agents: AgentInfo[] }
/** E25: the project's agents, and other projects' (absent from a server before §19.9: none). */
export interface Agents { agents: AgentInfo[]; projects: ProjectAgents[] }

/** E25, one agent. `tools`: null means all tools. `file`: relative to the project when inside it, else absolute.
 *  `prompt`: the file's body. `problem`: why Tako cannot read the file; it is still listed. */
export interface AgentInfo {
  name: string; source: (typeof AGENT_SOURCES)[number]; file: string | null; description: string | null;
  tools: string[] | null; model: string | null; task: string | null;
  /** The file's `effort:` (api.md §24.2); null when none, and from a server before §24. */
  effort: string | null; verdicts: string[]; prompt: string | null; problem: string | null;
}

/** E26 body. `from`: a template name in E15's lookup, copied as written with the name replaced. */
export interface NewTemplateBody { name: string; purpose?: string; from?: string }

/** What a template file is now (E27, E28's 200, and E28's 409 body): its text, `version` (`sha256:` of its bytes),
 *  its graph (null when it does not parse) and the problems C1–C12 find. */
export interface TemplateState { version: string; text: string; graph: Graph | null; problems: Problem[] }

/** E26, E27, E28, E30. `editable`: in the project's `.tako/`, whether or not it parses (api.md §16.1). */
export type TemplateFile = TemplateState & {
  name: string; file: string; source: (typeof TEMPLATE_SOURCES)[number]; editable: boolean;
};

/** E43's 200 (api.md §27.4): the template under its new name, as E27, and this project's ready runs and `.tako/`
 *  templates that still name the old name. */
export type TemplateRenamed = TemplateFile & { stillNamed: { runs: string[]; templates: string[] } };

/** One graph edit (api.md §13.3, §21.2). A reference is written as in the language, without `?`: `task`, `build`,
 *  `build.diff`. `after`/`before`, `move.block`, `remove.block`, `wrap-loop.blocks`, `set-loop.block` and `unwrap.block`
 *  may name a loop or parallel by its graph id (`loop:1`), as the ops before it in the same call left the text (§21.1). */
export type Place = { after?: string; before?: string };
export type EditOp =
  | ({ op: 'add-stage'; name: string; agent: string; inputs?: string[] } & Place)
  | ({ op: 'add-gate'; name: string; message?: string; inputs?: string[] } & Place)
  | { op: 'remove'; block: string }
  /** `feedback`: writes `from?` into a block earlier in the same loop, and moves nothing (§21.2). */
  | { op: 'connect'; from: string; to: string; feedback?: boolean }
  /** Neither `after` nor `before`: the end of the pipeline. */
  | ({ op: 'move'; block: string } & Place)
  | { op: 'duplicate'; block: string; name: string }
  | { op: 'wrap-loop'; blocks: string[]; until: Test; max: number }
  | { op: 'set-loop'; block: string; until?: Test; max?: number }
  | { op: 'unwrap'; block: string }
  | { op: 'disconnect'; from: string; to: string }
  | { op: 'set-agent'; block: string; agent: string }
  | { op: 'rename'; block: string; name: string }
  /** A stage's task, a gate's message, a `run`'s command; `null` removes it (api.md §16.2). */
  | { op: 'set-text'; block: string; text: string | null };

/** E28 body. */
export interface EditBody { version: string; ops: EditOp[] }

/** E30 body: the whole file, written when the file on disk is still `version` (api.md §16.1). */
export interface TextBody { version: string; text: string }

/** E36, one Claude Code session of the project (api.md §22). `started`: its first time, null without one; `updated`: the
 *  file's last write. `message`: the first user message's first line, at most 120 characters. `calls`: agent calls; 0 means
 *  E37 refuses it. `imported`: this project's runs imported from it, sorted; [] when none. */
export interface Session {
  id: string; short: string; started: string | null; updated: string; message: string; calls: number; imported: string[];
}
/** E36: the newest 50 sessions (all with `?all=1`), newest first; `total` counts all of them. */
export interface Sessions { total: number; sessions: Session[] }
/** E37's 200: the template's name and the runs it wrote (the finished `imported` one, the `ready` one), with the counts
 *  `tako import` prints (api.md §22). */
export interface SessionImport { template: string; imported: string; ready: string; calls: number; parallels: number; missing: number }

// ---- Git panel of a project's main folder (api.md §29) ----

export const GIT_INDEX = ['added', 'modified', 'deleted', 'renamed', 'typechange'] as const;
export const GIT_TREE = ['modified', 'deleted', 'typechange', 'untracked'] as const;
export const GIT_ACTIONS = ['stage', 'commit', 'fetch', 'pull', 'push', 'merge'] as const;
export type GitIndex = (typeof GIT_INDEX)[number];
export type GitTree = (typeof GIT_TREE)[number];
export type GitAction = (typeof GIT_ACTIONS)[number];

/** One changed file of E46 (api.md §29.4). `index`: what is staged; `tree`: what is not; both set: partly staged.
 *  `changing`: changed since the running turn in the main folder began (api.md §29.3). */
export interface GitFile {
  path: string; index: GitIndex | null; tree: GitTree | null; from: string | null; conflicted: boolean; changing: boolean;
}
/** One commit of E46's `log`. `pushed`: null without an upstream. */
export interface GitCommit { commit: string; short: string; subject: string; author: string; time: string; pushed: boolean | null }
/** E46's 200, also the answer of every git POST but E53 (api.md §29.4). Computed from git on each call, never stored. */
export interface GitStatus {
  branch: string | null; head: string | null; detached: boolean; unborn: boolean;
  upstream: string | null; ahead: number | null; behind: number | null; fetchedAt: string | null;
  busyGit: string | null; run: string | null; runProject: string | null; turnStarted: string | null; gitAction: GitAction | null;
  files: GitFile[]; truncated: boolean; log: GitCommit[];
}
/** E53's 200 (api.md §29.9): a drafted commit message and what the one Haiku call cost. */
export interface GitDraft { message: string; cost: number; cut: boolean }
/** A git POST's 409 beyond its `error` (api.md §29.2, §29.6, §29.8): git's own words, and what the refusal names. */
export interface GitRefusal {
  output: string | null; diverged: boolean; changing: string[]; gitAction: GitAction | null;
}

// ---- Quit Tako (api.md §37.4) ----

/** One row of E57's 409 `working`: a block Claude drives now; `block` null when the server names only the run.
 *  `runProject`: the run's project as the server names it. A row does not say whether the block is a stage or a chat. */
export interface QuitWork { runProject: string; run: string; block: string | null }
/** E57's 409: the server's words (`error`) and the work; nothing stopped. */
export interface QuitWorking { stopping: false; message: string; working: QuitWork[] }
/** E57's answer: `202 {"stopping": true}`, or the 409 that names the work. */
export type QuitAnswer = { stopping: true } | QuitWorking;

// ---- Text snippets (api.md §39) ----

export const SNIPPET_SCOPES = ['mine', 'project'] as const;
/** `mine`: `~/.tako/snippets/`; `project`: `<project main folder>/.tako/snippets/` (api.md §39.1). */
export type SnippetScope = (typeof SNIPPET_SCOPES)[number];
/** One snippet (E59 to E63): `name` is its file name without `.md`; `version` the file's `sha256:` (api.md §39.2). */
export interface Snippet { scope: SnippetScope; name: string; title: string; text: string; version: string }
/** A file E59 left out, with why in the server's words. */
export interface SkippedSnippet { scope: SnippetScope; file: string; why: string }
/** E59's 200: the snippets in order; `folders.project` only with `project`. */
export interface SnippetList {
  snippets: Snippet[];
  folders: { mine: string; project: string | null };
  skipped: SkippedSnippet[];
}
/** The body of E61 (create) and of E62 (replace the text if `version` still matches). */
export interface NewSnippet { title: string; text: string }
export interface SnippetText { text: string; version: string }

export const COMMAND_KINDS = ['command', 'skill'] as const;
/** One row of E65 (api.md §39.3): what a chat there can run, inserted as `name` (`/review`). `scope` `mine`: personal. */
export interface ClaudeCommand {
  name: string; kind: (typeof COMMAND_KINDS)[number]; scope: SnippetScope; description: string; hint: string | null;
}

// ---- Rules (api.md §40, §41) ----

export const RULE_SWITCH_NAMES = ['no_coauthor', 'commit_guard', 'sandbox'] as const;
/** `no_coauthor`: no co-author instruction; `commit_guard`: Tako's hook asks before a commit (api.md §40.1);
 *  `sandbox`: Claude Code's sandbox holds path and host musts against programs too (api.md §41.2). */
export type RuleSwitchName = (typeof RULE_SWITCH_NAMES)[number];
export const RULE_FROM = ['project', 'mine', 'default'] as const;
/** The file a switch's value came from: `<main folder>/.tako/rules.json`, `~/.tako/rules.json`, or neither. */
export type RuleFrom = (typeof RULE_FROM)[number];
export interface RuleSwitch { on: boolean; from: RuleFrom }
export type RuleSwitches = Record<RuleSwitchName, RuleSwitch>;
export const RULE_FORCES = ['enforced', 'advice', 'off'] as const;
/** `enforced`: Claude Code applies it whatever Claude does; `advice`: text Claude reads and may ignore; `off`: a switch
 *  that is off or cannot run (the guard off or without perl, the sandbox off), shown under Not in force. */
export type RuleForce = (typeof RULE_FORCES)[number];
export const PERMISSION_EFFECTS = ['deny', 'ask', 'allow'] as const;
export type PermissionEffect = (typeof PERMISSION_EFFECTS)[number];
export const MUST_TEMPLATES = ['no-command', 'ask-command', 'no-write', 'no-read', 'no-host'] as const;
/** The five shapes of line Tako can enforce (api.md §41.1). */
export type MustTemplate = (typeof MUST_TEMPLATES)[number];
export const RULE_SCOPES = ['project', 'mine'] as const;
/** Which rules file: the project's `<main folder>/.tako/rules.json` or the personal `~/.tako/rules.json`. */
export type RuleScope = (typeof RULE_SCOPES)[number];
/** A must row's own fields (api.md §41.7): its id, template and file, and the line it was made from. */
export interface MustOfRow { id: string; template: MustTemplate; scope: RuleScope; from: string | null }
/** One row of E66 (api.md §40.5, §41.7). `kind` is read as the server's word (switch, must, mode, permission, hook,
 *  setting, tools, instructions, agent, framework, boundary); `name` only on a switch row, `effect` only on a permission
 *  row, `must` only on a must row. `where`: block ids, null for all; `changed`: null without a hash or without `run`.
 *  `madeMust`: a boundary row made into that must; `canMust`: the row offers Make it a must. */
export interface RuleRow {
  force: RuleForce;
  kind: string;
  name: RuleSwitchName | null;
  effect: PermissionEffect | null;
  text: string;
  caveat: string | null;
  where: string[] | null;
  source: string;
  changed: boolean | null;
  /** The exact setting, shown muted (api.md §40.5 "Plain words"); null when there is none. */
  detail: string | null;
  must: MustOfRow | null;
  madeMust: string | null;
  canMust: boolean;
}
/** E66's 200. `frozen`: the run's own recorded rules (false without `run`, and for a run from before §40). */
export interface RulesAnswer {
  /** api.md §45.9: the run's account (with `run`), else the project's resolved one; null from a server before it. */
  account: RulesAccount | null;
  switches: RuleSwitches;
  /** `switches.sandbox.caveat_on` (api.md §41.7): the caveat the sandbox row has when on, shown before turning it on. */
  sandboxCaveatOn: string;
  frozen: boolean;
  /** The stages of the run's frozen graph (an AI-conducted run counts 1); null without `run`. */
  stageCount: number | null;
  rules: RuleRow[];
  notInForce: string[];
  cut: boolean;
  problem: string | null;
}
/** E66 `account` (api.md §45.9). */
export interface RulesAccount { id: string; name: string; plan: string | null; org: string | null; managed: boolean }
/** E67's body: one or more switches, `null` removes the key from that file. */
export type RuleValues = Partial<Record<RuleSwitchName, boolean | null>>;
export type RulesBody = ({ scope: 'mine' } | { scope: 'project'; project: string }) & RuleValues;

/** E68's pick (api.md §41.4): a template with its value, or the commit guard, which already does it. */
export type MustSuggestion = { template: MustTemplate; value: string } | { template: 'commit-guard' } | { template: 'co-author' } | { template: 'none' };
/** E68's 200 (api.md §41.4): a pick; `none`, cannot be enforced; the commit guard; or `null`, the call failed or found
 *  nothing usable. `why` says the last three in plain words; the menu works either way. */
export interface MustSuggest { suggestion: MustSuggestion | null; why: string | null; cost: number }
/** E69's body (api.md §41.5): `dryRun` previews, saving nothing. */
export type MustBody = ({ scope: 'mine' } | { scope: 'project'; project: string }) & {
  template: MustTemplate; value: string; from: string | null; dryRun: boolean;
};
/** E69's 200 or 201: every sentence is the server's. `must.id` is null on a preview; `duplicate`: nothing written. */
export interface MustPreview {
  must: { id: string | null; template: MustTemplate; value: string; from: string | null; scope: RuleScope };
  words: string;
  rules: string[];
  stages: string | null;
  limit: string | null;
  duplicate: boolean;
}

// ---- Spend per project and per agent (api.md §43, ADR-042) ----

/** E74's `range` (api.md §43.4): `week` is the default. */
export const SPEND_RANGES = ['week', 'today', '30d', 'all'] as const;
export type SpendRange = (typeof SPEND_RANGES)[number];
/** One agent of a project (api.md §43.6): `stage`, dollars as the main thread of executions it performed; `subagent`,
 *  as a subagent, nested ones included. `claude` is the main thread of Just Claude and of a conductor. */
export interface SpendAgent { agent: string; cost: number; share: number | null; uses: number; stage: number; subagent: number }
/** One project with a cost in range, by E13 id; `agents` largest cost first. */
export interface SpendProject { project: string; name: string; cost: number; share: number | null; runs: number; agents: SpendAgent[] }
/** E74's 200 (api.md §43.6). Every `share` is a share of one weekly window, null when `factor.perDollarWeek` is null.
 *  `window` and `outside` only for `week`; `outside.why` `above`: Tako's estimate is above the week's reading. */
export interface Spend {
  range: { name: SpendRange; from: string; to: string };
  factor: { perDollarWeek: number | null; windows: number; spread: number | null };
  tako: { cost: number; share: number | null };
  window: { used: number; seenAt: string | null } | null;
  outside: { share: number; why: null } | { share: null; why: 'above' } | null;
  projects: SpendProject[];
  gaps: { imported: number; unsplit: number };
  /** api.md §45.6: the account it counts; null from a server before it (then `default`). */
  account: string | null;
}

// ---- Scheduled runs (api.md §44, ADR-043) ----

/** `run-started.schedule` (api.md §44.5), and E1's and E33's row `schedule` (§44.10): the schedule that started the run
 *  and its days and time as they were then (`when`, frozen: "weekdays 07:00"). */
export interface RunSchedule { id: string; when: string }

/** A schedule's days (api.md §44.1): Monday to Friday, or every day. Nothing else. */
export const SCHEDULE_DAYS = ['weekdays', 'daily'] as const;
export type ScheduleDays = (typeof SCHEDULE_DAYS)[number];

/** Why a fire was skipped (api.md §44.4): the schedule's last run still open, the daily budget pausing new runs, or the
 *  schedule off (a plist left over). */
export const SKIP_REASONS = ['open', 'daily-budget', 'off'] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/** The facts (api.md §15.1) of a fired run, so its words are a run row's (§44.6 `last.facts`). */
export interface ScheduleFacts { state: RunStatus; waits: Wait[]; worktrees: RowWorktree[]; pause: RunPause | null }

/** One entry of a schedule's history (api.md §44.5, §44.6): `fired` with its run; `skipped` with `why` (and `run` for
 *  `open`, `error` for `daily-budget`); `failed` with the server's `error`. */
export type ScheduleEntry =
  | { time: string; outcome: 'fired'; run: string }
  | { time: string; outcome: 'skipped'; why: SkipReason; run: string | null; error: string | null }
  | { time: string; outcome: 'failed'; error: string };

/** E75's `last`: the newest history entry; for `fired`, the run's facts (null when the server could not read them). */
export type ScheduleLast = ScheduleEntry & { facts: ScheduleFacts | null };

/** One schedule of E75 (api.md §44.6). `project` is an E13 id. `installed`: its LaunchAgent file exists (a live check).
 *  `next`: the next local instant that matches, null when off. `history`: the newest 10 entries, newest first.
 *  `budgetPauses` (api.md §46.2): the daily budget of the account its fires use is in `pause` mode. */
export interface Schedule {
  id: string; project: string; pipeline: string; parameters: Record<string, string>; skipped: string[];
  days: ScheduleDays; time: string; budget: Budget; on: boolean; installed: boolean; budgetPauses: boolean;
  next: string | null; last: ScheduleLast | null; history: ScheduleEntry[];
}

/** One schedule of E33's `schedules` (api.md §46.2): E75's facts without `next` and `history`; `last` without `facts`. */
export interface AllRunsSchedule {
  id: string; project: string; pipeline: string; days: ScheduleDays; time: string; on: boolean; installed: boolean;
  budgetPauses: boolean; last: ScheduleEntry | null;
}

/** E76's body (api.md §44.7): with `id` it replaces that schedule (and keeps `on`), without it creates one, on. */
export interface ScheduleBody {
  id?: string; project: string; pipeline: string; parameters: Record<string, string>; skipped: string[];
  days: ScheduleDays; time: string; budget: Budget;
}

/** E76's 200 (api.md §44.7): saved; `installed` false with launchctl's `error`; `warning` when `claude` is not on the
 *  recorded PATH. */
export interface ScheduleSaved { id: string; installed: boolean; error: string | null; warning: string | null }

/** E77's 200 (api.md §44.8); `error` when switching on could not load the LaunchAgent. */
export interface ScheduleSwitched { on: boolean; installed: boolean; error: string | null }

// ---- Claude accounts (api.md §45, ADR-044) ----

/** One account of E80 (api.md §45.7). `dir`: null for `default`, Claude Code's own login. `email`, `org`, `plan`,
 *  `checked`: from the last E82, null before. `managed`: a Team or Enterprise seat. `login`: the one terminal command
 *  that logs it in. `problem`: E82 found Claude Code reading another folder, in the server's words; else null. */
export interface Account {
  id: string; name: string; dir: string | null; email: string | null; org: string | null; plan: string | null;
  loggedIn: boolean; managed: boolean; checked: string | null; login: string; problem: string | null;
}

/** E35's 200 (api.md §45.5): the account it answers for and its reading. */
export interface AccountReading { account: string; usage: ClaudeUsage | null }

// ---- Files: browse, search and read a run's tree or the main folder (api.md §49, ADR-048) ----

/** E90 `tree`: a run's worktree or the project's main folder (api.md §49.1). */
export const FILE_TREES = ['worktree', 'main'] as const;
export type FileTree = (typeof FILE_TREES)[number];
/** A changed file's state against base (worktree) or HEAD (main folder); `conflict` in the main folder only. */
export const FILE_CHANGES = ['modified', 'new', 'conflict'] as const;
export type FileChange = (typeof FILE_CHANGES)[number];

/** One entry of E90 (api.md §49.3). A folder carries `changed` (changed files below it, deleted ones included) and
 *  `ignored`; a file its `size`, `mtime` and `change`; a link its `target`, never followed. An ignored file (`.env`)
 *  comes as the server records it: `ignored`, no `size` or `mtime`; never opened. */
export type FileEntry =
  | { kind: 'folder'; name: string; changed: number; ignored: boolean }
  | { kind: 'file'; name: string; size: number | null; mtime: string | null; change: FileChange | null; ignored: boolean }
  | { kind: 'link'; name: string; target: string };

/** E90's 200: one folder's direct children, folders first. `dir` '' is the top. */
export interface FileFolder {
  root: string; tree: FileTree; project: string | null; dir: string;
  entries: FileEntry[]; changedTotal: number; truncated: boolean;
}

export const IMAGE_KINDS = ['png', 'jpeg', 'gif', 'webp'] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

/** E91's 200 (api.md §49.4). `text` null when binary, too large, or a link. */
export interface FileContent {
  path: string; kind: 'file' | 'link'; size: number | null; mtime: string | null; change: FileChange | null;
  text: string | null; lines: number | null; binary: boolean; image: ImageKind | null; tooLarge: boolean; lossy: boolean;
  target: string | null;
}

/** One line of E93's `matches`. */
export interface FileMatch { path: string; line: number; text: string }
/** E93's 200 (api.md §49.5). `truncated`: `limit` (500 matches) or `time` (10 s); null when complete. */
export interface FileSearch { q: string; caseSensitive: boolean; matches: FileMatch[]; files: number; truncated: 'limit' | 'time' | null }

/** Who changed a file (api.md §49.6 step 4-6). */
export const CHANGED_BY_KINDS = ['stage', 'subagent', 'command', 'turn', 'after', 'working', 'unknown', 'uncommitted'] as const;
export type ChangedByKind = (typeof CHANGED_BY_KINDS)[number];
/** One `by` entry: `block`, `exec` and `turn` let the UI open E10's diff or the turn's. */
export interface ChangedBy {
  kind: ChangedByKind; block: string | null; exec: number | null; turn: number | null; stage: string | null; agent: string | null;
}
/** A file's state now: `deleted` too (it has no E90 entry); null when changed back or committed by you. */
export const FILE_NOW = ['modified', 'new', 'deleted'] as const;
export type FileNow = (typeof FILE_NOW)[number];
export interface ChangedFile { path: string; now: FileNow | null; by: ChangedBy[] }

/** What a run with no tree says (api.md §49.1); E90 to E93 answer 409 with it, E94 carries it beside its list. */
export const FILES_GONE = ['merged', 'discarded', 'missing', 'none'] as const;
export type FilesGone = (typeof FILES_GONE)[number];

/** E94's 200 (api.md §49.6). */
export interface FileChanges { tree: FileTree; gone: FilesGone | null; project: string | null; files: ChangedFile[] }
