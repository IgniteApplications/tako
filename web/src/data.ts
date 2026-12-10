// The one door to data. Two servers with the same shape: the live API (docs/api.md) and, in
// development builds only, the recorded runs in web/fixtures/ (src/fixtureSource.ts).
import type {
  Agents, AllRuns, ClaudeUsage, EditBody, NewTemplateBody, TemplateFile, TemplateMove, TemplateState, TextBody,
  AnswerBody, BlockFileKind, FolderQuery, Folders, ChatBody, DailyBudget, Framework, LiveMessage, MergeCheck, NewRunBody, Project, RunCommand, RunDetail, RunList, SessionImport, Sessions, StartBody, TakoEvent,
  Templates, Estimate, EstimateBody, ResumeBody, LinearKey, TemplateRenamed, TicketInfo, TicketSetup, JiraKey, JiraKeyBody,
  GitDraft, GitRefusal, GitStatus, QuitAnswer, RerunBody,
  ClaudeCommand, NewSnippet, Snippet, SnippetList, SnippetScope, SnippetText,
  RuleSwitches, RulesAnswer, RulesBody, MustBody, MustPreview, MustSuggest, RuleScope, StatusListBody, StatusLists,
  PipelineEntry, Priority, TodoBody,
  Spend, SpendRange, Schedule, ScheduleBody, ScheduleSaved, ScheduleSwitched, Account, AccountReading,
  FileChanges, FileContent, FileFolder, FileSearch, FilesGone,
} from './contract';
import { folderWords } from './labels';
import { runEnded } from './fold';
import { USAGE_POLL_MS } from './usage';
import {
  parseAddedProject, parseAddedProjects, parseFolders, parseAgents, parseAllRuns, parseUsageAnswer, parseDailyBudgetAnswer, parseEdited, parseRefusedOp, parseTemplateFile, parseTemplateState, parseBusyRun, parseBusyRunProject, parseCreated, parseDirtyWorktree, parseErrorBody, parseErrorCode, parseEvent, parseFrameworks, parseHidden, parseLiveMessage, parseMergeCheck,
  parseProjectFramework, parseProjects, parseRunDetail, parseRunList, parseSessionImport, parseSessions, parseTemplateMove, parseTemplates,
  parseEstimate, parseTicketInfo, parseTicketSetup, parseJiraKey, parseLinearKey, parseRenamed, parseTemplateRenamed,
  parseGitDraft, parseGitRefusal, parseGitStatus, parseQuitStopping, parseQuitWorking,
  parseCommands, parseDeletedSnippet, parseSnippet, parseSnippetList, parseStaleSnippet,
  parseRules, parseRuleSet, parseMustSuggest, parseMustPreview, parseMustDeleted, parseStatusLists, parseStatusSet, parseSpend,
  parsePipelineEntry, parsePrioritySet,
  parseSchedules, parseScheduleSaved, parseScheduleSwitched, parseScheduleDeleted,
  parseAccounts, parseAccountSaved, parseAccountReading, parseProjectAccount, parsePipelineAccount,
  parseFileChanges, parseFileContent, parseFileFolder, parseFileSearch, parseFilesGone,
} from './parse';
import { PRESENCE_RETRY_MS, STOPPED, holdPresence, type ReachSignal } from './presence';

/** A request the server refused, with its status (api.md §1: 400 bad body or problems, 409 not now).
 *  `run`: the project's running run a 409 names (E4, E11); `runProject`: the E13 id of the project it belongs to (api.md
 *  §11.2), null when the server does not say. */
export class Refused extends Error {
  /** `dirtyWorktree`: E22's and E54's 409 name files changed by hand in the worktree; `force` then loses them. */
  constructor(
    readonly status: number, message: string, readonly run: string | null = null, readonly dirtyWorktree: string[] | null = null,
    readonly runProject: string | null = null,
    /** The body's `code` (api.md §30.5: `busy`, the refusal clears by itself); null when none. */
    readonly code: string | null = null,
  ) {
    super(folderWords(message));
  }
}

/** E28's and E30's 409 with the file as it is now on disk (api.md §13.2, §16.1): the edit was not applied. */
export class Stale extends Refused {
  constructor(message: string, readonly now: TemplateState) {
    super(409, message);
  }
}

/** E28's 400: `op` is the refused op's index from 1, or null for a bad body. */
export class RefusedOp extends Refused {
  constructor(message: string, readonly op: number | null) {
    super(400, message);
  }
}

/** A git call of the panel refused (api.md §29.2): the server's words as `message`, git's own in `refusal.output`. */
export class GitRefused extends Refused {
  constructor(status: number, message: string, readonly refusal: GitRefusal, run: string | null = null, runProject: string | null = null) {
    super(status, message, run, null, runProject);
  }
}

/** E46 to E53 (api.md §29): the git panel of a project's main folder. Every write answers the fresh E46 body; refused,
 *  each throws a `GitRefused` with the server's words. */
export interface GitApi {
  /** E46. */
  status(project: string): Promise<GitStatus>;
  /** E47: one file's diff, staged or not. */
  diff(project: string, path: string, staged: boolean): Promise<string>;
  /** E48: whole files into git's real index (`staged: true`) or out of it. */
  stage(project: string, paths: string[], staged: boolean): Promise<GitStatus>;
  /** E49: commits what is staged. */
  commit(project: string, message: string): Promise<GitStatus>;
  /** E50 to E52. */
  fetch(project: string): Promise<GitStatus>;
  pull(project: string): Promise<GitStatus>;
  push(project: string): Promise<GitStatus>;
  /** E53: one Haiku call drafts a message for what is staged; writes nothing. */
  draft(project: string): Promise<GitDraft>;
}

/** Which tree a Files call reads (api.md §49.1): a run's (`{run}`) or, with `run` null, the project's main folder
 *  (`{proj}`). `other`: another project of a multi-repo run, by its handle (`?project=`, as E19); null for home. */
export interface FilesRoot { project: string; run: string | null; other: string | null }

/** E90 to E93's 409 with `gone` (api.md §49.1): the run has no tree to browse; `message` is the server's words. */
export class FilesGoneError extends Refused {
  constructor(message: string, readonly gone: FilesGone) {
    super(409, message);
  }
}

/** E90 to E94 (api.md §49): read only. Refused, each throws a `Refused` with the server's words; a run with no tree a
 *  `FilesGoneError`. */
export interface FilesApi {
  /** E90: one folder's direct children; '' is the top. */
  list(root: FilesRoot, dir: string): Promise<FileFolder>;
  /** E91: one file as JSON text, or why there is none. */
  file(root: FilesRoot, path: string): Promise<FileContent>;
  /** E92's address, for an `<img>`: the server sends only PNG, JPEG, GIF and WebP bytes. */
  imageUrl(root: FilesRoot, path: string): string;
  /** E93: git grep, literal; `caseSensitive` false is `-i`. */
  search(root: FilesRoot, q: string, caseSensitive: boolean): Promise<FileSearch>;
  /** E94 (a run only): who changed what. */
  changes(root: FilesRoot): Promise<FileChanges>;
}

/** E62's 409 (api.md §39.2): the text changed on disk since it was opened; `now` is the snippet as it is now. */
export class StaleSnippet extends Refused {
  constructor(message: string, readonly now: Snippet) {
    super(409, message);
  }
}

/** E59 to E65 (api.md §39): text snippets by scope and name, and the Claude Code commands a chat can run. `project` (an
 *  E13 id) is needed with scope `project`; with `mine` it is left out. Refused, each throws a `Refused` with the server's
 *  words (400, 404, 409 name taken, 413 over 64 KB); a stale `version` a `StaleSnippet`. */
export interface SnippetApi {
  /** E59: personal snippets and, with `project`, that project's; `q` searches. */
  list(project: string | null, q?: string): Promise<SnippetList>;
  /** E60: one snippet, fresh, with its version. */
  get(scope: SnippetScope, name: string, project: string | null): Promise<Snippet>;
  /** E61: a new snippet; the server makes its name from the title. */
  create(scope: SnippetScope, body: NewSnippet, project: string | null): Promise<Snippet>;
  /** E62: the text replaced if `version` still matches; the title stays. */
  save(scope: SnippetScope, name: string, body: SnippetText, project: string | null): Promise<Snippet>;
  /** E63: a new title, and the name made from it. */
  rename(scope: SnippetScope, name: string, title: string, project: string | null): Promise<Snippet>;
  /** E64: the file deleted; no undo. */
  remove(scope: SnippetScope, name: string, project: string | null): Promise<void>;
  /** E65: what a chat in the project (in `run`'s tree when given) can run, as `/name`. */
  commands(project: string, run: string | null): Promise<ClaudeCommand[]>;
}

/** E66 to E70 (api.md §40, §41): the rules a run, or a new run in a project, is under; the switches; and the musts.
 *  Refused, each throws a `Refused` with the server's words (400, 404). */
export interface RulesApi {
  /** E66: with `run`, that run's frozen rules; without, what a new run in `project` would get now; without `project`
   *  too, the personal switches only. */
  read(project: string | null, run: string | null): Promise<RulesAnswer>;
  /** E67: sets (or with `null` removes) a switch for you or the project; answers the switches as they now resolve. */
  set(body: RulesBody): Promise<RuleSwitches>;
  /** E68: a cheap Claude call pre-picks a template for the line; never refused for a failed call. */
  suggest(project: string, text: string): Promise<MustSuggest>;
  /** E69: previews (`dryRun`) or saves a must; every sentence of the answer is the server's. */
  must(body: MustBody): Promise<MustPreview>;
  /** E70: removes a must from the file of `scope`; started runs keep it. */
  removeMust(id: string, scope: RuleScope, project: string): Promise<void>;
}

/** E72 and E73 (api.md §42.5): your own status lists, `~/.tako/statuses.json`. Refused, each throws a `Refused` with the
 *  server's words (400, 404, 409). */
export interface StatusesApi {
  /** E72: the default list and every project's own list. */
  read(): Promise<StatusLists>;
  /** E73: one whole list replaced (or with `statuses: null` removed); answers as E72. */
  save(body: StatusListBody): Promise<StatusLists>;
}

/** E88 and E89 (api.md §48.6): a pipeline's priority and to-dos, `~/.tako/pipelines.json`. Each answers the pipeline's
 *  whole entry, the truth for the page. Refused, each throws a `Refused` with the server's words (400, 404, 409). */
export interface PipelinesApi {
  /** E88: the level, or null for none. */
  setPriority(project: string, name: string, priority: Priority | null): Promise<PipelineEntry>;
  /** E89: one to-do op. */
  todo(project: string, name: string, body: TodoBody): Promise<PipelineEntry>;
}

/** E75 to E78 (api.md §44.6 to §44.8): scheduled runs, `~/.tako/schedules.json`. Refused, each throws a `Refused` with
 *  the server's words (400, 404). E79 is `tako fire`'s alone: the UI never calls it. */
export interface SchedulesApi {
  /** E75: every schedule of every project, with its next fire and its history. */
  list(): Promise<Schedule[]>;
  /** E76: creates one, or with `id` replaces it. A 200 may say the LaunchAgent is not installed. */
  save(body: ScheduleBody): Promise<ScheduleSaved>;
  /** E77: on or off, one click. */
  switch(id: string, on: boolean): Promise<ScheduleSwitched>;
  /** E78: the schedule goes; the runs it started keep `schedule`. */
  remove(id: string): Promise<void>;
}

/** E80 to E84 (api.md §45.7): Claude accounts, `~/.tako/accounts.json`, and the project's and pipeline's saved account.
 *  Refused, each throws a `Refused` with the server's words (400, 404, 409 a bad file). */
export interface AccountsApi {
  /** E80: every account, in registry order, with its login command. */
  list(): Promise<Account[]>;
  /** E81: without `id` adds an account named `name`; with `id` renames it. */
  save(body: { name: string; id?: string }): Promise<Account>;
  /** E82: `claude auth status` for one account, or all; answers as E80. */
  check(id?: string): Promise<Account[]>;
  /** E83: the project's own account; null clears it. Answers the E13 row. */
  setProject(project: string, account: string | null): Promise<Project>;
  /** E85: the account's entry leaves the registry (its folder and usage stay); answers the list as E80. `default` is
   *  refused (400). */
  remove(id: string): Promise<Account[]>;
  /** E84: the pipeline's saved account; null clears it. */
  setPipeline(project: string, pipeline: string, account: string | null): Promise<{ pipeline: string; account: string | null }>;
}

/** The server: its projects (E13 to E15), a new run (E11), and each project's runs. */
export interface Server {
  kind: 'live' | 'fixtures';
  listProjects(): Promise<Project[]>;
  /** E14: refused, it throws the server's words. */
  addProject(path: string): Promise<Project>;
  /** E14 with `paths` (api.md §35.3): all or nothing; refused, it throws the server's words naming every refusal. */
  addProjects(paths: string[]): Promise<Project[]>;
  /** E56 (api.md §35.2): one folder's subfolders. A bad or missing folder throws a `Refused` with the server's words. */
  folders(query: FolderQuery): Promise<Folders>;
  /** E15; with `framework`, only what that framework offers (api.md §12.2). */
  templates(project: string, framework?: string): Promise<Templates>;
  /** E24: every framework, those with a `problem` included. */
  frameworks(): Promise<Framework[]>;
  /** E23: the project with its new default framework. Refused, it throws a `Refused` with the server's words. */
  setFramework(project: string, framework: string): Promise<Project>;
  /** E11: the new run's id. Refused, it throws a `Refused` with the status. */
  createRun(project: string, body: NewRunBody): Promise<string>;
  /** E38 (api.md §23.3): what a run of the template would roughly use. Refused, it throws a `Refused`. */
  estimate(project: string, body: EstimateBody): Promise<Estimate>;
  /** The runs of one project; the same object for the same project. */
  runs(project: string): Source;
  /** E33: every project's live runs and History counts, in one call (api.md §18.1). */
  allRuns(): Promise<AllRuns>;
  /** E35 (api.md §20, §31.2): fresh usage numbers from Claude Code's /usage. With `maxAge` (seconds) a poll: the server
   *  calls only when its reading is older, and answers 200 even when busy or backing off. Without, the button: refused
   *  (409 busy, 500), it throws a `Refused`. */
  refreshUsage(maxAge?: number): Promise<ClaudeUsage | null>;
  /** E35 for one account (api.md §45.5): as `refreshUsage`, with `account` in the body; answers which account it read. */
  refreshAccountUsage(account: string, maxAge?: number): Promise<AccountReading>;
  /** E55 (api.md §32.4): saves the daily share setting; answers it as saved. Refused (400), it throws a `Refused`.
   *  `account` (api.md §45.6): another account's setting; absent, `default`'s. */
  saveDailyBudget(budget: DailyBudget, account?: string): Promise<DailyBudget>;
  /** E80 to E84 (api.md §45). */
  accounts: AccountsApi;
  /** E25: every agent the project can run, with its details, and other projects' agents (api.md §19.9). */
  agents(project: string): Promise<Agents>;
  /** E26: a new template in the project's `.tako/`, empty or as a copy. Refused, it throws a `Refused`. */
  createTemplate(project: string, body: NewTemplateBody): Promise<TemplateFile>;
  /** E27: one template's text, version, graph and problems. */
  template(project: string, name: string): Promise<TemplateFile>;
  /** E28: the edits applied all or none. A changed file throws `Stale` with the file as it is now; a refused op `RefusedOp`. */
  editTemplate(project: string, name: string, body: EditBody, send?: Send): Promise<TemplateState & { editable: boolean }>;
  /** E30: the whole file replaced by `text`, also when it does not parse (api.md §16.1). A changed file throws `Stale`
   *  with the file as it is now; any other refusal a `Refused`. */
  saveText(project: string, name: string, body: TextBody, send?: Send): Promise<TemplateFile>;
  /** E43 (api.md §27.4): the template's `pipeline` line and file under `name`, on the file as of `version`. A changed file
   *  throws `Stale` with the file as it is now; any other refusal (400, 404, 409) a `Refused` with the server's words. */
  renameTemplate(project: string, name: string, body: { version: string; name: string }): Promise<TemplateRenamed>;
  /** E32 (api.md §17.5): the template's file to `.tako/archive/`. Refused, it throws a `Refused` with the server's words. */
  archiveTemplate(project: string, name: string): Promise<TemplateMove>;
  /** E32 restore: `file` is the last part of an E15 `archived` entry's `file`. Refused, it throws a `Refused`. */
  restoreTemplate(project: string, file: string): Promise<TemplateMove>;
  /** E34 "Remove from list" (api.md §9.1): E13 and E33 leave the project out until E14 adds it again. Refused (409 while a
   *  run of it is live, or for the server's own folder), it throws a `Refused` with the server's words. */
  hideProject(project: string): Promise<void>;
  /** E36 (api.md §22): the project's Claude Code sessions, newest first; the newest 50, or all with `all`. */
  sessions(project: string, all?: boolean): Promise<Sessions>;
  /** E37: one session imported as a template, a finished run and a ready run. `name` absent: the server picks one.
   *  Refused (400 bad name, 404, 409), it throws a `Refused` with the server's words. */
  importSession(project: string, id: string, name?: string): Promise<SessionImport>;
  /** E44 without `ref` (api.md §28.5): which trackers and Jira sites are set up. */
  ticketSetup(): Promise<TicketSetup>;
  /** E44 with `ref` (api.md §28.5): a pasted Linear or Jira URL or id, read by §28.2; its title and state when that
   *  tracker (that site) has credentials. Not a ticket, it throws a `Refused` (400) with the server's words. */
  ticket(ref: string): Promise<TicketInfo>;
  /** E40 (api.md §26.4): saves the key once Linear accepts it; null removes it. Refused, it throws a `Refused`. */
  saveLinearKey(key: string | null): Promise<LinearKey>;
  /** E45 (api.md §28.6): saves a Jira site's email and token once Jira accepts them; `token: null` removes that site.
   *  Refused, it throws a `Refused` with the server's words, never the token. */
  saveJiraKey(body: JiraKeyBody): Promise<JiraKey>;
  /** E46 to E53 (api.md §29). */
  git: GitApi;
  /** E90 to E94 (api.md §49). */
  files: FilesApi;
  /** E59 to E65 (api.md §39). */
  snippets: SnippetApi;
  /** E66 and E67 (api.md §40). */
  rules: RulesApi;
  /** E72 and E73 (api.md §42.5). */
  statuses: StatusesApi;
  /** E88 and E89 (api.md §48.6). */
  pipelines: PipelinesApi;
  /** E74 (api.md §43.6): spend per project and per agent over `range`. Refused (400), it throws a `Refused`. */
  spend(range: SpendRange, account?: string): Promise<Spend>;
  /** E75 to E78 (api.md §44). */
  schedules: SchedulesApi;
  /** E57 (api.md §37.4): `force` quits even while Claude works. 202 also tells `watch` (`quit`); a 409 answers the work.
   *  Any other refusal throws a `Refused`. The recorded runs never quit. */
  quit(force: boolean): Promise<QuitAnswer>;
  /** What every request and E58 learn about the server (api.md §37.5). Returns a stop function. */
  watch(listener: (s: ReachSignal) => void): () => void;
  /** E58 held once per browser while the page shows (api.md §37.2); what it learns goes to `watch`. Returns a stop
   *  function. `onHold` hears whether this page holds it (api.md §47.3). The recorded runs hold nothing; their page counts
   *  as the holder. */
  holdPresence(onHold?: (holding: boolean) => void): () => void;
}

/** `leaving`: the page is being hidden or closed; the write should outlive it (fetch `keepalive`). */
export interface Send { leaving?: boolean }

/** Fetch's `keepalive` holds at most 64 KiB of body for all requests together: a bigger one is sent without it. */
export const KEEPALIVE_MAX_BYTES = 60 * 1024;

/** A builder write as JSON; with `keepalive` when leaving and the body is small enough to be allowed it. */
function writeInit(body: unknown, send: Send | undefined): RequestInit {
  const json = JSON.stringify(body);
  const keepalive = send?.leaving === true && new TextEncoder().encode(json).length < KEEPALIVE_MAX_BYTES;
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json, ...(keepalive ? { keepalive } : {}) };
}

export interface Source {
  kind: 'live' | 'fixtures';
  listRuns(): Promise<RunList>;
  /** E1 `?archived=1` (api.md §17.3): only the runs in History, newest first. */
  listArchived(): Promise<RunList>;
  loadRun(id: string): Promise<RunDetail>;
  /** Calls `onEvent` for every event after `afterSeq`, now and as they are written. Returns a stop function.
   *  `onProblem` gets a text while live updates are interrupted or stopped, and null once they flow again.
   *  `ends`, asked after each event: nothing more will be written, the stream closes (api.md §3). */
  follow(
    id: string, afterSeq: number, onEvent: (e: TakoEvent) => void, onProblem: (text: string | null) => void, ends?: (e: TakoEvent) => boolean,
  ): () => void;
  /** E4. Resolves once the server wrote `run-started`; the UI learns the result from `follow`. */
  start(id: string, body: StartBody): Promise<void>;
  /** E5. Resolves once the server wrote the event; the UI learns the result from `follow`. */
  answer(id: string, body: AnswerBody): Promise<void>;
  /** E6 to E8. Resolves once the server wrote the event; the UI learns the result from `follow`. `body`: E7's new budget
   *  (api.md §23.4); absent, `{}` is sent. */
  control(id: string, command: RunCommand, body?: ResumeBody): Promise<void>;
  /** E9, E10: one execution's output or diff; null when there is none (404). With `turn`, a chat turn's diff (E10 `?turn=N`). */
  /** `project`: the handle of a multi-repo chat's other tree, for its diff (api.md §19.6); absent: the home tree. */
  blockFile(id: string, block: string, exec: number, kind: BlockFileKind, turn?: number, project?: string): Promise<string | null>;
  /** E16: continue a finished stage as a chat. Resolves once the server wrote `block-continued`. */
  chat(id: string, block: string, body: ChatBody): Promise<void>;
  /** E17: stop Claude's current turn in a chat. Resolves once the server wrote `block-interrupted`. */
  interrupt(id: string, block: string): Promise<void>;
  /** E18: where one attachment of the run is served, for an <img>. */
  attachmentUrl(id: string, name: string): string;
  /** E19 to E22 take `project`: the handle of another project's worktree of the run (api.md §19.12); absent: home. */
  /** E19: the whole run's diff, base -> end; null before its first worktree-committed, or with no worktree there (404). */
  runDiff(id: string, project?: string): Promise<string | null>;
  /** E20: whether E21 would merge now. Refused (409 while the result is not committed), it throws a `Refused`. */
  mergeCheck(id: string, project?: string): Promise<MergeCheck>;
  /** E21, E22. Resolve once the server wrote worktree-merged or worktree-discarded; refused, they throw a `Refused`. */
  merge(id: string, project?: string): Promise<void>;
  /** `force`: lose the worktree's hand edits too; sent only after the user confirmed that (E22's 409 `dirty_worktree`). */
  discard(id: string, force?: boolean, project?: string): Promise<void>;
  /** E54 (api.md §30.5): run again from a stage. Resolves once the server wrote `run-rewound`; the stream is then opened
   *  again. Refused (400, 409), it throws a `Refused` with the server's words; hand edits in the worktree come as its
   *  `dirtyWorktree`, and `force` loses them. */
  rerun(id: string, body: RerunBody): Promise<void>;
  /** E31 (api.md §17.4). Resolve once the server wrote run-archived or run-restored; refused, they throw a `Refused`. */
  archive(id: string): Promise<void>;
  restore(id: string): Promise<void>;
  /** E41 (api.md §26.6): pins or changes the run's Linear ticket (a URL or id), null unpins. Resolves once the server wrote
   *  run-ticket; refused (400 not a ticket, 409 not started), it throws a `Refused`. */
  pinTicket(id: string, ticket: string | null): Promise<void>;
  /** E42 (api.md §27.2): the run's own name; null or empty: back to the default. Resolves once the server wrote
   *  run-renamed (or nothing, when it was the name already); refused (400, 409), it throws a `Refused`. */
  rename(id: string, name: string | null): Promise<void>;
  /** E71 (api.md §42.4): your own status (an id of the project's list, or null) with its note. Resolves once the server
   *  wrote run-status (or nothing, when it was so already); refused (400, 409), it throws a `Refused`. */
  setStatus(id: string, status: string | null, note: string | null): Promise<void>;
  /** E86 (api.md §48.4): the run's priority, or null for none. Resolves once the server wrote run-priority (or nothing,
   *  when it was so already); the page changes on the event. Refused (400, 409), it throws a `Refused`. */
  setPriority(id: string, priority: Priority | null): Promise<void>;
  /** E87 (api.md §48.4): one to-do op. Resolves once the server wrote run-todo (or nothing, when unchanged); the page
   *  changes on the event. Refused (400; 409 for a gone to-do), it throws a `Refused` with the server's words. */
  todo(id: string, body: TodoBody): Promise<void>;
  /** E12: calls `onMessage` for every message of the execution's live text after `after`, now and as
   *  Claude writes them, until the execution stops running. Returns a stop function. */
  liveText(id: string, block: string, exec: number, after: number, onMessage: (m: LiveMessage) => void): () => void;
  /** E12 `?only=subagents` (api.md §25.7): the subagents' `started` and `ended` messages only, held open while the
   *  execution runs. Returns a stop function. */
  liveSubagents(id: string, block: string, exec: number, after: number, onMessage: (m: LiveMessage) => void): () => void;
  /** The same, read once to its end with `fetch`: a finished execution's subagents. None when it has no stream file. */
  readSubagents(id: string, block: string, exec: number): Promise<LiveMessage[]>;
  /** E12 whole, read once to its end with `fetch`: a finished conducted run's stream, for its inferred states (api.md §34.6). */
  readText(id: string, block: string, exec: number): Promise<LiveMessage[]>;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
/** The part of EventSource we use. */
export interface Stream {
  onmessage: ((m: MessageEvent) => void) | null;
  onerror: ((e: Event) => void) | null;
  onopen: ((e: Event) => void) | null;
  readonly readyState: number;
  close(): void;
}
const CLOSED = 2; // EventSource.CLOSED
const defaultFetch: Fetch = (input, init) => fetch(input, init);

export const SERVER_DOWN = "Tako's server isn't reachable. Start Tako's server, then reload this page.";

/** How long `connect` waits for E1: short in development, where the recorded runs stand in;
 *  in production a slow server gets 10 s before the page says it isn't reachable. */
export function connectTimeout(dev: boolean): number {
  return dev ? 1500 : 10_000;
}

/** The live API if it answers /api/projects. Otherwise the recorded runs, but only in a development build
 *  (and only when `fixtures` allows it); a production build says the server is down. */
export async function connect(fetchImpl: Fetch = defaultFetch, fixtures = true): Promise<Server> {
  const fallback = async (): Promise<Server> => {
    // `import.meta.env.DEV` first: a production build drops this branch and the fixtures with it.
    // The dev app shows the recorded accounts (api.md §45.12); tests build their own servers.
    if (import.meta.env.DEV && fixtures) return (await import('./fixtureSource')).fixtureServer({ accounts: true });
    throw new Error(SERVER_DOWN);
  };
  let res: Response;
  try {
    res = await fetchImpl('/api/projects', { signal: AbortSignal.timeout(connectTimeout(import.meta.env.DEV)) });
  } catch {
    return fallback();
  }
  const isJson = res.headers.get('content-type')?.includes('application/json') ?? false;
  if (!res.ok || !isJson) return fallback();
  parseProjects(await res.json()); // A backend that answers but breaks the contract is an error, not a fallback.
  return liveServer(fetchImpl);
}

// ---- Live ----

const openEventSource = (url: string): Stream => new EventSource(url);
/** `navigator.locks` where the browser has it (127.0.0.1 is a secure context); without, each tab holds its own E58. */
const browserLocks = () => (typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : null);

/** A GET: refused, it throws the server's own words with the status; a refusal that is not JSON (a proxy's 502) says
 *  "Error <status>: <statusText>". */
async function getJson(fetchImpl: Fetch, url: string, init?: RequestInit): Promise<unknown> {
  const res = await fetchImpl(url, init);
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    throw new Refused(res.status, parseErrorBody(body) ?? `Error ${res.status}: ${res.statusText}`);
  }
  return res.json();
}

/** A POST: refused, it throws the server's own words with the status. */
async function postJson(fetchImpl: Fetch, url: string, body: unknown, refused: string): Promise<unknown> {
  const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const answer: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Refused(
      res.status, parseErrorBody(answer) ?? `${refused}: HTTP ${res.status}`, parseBusyRun(answer), parseDirtyWorktree(answer), parseBusyRunProject(answer), parseErrorCode(answer),
    );
  }
  return answer;
}

/** The events that end or reopen a run (api.md §30.1): its row's state moves. */
export const endsOrReopens = (e: TakoEvent): boolean => e.type === 'run-finished' || e.type === 'run-stopped' || e.type === 'run-rewound';

/** The stream's end without a worktree (api.md §3): the run has ended by the one rule (api.md §30.1), over every event
 *  the stream delivered. */
function endedRun(): (e: TakoEvent) => boolean {
  const seen: TakoEvent[] = [];
  return (e) => {
    seen.push(e);
    return runEnded(seen);
  };
}

/** E19's and E20's `?project=` (api.md §19.12); nothing for home. */
const inProject = (project: string | undefined) => (project === undefined ? '' : `?${new URLSearchParams({ project })}`);

/** `{p}` of api.md §9: every run path lives under its project. */
const projectPath = (project: string) => `/api/projects/${encodeURIComponent(project)}`;

/** The dev proxy's own answer while the server is gone (Vite: `502`, `text/plain`); the server answers JSON. */
const proxyGone = (res: Response) => res.status === 502 && !(res.headers.get('content-type')?.includes('application/json') ?? false);

/** `fetchImpl` that tells `emit` whether the server answered (api.md §37.5). A network error (not a status, not a
 *  timeout) is `down` and throws `STOPPED`: an action fails into the page's "Tako is stopped" line. */
function watchedFetch(fetchImpl: Fetch, emit: (s: ReachSignal) => void): Fetch {
  return async (input, init) => {
    let res: Response;
    try {
      res = await fetchImpl(input, init);
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      emit('down');
      throw new Error(STOPPED);
    }
    emit(proxyGone(res) ? 'down' : 'up');
    return res;
  };
}

export function liveServer(fetchImpl: Fetch = defaultFetch, openStream: (url: string) => Stream = openEventSource): Server {
  const sources = new Map<string, Source>();
  const listeners = new Set<(s: ReachSignal) => void>();
  const emit = (s: ReachSignal) => {
    for (const l of [...listeners]) l(s);
  };
  // Every request below, the run sources' and git's too, tells `watch` whether the server answered.
  fetchImpl = watchedFetch(fetchImpl, emit);
  return {
    kind: 'live',
    async quit(force) {
      const res = await fetchImpl('/api/quit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(force ? { force: true } : {}),
      });
      const answer: unknown = await res.json().catch(() => null);
      if (res.status === 409) return parseQuitWorking(answer);
      if (!res.ok) throw new Refused(res.status, parseErrorBody(answer) ?? `Quit refused: HTTP ${res.status}`);
      const stopping = parseQuitStopping(answer);
      emit('quit');
      return stopping;
    },
    watch(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    holdPresence: (onHold) => holdPresence(() => openStream('/api/presence'), browserLocks(), window, emit, PRESENCE_RETRY_MS, onHold),
    listProjects: async () => parseProjects(await getJson(fetchImpl, '/api/projects')),
    addProject: async (path) => parseAddedProject(await postJson(fetchImpl, '/api/projects', { path }, 'Adding the project refused')),
    addProjects: async (paths) => parseAddedProjects(await postJson(fetchImpl, '/api/projects', { paths }, 'Adding the projects refused')),
    folders: async ({ path, prefix, repos }) => {
      // A space as %20: the server's query decoding reads `+` as itself (a literal `+` is already %2B).
      const q = `${new URLSearchParams({ path, ...(prefix ? { prefix } : {}), ...(repos ? { repos: '1' } : {}) })}`.replace(/\+/g, '%20');
      return parseFolders(await getJson(fetchImpl, `/api/folders?${q}`));
    },
    templates: async (project, framework) =>
      parseTemplates(await getJson(fetchImpl, `${projectPath(project)}/templates${framework === undefined ? '' : `?framework=${encodeURIComponent(framework)}`}`)),
    frameworks: async () => parseFrameworks(await getJson(fetchImpl, '/api/frameworks')),
    setFramework: async (project, framework) =>
      parseProjectFramework(await postJson(fetchImpl, `${projectPath(project)}/framework`, { framework }, 'Make default refused')),
    createRun: async (project, body) => parseCreated(await postJson(fetchImpl, `${projectPath(project)}/runs`, body, 'New run refused')),
    estimate: async (project, body) => parseEstimate(await postJson(fetchImpl, `${projectPath(project)}/estimate`, body, 'Estimate refused')),
    runs(project) {
      let s = sources.get(project);
      if (!s) sources.set(project, (s = liveSource(project, fetchImpl, openStream)));
      return s;
    },
    // Polled: a hung read must not pause polling.
    allRuns: async () =>
      parseAllRuns(await getJson(fetchImpl, '/api/all-runs', { signal: AbortSignal.timeout(connectTimeout(import.meta.env.DEV)) })),
    async refreshUsage(maxAge) {
      return parseUsageAnswer(await usageRefresh(fetchImpl, maxAge, {}));
    },
    refreshAccountUsage: async (account, maxAge) => parseAccountReading(await usageRefresh(fetchImpl, maxAge, { account })),
    saveDailyBudget: async (budget, account) =>
      parseDailyBudgetAnswer(await postJson(fetchImpl, '/api/usage/daily-budget', account === undefined ? budget : { ...budget, account }, 'Saving the daily budget refused')),
    accounts: liveAccounts(fetchImpl),
    agents: async (project) => parseAgents(await getJson(fetchImpl, `${projectPath(project)}/agents`)),
    createTemplate: async (project, body) =>
      parseTemplateFile(await postJson(fetchImpl, `${projectPath(project)}/templates`, body, 'New pipeline refused')),
    template: async (project, name) =>
      parseTemplateFile(await getJson(fetchImpl, `${projectPath(project)}/templates/${encodeURIComponent(name)}`)),
    async editTemplate(project, name, body, send) {
      const res = await fetchImpl(`${projectPath(project)}/templates/${encodeURIComponent(name)}/edit`, writeInit(body, send));
      const answer: unknown = await res.json().catch(() => null);
      if (res.ok) return parseEdited(answer);
      const text = parseErrorBody(answer) ?? `The edit was refused: HTTP ${res.status}`;
      // A 409 with the file is "changed on disk"; a 409 without it is "not editable" (api.md §13.2).
      if (res.status === 409 && answer !== null && typeof answer === 'object' && 'text' in answer) throw new Stale(text, parseTemplateState(answer, 'edit 409'));
      if (res.status === 400) throw new RefusedOp(text, parseRefusedOp(answer));
      throw new Refused(res.status, text);
    },
    async saveText(project, name, body, send) {
      const res = await fetchImpl(`${projectPath(project)}/templates/${encodeURIComponent(name)}/text`, writeInit(body, send));
      const answer: unknown = await res.json().catch(() => null);
      if (res.ok) return parseTemplateFile(answer, 'text response');
      const text = parseErrorBody(answer) ?? `The text was refused: HTTP ${res.status}`;
      // As E28: a 409 with the file is "changed on disk"; without it, "copy it first" (api.md §16.1).
      if (res.status === 409 && answer !== null && typeof answer === 'object' && 'text' in answer) throw new Stale(text, parseTemplateState(answer, 'text 409'));
      throw new Refused(res.status, text);
    },
    async renameTemplate(project, name, body) {
      const res = await fetchImpl(`${projectPath(project)}/templates/${encodeURIComponent(name)}/rename`, writeInit(body, undefined));
      const answer: unknown = await res.json().catch(() => null);
      if (res.ok) return parseTemplateRenamed(answer);
      const text = parseErrorBody(answer) ?? `The rename was refused: HTTP ${res.status}`;
      // As E28: a 409 with the file is "changed on disk"; any other 409 says why in its words (api.md §27.4).
      if (res.status === 409 && answer !== null && typeof answer === 'object' && 'text' in answer) throw new Stale(text, parseTemplateState(answer, 'rename 409'));
      throw new Refused(res.status, text);
    },
    archiveTemplate: async (project, name) =>
      parseTemplateMove(await postJson(fetchImpl, `${projectPath(project)}/templates/${encodeURIComponent(name)}/archive`, {}, 'Archive refused')),
    restoreTemplate: async (project, file) =>
      parseTemplateMove(await postJson(fetchImpl, `${projectPath(project)}/archive/${encodeURIComponent(file)}/restore`, {}, 'Restore refused')),
    async hideProject(project) {
      // `{}` (api.md §9.1): a JSON body like every POST (§37.4).
      const res = await fetchImpl(`${projectPath(project)}/hide`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const answer: unknown = await res.json().catch(() => null);
      if (!res.ok) throw new Refused(res.status, parseErrorBody(answer) ?? `Remove from list refused: HTTP ${res.status}`);
      parseHidden(answer);
    },
    sessions: async (project, all) => parseSessions(await getJson(fetchImpl, `${projectPath(project)}/sessions${all ? '?all=1' : ''}`)),
    importSession: async (project, id, name) =>
      parseSessionImport(await postJson(
        fetchImpl, `${projectPath(project)}/sessions/${encodeURIComponent(id)}/import`, name === undefined ? {} : { name }, 'Import refused',
      )),
    ticketSetup: async () => parseTicketSetup(await getJson(fetchImpl, '/api/ticket')),
    ticket: async (ref) => parseTicketInfo(await getJson(fetchImpl, `/api/ticket?${new URLSearchParams({ ref })}`)),
    saveLinearKey: async (key) => parseLinearKey(await postJson(fetchImpl, '/api/linear/key', { key }, 'Saving the key refused')),
    saveJiraKey: async (body) => parseJiraKey(await postJson(fetchImpl, '/api/jira/key', body, 'Saving the token refused')),
    git: liveGit(fetchImpl),
    files: liveFiles(fetchImpl),
    snippets: liveSnippets(fetchImpl),
    rules: liveRules(fetchImpl),
    statuses: {
      read: async () => parseStatusLists(await getJson(fetchImpl, '/api/statuses')),
      save: async (body) => parseStatusLists(await postJson(fetchImpl, '/api/statuses', body, 'Saving the statuses refused')),
    },
    pipelines: {
      setPriority: async (project, name, priority) => parsePipelineEntry(await postJson(
        fetchImpl, `${projectPath(project)}/pipelines/${encodeURIComponent(name)}/priority`, { priority }, 'Setting the priority refused',
      )),
      todo: async (project, name, body) => parsePipelineEntry(await postJson(
        fetchImpl, `${projectPath(project)}/pipelines/${encodeURIComponent(name)}/todos`, body, 'Changing the to-do refused',
      )),
    },
    // api.md §45.6: `account` absent counts `default`.
    spend: async (range, account) =>
      parseSpend(await getJson(fetchImpl, `/api/spend?${new URLSearchParams({ range, ...(account === undefined ? {} : { account }) })}`)),
    schedules: liveSchedules(fetchImpl),
  };
}

/** E35's POST. `{}`: the button (api.md §20); `{"max_age": …}`: a poll (§31.2); `account` (§45.5) for one account. Always
 *  a JSON body (§37.4). A poll gives up after one turn, so a hung one (a laptop asleep mid-request) cannot keep the next
 *  ones from being asked. */
async function usageRefresh(fetchImpl: Fetch, maxAge: number | undefined, more: { account?: string }): Promise<unknown> {
  const res = await fetchImpl('/api/usage/refresh', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    ...(maxAge === undefined ? { body: JSON.stringify(more) } : { body: JSON.stringify({ max_age: maxAge, ...more }), signal: AbortSignal.timeout(USAGE_POLL_MS) }),
  });
  const answer: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new Refused(res.status, parseErrorBody(answer) ?? `The usage refresh failed: HTTP ${res.status}`);
  return answer;
}

export function liveAccounts(fetchImpl: Fetch = defaultFetch): AccountsApi {
  return {
    list: async () => parseAccounts(await getJson(fetchImpl, '/api/accounts')),
    save: async (body) => parseAccountSaved(await postJson(fetchImpl, '/api/accounts', body, 'Saving the account refused')),
    check: async (id) => parseAccounts(await postJson(fetchImpl, '/api/accounts/check', id === undefined ? {} : { id }, 'Check refused'), 'check response'),
    remove: async (id) => parseAccounts(await postJson(fetchImpl, `/api/accounts/${encodeURIComponent(id)}/remove`, {}, 'Remove refused'), 'remove response'),
    setProject: async (project, account) =>
      parseProjectAccount(await postJson(fetchImpl, `${projectPath(project)}/account`, { account }, "Setting the project's account refused")),
    setPipeline: async (project, pipeline, account) =>
      parsePipelineAccount(await postJson(
        fetchImpl, `${projectPath(project)}/pipelines/${encodeURIComponent(pipeline)}/account`, { account }, "Saving the pipeline's account refused",
      )),
  };
}

export function liveSchedules(fetchImpl: Fetch = defaultFetch): SchedulesApi {
  const path = (id: string) => `/api/schedules/${encodeURIComponent(id)}`;
  return {
    list: async () => parseSchedules(await getJson(fetchImpl, '/api/schedules')),
    save: async (body) => parseScheduleSaved(await postJson(fetchImpl, '/api/schedules', body, 'Saving the schedule refused')),
    switch: async (id, on) => parseScheduleSwitched(await postJson(fetchImpl, `${path(id)}/switch`, { on }, 'Switching the schedule refused')),
    remove: async (id) => {
      parseScheduleDeleted(await postJson(fetchImpl, `${path(id)}/delete`, {}, 'Deleting the schedule refused'));
    },
  };
}

export function liveRules(fetchImpl: Fetch = defaultFetch): RulesApi {
  return {
    read: async (project, run) =>
      parseRules(await getJson(fetchImpl, `/api/rules${query([
        ...(project === null ? [] : [['project', project] as [string, string]]), ...(run === null ? [] : [['run', run] as [string, string]]),
      ])}`)),
    set: async (body) => parseRuleSet(await postJson(fetchImpl, '/api/rules', body, 'Changing the rule refused')),
    suggest: async (project, text) => parseMustSuggest(await postJson(fetchImpl, '/api/rules/suggest', { project, text }, 'Suggesting refused')),
    must: async ({ dryRun, ...rest }) => parseMustPreview(await postJson(fetchImpl, '/api/rules/musts', { ...rest, dry_run: dryRun }, 'Making the must refused')),
    removeMust: async (id, scope, project) => {
      parseMustDeleted(await postJson(
        fetchImpl, `/api/rules/musts/${encodeURIComponent(id)}/delete`, scope === 'project' ? { scope, project } : { scope }, 'Removing the must refused',
      ));
    },
  };
}

/** A query string; a space as %20: the server's query decoding reads `+` as itself (a literal `+` is already %2B). */
const query = (pairs: [string, string][]) => (pairs.length === 0 ? '' : `?${new URLSearchParams(pairs)}`.replace(/\+/g, '%20'));

export function liveSnippets(fetchImpl: Fetch = defaultFetch): SnippetApi {
  const base = (scope: SnippetScope, name?: string) =>
    `/api/snippets/${encodeURIComponent(scope)}${name === undefined ? '' : `/${encodeURIComponent(name)}`}`;
  /** `project` goes in the body with scope `project` only (api.md §39.2). */
  const inBody = (scope: SnippetScope, project: string | null) => (scope === 'project' && project !== null ? { project } : {});
  return {
    list: async (project, q) =>
      parseSnippetList(await getJson(fetchImpl, `/api/snippets${query([...(project === null ? [] : [['project', project] as [string, string]]), ...(q ? [['q', q] as [string, string]] : [])])}`)),
    get: async (scope, name, project) =>
      parseSnippet(await getJson(fetchImpl, `${base(scope, name)}${query(scope === 'project' && project !== null ? [['project', project]] : [])}`)),
    create: async (scope, body, project) =>
      parseSnippet(await postJson(fetchImpl, base(scope), { ...inBody(scope, project), ...body }, 'New snippet refused')),
    async save(scope, name, body, project) {
      const res = await fetchImpl(base(scope, name), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...inBody(scope, project), ...body }),
      });
      const answer: unknown = await res.json().catch(() => null);
      if (res.ok) return parseSnippet(answer);
      const text = parseErrorBody(answer) ?? `Saving the snippet refused: HTTP ${res.status}`;
      const now = res.status === 409 ? parseStaleSnippet(answer) : null;
      throw now !== null ? new StaleSnippet(text, now) : new Refused(res.status, text);
    },
    rename: async (scope, name, title, project) =>
      parseSnippet(await postJson(fetchImpl, `${base(scope, name)}/rename`, { ...inBody(scope, project), title }, 'Rename refused')),
    async remove(scope, name, project) {
      parseDeletedSnippet(await postJson(fetchImpl, `${base(scope, name)}/delete`, inBody(scope, project), 'Delete refused'));
    },
    commands: async (project, run) =>
      parseCommands(await getJson(fetchImpl, `/api/commands${query([['project', project], ...(run === null ? [] : [['run', run] as [string, string]])])}`)),
  };
}

/** A git endpoint's refusal as a `GitRefused`, with the server's words. */
async function gitRefused(res: Response, what: string): Promise<GitRefused> {
  const body: unknown = await res.json().catch(() => null);
  return new GitRefused(res.status, parseErrorBody(body) ?? `${what}: HTTP ${res.status}`, parseGitRefusal(body), parseBusyRun(body), parseBusyRunProject(body));
}

/** `{run}/files` or `{proj}/files` (api.md §49.1), and the query with `?project=` for another project of the run. */
function filesUrl(root: FilesRoot, end: string, pairs: [string, string][]): string {
  const base = root.run === null ? `${projectPath(root.project)}/files` : `${projectPath(root.project)}/runs/${encodeURIComponent(root.run)}/files`;
  const all = [...pairs, ...(root.other === null ? [] : [['project', root.other] as [string, string]])];
  return `${base}${end}${all.length > 0 ? `?${new URLSearchParams(all)}` : ''}`;
}

/** A Files GET: a 409 with `gone` throws a `FilesGoneError`, any other refusal a `Refused`, both in the server's words. */
async function filesGet(fetchImpl: Fetch, url: string): Promise<unknown> {
  const res = await fetchImpl(url);
  if (res.ok) return res.json();
  const body: unknown = await res.json().catch(() => null);
  const text = parseErrorBody(body) ?? `Error ${res.status}: ${res.statusText}`;
  const gone = res.status === 409 ? parseFilesGone(body) : null;
  throw gone !== null ? new FilesGoneError(text, gone) : new Refused(res.status, text);
}

export function liveFiles(fetchImpl: Fetch = defaultFetch): FilesApi {
  return {
    list: async (root, dir) => parseFileFolder(await filesGet(fetchImpl, filesUrl(root, '', dir === '' ? [] : [['dir', dir]]))),
    file: async (root, path) => parseFileContent(await filesGet(fetchImpl, filesUrl(root, '/file', [['path', path]]))),
    imageUrl: (root, path) => filesUrl(root, '/image', [['path', path]]),
    search: async (root, q, caseSensitive) =>
      parseFileSearch(await filesGet(fetchImpl, filesUrl(root, '/search', [['q', q], ...(caseSensitive ? [['case', '1'] as [string, string]] : [])]))),
    changes: async (root) => parseFileChanges(await filesGet(fetchImpl, filesUrl(root, '/changes', []))),
  };
}

export function liveGit(fetchImpl: Fetch = defaultFetch): GitApi {
  const base = (project: string) => `${projectPath(project)}/git`;
  const post = async (url: string, body: unknown, what: string): Promise<unknown> => {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw await gitRefused(res, what);
    return res.json();
  };
  const action = (name: 'fetch' | 'pull' | 'push', what: string) => async (project: string) =>
    parseGitStatus(await post(`${base(project)}/${name}`, {}, what), `${name} response`);
  return {
    async status(project) {
      const res = await fetchImpl(base(project));
      if (!res.ok) throw await gitRefused(res, 'Reading git status failed');
      return parseGitStatus(await res.json());
    },
    async diff(project, path, staged) {
      const res = await fetchImpl(`${base(project)}/diff?${new URLSearchParams([['path', path], ...(staged ? [['staged', '1']] : [])])}`);
      if (!res.ok) throw await gitRefused(res, `Reading the diff of ${path} failed`);
      return res.text();
    },
    stage: async (project, paths, staged) => parseGitStatus(await post(`${base(project)}/stage`, { paths, staged }, 'Staging refused'), 'stage response'),
    commit: async (project, message) => parseGitStatus(await post(`${base(project)}/commit`, { message }, 'Commit refused'), 'commit response'),
    fetch: action('fetch', 'Fetch refused'),
    pull: action('pull', 'Pull refused'),
    push: action('push', 'Push refused'),
    draft: async (project) => parseGitDraft(await post(`${base(project)}/draft`, {}, 'Draft refused')),
  };
}

export function liveSource(project: string, fetchImpl: Fetch = defaultFetch, openStream: (url: string) => Stream = openEventSource): Source {
  const runs = `${projectPath(project)}/runs`;
  const post = async (url: string, body: unknown, refused: string): Promise<void> => {
    await postJson(fetchImpl, url, body, refused);
  };
  return {
    kind: 'live',
    // The run list is polled; a hung read must not pause polling.
    listRuns: async () =>
      parseRunList(await getJson(fetchImpl, runs, { signal: AbortSignal.timeout(connectTimeout(import.meta.env.DEV)) })),
    listArchived: async () =>
      parseRunList(await getJson(fetchImpl, `${runs}?archived=1`, { signal: AbortSignal.timeout(connectTimeout(import.meta.env.DEV)) })),
    loadRun: async (id) => parseRunDetail(await getJson(fetchImpl, `${runs}/${encodeURIComponent(id)}`)),
    follow(id, afterSeq, onEvent, onProblem, ends = endedRun()) {
      // First connect names the start with ?after=; reconnects send Last-Event-ID by themselves (api.md §3).
      const stream = openStream(`${runs}/${encodeURIComponent(id)}/events?after=${afterSeq}`);
      stream.onopen = () => onProblem(null);
      stream.onerror = () =>
        onProblem(stream.readyState === CLOSED
          ? 'Live updates stopped: the server ended the stream.'
          : 'Lost the live connection to the server: reconnecting.');
      stream.onmessage = (m) => {
        if (typeof m.data !== 'string') return;
        let e: TakoEvent;
        try {
          e = parseEvent(JSON.parse(m.data), 'live event');
        } catch (err) {
          // Skipping it would leave a gap in the log and a wrong fold; stop and say so.
          stream.close();
          onProblem(`Live updates stopped: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
        onEvent(e);
        if (ends(e)) stream.close();
      };
      return () => stream.close();
    },
    start: (id, body) => post(`${runs}/${encodeURIComponent(id)}/start`, body, 'Start refused'),
    answer: (id, body) => post(`${runs}/${encodeURIComponent(id)}/answer`, body, 'Answer refused'),
    control: (id, command, body) =>
      post(`${runs}/${encodeURIComponent(id)}/${command}`, body ?? {}, `${command[0].toUpperCase()}${command.slice(1)} refused`),
    chat: (id, block, body) => post(`${runs}/${encodeURIComponent(id)}/blocks/${encodeURIComponent(block)}/chat`, body, 'Continue as chat refused'),
    interrupt: (id, block) => post(`${runs}/${encodeURIComponent(id)}/blocks/${encodeURIComponent(block)}/interrupt`, {}, 'Stop refused'),
    attachmentUrl: (id, name) => `${runs}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(name)}`,
    async runDiff(id, project) {
      const res = await fetchImpl(`${runs}/${encodeURIComponent(id)}/diff${inProject(project)}`);
      if (res.status === 404) return null;
      if (!res.ok) {
        const body: unknown = await res.json().catch(() => null);
        throw new Error(parseErrorBody(body) ?? `Could not read the result's diff: HTTP ${res.status}`);
      }
      return res.text();
    },
    mergeCheck: async (id, project) => parseMergeCheck(await getJson(fetchImpl, `${runs}/${encodeURIComponent(id)}/merge${inProject(project)}`)),
    merge: (id, project) => post(`${runs}/${encodeURIComponent(id)}/merge`, project === undefined ? {} : { project }, 'Merge refused'),
    discard: (id, force, project) =>
      post(`${runs}/${encodeURIComponent(id)}/discard`, { ...(project === undefined ? {} : { project }), ...(force ? { force: true } : {}) }, 'Discard refused'),
    rerun: (id, body) => post(`${runs}/${encodeURIComponent(id)}/rerun`, body, 'Run again refused'),
    archive: (id) => post(`${runs}/${encodeURIComponent(id)}/archive`, {}, 'Archive refused'),
    restore: (id) => post(`${runs}/${encodeURIComponent(id)}/restore`, {}, 'Restore refused'),
    pinTicket: (id, ticket) => post(`${runs}/${encodeURIComponent(id)}/ticket`, { ticket }, 'Pin refused'),
    async rename(id, name) {
      parseRenamed(await postJson(fetchImpl, `${runs}/${encodeURIComponent(id)}/rename`, { name }, 'Rename refused'));
    },
    async setStatus(id, status, note) {
      parseStatusSet(await postJson(fetchImpl, `${runs}/${encodeURIComponent(id)}/status`, { status, note }, 'Setting the status refused'));
    },
    async setPriority(id, priority) {
      parsePrioritySet(await postJson(fetchImpl, `${runs}/${encodeURIComponent(id)}/priority`, { priority }, 'Setting the priority refused'));
    },
    async todo(id, body) {
      parsePrioritySet(await postJson(fetchImpl, `${runs}/${encodeURIComponent(id)}/todos`, body, 'Changing the to-do refused'), 'to-do response');
    },
    async blockFile(id, block, exec, kind, turn, project) {
      // The block id is percent-encoded: fix/review is fix%2Freview (api.md E9). A diff's turn and tree (§19.6).
      const pairs = kind === 'diff' ? [...(turn === undefined ? [] : [['turn', String(turn)]]), ...(project === undefined ? [] : [['project', project]])] : [];
      const query = pairs.length > 0 ? `?${new URLSearchParams(pairs)}` : '';
      const res = await fetchImpl(`${runs}/${encodeURIComponent(id)}/blocks/${encodeURIComponent(block)}/${exec}/${kind}${query}`);
      if (res.status === 404) return null;
      if (!res.ok) {
        const body: unknown = await res.json().catch(() => null);
        throw new Error(parseErrorBody(body) ?? `Could not read the ${kind}: HTTP ${res.status}`);
      }
      return res.text();
    },
    liveText: (id, block, exec, after, onMessage) => live(`${liveUrl(id, block, exec)}?after=${after}`, after, onMessage),
    liveSubagents: (id, block, exec, after, onMessage) => live(`${liveUrl(id, block, exec)}?after=${after}&only=subagents`, after, onMessage),
    async readSubagents(id, block, exec) {
      const res = await fetchImpl(`${liveUrl(id, block, exec)}?after=0&only=subagents`);
      if (res.status === 204 || res.status === 404 || !res.ok) return [];
      return sseMessages(await res.text());
    },
    async readText(id, block, exec) {
      const res = await fetchImpl(`${liveUrl(id, block, exec)}?after=0`);
      if (res.status === 204 || res.status === 404 || !res.ok) return [];
      return sseMessages(await res.text());
    },
  };
  function liveUrl(id: string, block: string, exec: number): string {
    return `${runs}/${encodeURIComponent(id)}/blocks/${encodeURIComponent(block)}/${exec}/live`;
  }
  function live(url: string, after: number, onMessage: (m: LiveMessage) => void): () => void {
    // Begins after `after`; the browser's reconnects send Last-Event-ID by themselves (api.md §9.4).
    const stream = openStream(url);
    let last = after;
    stream.onmessage = (m) => {
      if (typeof m.data !== 'string') return;
      const line = Number(m.lastEventId);
      try {
        const message = parseLiveMessage(JSON.parse(m.data), Number.isInteger(line) && line > 0 ? line : last + 1);
        last = message.id;
        onMessage(message);
      } catch {
        // A view only (api.md §9.4): a line it cannot read is left out; the log still decides every state.
      }
    };
    // The stream ends when the execution stops running; a 204 then stops EventSource from retrying.
    stream.onerror = () => {
      if (stream.readyState === CLOSED) stream.close();
    };
    return () => stream.close();
  }
}

/** The messages of an E12 response read to its end (api.md §25.7): each SSE event's `data`, with its `id`. A line it
 *  cannot read is left out, as on the live stream. */
export function sseMessages(text: string): LiveMessage[] {
  const out: LiveMessage[] = [];
  let last = 0;
  for (const event of text.split(/\r?\n\r?\n/)) {
    let id: number | null = null;
    const data: string[] = [];
    for (const line of event.split(/\r?\n/)) {
      if (line.startsWith('id:')) id = Number(line.slice(3).trim());
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (data.length === 0) continue;
    try {
      const m = parseLiveMessage(JSON.parse(data.join('\n')), id !== null && Number.isInteger(id) && id > 0 ? id : last + 1);
      last = m.id;
      out.push(m);
    } catch {
      // left out
    }
  }
  return out;
}

/** ISO 8601 with the local offset, as the event log writes times. */
export function localIsoTime(d: Date): string {
  const pad = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${off >= 0 ? '+' : '-'}${pad(off / 60)}:${pad(off % 60)}`
  );
}
