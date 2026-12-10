// The edge: every byte from the API or a fixture passes through here, from `unknown` to the contract types.
import {
  AGENT_SOURCES, ARCHIVED_BY, SKILL_PLACES, CHAT_MODES, CHOICES, EVENT_TYPES, FRAMEWORK_SOURCES, FRAMEWORK_TEMPLATES, GIT_OPERATIONS, RUN_STATUSES, SETUP_HOWS, TEMPLATE_SOURCES, TEMPLATE_TREES, WAIT_REASONS, WORKTREE_STATES, WORKTREE_STEPS,
  type ChatMode, type Folder, type Folders, type Framework, type Question, type Readiness, type MergeCheck, type Orphans, type RunFramework,
  type Block, type Command, type Graph, type Imported, type Input, type Parameter, type Performer, type Problem,
  type AllRuns, type AllRunsProject, type ClaudeUsage, type UsageWindow, type LiveMessage, type LivePart, type SubagentMessage, type Wait, type Project, type RunDetail, type RunList, type RunSummary, type Start, type StartValue,
  type TakoEvent, type Template, type Templates, type Test, type Usage, type AgentInfo, type TemplateFile, type TemplateState,
  type Archived, type ArchivedTemplate, type TemplateMove, type Agents, type RowWorktree, type Session, type SessionImport, type Sessions,
  type Budget, type BudgetReached, type DailyBudget, type DailyReached, type UsagePace, DAILY_BUDGET_MODES, WEEKDAYS, type StageChoice, type Estimate, type Range, type RunPause, ESTIMATE_BASES, ESTIMATE_FROM,
  type Ticket, type TicketInfo, type TicketSetup, type JiraSite, type JiraKey, type LinearKey, TRACKERS, type TemplateRenamed,
  GIT_ACTIONS, GIT_INDEX, GIT_TREE, type GitCommit, type GitDraft, type GitFile, type GitRefusal, type GitStatus, type QuitWorking,
  SNIPPET_SCOPES, COMMAND_KINDS, type Snippet, type SkippedSnippet, type SnippetList, type ClaudeCommand,
  RULE_SWITCH_NAMES, RULE_FROM, RULE_FORCES, PERMISSION_EFFECTS, type RuleRow, type RuleSwitches, type RulesAnswer,
  MUST_TEMPLATES, RULE_SCOPES, type MustOfRow, type MustPreview, type MustSuggest, type MustSuggestion,
  type OwnStatus, type Resume, type StatusChoice, type StatusLists,
  PRIORITIES, TODO_OPS, type PipelineEntry, type Priority, type Todo, type TodoCounts,
  SPEND_RANGES, type Spend, type SpendAgent, type SpendProject,
  SCHEDULE_DAYS, SKIP_REASONS, type AllRunsSchedule, type RunSchedule, type Schedule, type ScheduleEntry, type ScheduleFacts, type ScheduleLast, type ScheduleSaved,
  type ScheduleSwitched,
  ACCOUNT_FROM, type Account, type AccountReading, type AccountUsage, type RulesAccount, type RunAccount,
  CHANGED_BY_KINDS, FILE_CHANGES, FILE_NOW, FILE_TREES, FILES_GONE, IMAGE_KINDS, type ChangedBy, type ChangedFile, type FileChanges,
  type FileContent, type FileEntry, type FileFolder, type FileMatch, type FileSearch, type FilesGone,
} from './contract';

export class ParseError extends Error {}

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function fail(path: string, want: string): never {
  throw new ParseError(`${path}: expected ${want}`);
}
function obj(v: unknown, path: string): Obj {
  return isObj(v) ? v : fail(path, 'an object');
}
function str(o: Obj, k: string, path: string): string {
  const v = o[k];
  return typeof v === 'string' ? v : fail(`${path}.${k}`, 'a string');
}
function num(o: Obj, k: string, path: string): number {
  const v = o[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : fail(`${path}.${k}`, 'a number');
}
function bool(o: Obj, k: string, path: string): boolean {
  const v = o[k];
  return typeof v === 'boolean' ? v : fail(`${path}.${k}`, 'true or false');
}
function nullable<T>(o: Obj, k: string, path: string, read: (o: Obj, k: string, path: string) => T): T | null {
  return o[k] === null || o[k] === undefined ? null : read(o, k, path);
}
function optional<T>(o: Obj, k: string, path: string, read: (o: Obj, k: string, path: string) => T): T | undefined {
  return o[k] === undefined ? undefined : read(o, k, path);
}
function list<T>(o: Obj, k: string, path: string, item: (v: unknown, path: string) => T): T[] {
  const v = o[k];
  if (!Array.isArray(v)) fail(`${path}.${k}`, 'a list');
  return v.map((x, i) => item(x, `${path}.${k}[${i}]`));
}
function member<T extends string>(allowed: readonly T[], v: unknown, path: string): T {
  const found = allowed.find((a) => a === v);
  return found ?? fail(path, `one of ${allowed.join(', ')}`);
}
function oneOf<T extends string>(o: Obj, k: string, allowed: readonly T[], path: string): T {
  return member(allowed, o[k], `${path}.${k}`);
}
const asString = (v: unknown, path: string): string => (typeof v === 'string' ? v : fail(path, 'a string'));
const strings = (o: Obj, k: string, path: string): string[] => list(o, k, path, asString);
const mode = (o: Obj, k: string, path: string): ChatMode => oneOf(o, k, CHAT_MODES, path);
/** `{"<handle>": ["a.ts", …]}`. */
function fileMap(o: Obj, k: string, path: string): Record<string, string[]> {
  const m = object(o, k, path);
  return Object.fromEntries(Object.keys(m).map((h) => [h, strings(m, h, `${path}.${k}`)]));
}
const object = (o: Obj, k: string, path: string): Obj => obj(o[k], `${path}.${k}`);

/** Chat fields of a turn-beginning event (api.md §10.1); absent outside a chat. */
function chatFields(o: Obj, path: string) {
  return {
    turn: optional(o, 'turn', path, num),
    mode: optional(o, 'mode', path, mode),
    stream: optional(o, 'stream', path, num),
    attachments: optional(o, 'attachments', path, strings),
  };
}

/** What a launch was asked to run (api.md §24.3); both absent on runs from before. An effort without a model reads as
 *  none of them: the model is always set when the fields are. */
function asked(o: Obj, path: string): { modelRequested?: string; effortRequested?: string | null } {
  const model = optional(o, 'model_requested', path, str);
  return model === undefined ? {} : { modelRequested: model, effortRequested: nullable(o, 'effort_requested', path, str) };
}

/** The real model on a turn-ending event (api.md §24.3): absent before, null when the stream named none. */
const realModel = (o: Obj, path: string): { model?: string | null } =>
  o.model === undefined ? {} : { model: nullable(o, 'model', path, str) };

/** A choice of model and effort (api.md §24.2): `model` a text, `effort` a text or null; other keys are left out. */
function stageChoice(v: unknown, path: string): StageChoice {
  const c = obj(v, path);
  const model = optional(c, 'model', path, str);
  const account = optional(c, 'account', path, str);
  return {
    ...(model === undefined ? {} : { model }),
    ...(c.effort === undefined ? {} : { effort: nullable(c, 'effort', path, str) }),
    // api.md §45.2: one more key.
    ...(account === undefined ? {} : { account }),
  };
}

/** api.md §45.4: the account a launch uses; absent on runs from before. */
const launchAccount = (o: Obj, path: string): { account?: string } =>
  o.account === undefined ? {} : { account: str(o, 'account', path) };

/** run-started `account` (api.md §45.2): `{id, from}`. */
function runAccount(o: Obj, k: string, path: string): RunAccount {
  const a = object(o, k, path);
  return { id: str(a, 'id', `${path}.${k}`), from: oneOf(a, 'from', ACCOUNT_FROM, `${path}.${k}`) };
}

/** run-started `stages` (api.md §24.2): block id -> its choice. */
function stageChoices(o: Obj, k: string, path: string): Record<string, StageChoice> {
  const v = object(o, k, path);
  return Object.fromEntries(Object.entries(v).map(([block, c]) => [block, stageChoice(c, `${path}.${k}.${block}`)]));
}

/** A run's parameter values: texts only; anything else is left out. */
function textValues(o: Obj, k: string, path: string): Record<string, string> {
  const v = object(o, k, path);
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

/** An object of texts only (run-started `projects`, api.md §19.2). */
function textMap(o: Obj, k: string, path: string): Record<string, string> {
  const v = object(o, k, path);
  return Object.fromEntries(Object.entries(v).map(([name, x]) => [name, asString(x, `${path}.${k}.${name}`)]));
}

/** E5 `answers` as logged (api.md §10.7): a text, or a list of labels, per question. */
function answers(o: Obj, k: string, path: string): Record<string, string | string[]> {
  const v = object(o, k, path);
  return Object.fromEntries(Object.entries(v).map(([q, a]) => [
    q, typeof a === 'string' ? a : Array.isArray(a) ? a.map((x, i) => asString(x, `${path}.${k}.${q}[${i}]`)) : fail(`${path}.${k}.${q}`, 'a string or a list'),
  ]));
}

// ---- Events ----

function usage(o: Obj, k: string, path: string): Usage {
  const u = obj(o[k], `${path}.${k}`);
  return { input: num(u, 'input', `${path}.${k}`), output: num(u, 'output', `${path}.${k}`) };
}

function imported(o: Obj, k: string, path: string): Imported {
  const i = obj(o[k], `${path}.${k}`);
  const p = `${path}.${k}`;
  return { session: str(i, 'session', p), file: str(i, 'file', p), at: str(i, 'at', p) };
}

/** run-started's `framework` (api.md §12.3). */
function runFramework(o: Obj, k: string, path: string): RunFramework {
  const p = `${path}.${k}`;
  const f = obj(o[k], p);
  return {
    name: str(f, 'name', p),
    promptSource: nullable(f, 'prompt_source', p, str),
    promptFile: nullable(f, 'prompt_file', p, str),
    hash: nullable(f, 'hash', p, str),
    userClaudeMd: bool(f, 'user_claude_md', p),
    userSkills: bool(f, 'user_skills', p),
    autoMemory: bool(f, 'auto_memory', p),
  };
}

/** api.md §17.1: `{"at", "by"}`; absent (a server before History) is null. */
function archived(o: Obj, path: string): Archived | null {
  if (o.archived === undefined) return null;
  return nullable(o, 'archived', path, (q, k, p) => {
    const a = object(q, k, p);
    return { at: str(a, 'at', `${p}.${k}`), by: oneOf(a, 'by', ARCHIVED_BY, `${p}.${k}`) };
  });
}

/** A worktree event's `project` (api.md §19.11): the field only when it names another project. */
function where(o: Obj, path: string): { project?: string } {
  const project = nullable(o, 'project', path, str);
  return project === null ? {} : { project };
}

/** api.md §23.4: `{five_hour?, cost?}`; other keys are left out. */
function budget(o: Obj, k: string, path: string): Budget {
  const b = object(o, k, path);
  const p = `${path}.${k}`;
  const fiveHour = optional(b, 'five_hour', p, num);
  const cost = optional(b, 'cost', p, num);
  return { ...(fiveHour === undefined ? {} : { five_hour: fiveHour }), ...(cost === undefined ? {} : { cost }) };
}

/** api.md §23.4 `reached`: `five_hour` with `seen_at`, or `cost`. */
function reached(o: Obj, k: string, path: string): BudgetReached {
  const r = object(o, k, path);
  const p = `${path}.${k}`;
  return { fiveHour: optional(r, 'five_hour', p, num), seenAt: optional(r, 'seen_at', p, str), cost: optional(r, 'cost', p, num) };
}

/** api.md §32.5 `reached` of a daily budget pause: the week's `used`, the pace's `allowed`, `seen_at`. */
function dailyReached(o: Obj, k: string, path: string): DailyReached {
  const r = object(o, k, path);
  const p = `${path}.${k}`;
  return { used: num(r, 'used', p), allowed: num(r, 'allowed', p), seenAt: nullable(r, 'seen_at', p, str) };
}

/** api.md §26.1, §28.1: `{tracker?, id, url, title?, state?}`; `url` null for a bare Linear id without a key; `tracker`
 *  absent in a log before §28 (it means `linear`, src/linear.ts `trackerOf`). */
function ticket(o: Obj, k: string, path: string): Ticket {
  const t = object(o, k, path);
  const p = `${path}.${k}`;
  const tracker = optional(t, 'tracker', p, (x, key, at) => oneOf(x, key, TRACKERS, at));
  const title = optional(t, 'title', p, str);
  const state = optional(t, 'state', p, str);
  return {
    ...(tracker === undefined ? {} : { tracker }),
    id: str(t, 'id', p), url: nullable(t, 'url', p, str),
    ...(title === undefined ? {} : { title }), ...(state === undefined ? {} : { state }),
  };
}

export function parseEvent(v: unknown, path = 'event'): TakoEvent {
  const o = obj(v, path);
  const base = {
    seq: num(o, 'seq', path),
    time: str(o, 'time', path),
    exec: optional(o, 'exec', path, num),
    raw: o,
  };
  const type = oneOf(o, 'type', EVENT_TYPES, path);
  switch (type) {
    case 'block-waiting':
      return {
        ...base, type, block: str(o, 'block', path),
        reason: oneOf(o, 'reason', WAIT_REASONS, path),
        text: optional(o, 'text', path, str),
        choices: list(o, 'choices', path, (x, p) => member(CHOICES, x, p)),
        turn: optional(o, 'turn', path, num),
        cost: optional(o, 'cost', path, num),
        duration: optional(o, 'duration', path, num),
        verdicts: optional(o, 'verdicts', path, strings),
        tool: optional(o, 'tool', path, str),
        input: optional(o, 'input', path, object),
        // api.md §25.4: only on a subagent's tool wait.
        ...(o.subagent === undefined ? {} : { subagent: str(o, 'subagent', path) }),
        ...(o.subagent_type === undefined ? {} : { subagentType: str(o, 'subagent_type', path) }),
        ...realModel(o, path),
      };
    case 'human-answered':
      return {
        ...base, type, block: str(o, 'block', path),
        waiting: num(o, 'waiting', path),
        choice: oneOf(o, 'choice', CHOICES, path),
        text: optional(o, 'text', path, str),
        attachments: optional(o, 'attachments', path, strings),
        mode: optional(o, 'mode', path, mode),
        verdict: optional(o, 'verdict', path, str),
        answers: optional(o, 'answers', path, answers),
        model: optional(o, 'model', path, str),
        ...(o.effort === undefined ? {} : { effort: nullable(o, 'effort', path, str) }),
        ...launchAccount(o, path),
      };
    case 'block-finished':
      return {
        ...base, type, block: str(o, 'block', path),
        cost: optional(o, 'cost', path, num),
        duration: optional(o, 'duration', path, num),
        usage: optional(o, 'usage', path, usage),
        verdict: optional(o, 'verdict', path, str),
        ...realModel(o, path),
        files: optional(o, 'files', path, strings),
        project_files: optional(o, 'project_files', path, fileMap),
      };
    case 'loop-round':
      return { ...base, type, block: str(o, 'block', path), round: num(o, 'round', path), verdict: optional(o, 'verdict', path, str) };
    case 'block-started':
      return {
        ...base, type, block: str(o, 'block', path),
        performer: optional(o, 'performer', path, str),
        command: optional(o, 'command', path, str),
        round: optional(o, 'round', path, num),
        message: optional(o, 'message', path, str),
        project: optional(o, 'project', path, str),
        tree: optional(o, 'tree', path, str),
        ...chatFields(o, path),
        ...asked(o, path),
        ...launchAccount(o, path),
      };
    case 'block-continued':
      return {
        ...base, type, block: str(o, 'block', path), reason: optional(o, 'reason', path, str),
        message: optional(o, 'message', path, str), ...chatFields(o, path), ...asked(o, path),
        // api.md §45.4, §45.8: a switch of account names the old one; a failed copy says why in `detail`.
        ...launchAccount(o, path),
        ...(o.account_from === undefined ? {} : { accountFrom: str(o, 'account_from', path) }),
        ...(o.transcript === undefined ? {} : { transcript: str(o, 'transcript', path) }),
        ...(o.detail === undefined ? {} : { detail: str(o, 'detail', path) }),
      };
    case 'block-interrupted':
      return { ...base, type, block: str(o, 'block', path) };
    case 'block-failed':
      return {
        ...base, type, block: str(o, 'block', path),
        class: optional(o, 'class', path, str), detail: optional(o, 'detail', path, str),
      };
    case 'block-skipped':
      return { ...base, type, block: str(o, 'block', path), reason: optional(o, 'reason', path, str) };
    case 'run-started':
      return {
        ...base, type, block: optional(o, 'block', path, str), imported: optional(o, 'imported', path, imported),
        parameters: optional(o, 'parameters', path, textValues),
        framework: optional(o, 'framework', path, runFramework),
        projects: optional(o, 'projects', path, textMap),
        budget: optional(o, 'budget', path, budget),
        stages: optional(o, 'stages', path, stageChoices),
        ticket: optional(o, 'ticket', path, ticket),
        conductor: optional(o, 'conductor', path, (x, k, p) => oneOf(x, k, ['tako', 'session'] as const, p)),
        conductorPrompt: optional(o, 'conductor_prompt', path, (x, k, p) => {
          const c = object(x, k, p);
          return { file: str(c, 'file', `${p}.${k}`), hash: str(c, 'hash', `${p}.${k}`) };
        }),
        schedule: optional(o, 'schedule', path, runSchedule),
        account: optional(o, 'account', path, runAccount),
      };
    // api.md §26.6: null unpins.
    case 'run-ticket':
      return { ...base, type, ticket: nullable(o, 'ticket', path, ticket) };
    // api.md §27.1: null resets to the default.
    case 'run-renamed':
      return { ...base, type, name: nullable(o, 'name', path, str) };
    // api.md §42.2: `status` null clears; `label` then null too.
    case 'run-status': {
      const status = nullable(o, 'status', path, str);
      return {
        ...base, type, status, label: status === null ? null : str(o, 'label', path), end: status === null ? false : bool(o, 'end', path),
        note: nullable(o, 'note', path, str),
      };
    }
    // api.md §48.2: null clears; `from` only on the copy at start. A hand-edited log never breaks the run: a level the
    // server does not know reads as none, as State.rakumod folds it.
    case 'run-priority':
      return {
        ...base, type, priority: PRIORITIES.find((p) => p === o.priority) ?? null,
        ...(o.from === 'pipeline' ? { from: 'pipeline' as const } : {}),
      };
    // api.md §48.2: `text` with add and edit, `after` with move. A hand-edited line State.rakumod's `todo-op` skips (an
    // unknown op, a field of the wrong kind) never throws: it stays in the log for its seq, as an `add` without id or
    // text, which foldTodos skips; its id is never taken, so a later `add` of it folds as on the server.
    case 'run-todo': {
      const op = TODO_OPS.find((x) => x === o.op);
      const todo = typeof o.todo === 'string' ? o.todo : undefined;
      const text = typeof o.text === 'string' ? o.text : undefined;
      const after = o.after === undefined || o.after === null ? null : typeof o.after === 'string' ? o.after : undefined;
      const skipped = { ...base, type, op: 'add' as const, todo: '' };
      if (op === undefined || todo === undefined) return skipped;
      if (op === 'add' || op === 'edit') return text === undefined ? skipped : { ...base, type, op, todo, text };
      if (op === 'move') return after === undefined ? skipped : { ...base, type, op, todo, after };
      return { ...base, type, op, todo };
    }
    // api.md §30.1: `text` absent when there is no note.
    case 'run-rewound':
      return {
        ...base, type, from: str(o, 'from', path), blocks: strings(o, 'blocks', path), tree: str(o, 'tree', path),
        text: optional(o, 'text', path, str),
      };
    case 'run-paused': {
      // A pause from E6 has no `reason`; a budget pause carries what reached it (api.md §23.4).
      // A daily budget pause (§32.5): the week's `used` and the pace's `allowed`.
      const byBudget = o.reason === 'budget';
      const byDay = o.reason === 'daily-budget';
      const daily = byDay ? dailyReached(o, 'reached', path) : null;
      return {
        ...base, type, block: optional(o, 'block', path, str), reason: optional(o, 'reason', path, str),
        budget: byBudget ? budget(o, 'budget', path) : undefined,
        reached: byBudget ? reached(o, 'reached', path) : daily ? { used: daily.used, allowed: daily.allowed, ...(daily.seenAt === null ? {} : { seenAt: daily.seenAt }) } : undefined,
        next: optional(o, 'next', path, str),
        resumesAt: o.resumes_at === undefined ? undefined : nullable(o, 'resumes_at', path, str),
        ...launchAccount(o, path),
      };
    }
    case 'run-resumed':
      return {
        ...base, type, block: optional(o, 'block', path, str), reason: optional(o, 'reason', path, str),
        budget: o.budget === undefined ? undefined : nullable(o, 'budget', path, budget),
      };
    case 'limit-wait':
      return { ...base, type, block: optional(o, 'block', path, str), until: optional(o, 'until', path, str) };
    // api.md §11.3: run events, never about a block. `project` (§19.11): absent or null for the home worktree.
    case 'worktree-created':
      return {
        ...base, type, ...where(o, path), path: str(o, 'path', path), branch: str(o, 'branch', path), base: str(o, 'base', path),
        head: nullable(o, 'head', path, str),
        setup: list(o, 'setup', path, (x, p) => {
          const s = obj(x, p);
          return { path: str(s, 'path', p), how: oneOf(s, 'how', SETUP_HOWS, p) };
        }),
      };
    case 'worktree-committed':
      return { ...base, type, ...where(o, path), commit: str(o, 'commit', path), files: strings(o, 'files', path), reason: optional(o, 'reason', path, str) };
    case 'worktree-merged':
      return { ...base, type, ...where(o, path), into: str(o, 'into', path), onto: str(o, 'onto', path), commit: str(o, 'commit', path) };
    case 'worktree-failed':
      return { ...base, type, ...where(o, path), step: oneOf(o, 'step', WORKTREE_STEPS, path), detail: str(o, 'detail', path) };
    case 'worktree-discarded':
    case 'worktree-removed':
      return { ...base, type, ...where(o, path) };
    default:
      return { ...base, type, block: optional(o, 'block', path, str) };
  }
}

/** One events.jsonl file: one JSON object per non-empty line. */
export function parseEventLines(text: string): TakoEvent[] {
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, i) => parseEvent(JSON.parse(line), `events.jsonl line ${i + 1}`));
}

// ---- Graph ----

function test(v: unknown, path: string): Test {
  const o = obj(v, path);
  return { block: str(o, 'block', path), not: bool(o, 'not', path), value: str(o, 'value', path) };
}
function input(v: unknown, path: string): Input {
  const o = obj(v, path);
  return {
    ref: str(o, 'ref', path),
    result: o.result === null ? null : oneOf(o, 'result', ['diff', 'output', 'verdict', 'question'] as const, path),
    maybe: bool(o, 'maybe', path),
  };
}
function performer(v: unknown, path: string): Performer {
  const o = obj(v, path);
  // `project` (api.md §19.9): absent from a graph before it, null when not prefixed.
  return { kind: oneOf(o, 'kind', ['agent', 'skill', 'parameter'] as const, path), name: str(o, 'name', path), project: nullable(o, 'project', path, str) };
}
function command(v: unknown, path: string): Command {
  const o = obj(v, path);
  const kind = oneOf(o, 'kind', ['text', 'parameter'] as const, path);
  return kind === 'text' ? { kind, value: str(o, 'value', path) } : { kind, name: str(o, 'name', path) };
}
function parameter(v: unknown, path: string): Parameter {
  const o = obj(v, path);
  return {
    name: str(o, 'name', path),
    kind: oneOf(o, 'kind', ['text', 'agent'] as const, path),
    default: nullable(o, 'default', path, str),
    line: num(o, 'line', path),
  };
}
const when = (o: Obj, path: string): Test | null => (o.when == null ? null : test(o.when, `${path}.when`));

export function parseBlock(v: unknown, path: string): Block {
  const o = obj(v, path);
  const base = {
    id: str(o, 'id', path),
    name: nullable(o, 'name', path, str),
    line: num(o, 'line', path),
    optional: bool(o, 'optional', path),
  };
  const p = `${path}(${base.id})`;
  const kind = oneOf(o, 'kind', ['stage', 'run', 'gate', 'use', 'loop', 'parallel'] as const, p);
  switch (kind) {
    case 'stage':
      return {
        ...base, kind,
        interactive: bool(o, 'interactive', p),
        performer: performer(o.performer, `${p}.performer`),
        inputs: list(o, 'inputs', p, input),
        task: nullable(o, 'task', p, str),
        when: when(o, p),
      };
    case 'run':
      return { ...base, kind, command: command(o.command, `${p}.command`), when: when(o, p) };
    case 'gate':
      return { ...base, kind, inputs: list(o, 'inputs', p, input), message: nullable(o, 'message', p, str), when: when(o, p) };
    case 'use':
      return {
        ...base, kind, pipeline: str(o, 'pipeline', p), file: str(o, 'file', p), inputs: list(o, 'inputs', p, input),
        when: when(o, p), children: list(o, 'children', p, parseBlock),
      };
    case 'loop':
      return {
        ...base, kind, until: test(o.until, `${p}.until`), max: num(o, 'max', p),
        children: list(o, 'children', p, parseBlock),
      };
    case 'parallel':
      return { ...base, kind, children: list(o, 'children', p, parseBlock) };
  }
}

export function parseGraph(v: unknown, path = 'graph'): Graph {
  const o = obj(v, path);
  return {
    pipeline: str(o, 'pipeline', path),
    file: str(o, 'file', path),
    line: num(o, 'line', path),
    parameters: list(o, 'parameters', path, parameter),
    blocks: list(o, 'blocks', path, parseBlock),
  };
}

// ---- Endpoints ----

function runSummary(v: unknown, path: string): RunSummary {
  const o = obj(v, path);
  return {
    id: str(o, 'id', path),
    pipeline: nullable(o, 'pipeline', path, str),
    state: oneOf(o, 'state', RUN_STATUSES, path),
    // Absent from a server before api.md §15: no wait is known.
    waits: o.waits === undefined ? [] : list(o, 'waits', path, wait),
    started: nullable(o, 'started', path, str),
    updated: nullable(o, 'updated', path, str),
    cost: nullable(o, 'cost', path, num),
    problems: nullable(o, 'problems', path, num),
    imported: nullable(o, 'imported', path, imported),
    // api.md §19.12, home first. A server before it sends only `worktree` (the home one); before §11, neither: the main tree.
    worktrees: worktreesOf(o, path),
    archived: archived(o, path),
    // Absent from a server before api.md §19: one repository.
    projects: o.projects === undefined ? [] : strings(o, 'projects', path),
    // Absent from a server before api.md §23: no pause is known.
    pause: nullable(o, 'pause', path, runPause),
    // Absent from a server before api.md §26: none.
    ticket: nullable(o, 'ticket', path, ticket),
    // Absent from a server before api.md §27: none.
    name: nullable(o, 'name', path, str),
    // Absent from a server before api.md §42: none.
    status: nullable(o, 'status', path, ownStatus),
    resume: nullable(o, 'resume', path, resume),
    // Absent from a server before api.md §44: started by hand.
    schedule: nullable(o, 'schedule', path, runSchedule),
    // Absent from a server before api.md §45: not known.
    account: nullable(o, 'account', path, str),
    // Absent from a server before api.md §48: none.
    priority: nullable(o, 'priority', path, priorityOf),
    todos: nullable(o, 'todos', path, todoCounts),
  };
}

/** A priority level (api.md §48.1). */
function priorityOf(o: Obj, k: string, path: string): Priority {
  return oneOf(o, k, PRIORITIES, path);
}

/** A row's `todos` (api.md §48.7). */
function todoCounts(o: Obj, k: string, path: string): TodoCounts {
  const t = object(o, k, path);
  const p = `${path}.${k}`;
  return { open: num(t, 'open', p), done: num(t, 'done', p) };
}

function todo(v: unknown, path: string): Todo {
  const o = obj(v, path);
  return { id: str(o, 'id', path), text: str(o, 'text', path), done: bool(o, 'done', path) };
}

/** E86's and E87's answer (api.md §48.4): the seq written, null when nothing changed. E87's `todo` is not needed: the
 *  page changes on the event. */
export function parsePrioritySet(v: unknown, path = 'priority response'): number | null {
  return nullable(obj(v, path), 'seq', path, num);
}

/** E88's and E89's answer (api.md §48.6): the pipeline's whole entry. */
export function parsePipelineEntry(v: unknown, path = 'pipeline entry response'): PipelineEntry {
  const o = obj(v, path);
  return {
    pipeline: str(o, 'pipeline', path), priority: nullable(o, 'priority', path, priorityOf), todos: list(o, 'todos', path, todo),
    todo: nullable(o, 'todo', path, str),
  };
}

/** `run-started.schedule` and a row's `schedule` (api.md §44.5, §44.10). */
function runSchedule(o: Obj, k: string, path: string): RunSchedule {
  const s = object(o, k, path);
  const p = `${path}.${k}`;
  return { id: str(s, 'id', p), when: str(s, 'when', p) };
}

/** An E1 or E33 row's `status` (api.md §42.6): the fold of the last `run-status`. */
function ownStatus(o: Obj, k: string, path: string): OwnStatus {
  const s = object(o, k, path);
  const p = `${path}.${k}`;
  return { id: str(s, 'id', p), label: str(s, 'label', p), end: bool(s, 'end', p), note: nullable(s, 'note', p, str), at: str(s, 'at', p) };
}

/** `resume` of E1, E33 and E2 (api.md §42.6). */
function resume(o: Obj, k: string, path: string): Resume {
  const r = object(o, k, path);
  const p = `${path}.${k}`;
  const days = num(r, 'days', p);
  if (!Number.isInteger(days) || days < 1) fail(`${p}.days`, 'a whole number of days, 1 or more');
  return {
    block: str(r, 'block', p), until: nullable(r, 'until', p, str), days,
    from: oneOf(r, 'from', ['settings', 'default'] as const, p), gone: bool(r, 'gone', p),
  };
}

function statusChoice(v: unknown, path: string): StatusChoice {
  const o = obj(v, path);
  return { id: str(o, 'id', path), label: str(o, 'label', path) };
}

/** E72's answer, and E73's (api.md §42.5). */
export function parseStatusLists(v: unknown, path = 'statuses response'): StatusLists {
  const o = obj(v, path);
  const projects = object(o, 'projects', path);
  return {
    default: list(o, 'default', path, statusChoice),
    defaultFrom: oneOf(o, 'default_from', ['mine', 'built-in'] as const, path),
    projects: Object.fromEntries(Object.keys(projects).map((id) => [id, list(projects, id, `${path}.projects`, statusChoice)])),
    problem: nullable(o, 'problem', path, str),
  };
}

/** E71's answer (api.md §42.4): the seq written, null when nothing changed. */
export function parseStatusSet(v: unknown, path = 'status response'): number | null {
  return nullable(obj(v, path), 'seq', path, num);
}

/** An E1 or E33 row's `pause` (api.md §23.4, §32.5): `{"reason": "you"}`, or a budget's or a daily budget's with what
 *  reached it. */
function runPause(o: Obj, k: string, path: string): RunPause {
  const v = object(o, k, path);
  const p = `${path}.${k}`;
  const why = oneOf(v, 'reason', ['you', 'budget', 'daily-budget'] as const, p);
  if (why === 'you') return { reason: 'you' };
  if (why === 'daily-budget') {
    return { reason: why, reached: dailyReached(v, 'reached', p), next: nullable(v, 'next', p, str), resumesAt: nullable(v, 'resumes_at', p, str) };
  }
  return {
    reason: 'budget', budget: budget(v, 'budget', p), reached: reached(v, 'reached', p),
    next: nullable(v, 'next', p, str), resumesAt: nullable(v, 'resumes_at', p, str),
  };
}

function range(o: Obj, k: string, path: string): Range {
  const r = object(o, k, path);
  return { low: num(r, 'low', `${path}.${k}`), high: num(r, 'high', `${path}.${k}`) };
}

/** E38's 200 (api.md §23.3). */
export function parseEstimate(v: unknown, path = 'estimate response'): Estimate {
  const o = obj(v, path);
  return {
    cost: range(o, 'cost', path),
    fiveHour: nullable(o, 'five_hour', path, range),
    perDollar: nullable(o, 'per_dollar', path, num),
    basis: oneOf(o, 'basis', ESTIMATE_BASES, path),
    stages: list(o, 'stages', path, (x, p) => {
      const s = obj(x, p);
      return {
        block: str(s, 'block', p), performer: nullable(s, 'performer', p, str), low: num(s, 'low', p), high: num(s, 'high', p),
        from: oneOf(s, 'from', ESTIMATE_FROM, p), chat: s.chat === undefined ? false : bool(s, 'chat', p),
        // api.md §24.2; absent from a server before it.
        model: nullable(s, 'model', p, str), effort: nullable(s, 'effort', p, str),
        // api.md §45.6; absent from a server before it.
        account: nullable(s, 'account', p, str),
      };
    }),
    loops: list(o, 'loops', path, (x, p) => {
      const l = obj(x, p);
      return { block: str(l, 'block', p), low: num(l, 'low', p), high: num(l, 'high', p), max: num(l, 'max', p), runs: num(l, 'runs', p) };
    }),
    // api.md §45.6; absent from a server before it.
    account: nullable(o, 'account', path, str),
    otherAccounts: o.other_accounts === undefined ? [] : list(o, 'other_accounts', path, (x, p) => {
      const a = obj(x, p);
      return { account: str(a, 'account', p), cost: range(a, 'cost', p), fiveHour: nullable(a, 'five_hour', p, range), perDollar: nullable(a, 'per_dollar', p, num) };
    }),
  };
}

/** One worktree of a row (api.md §19.12). */
function rowWorktree(w: Obj, path: string, project: string | null): RowWorktree {
  return {
    project, branch: str(w, 'branch', path), state: oneOf(w, 'state', WORKTREE_STATES, path),
    // Absent from a server before the empty-result rule: unknown, read as changes.
    files: w.files === undefined ? null : strings(w, 'files', path),
  };
}

/** One open wait of an E1 row or an E29 run (api.md §15.1). */
function wait(v: unknown, path: string): Wait {
  const o = obj(v, path);
  return { block: str(o, 'block', path), reason: oneOf(o, 'reason', WAIT_REASONS, path), tool: nullable(o, 'tool', path, str) };
}

/** Rows read one by one: a malformed one is skipped and named in `unreadable`, so one bad run never hides the others. */
function runRows(o: Obj, path: string): { runs: RunSummary[]; unreadable: string[] } {
  const runs: RunSummary[] = [];
  const unreadable: string[] = [];
  list(o, 'runs', path, (x) => x).forEach((x, i) => {
    try {
      runs.push(runSummary(x, `${path}.runs[${i}]`));
    } catch (err) {
      if (!(err instanceof ParseError)) throw err;
      unreadable.push(err.message);
    }
  });
  return { runs, unreadable };
}

/** E1 response. Each entry on its own: a malformed one is skipped and named, the rest are listed. */
export function parseRunList(v: unknown): RunList {
  const o = obj(v, 'runs response');
  // Absent from a server before History (api.md §17.3), and from `?archived=1`: none counted.
  const count = o.archived === undefined ? 0 : num(o, 'archived', 'runs response');
  return { ...runRows(o, 'runs response'), archived: count };
}

/** E33 response (api.md §18.1): every project with a `.tako/`, in E13's order; each one's rows read as E1's.
 *  `usage` (§20): absent from an older server, and unreadable, it reads as null: the numbers never hide the runs. */
export function parseAllRuns(v: unknown, path = 'all-runs response'): AllRuns {
  const top = obj(v, path);
  const projects = list(top, 'projects', path, (p, pp): AllRunsProject => {
    const o = obj(p, pp);
    const h = object(o, 'history', pp);
    return {
      id: str(o, 'id', pp),
      name: str(o, 'name', pp),
      path: str(o, 'path', pp),
      history: { runs: num(h, 'runs', `${pp}.history`), pipelines: num(h, 'pipelines', `${pp}.history`) },
      ...runRows(o, pp),
    };
  });
  return {
    projects, usage: unlessBroken(() => claudeUsage(top, `${path}.usage`)), dailyBudget: unlessBroken(() => nullable(top, 'daily_budget', path, dailyBudget)),
    // api.md §45.5: absent from a server before it.
    accounts: unlessBroken(() => (top.accounts === undefined || top.accounts === null ? null : list(top, 'accounts', path, accountUsage))),
    // api.md §46.2: absent from a server before it. Each entry on its own: one that does not read (an outcome or `why`
    // a newer server adds) leaves the others counted.
    schedules: Array.isArray(top.schedules)
      ? top.schedules.flatMap((s: unknown, i) => unlessBroken(() => allRunsSchedule(s, `${path}.schedules[${i}]`)) ?? [])
      : [],
    schedulesError: unlessBroken(() => (top.schedules_error === undefined ? null : nullable(top, 'schedules_error', path, str))),
  };
}

/** E33 `accounts`, one entry (api.md §45.5). A `pace` beside `usage` (as §45.5's example writes it) is read into it. */
function accountUsage(v: unknown, path: string): AccountUsage {
  const o = obj(v, path);
  const read = claudeUsage(o, `${path}.usage`);
  const outer = o.pace === undefined || o.pace === null ? null : pace(o, 'pace', path);
  return {
    id: str(o, 'id', path),
    name: str(o, 'name', path),
    plan: nullable(o, 'plan', path, str),
    managed: o.managed === undefined ? false : bool(o, 'managed', path),
    loggedIn: o.logged_in === undefined ? false : bool(o, 'logged_in', path),
    usage: read === null ? null : { ...read, pace: read.pace ?? outer },
    dailyBudget: nullable(o, 'daily_budget', path, dailyBudget),
  };
}

/** A part of E33 that must never hide the runs: unreadable, it reads as null. */
function unlessBroken<T>(read: () => T | null): T | null {
  try {
    return read();
  } catch (e) {
    if (!(e instanceof ParseError)) throw e;
    return null;
  }
}

/** api.md §32.2: `{days, mode}`; E33's `daily_budget` and E55's answer. */
function dailyBudget(o: Obj, k: string, path: string): DailyBudget {
  const b = object(o, k, path);
  const p = `${path}.${k}`;
  return { days: list(b, 'days', p, (d, dp) => member(WEEKDAYS, d, dp)), mode: oneOf(b, 'mode', DAILY_BUDGET_MODES, p) };
}

/** E55's 200 (api.md §32.4): `{"daily_budget": {days, mode}}`. */
export function parseDailyBudgetAnswer(v: unknown, path = 'daily budget response'): DailyBudget {
  return dailyBudget(obj(v, path), 'daily_budget', path);
}

/** api.md §32.4 `pace`: `{allowed, per_day, next}`. */
function pace(o: Obj, k: string, path: string): UsagePace {
  const v = object(o, k, path);
  const p = `${path}.${k}`;
  return { allowed: num(v, 'allowed', p), perDay: num(v, 'per_day', p), next: str(v, 'next', p) };
}

function usageWindow(o: Obj, k: string, path: string): UsageWindow {
  const w = object(o, k, path);
  return { used: num(w, 'used', `${path}.${k}`), resetsAt: nullable(w, 'resets_at', `${path}.${k}`, str) };
}

/** api.md §20: `{five_hour, seven_day, seen_at}`, or null. */
function claudeUsage(o: Obj, path: string): ClaudeUsage | null {
  const v = o.usage;
  if (v === null || v === undefined) return null;
  const u = obj(v, path);
  return {
    fiveHour: nullable(u, 'five_hour', path, usageWindow),
    sevenDay: nullable(u, 'seven_day', path, usageWindow),
    seenAt: str(u, 'seen_at', path),
    // Absent from a server before §32: no pace known.
    pace: nullable(u, 'pace', path, pace),
  };
}

/** E35's 200 (api.md §20, §31.2): `{"usage": …}`; a poll's `refreshed` and `why` are not shown. */
export function parseUsageAnswer(v: unknown, path = 'usage refresh response'): ClaudeUsage | null {
  return claudeUsage(obj(v, path), `${path}.usage`);
}

/** E35's 200 with its `account` (api.md §45.5); absent from a server before it: `default`. */
export function parseAccountReading(v: unknown, path = 'usage refresh response'): AccountReading {
  const o = obj(v, path);
  return { account: o.account === undefined ? 'default' : str(o, 'account', path), usage: claudeUsage(o, `${path}.usage`) };
}

function problem(v: unknown, path: string): Problem {
  const o = obj(v, path);
  return {
    check: str(o, 'check', path),
    file: str(o, 'file', path),
    line: nullable(o, 'line', path, num),
    block: nullable(o, 'block', path, str),
    message: str(o, 'message', path),
  };
}

/** A list of problems as E2 has them (the recorded runs keep them in problems.json). */
export function parseProblems(v: unknown, path = 'problems'): Problem[] {
  if (!Array.isArray(v)) fail(path, 'a list');
  return v.map((x, i) => problem(x, `${path}[${i}]`));
}

function startValue(v: unknown, path: string): StartValue {
  const o = obj(v, path);
  return {
    name: str(o, 'name', path),
    kind: oneOf(o, 'kind', ['text', 'name'] as const, path),
    value: str(o, 'value', path),
    line: num(o, 'line', path),
  };
}

/** The `start` declaration of E2 (api.md §4). */
export function parseStart(v: unknown, path = 'start'): Start {
  const o = obj(v, path);
  return {
    pipeline: str(o, 'pipeline', path),
    line: num(o, 'line', path),
    values: list(o, 'values', path, startValue),
    skip: list(o, 'skip', path, (x, p) => {
      const s = obj(x, p);
      return { name: str(s, 'name', p), line: num(s, 'line', p) };
    }),
    conductor: oneOf(o, 'conductor', ['tako', 'session'] as const, path),
  };
}

/** E2 response. */
export function parseRunDetail(v: unknown): RunDetail {
  const path = 'run response';
  const o = obj(v, path);
  return {
    id: str(o, 'id', path),
    state: oneOf(o, 'state', RUN_STATUSES, path),
    source: str(o, 'source', path),
    graph: o.graph === null ? null : parseGraph(o.graph, `${path}.graph`),
    start: o.start == null ? null : parseStart(o.start, `${path}.start`),
    problems: list(o, 'problems', path, problem),
    events: list(o, 'events', path, parseEvent),
    archived: archived(o, path),
    // Absent from a server before api.md §42: none.
    resume: nullable(o, 'resume', path, resume),
  };
}

/** E20 response (api.md §11.4). */
export function parseMergeCheck(v: unknown, path = 'merge check'): MergeCheck {
  const o = obj(v, path);
  return {
    into: nullable(o, 'into', path, str),
    // Absent from a server before busy_git: no git operation is known.
    busyGit: nullable(o, 'busy_git', path, (q, k, p) => oneOf(q, k, GIT_OPERATIONS, p)),
    conflicts: strings(o, 'conflicts', path),
    dirty: strings(o, 'dirty', path),
    run: nullable(o, 'run', path, str),
    applied: bool(o, 'applied', path),
    can: bool(o, 'can', path),
    // Absent from a server before run_project: the UI looks for the run itself.
    runProject: nullable(o, 'run_project', path, str),
  };
}

/** A refusal's `"code"` (api.md §30.5: `busy` for one that clears by itself); null when the server sends none. */
export function parseErrorCode(v: unknown): string | null {
  return isObj(v) && typeof v.code === 'string' ? v.code : null;
}

/** The `"dirty_worktree"` of E22's 409: files changed by hand in the worktree, which Discard would lose. */
export function parseDirtyWorktree(v: unknown): string[] | null {
  return isObj(v) && Array.isArray(v.dirty_worktree) && v.dirty_worktree.every((f) => typeof f === 'string') ? v.dirty_worktree : null;
}

/** The `"run"` of a 409 that names the project's running run (E4, E11), or null. */
export function parseBusyRun(v: unknown): string | null {
  return isObj(v) && typeof v.run === 'string' ? v.run : null;
}

/** The `"run_project"` beside a 409's `"run"`: the E13 id of the project that run belongs to (api.md §11.2), or null. */
export function parseBusyRunProject(v: unknown): string | null {
  return isObj(v) && typeof v.run === 'string' && typeof v.run_project === 'string' ? v.run_project : null;
}

function jiraSite(v: unknown, path: string): JiraSite {
  const o = obj(v, path);
  return { site: str(o, 'site', path), email: str(o, 'email', path), token: bool(o, 'token', path) };
}

/** E44's 200 without `ref` (api.md §28.5): which trackers and Jira sites are set up. */
export function parseTicketSetup(v: unknown, path = 'ticket response'): TicketSetup {
  const o = obj(v, path);
  return { linear: { key: bool(object(o, 'linear', path), 'key', `${path}.linear`) }, jira: list(o, 'jira', path, jiraSite) };
}

/** E44's 200 with `ref` (api.md §28.5). */
export function parseTicketInfo(v: unknown, path = 'ticket response'): TicketInfo {
  const o = obj(v, path);
  return {
    tracker: oneOf(o, 'tracker', TRACKERS, path), credentials: bool(o, 'credentials', path), ticket: nullable(o, 'ticket', path, ticket),
    checked: nullable(o, 'checked', path, str), error: nullable(o, 'error', path, str),
  };
}

/** web/fixtures/ticket.json (api.md §28.9): E44's setup, and the tickets the recorded trackers know. */
export function parseRecordedTickets(v: unknown, path = 'ticket.json'): { setup: TicketSetup; known: Ticket[] } {
  const o = obj(v, path);
  return { setup: parseTicketSetup(o.setup, `${path}.setup`), known: list(o, 'known', path, (t, at) => ticket({ t }, 't', at)) };
}

/** E45's 200 (api.md §28.6): `name` only when a token was saved. */
export function parseJiraKey(v: unknown, path = 'jira key response'): JiraKey {
  const o = obj(v, path);
  return { credentials: bool(o, 'credentials', path), site: str(o, 'site', path), name: nullable(o, 'name', path, str) };
}

/** E40's 200 (api.md §26.4): `name` only when a key was saved. */
export function parseLinearKey(v: unknown, path = 'linear key response'): LinearKey {
  const o = obj(v, path);
  return { key: bool(o, 'key', path), name: nullable(o, 'name', path, str) };
}

/** E34's answer (api.md §9.1): the id of the project left out from now on. */
export function parseHidden(v: unknown): string {
  return str(obj(v, 'hide response'), 'hidden', 'hide response');
}

/** The `{"error": "..."}` body of a refused request, or null. */
export function parseErrorBody(v: unknown): string | null {
  return isObj(v) && typeof v.error === 'string' ? v.error : null;
}

// ---- Projects, templates, new runs, live text (api.md §9) ----

function project(v: unknown, path: string): Project {
  const o = obj(v, path);
  const name = str(o, 'name', path);
  return {
    id: str(o, 'id', path),
    name,
    // Absent from a server before list hygiene (api.md §9.1): the name.
    label: o.label === undefined ? name : str(o, 'label', path),
    path: str(o, 'path', path),
    source: oneOf(o, 'source', ['serve', 'added', 'claude'] as const, path),
    used: nullable(o, 'used', path, str),
    // Absent from a server before api.md §19.1: no handle, so it cannot be a second repository.
    handle: nullable(o, 'handle', path, str),
    // Absent from a server before orphans were counted: none known.
    orphans: o.orphans === undefined ? NO_ORPHANS : orphans(obj(o.orphans, `${path}.orphans`), `${path}.orphans`),
    // Absent from a server before frameworks: what E13 says of an unset project (api.md §12.2).
    framework: o.framework === undefined ? 'full' : str(o, 'framework', path),
    // Absent from a server before readiness (api.md §14.2): unknown, and nothing is shown.
    readiness: o.readiness === undefined ? null : readiness(obj(o.readiness, `${path}.readiness`), `${path}.readiness`),
    // Absent from a server before api.md §45: none set.
    account: nullable(o, 'account', path, str),
  };
}

function readiness(o: Obj, path: string): Readiness {
  const agents = object(o, 'agents', path);
  const ap = `${path}.agents`;
  return {
    ready: bool(o, 'ready', path),
    agents: { repository: strings(agents, 'repository', ap), home: strings(agents, 'home', ap) },
    skills: list(o, 'skills', path, (v, p) => {
      const s = obj(v, p);
      return { name: str(s, 'name', p), found: s.found === null ? null : oneOf(s, 'found', SKILL_PLACES, p) };
    }),
    templates: list(o, 'templates', path, (v, p) => {
      const t = obj(v, p);
      return {
        name: str(t, 'name', p),
        source: oneOf(t, 'source', TEMPLATE_SOURCES, p),
        missing: t.missing === null ? null : list(t, 'missing', p, (m, mp) => {
          const x = obj(m, mp);
          return { name: str(x, 'name', mp), parameter: str(x, 'parameter', mp) };
        }),
      };
    }),
  };
}

/** The questions of an `AskUserQuestion` wait's `input` (api.md §10.7), or null when they break that form: the wait is
 *  then shown as any other tool request. */
export function parseQuestions(input: unknown): Question[] | null {
  try {
    return list(obj(input, 'input'), 'questions', 'input', (v, p) => {
      const q = obj(v, p);
      return {
        question: str(q, 'question', p),
        header: q.header === undefined ? '' : str(q, 'header', p),
        multiSelect: q.multiSelect === undefined ? false : bool(q, 'multiSelect', p),
        options: list(q, 'options', p, (x, xp) => {
          const opt = obj(x, xp);
          return { label: str(opt, 'label', xp), description: opt.description === undefined ? '' : str(opt, 'description', xp) };
        }),
      };
    });
  } catch (err) {
    if (err instanceof ParseError) return null;
    throw err;
  }
}

const NO_ORPHANS: Orphans = { count: 0, folders: [], branches: [], pins: [] };
function orphans(o: Obj, path: string): Orphans {
  return {
    count: num(o, 'count', path), folders: strings(o, 'folders', path), branches: strings(o, 'branches', path),
    // api.md §30.3: absent from a server before leftover pins.
    pins: optional(o, 'pins', path, strings) ?? [],
  };
}

/** E13 response. */
export function parseProjects(v: unknown, path = 'projects response'): Project[] {
  return list(obj(v, path), 'projects', path, project);
}

/** E14 response. */
export function parseAddedProject(v: unknown): Project {
  const path = 'add project response';
  return project(obj(v, path).project, `${path}.project`);
}

/** E14 response to `paths` (api.md §35.3): every project added, in the order sent. */
export function parseAddedProjects(v: unknown): Project[] {
  return parseProjects(v, 'add projects response');
}

function folder(v: unknown, path: string): Folder {
  const o = obj(v, path);
  return { name: str(o, 'name', path), path: str(o, 'path', path), git: bool(o, 'git', path), listed: nullable(o, 'listed', path, str) };
}

/** E56 response (api.md §35.2). */
export function parseFolders(v: unknown, path = 'folders response'): Folders {
  const o = obj(v, path);
  return { path: str(o, 'path', path), more: bool(o, 'more', path), folders: list(o, 'folders', path, folder) };
}

/** E23 response: the project with its new default framework. */
export function parseProjectFramework(v: unknown): Project {
  const path = 'framework response';
  return project(obj(v, path).project, `${path}.project`);
}

function framework(v: unknown, path: string): Framework {
  const o = obj(v, path);
  const problem = nullable(o, 'problem', path, str);
  // A framework.json the server could not read sends these as null (Framework.rakumod read-framework). It cannot be
  // chosen, so the values are never used; one broken folder must not make all of E24 unreadable.
  const unread = (k: string) => problem !== null && o[k] === null;
  return {
    name: str(o, 'name', path),
    source: oneOf(o, 'source', FRAMEWORK_SOURCES, path),
    prompt: nullable(o, 'prompt', path, str),
    userClaudeMd: unread('user_claude_md') ? false : bool(o, 'user_claude_md', path),
    userSkills: unread('user_skills') ? false : bool(o, 'user_skills', path),
    autoMemory: unread('auto_memory') ? false : bool(o, 'auto_memory', path),
    templates: unread('templates') ? 'none-but-solo' : oneOf(o, 'templates', FRAMEWORK_TEMPLATES, path),
    problem,
  };
}

/** E24 response. */
export function parseFrameworks(v: unknown, path = 'frameworks response'): Framework[] {
  return list(obj(v, path), 'frameworks', path, framework);
}

function template(v: unknown, path: string): Template {
  const o = obj(v, path);
  return {
    name: str(o, 'name', path),
    source: oneOf(o, 'source', TEMPLATE_SOURCES, path),
    purpose: str(o, 'purpose', path),
    parameters: list(o, 'parameters', path, (x, p) => {
      const q = obj(x, p);
      return { name: str(q, 'name', p), kind: oneOf(q, 'kind', ['text', 'agent'] as const, p), default: nullable(q, 'default', p, str) };
    }),
    optional: list(o, 'optional', path, (x, p) => {
      const b = obj(x, p);
      return { name: str(b, 'name', p), interactive: bool(b, 'interactive', p) };
    }),
    task: nullable(o, 'task', path, str),
    context: nullable(o, 'context', path, str),
    tree: oneOf(o, 'tree', TEMPLATE_TREES, path),
    // Absent from a server before api.md §16: no problem.
    problem: o.problem === undefined ? null : nullable(o, 'problem', path, str),
    // Absent from a server before api.md §45: none saved.
    account: nullable(o, 'account', path, str),
    // Absent from a server before api.md §48: none.
    priority: nullable(o, 'priority', path, priorityOf),
    todos: o.todos === undefined || o.todos === null ? [] : list(o, 'todos', path, todo),
  };
}

/** E15 response. */
export function parseTemplates(v: unknown, path = 'templates response'): Templates {
  const o = obj(v, path);
  return {
    templates: list(o, 'templates', path, template), agents: list(o, 'agents', path, asString),
    // Absent from a server before History (api.md §17.6): none.
    archived: o.archived === undefined ? [] : list(o, 'archived', path, archivedTemplate),
    // Absent from a server before api.md §48: no problem.
    pipelinesProblem: nullable(o, 'pipelines_problem', path, str),
  };
}

function archivedTemplate(v: unknown, path: string): ArchivedTemplate {
  const o = obj(v, path);
  return { name: str(o, 'name', path), file: str(o, 'file', path), purpose: str(o, 'purpose', path) };
}

/** E32 response (api.md §17.5). */
export function parseTemplateMove(v: unknown, path = 'pipeline move response'): TemplateMove {
  const o = obj(v, path);
  return { file: str(o, 'file', path), names: strings(o, 'names', path) };
}

/** E11 response: the new run's id. */
export function parseCreated(v: unknown): string {
  return str(obj(v, 'new run response'), 'id', 'new run response');
}

function livePart(v: unknown, path: string): LivePart {
  const o = obj(v, path);
  if (typeof o.text === 'string') return { text: o.text };
  if (typeof o.tool === 'string') {
    return {
      tool: o.tool,
      ...(typeof o.about === 'string' ? { about: o.about } : {}),
      ...(typeof o.call === 'string' ? { call: o.call } : {}),
    };
  }
  return fail(path, 'a part with text or tool');
}

const maybeStr = (o: Obj, k: string, path: string) => nullable(o, k, path, str);
const maybeNum = (o: Obj, k: string, path: string) => nullable(o, k, path, num);

/** A subagent's E12 message (api.md §25.2): `started`, `parts`, `progress` or `ended`, keyed by `subagent`. */
function subagentMessage(o: Obj, id: number, turn: { turn?: number }, path: string): SubagentMessage {
  const subagent = str(o, 'subagent', path);
  const at = { id, ...turn, subagent };
  if (o.started !== undefined) {
    const s = obj(o.started, `${path}.started`);
    const p = `${path}.started`;
    return {
      ...at,
      started: {
        call: maybeStr(s, 'call', p), agent: maybeStr(s, 'agent', p), job: maybeStr(s, 'job', p), prompt: maybeStr(s, 'prompt', p),
        // api.md §34.3: absent on lines from older Claude Code: the main thread's, depth 1.
        parent: maybeStr(s, 'parent', p), depth: maybeNum(s, 'depth', p) ?? 1,
      },
    };
  }
  if (o.progress !== undefined) {
    const s = obj(o.progress, `${path}.progress`);
    const p = `${path}.progress`;
    return { ...at, progress: { doing: maybeStr(s, 'doing', p), tokens: maybeNum(s, 'tokens', p), tools: maybeNum(s, 'tools', p), ms: maybeNum(s, 'ms', p) } };
  }
  if (o.ended !== undefined) {
    const s = obj(o.ended, `${path}.ended`);
    const p = `${path}.ended`;
    return {
      ...at,
      ended: { status: str(s, 'status', p), summary: maybeStr(s, 'summary', p), tokens: maybeNum(s, 'tokens', p), tools: maybeNum(s, 'tools', p), ms: maybeNum(s, 'ms', p) },
    };
  }
  return { ...at, parts: list(o, 'parts', path, livePart) };
}

/** One E12 message: its SSE `data`, and its `id`. A chat's messages carry their `turn`; a `delta` is a piece of a draft;
 *  one with `subagent` is a subagent's (api.md §25.2). */
export function parseLiveMessage(v: unknown, id: number, path = 'live text'): LiveMessage {
  const o = obj(v, path);
  const turn = optional(o, 'turn', path, num);
  const t = turn === undefined ? {} : { turn };
  if (o.subagent !== undefined) return subagentMessage(o, id, t, path);
  if (typeof o.delta === 'string') return { id, ...t, delta: o.delta };
  return { id, ...t, parts: list(o, 'parts', path, livePart) };
}

/** One recorded E12 message: its `data` with the SSE `id` in it (web/fixtures/…/blocks/<id>.<exec>.live.jsonl). */
export function parseRecordedLive(v: unknown, path = 'live text'): LiveMessage {
  return parseLiveMessage(v, num(obj(v, path), 'id', path), path);
}

// ---- Building a pipeline (api.md §13) ----

function agentInfo(v: unknown, path: string): AgentInfo {
  const o = obj(v, path);
  const p = `${path}(${typeof o.name === 'string' ? o.name : '?'})`;
  return {
    name: str(o, 'name', p),
    source: oneOf(o, 'source', AGENT_SOURCES, p),
    file: nullable(o, 'file', p, str),
    description: nullable(o, 'description', p, str),
    tools: nullable(o, 'tools', p, strings),
    model: nullable(o, 'model', p, str),
    task: nullable(o, 'task', p, str),
    effort: nullable(o, 'effort', p, str),
    verdicts: o.verdicts == null ? [] : strings(o, 'verdicts', p),
    prompt: nullable(o, 'prompt', p, str),
    problem: nullable(o, 'problem', p, str),
  };
}

/** E25 response. */
/** E25: the project's agents, and per other project with agents of its own (api.md §19.9; absent before it: none). */
export function parseAgents(v: unknown, path = 'agents response'): Agents {
  const o = obj(v, path);
  return {
    agents: list(o, 'agents', path, agentInfo),
    projects: o.projects === undefined ? [] : list(o, 'projects', path, (x, p) => {
      const q = obj(x, p);
      return { id: str(q, 'id', p), handle: str(q, 'handle', p), agents: list(q, 'agents', p, agentInfo) };
    }),
  };
}

/** E28's 409 body, and the part of E27 every edit changes: text, version, graph (null: it does not parse), problems. */
export function parseTemplateState(v: unknown, path = 'template response'): TemplateState {
  const o = obj(v, path);
  return {
    version: str(o, 'version', path),
    text: str(o, 'text', path),
    graph: o.graph === null ? null : parseGraph(o.graph, `${path}.graph`),
    problems: list(o, 'problems', path, problem),
  };
}

/** E26, E27 and E28 responses. */
export function parseTemplateFile(v: unknown, path = 'template response'): TemplateFile {
  const o = obj(v, path);
  return {
    ...parseTemplateState(o, path),
    name: str(o, 'name', path),
    file: str(o, 'file', path),
    source: oneOf(o, 'source', TEMPLATE_SOURCES, path),
    editable: bool(o, 'editable', path),
  };
}

/** E43's 200 (api.md §27.4): as E27, with `still_named`. */
export function parseTemplateRenamed(v: unknown, path = 'rename response'): TemplateRenamed {
  const o = obj(v, path);
  const still = object(o, 'still_named', path);
  const p = `${path}.still_named`;
  return { ...parseTemplateFile(o, path), stillNamed: { runs: strings(still, 'runs', p), templates: strings(still, 'templates', p) } };
}

/** E42's 200 (api.md §27.2): the seq written, null when the name was already the run's. */
export function parseRenamed(v: unknown, path = 'rename response'): number | null {
  return nullable(obj(v, path), 'seq', path, num);
}

/** The `"op"` of E28's 400: the refused op's index from 1, or null. */
export function parseRefusedOp(v: unknown): number | null {
  return isObj(v) && typeof v.op === 'number' ? v.op : null;
}

/** E28's 200: what E27 returns; only the parts an edit changes are read, `editable` too when sent. */
export function parseEdited(v: unknown, path = 'edit response'): TemplateState & { editable: boolean } {
  const o = obj(v, path);
  return { ...parseTemplateState(o, path), editable: o.editable === undefined ? true : bool(o, 'editable', path) };
}

// ---- Claude Code sessions (api.md §22) ----

function session(v: unknown, path: string): Session {
  const o = obj(v, path);
  return {
    id: str(o, 'id', path), short: str(o, 'short', path), started: nullable(o, 'started', path, str), updated: str(o, 'updated', path),
    message: str(o, 'message', path), calls: num(o, 'calls', path), imported: strings(o, 'imported', path),
  };
}

/** E36. */
export function parseSessions(v: unknown, path = 'sessions response'): Sessions {
  const o = obj(v, path);
  return { total: num(o, 'total', path), sessions: list(o, 'sessions', path, session) };
}

/** E37's 200. */
export function parseSessionImport(v: unknown, path = 'import response'): SessionImport {
  const o = obj(v, path);
  return {
    template: str(o, 'template', path), imported: str(o, 'imported', path), ready: str(o, 'ready', path),
    calls: num(o, 'calls', path), parallels: num(o, 'parallels', path), missing: num(o, 'missing', path),
  };
}

// ---- Git panel (api.md §29) ----

function gitFile(v: unknown, path: string): GitFile {
  const o = obj(v, path);
  return {
    path: str(o, 'path', path),
    index: nullable(o, 'index', path, (q, k, p) => oneOf(q, k, GIT_INDEX, p)),
    tree: nullable(o, 'tree', path, (q, k, p) => oneOf(q, k, GIT_TREE, p)),
    from: nullable(o, 'from', path, str),
    conflicted: bool(o, 'conflicted', path),
    changing: bool(o, 'changing', path),
  };
}

function gitCommit(v: unknown, path: string): GitCommit {
  const o = obj(v, path);
  return {
    commit: str(o, 'commit', path), short: str(o, 'short', path), subject: str(o, 'subject', path), author: str(o, 'author', path),
    time: str(o, 'time', path), pushed: nullable(o, 'pushed', path, bool),
  };
}

/** E46's 200, and the answer of E48 to E52 (api.md §29.4). */
export function parseGitStatus(v: unknown, path = 'git status'): GitStatus {
  const o = obj(v, path);
  return {
    branch: nullable(o, 'branch', path, str),
    head: nullable(o, 'head', path, str),
    detached: bool(o, 'detached', path),
    unborn: bool(o, 'unborn', path),
    upstream: nullable(o, 'upstream', path, str),
    ahead: nullable(o, 'ahead', path, num),
    behind: nullable(o, 'behind', path, num),
    fetchedAt: nullable(o, 'fetched_at', path, str),
    busyGit: nullable(o, 'busy_git', path, str),
    run: nullable(o, 'run', path, str),
    runProject: nullable(o, 'run_project', path, str),
    turnStarted: nullable(o, 'turn_started', path, str),
    gitAction: nullable(o, 'git_action', path, (q, k, p) => oneOf(q, k, GIT_ACTIONS, p)),
    files: list(o, 'files', path, gitFile),
    truncated: bool(o, 'truncated', path),
    log: list(o, 'log', path, gitCommit),
  };
}

/** E53's 200 (api.md §29.9). */
export function parseGitDraft(v: unknown, path = 'git draft'): GitDraft {
  const o = obj(v, path);
  return { message: str(o, 'message', path), cost: num(o, 'cost', path), cut: bool(o, 'cut', path) };
}

/** What a git refusal carries beside `error` (api.md §29.2, §29.6, §29.8). Read leniently: a field it cannot read is
 *  left out, the error text still shows. */
export function parseGitRefusal(v: unknown): GitRefusal {
  const o = isObj(v) ? v : {};
  return {
    output: typeof o.output === 'string' && o.output.trim() !== '' ? o.output : null,
    diverged: o.diverged === true,
    changing: Array.isArray(o.changing) ? o.changing.filter((x): x is string => typeof x === 'string') : [],
    gitAction: GIT_ACTIONS.find((a) => a === o.git_action) ?? null,
  };
}

/** E57's 202 (api.md §37.4). */
export function parseQuitStopping(v: unknown): { stopping: true } {
  const o = obj(v, 'quit response');
  return o.stopping === true ? { stopping: true } : fail('quit response.stopping', 'true');
}

/** E57's 409: the server's words and one row per block Claude drives (api.md §37.4). */
export function parseQuitWorking(v: unknown): QuitWorking {
  const o = obj(v, 'quit 409');
  return {
    stopping: false,
    message: str(o, 'error', 'quit 409'),
    working: list(o, 'working', 'quit 409', (w, path) => {
      const row = obj(w, path);
      return { runProject: str(row, 'run_project', path), run: str(row, 'run', path), block: nullable(row, 'block', path, str) };
    }),
  };
}

// ---- Text snippets (api.md §39) ----

/** One snippet: E60 to E63's 200, a row of E59, and the `snippet` of E62's 409. */
export function parseSnippet(v: unknown, path = 'snippet'): Snippet {
  const o = obj(v, path);
  return {
    scope: oneOf(o, 'scope', SNIPPET_SCOPES, path), name: str(o, 'name', path), title: str(o, 'title', path),
    text: str(o, 'text', path), version: str(o, 'version', path),
  };
}

function skippedSnippet(v: unknown, path: string): SkippedSnippet {
  const o = obj(v, path);
  return { scope: oneOf(o, 'scope', SNIPPET_SCOPES, path), file: str(o, 'file', path), why: str(o, 'why', path) };
}

/** E59's 200. `skipped` and `folders.project` may be left out. */
export function parseSnippetList(v: unknown, path = 'snippets response'): SnippetList {
  const o = obj(v, path);
  const folders = obj(o.folders, `${path}.folders`);
  return {
    snippets: list(o, 'snippets', path, parseSnippet),
    folders: { mine: str(folders, 'mine', `${path}.folders`), project: nullable(folders, 'project', `${path}.folders`, str) },
    skipped: o.skipped === undefined ? [] : list(o, 'skipped', path, skippedSnippet),
  };
}

/** E62's 409: the snippet as it is now on disk; null when the body has none. */
export function parseStaleSnippet(v: unknown): Snippet | null {
  if (!isObj(v) || v.snippet === undefined) return null;
  return parseSnippet(v.snippet, 'snippet 409.snippet');
}

/** E64's 200. */
export function parseDeletedSnippet(v: unknown, path = 'delete response'): string {
  return str(obj(v, path), 'deleted', path);
}

function claudeCommand(v: unknown, path: string): ClaudeCommand {
  const o = obj(v, path);
  return {
    name: str(o, 'name', path), kind: oneOf(o, 'kind', COMMAND_KINDS, path), scope: oneOf(o, 'scope', SNIPPET_SCOPES, path),
    description: str(o, 'description', path), hint: nullable(o, 'hint', path, str),
  };
}

/** E65's 200. */
export function parseCommands(v: unknown, path = 'commands response'): ClaudeCommand[] {
  return list(obj(v, path), 'commands', path, claudeCommand);
}

// ---- Rules (api.md §40, §41) ----

/** E66's and E67's `switches`: every switch, each on or off and the file it came from. */
export function parseRuleSwitches(v: unknown, path = 'switches'): RuleSwitches {
  const o = obj(v, path);
  const one = (name: string) => {
    const s = obj(o[name], `${path}.${name}`);
    return { on: bool(s, 'on', `${path}.${name}`), from: oneOf(s, 'from', RULE_FROM, `${path}.${name}`) };
  };
  return { no_coauthor: one('no_coauthor'), commit_guard: one('commit_guard'), sandbox: one('sandbox') };
}

/** A must row's own fields (api.md §41.7); null on every other row. */
function mustOfRow(o: Obj, path: string): MustOfRow | null {
  if (o.kind !== 'must') return null;
  return {
    id: str(o, 'id', path), template: oneOf(o, 'template', MUST_TEMPLATES, path), scope: oneOf(o, 'scope', RULE_SCOPES, path),
    from: nullable(o, 'from', path, str),
  };
}

function ruleRow(v: unknown, path: string): RuleRow {
  const o = obj(v, path);
  // Block ids; the managed row of api.md §45.9 sends them joined by ", " (Server.rakumod managed-rows): read as the list.
  const where = o.where === null || o.where === undefined ? null
    : typeof o.where === 'string' ? o.where.split(', ').filter((w) => w !== '') : strings(o, 'where', path);
  return {
    force: oneOf(o, 'force', RULE_FORCES, path),
    kind: str(o, 'kind', path),
    name: nullable(o, 'name', path, (r, k, p) => oneOf(r, k, RULE_SWITCH_NAMES, p)),
    effect: nullable(o, 'effect', path, (r, k, p) => oneOf(r, k, PERMISSION_EFFECTS, p)),
    text: str(o, 'text', path),
    caveat: nullable(o, 'caveat', path, str),
    where,
    source: str(o, 'source', path),
    changed: nullable(o, 'changed', path, bool),
    detail: nullable(o, 'detail', path, str),
    must: mustOfRow(o, path),
    madeMust: nullable(o, 'must', path, str),
    canMust: o.can_must === undefined ? false : bool(o, 'can_must', path),
  };
}

/** E66's 200 (api.md §40.5). `not_in_force`, `cut` and `problem` may be left out. */
export function parseRules(v: unknown, path = 'rules response'): RulesAnswer {
  const o = obj(v, path);
  return {
    // Absent from a server before api.md §45.9.
    account: nullable(o, 'account', path, rulesAccount),
    switches: parseRuleSwitches(o.switches, `${path}.switches`),
    sandboxCaveatOn: str(obj(obj(o.switches, `${path}.switches`).sandbox, `${path}.switches.sandbox`), 'caveat_on', `${path}.switches.sandbox`),
    frozen: bool(o, 'frozen', path),
    stageCount: nullable(o, 'stage_count', path, num),
    rules: list(o, 'rules', path, ruleRow),
    notInForce: o.not_in_force === undefined ? [] : strings(o, 'not_in_force', path),
    cut: o.cut === undefined ? false : bool(o, 'cut', path),
    problem: nullable(o, 'problem', path, str),
  };
}

/** E66 `account` (api.md §45.9). */
function rulesAccount(o: Obj, k: string, path: string): RulesAccount {
  const a = object(o, k, path);
  const p = `${path}.${k}`;
  return { id: str(a, 'id', p), name: str(a, 'name', p), plan: nullable(a, 'plan', p, str), org: nullable(a, 'org', p, str), managed: bool(a, 'managed', p) };
}

/** E67's 200: the switches as they now resolve. */
export function parseRuleSet(v: unknown, path = 'rules set response'): RuleSwitches {
  return parseRuleSwitches(obj(v, path).switches, `${path}.switches`);
}

function mustSuggestion(v: unknown, path: string): MustSuggestion {
  const o = obj(v, path);
  if (o.template === 'commit-guard') return { template: 'commit-guard' };
  if (o.template === 'co-author') return { template: 'co-author' };
  if (o.template === 'none') return { template: 'none' };
  return { template: oneOf(o, 'template', MUST_TEMPLATES, path), value: str(o, 'value', path) };
}

/** E68's 200 (api.md §41.4). */
export function parseMustSuggest(v: unknown, path = 'suggest response'): MustSuggest {
  const o = obj(v, path);
  return {
    // Always there: null is an answer (the call failed), a missing key is a broken body.
    suggestion: o.suggestion === null ? null : mustSuggestion(o.suggestion, `${path}.suggestion`),
    why: nullable(o, 'why', path, str),
    cost: o.cost === undefined ? 0 : num(o, 'cost', path),
  };
}

/** E69's 200 and 201 (api.md §41.5). */
export function parseMustPreview(v: unknown, path = 'must response'): MustPreview {
  const o = obj(v, path);
  const m = object(o, 'must', path);
  const mp = `${path}.must`;
  return {
    must: {
      id: nullable(m, 'id', mp, str), template: oneOf(m, 'template', MUST_TEMPLATES, mp), value: str(m, 'value', mp),
      from: nullable(m, 'from', mp, str), scope: oneOf(m, 'scope', RULE_SCOPES, mp),
    },
    words: str(o, 'words', path),
    rules: strings(o, 'rules', path),
    stages: nullable(o, 'stages', path, str),
    limit: nullable(o, 'limit', path, str),
    duplicate: o.duplicate === undefined ? false : bool(o, 'duplicate', path),
  };
}

/** E70's 200: the id removed. */
export function parseMustDeleted(v: unknown, path = 'must delete response'): string {
  return str(obj(v, path), 'deleted', path);
}

// ---- E74 (api.md §43.6) ----

function spendAgent(v: unknown, path: string): SpendAgent {
  const o = obj(v, path);
  return {
    agent: str(o, 'agent', path), cost: num(o, 'cost', path), share: nullable(o, 'share', path, num), uses: num(o, 'uses', path),
    stage: num(o, 'stage', path), subagent: num(o, 'subagent', path),
  };
}

function spendProject(v: unknown, path: string): SpendProject {
  const o = obj(v, path);
  return {
    project: str(o, 'project', path), name: str(o, 'name', path), cost: num(o, 'cost', path), share: nullable(o, 'share', path, num),
    runs: num(o, 'runs', path), agents: list(o, 'agents', path, spendAgent),
  };
}

/** `outside` (api.md §43.6): a share, or `{"share": null, "why": "above"}`, or null. */
function spendOutside(o: Obj, k: string, path: string): Spend['outside'] {
  if (o[k] === null || o[k] === undefined) return null;
  const v = object(o, k, path);
  const p = `${path}.${k}`;
  if (v.share === null) return { share: null, why: oneOf(v, 'why', ['above'] as const, p) };
  return { share: num(v, 'share', p), why: null };
}

/** E74's 200 (api.md §43.6). */
export function parseSpend(v: unknown, path = 'spend response'): Spend {
  const o = obj(v, path);
  const r = object(o, 'range', path);
  const f = object(o, 'factor', path);
  const t = object(o, 'tako', path);
  const g = object(o, 'gaps', path);
  const w = o.window === null || o.window === undefined ? null : object(o, 'window', path);
  return {
    range: { name: oneOf(r, 'name', SPEND_RANGES, `${path}.range`), from: str(r, 'from', `${path}.range`), to: str(r, 'to', `${path}.range`) },
    factor: {
      perDollarWeek: nullable(f, 'per_dollar_week', `${path}.factor`, num), windows: num(f, 'windows', `${path}.factor`),
      spread: nullable(f, 'spread', `${path}.factor`, num),
    },
    tako: { cost: num(t, 'cost', `${path}.tako`), share: nullable(t, 'share', `${path}.tako`, num) },
    window: w === null ? null : { used: num(w, 'used', `${path}.window`), seenAt: nullable(w, 'seen_at', `${path}.window`, str) },
    outside: spendOutside(o, 'outside', path),
    projects: list(o, 'projects', path, spendProject),
    gaps: { imported: num(g, 'imported', `${path}.gaps`), unsplit: num(g, 'unsplit', `${path}.gaps`) },
    // api.md §45.6; absent from a server before it.
    account: nullable(o, 'account', path, str),
  };
}

// ---- Scheduled runs (api.md §44) ----

/** The worktrees of a row or of `last.facts`: `worktrees`, else the one `worktree` (api.md §19.12), else none. */
function worktreesOf(o: Obj, path: string): RowWorktree[] {
  if (o.worktrees !== undefined) return list(o, 'worktrees', path, (x, p) => rowWorktree(obj(x, p), p, nullable(obj(x, p), 'project', p, str)));
  return o.worktree === undefined || o.worktree === null ? [] : [rowWorktree(object(o, 'worktree', path), `${path}.worktree`, null)];
}

/** `last.facts` (api.md §44.6): §15.1's facts of the fired run. */
function scheduleFacts(o: Obj, k: string, path: string): ScheduleFacts {
  const f = object(o, k, path);
  const p = `${path}.${k}`;
  return {
    state: oneOf(f, 'state', RUN_STATUSES, p), waits: f.waits === undefined ? [] : list(f, 'waits', p, wait),
    worktrees: worktreesOf(f, p), pause: nullable(f, 'pause', p, runPause),
  };
}

/** One history entry (api.md §44.5, §44.6). */
function scheduleEntry(v: unknown, path: string): ScheduleEntry {
  const o = obj(v, path);
  const time = str(o, 'time', path);
  const outcome = oneOf(o, 'outcome', ['fired', 'skipped', 'failed'] as const, path);
  if (outcome === 'fired') return { time, outcome, run: str(o, 'run', path) };
  if (outcome === 'failed') return { time, outcome, error: str(o, 'error', path) };
  return { time, outcome, why: oneOf(o, 'why', SKIP_REASONS, path), run: nullable(o, 'run', path, str), error: nullable(o, 'error', path, str) };
}

function scheduleLast(o: Obj, k: string, path: string): ScheduleLast {
  const p = `${path}.${k}`;
  const l = object(o, k, path);
  return { ...scheduleEntry(l, p), facts: nullable(l, 'facts', p, scheduleFacts) };
}

/** E33's and E75's `budget_pauses` (api.md §46.2). A server before it sends none: true, so a daily-budget skip still
 *  needs you as it did before (§46.1); anything but a boolean reads the same way. */
const budgetPauses = (o: Obj): boolean => (typeof o.budget_pauses === 'boolean' ? o.budget_pauses : true);

function schedule(v: unknown, path: string): Schedule {
  const o = obj(v, path);
  const time = str(o, 'time', path);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail(`${path}.time`, 'HH:MM, 24-hour');
  return {
    id: str(o, 'id', path), project: str(o, 'project', path), pipeline: str(o, 'pipeline', path),
    parameters: textValues(o, 'parameters', path), skipped: strings(o, 'skipped', path),
    days: oneOf(o, 'days', SCHEDULE_DAYS, path), time, budget: budget(o, 'budget', path),
    on: bool(o, 'on', path), installed: bool(o, 'installed', path), budgetPauses: budgetPauses(o), next: nullable(o, 'next', path, str),
    last: nullable(o, 'last', path, scheduleLast), history: list(o, 'history', path, scheduleEntry),
  };
}

/** E33's `schedules`, one entry (api.md §46.2): E75's facts; `last` without `facts`. */
function allRunsSchedule(v: unknown, path: string): AllRunsSchedule {
  const o = obj(v, path);
  return {
    id: str(o, 'id', path), project: str(o, 'project', path), pipeline: str(o, 'pipeline', path),
    days: oneOf(o, 'days', SCHEDULE_DAYS, path), time: str(o, 'time', path), on: bool(o, 'on', path), installed: bool(o, 'installed', path),
    budgetPauses: budgetPauses(o), last: nullable(o, 'last', path, (l, k, p) => scheduleEntry(object(l, k, p), `${p}.${k}`)),
  };
}

/** E75 (api.md §44.6): every schedule, all projects, in the server's order. */
export function parseSchedules(v: unknown, path = 'schedules response'): Schedule[] {
  return list(obj(v, path), 'schedules', path, schedule);
}

/** E76's 200 (api.md §44.7). */
export function parseScheduleSaved(v: unknown, path = 'schedule response'): ScheduleSaved {
  const o = obj(v, path);
  return { id: str(o, 'id', path), installed: bool(o, 'installed', path), error: nullable(o, 'error', path, str), warning: nullable(o, 'warning', path, str) };
}

/** E77's 200 (api.md §44.8). */
export function parseScheduleSwitched(v: unknown, path = 'switch response'): ScheduleSwitched {
  const o = obj(v, path);
  return { on: bool(o, 'on', path), installed: bool(o, 'installed', path), error: nullable(o, 'error', path, str) };
}

/** E78's 200 (api.md §44.8): the id deleted. */
export function parseScheduleDeleted(v: unknown, path = 'delete response'): string {
  return str(obj(v, path), 'deleted', path);
}

// ---- Claude accounts (api.md §45) ----

/** One account of E80, E81 or E82 (api.md §45.7). E81's answer leaves out what no check has read yet: null, not managed. */
function account(v: unknown, path: string): Account {
  const o = obj(v, path);
  return {
    id: str(o, 'id', path),
    name: str(o, 'name', path),
    dir: nullable(o, 'dir', path, str),
    email: nullable(o, 'email', path, str),
    org: nullable(o, 'org', path, str),
    plan: nullable(o, 'plan', path, str),
    loggedIn: o.logged_in === undefined ? false : bool(o, 'logged_in', path),
    managed: o.managed === undefined ? false : bool(o, 'managed', path),
    checked: nullable(o, 'checked', path, str),
    login: str(o, 'login', path),
    problem: nullable(o, 'problem', path, str),
  };
}

/** E80's and E82's 200: `{"accounts": [...]}`, in registry order. */
export function parseAccounts(v: unknown, path = 'accounts response'): Account[] {
  return list(obj(v, path), 'accounts', path, account);
}

/** E81's 200: `{"account": {...}}`. */
export function parseAccountSaved(v: unknown, path = 'account response'): Account {
  return account(obj(v, path).account, `${path}.account`);
}

/** E83's 200: `{"project": {...}}`, an E13 row. */
export function parseProjectAccount(v: unknown, path = 'project account response'): Project {
  return project(obj(v, path).project, `${path}.project`);
}

/** E84's 200: `{"pipeline": "release", "account": "default"}`; `account` null when cleared. */
export function parsePipelineAccount(v: unknown, path = 'pipeline account response'): { pipeline: string; account: string | null } {
  const o = obj(v, path);
  return { pipeline: str(o, 'pipeline', path), account: nullable(o, 'account', path, str) };
}

// ---- Files (api.md §49) ----

function fileEntry(v: unknown, path: string): FileEntry {
  const o = obj(v, path);
  const name = str(o, 'name', path);
  const kind = oneOf(o, 'kind', ['folder', 'file', 'link'] as const, path);
  if (kind === 'folder') return { kind, name, changed: optional(o, 'changed', path, num) ?? 0, ignored: optional(o, 'ignored', path, bool) ?? false };
  if (kind === 'link') return { kind, name, target: str(o, 'target', path) };
  // An ignored file (`.env`) has no size or modified time: the server never stats it (recorded, web/fixtures/files/).
  const ignored = optional(o, 'ignored', path, bool) ?? false;
  if (ignored) return { kind, name, size: null, mtime: null, change: null, ignored };
  return {
    kind, name, size: num(o, 'size', path), mtime: str(o, 'mtime', path),
    change: nullable(o, 'change', path, (q, k, p) => oneOf(q, k, FILE_CHANGES, p)), ignored,
  };
}

/** E90's 200 (api.md §49.3). */
export function parseFileFolder(v: unknown, path = 'files'): FileFolder {
  const o = obj(v, path);
  return {
    root: str(o, 'root', path),
    tree: oneOf(o, 'tree', FILE_TREES, path),
    project: nullable(o, 'project', path, str),
    dir: nullable(o, 'dir', path, str) ?? '',
    entries: list(o, 'entries', path, fileEntry),
    changedTotal: num(o, 'changed_total', path),
    truncated: optional(o, 'truncated', path, bool) ?? false,
  };
}

/** E91's 200 (api.md §49.4). A link carries `target`; the flags absent read as false. */
export function parseFileContent(v: unknown, path = 'file'): FileContent {
  const o = obj(v, path);
  const flag = (k: string) => optional(o, k, path, bool) ?? false;
  return {
    path: str(o, 'path', path),
    kind: oneOf(o, 'kind', ['file', 'link'] as const, path),
    size: nullable(o, 'size', path, num),
    mtime: nullable(o, 'mtime', path, str),
    change: nullable(o, 'change', path, (q, k, p) => oneOf(q, k, FILE_CHANGES, p)),
    text: nullable(o, 'text', path, str),
    lines: nullable(o, 'lines', path, num),
    binary: flag('binary'),
    image: nullable(o, 'image', path, (q, k, p) => oneOf(q, k, IMAGE_KINDS, p)),
    tooLarge: flag('too_large'),
    lossy: flag('lossy'),
    target: nullable(o, 'target', path, str),
  };
}

function fileMatch(v: unknown, path: string): FileMatch {
  const o = obj(v, path);
  return { path: str(o, 'path', path), line: num(o, 'line', path), text: str(o, 'text', path) };
}

/** E93's 200 (api.md §49.5). */
export function parseFileSearch(v: unknown, path = 'search'): FileSearch {
  const o = obj(v, path);
  return {
    q: str(o, 'q', path),
    caseSensitive: optional(o, 'case', path, bool) ?? false,
    matches: list(o, 'matches', path, fileMatch),
    files: num(o, 'files', path),
    truncated: nullable(o, 'truncated', path, (q, k, p) => oneOf(q, k, ['limit', 'time'] as const, p)),
  };
}

function changedBy(v: unknown, path: string): ChangedBy {
  const o = obj(v, path);
  return {
    kind: oneOf(o, 'kind', CHANGED_BY_KINDS, path),
    block: nullable(o, 'block', path, str),
    exec: nullable(o, 'exec', path, num),
    turn: nullable(o, 'turn', path, num),
    stage: nullable(o, 'stage', path, str),
    agent: nullable(o, 'agent', path, str),
  };
}

function changedFile(v: unknown, path: string): ChangedFile {
  const o = obj(v, path);
  return {
    path: str(o, 'path', path),
    now: nullable(o, 'now', path, (q, k, p) => oneOf(q, k, FILE_NOW, p)),
    by: list(o, 'by', path, changedBy),
  };
}

/** E94's 200 (api.md §49.6). A gone run's answer may leave `files` out: read as none. */
export function parseFileChanges(v: unknown, path = 'changes'): FileChanges {
  const o = obj(v, path);
  return {
    tree: oneOf(o, 'tree', FILE_TREES, path),
    gone: nullable(o, 'gone', path, (q, k, p) => oneOf(q, k, FILES_GONE, p)),
    project: nullable(o, 'project', path, str),
    files: o.files === undefined ? [] : list(o, 'files', path, changedFile),
  };
}

/** E90 to E93's 409 `gone` (api.md §49.1); null when the refusal names none. */
export function parseFilesGone(v: unknown): FilesGone | null {
  return isObj(v) ? FILES_GONE.find((g) => g === v.gone) ?? null : null;
}
