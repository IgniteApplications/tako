import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  Account, AccountReading, AccountUsage, AllRuns, AllRunsProject, AllRunsSchedule, AnswerMore, ClaudeUsage, DailyBudget, Block, FolderQuery, BlockFileKind, BlockWaitingEvent, ChatBody, Choice, Framework, Graph, NewRunBody, Project, RunDetail, RunStatus,
  RunSummary, TakoEvent, Template, TemplateFile, TemplateRenamed, Templates, Resume, StatusListBody, StatusLists, Schedule,
  Priority, Todo, TodoBody,
} from './contract';
import { Refused, SERVER_DOWN, connect, endsOrReopens, type Server, type Source } from './data';
import { STOPPED, STOPPED_GRACE_MS, shownError } from './presence';
import { useStopped } from './useStopped';
import { BELL_KEY, bannerBody, bellHintShown, bellOn, browserNotifier, dropNewFlag, faviconHref, fileBannerWords, freshTargets, keepBell, needs as needKeys, openedForNew, scheduleBannerWords, showFavicon, tabTitle, targetId, type NeedTarget, type Notifier } from './notify';
import { BackContext } from './useBack';
import { appendEvents, fold, foldName, foldStatus, movesRun, statusHistory, waitingBlocks, type BlockView, type RunView } from './fold';
import { StatusPicker } from './StatusPicker';
import {
  NO_STATUS, continueBlock, earlierRounds, endLine, filterChoices, nextRound, noMatchWords, startsRound, filterInForce, listFor, matchesFilter, resumeHint, resumeLine, shownStatus,
  statusTitle, type ShownStatus,
} from './ownStatus';
import statusStyles from './Status.module.css';
import { PriorityPicker, PriorityWord } from './PriorityPicker';
import { TodosPanel } from './TodosPanel';
import {
  PRIORITY_FILTERS, PRIORITY_FILTER_WORDS, byPriority, copiedWords, foldPriority, foldTodos, matchesPriority, priorityPart, todoCounts, todosChip,
  marksOf, todosRowWords, type PipelineMarks, type PriorityFilter, type PriorityPart,
} from './priority';
import priorityStyles from './Priority.module.css';
import { CONDUCTOR, CONDUCTS_WORDS, hasStageAgents, inPipeline, inferStates, isConducted, withConductor } from './conduct';
import { flowOf, placeFlow } from './flow';
import { FlowBand, FlowDrawing, FlowScroller } from './FlowDrawing';
import { keepClosedBands, keepOpenFlows, readClosedBands, readOpenFlows } from './remember';
import { archivable, foldArchived } from './archive';
import { HistoryList } from './HistoryList';
import { RunName, runLabel, runName } from './RunName';
import { NameEdit } from './NameEdit';
import { stillNamedItems, type StillNamed } from './rename';
import { findBlock, liveReopens, gateInputs, latestFinishedExec, lineFile, loopsAround, rejectRetries, rewoundSince, shownExec } from './graph';
import { changedBy, resultSendBlocked, stageIds, withHandles } from './comments';
import { stageMode } from './chat';
import { ON_HOLD, RUN_ICON, ageWords, onHold, blockProject, formatCost, parameterValues, problemText, runWords } from './labels';
import { blockNamer, foldedWaits, runStatus, scheduleNeedsYou, settledWords, toMerge, type ResultFacts, type RunStatusView } from './status';
import { Canvas } from './Canvas';
import { DetailPanel } from './DetailPanel';
import { RunControls } from './RunControls';
import { BudgetPauseCard, DailyPauseCard } from './BudgetPauseCard';
import { isBudgetPause, isDailyPause, pauseOf } from './budget';
import { StartPanel } from './StartPanel';
import { NewRunPanel, type PipePick } from './NewRunPanel';
import { ImportSessions } from './ImportSessions';
import { Builder } from './Builder';
import { NewPipeline } from './NewPipeline';
import { ResultPanel, type ResultComments } from './ResultPanel';
import { RulesPanel } from './RulesPanel';
import { NewRunRules } from './NewRunRules';
import { foldWorktrees, merging, quiet, type Worktree } from './worktree';
import { offersRunAgain } from './rerun';
import { Leftovers } from './AddProject';
import { AddProjects, useFocusBack, type AddedBy } from './AddProjects';
import { ProjectReadiness } from './ProjectReadiness';
import { PipelineList } from './PipelineList';
import { CREATE_AGENTS_TASK, readinessView, setupChatOf } from './readiness';
import type { OpenLiveText } from './ChatView';
import { RunTicket, SmallTicket } from './LinearTicket';
import { foldTicket } from './linear';
import { RunModel } from './RunModel';
import { AccountsContext, ChatAccountContext, type ChatAccountChoice } from './AccountPicker';
import { AccountChip } from './AccountChip';
import { AccountsPanel } from './AccountsPanel';
import {
  DEFAULT_ACCOUNT, accountLabel, chatAccount, frozenAccount, launchAccount, manyAccounts, presetAccount, runAccount, startedChip, type Preset,
} from './accounts';
import { runModelWords } from './models';
import { StageStrip, leafBlocks } from './StageStrip';
import { useSubagentLines } from './useSubagentLines';
import { rememberProject, rememberedProject } from './remember';
import { runHref, showTabInUrl, tabFromUrl, tabHref } from './url';
import { importedOf, importedWords, promptOf, readyAgain } from './imported';
import { templateLabel } from './newRun';
import { frameworkOf } from './framework';
import { errorField, optionalBlocks, startBody, startDraft, type StartDraft } from './start';
import {
  EMPTY_WORKSPACE, activateTab, activeTab, closeTab, closeTabs, keepTab, loadWorkspace, moveTab, openTab, pruneProjects, pruneRows, renameInOrder,
  renameTab, saveWorkspace, sameTab, setGroupOrder, setPriorityFilter, setRowOrder, setSortByPriority, tabKey, workspaceKey, type Tab, type TabAddress,
  type View, type Workspace,
} from './workspace';
import { groupOpen, groupOrder, hasLive, ownOrder, ownShown, placeIn, sessionOrder, startedNeeding } from './sideList';
import { Reorderable, useReorder, type DragHandle, type DragItem, type Reorder } from './useReorder';
import { Badge, OtherBadges } from './Badge';
import { chatRepos, handleProject, rowProjects, startedProjects } from './alsoProjects';
import { Rail, viewWord } from './Rail';
import { SideGroup } from './SideGroup';
import { GIT_REFRESH_MS, GitPanel } from './GitPanel';
import { FILES_REFRESH_MS, FilesPanel, type FilesView } from './FilesPanel';
import type { DiffTarget } from './files';
import { AUTO_FETCH_MS, useAutoFetch } from './useAutoFetch';
import { EMPTY_COMMIT_BOX, type CommitBox } from './git';
import { TabStrip, type TabSign } from './TabStrip';
import { UsageLine } from './UsageLine';
import { USAGE_MAX_AGE, USAGE_POLL_MS, newerUsage } from './usage';
import { SnippetsContext, type BoxPlace, type SnippetBox, type SnippetHub } from './useSnippetPicker';
import { SnippetsView } from './SnippetsView';
import { SpendView } from './SpendView';
import { StatusText } from './StatusText';
import { ScheduleList } from './ScheduleList';
import { SchedulePanel, type ScheduleFormDraft } from './SchedulePanel';
import { CLOCK, pipelineScheduled, scheduleFileStatus, scheduleNeedsStatus, scheduleNeedsWhy, scheduleOf, scheduledWords } from './schedule';
import scheduleStyles from './Schedule.module.css';
import styles from './App.module.css';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** How often E33 is read again while the page is visible (api.md §18.2). */
const RUN_LIST_EVERY_MS = 5000;

/** How long "… moved to History · Undo" stays at the top of the run list. */
const MOVED_NOTE_MS = 6000;

/** The card of a block on the canvas, to give the focus back to. */
function cardOf(id: string): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>('.react-flow__node')].find((n) => n.dataset.id === id) ?? null;
}

/** One run of a project, as a key: run ids are unique within their project only. */
const runKey = (project: string, run: string) => `${project}\u0000${run}`;

/** A row of the left list: E33's row, or the active run's own fold. `own`: your own status as shown (api.md §42.6). */
interface Row { summary: RunSummary; state: RunStatus; status: RunStatusView; cost: number | null; archive: boolean; own: ShownStatus | null }
/** Whose To-dos panel is open (api.md §48.8). */
type TodosFor = { kind: 'run'; project: string; run: string } | { kind: 'pipeline'; project: string; name: string };

/** `all`: every run of the group while a filter shows only `rows` (api.md §42.8). */
interface Group { project: AllRunsProject; rows: Row[]; needs: number; all?: string[] }

/** A project's runs in your own order (api.md §33.2): those that need you on top, the rest below; with no own order,
 *  E33's. A drag or Alt+Shift+↑/↓ gives `onOrder` the whole own order. `sorted` (api.md §48.8): needs you still first, then
 *  High, Medium, Low, none, each in that order; a drop lands only within its own part and level, and the own order
 *  comes back untouched once it is off. */
function RunRows({ rows, all = rows.map((r) => r.summary.id), order, onOrder, sorted = false, children }: {
  rows: readonly Row[]; order: readonly string[] | undefined; onOrder: (list: string[]) => void;
  /** Every run of the group when a filter shows only some (api.md §42.8): a move keeps the hidden ones in the order. */
  all?: readonly string[];
  sorted?: boolean;
  children: (shown: Row[], drag: Reorder) => ReactNode;
}) {
  const idOf = (r: Row) => r.summary.id;
  const needs = (r: Row) => r.status.needsYou;
  const level = (r: Row): PriorityPart | boolean => (sorted ? priorityPart(needs(r), r.summary.priority) : needs(r));
  // No own order: E33's, never sorted again (it already puts what needs you first).
  const own = order === undefined ? [...rows] : ownShown(rows, idOf, needs, order);
  const shown = sorted ? byPriority(own, (r) => priorityPart(needs(r), r.summary.priority)) : own;
  const ids = shown.map(idOf);
  const parts = shown.map(level);
  const part = (id: string) => parts[ids.indexOf(id)];
  const drag = useReorder({
    ids, parts, axis: 'y', limitWords: sorted ? 'Sorted by priority: a run moves within its level' : 'Runs that need you stay on top',
    onMove: (id, to) => onOrder(placeIn(ownOrder([...all], order), ids, id, to, (o) => part(o) === part(id))),
  });
  return (
    <>
      {children(shown, drag)}
      <span aria-live="polite" className={styles.said}>{drag.said}</span>
    </>
  );
}

/** The W of Alt+W on any layout: the key's own letter (Alt+W on AZERTY is `w` on the KeyZ position). Where Alt types
 *  another character instead (a Mac's Option+W is `∑`), the physical W key. */
function isW(ev: KeyboardEvent): boolean {
  if (ev.key === 'w' || ev.key === 'W') return true;
  return !/^[a-z]$/i.test(ev.key) && ev.code === 'KeyW';
}

/** Alt+W (Option+W) closes the active tab, but not where it types a character: a text field, a textarea, CodeMirror. */
function typesHere(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], .cm-editor') !== null;
}

export function App({
  connectTo = connect, pollMs = RUN_LIST_EVERY_MS, noteMs = MOVED_NOTE_MS, gitPollMs = GIT_REFRESH_MS, gitFetchMs = AUTO_FETCH_MS, filesPollMs = FILES_REFRESH_MS,
  usagePollMs = USAGE_POLL_MS, stoppedGraceMs = STOPPED_GRACE_MS, notifications,
}: {
  connectTo?: () => Promise<Server>; pollMs?: number; noteMs?: number;
  /** The browser's Notification API (api.md §47.3); null: none, no bell. Absent: the browser's own. */
  notifications?: Notifier | null;
  /** How long a first sign of a gone server is held before "Tako is stopped" shows (api.md §37.5). */
  stoppedGraceMs?: number;
  /** E35's poll while the page is visible (api.md §31.3). */
  usagePollMs?: number;
  /** The Changes tab's E46 refresh and its background fetch (api.md §29.10). */
  gitPollMs?: number; gitFetchMs?: number;
  /** The Files tab's refresh (api.md §49.7). */
  filesPollMs?: number;
}) {
  const [server, setServer] = useState<Server | null>(null);
  /** The Notification API (api.md §47.3): the browser's unless a test gives one; null, no bell. */
  const notifier = useMemo(() => (notifications === undefined ? browserNotifier() : notifications), [notifications]);
  /** The bell, per browser, off by default. */
  const [bell, setBell] = useState(bellOn);
  const switchBell = useCallback((on: boolean) => {
    keepBell(on);
    setBell(on);
  }, []);
  // Per browser: a bell switched in another tab switches here too, so the tab that holds the lock follows it.
  useEffect(() => {
    const heard = (e: StorageEvent) => {
      if (e.key === BELL_KEY || e.key === null) setBell(bellOn());
    };
    window.addEventListener('storage', heard);
    return () => window.removeEventListener('storage', heard);
  }, []);
  /** Opened by `tako fire` for what needs you (`new=1`, ADR-046): read once, before the URL drops it. */
  const [openedNew] = useState(openedForNew);
  /** The keys of the previous E33 answer (api.md §47.1); null before the first, which only sets the baseline. Opened
   *  with `new=1`: none, so the first answer is all new and gives the banner for what opened the page. */
  const lastKeys = useRef<ReadonlySet<string> | null>(openedNew ? new Set() : null);
  /** Opened with `new=1` and no answer read yet while holding the presence lock: the baseline waits for the lock. */
  const newAwaitsLock = useRef(openedNew);
  // A reload is an ordinary load: `new` leaves the URL once read.
  useEffect(() => {
    if (openedNew) dropNewFlag();
  }, [openedNew]);
  const [projects, setProjects] = useState<Project[]>([]);
  /** "+ Add project" in the side head opened its panel. */
  const [addOpen, setAddOpen] = useState(false);
  const addOpener = useFocusBack<HTMLButtonElement>(addOpen);
  /** E13 and E23 numbered as sent, and each project's last E23: an E13 read before it does not undo its framework. */
  const projectRequests = useRef({ sent: 0, e23: new Map<string, number>() });
  /** The open tabs, the rail's view and the opened groups (api.md §18.7); kept in the browser once connected. */
  const [ws, setWs] = useState<Workspace>(EMPTY_WORKSPACE);
  const storageKey = useRef<string | null>(null);
  /** No tab saved and none in the URL: the first run that needs you opens once E33 answers (api.md §18.6). */
  const firstPick = useRef(false);
  const tab = activeTab(ws);
  /** The active tab's project; null with no tab. */
  const project = tab?.project ?? null;
  const runId = tab?.kind === 'run' ? tab.run : null;
  const building = tab?.kind === 'pipeline' ? tab : null;
  const runTab = tab?.kind === 'run' ? tab : null;
  const gitTab = tab?.kind === 'git' ? tab : null;
  const filesTab = tab?.kind === 'files' ? tab : null;
  const source = useMemo(() => (server && runTab ? server.runs(runTab.project) : null), [server, runTab?.project]);
  /** E33's last answer; null before the first. */
  const [allRuns, setAllRuns] = useState<AllRunsProject[] | null>(null);
  /** E33's `schedules` and `schedules_error` (api.md §46.2): the facts the "needs you" lines and count read. */
  const [scheduleFacts, setScheduleFacts] = useState<{ list: AllRunsSchedule[]; error: string | null }>({ list: [], error: null });
  /** E33's `usage` (api.md §20), or E35's answer when that is newer. */
  const [usage, setUsage] = useState<ClaudeUsage | null>(null);
  const showUsage = useCallback((u: ClaudeUsage | null) => setUsage((prev) => newerUsage(prev, u)), []);
  /** E33's `daily_budget` (api.md §32.4), or E55's answer. */
  const [dailyBudget, setDailyBudget] = useState<DailyBudget | null>(null);
  /** E80 (api.md §45.7): read on connect and after each change in Accounts…; null from a server before it. */
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  /** E33 `accounts` (api.md §45.5), each reading replaced by a newer E35 answer for that account. */
  const [accountUsage, setAccountUsage] = useState<AccountUsage[] | null>(null);
  const showAccountReading = useCallback((r: AccountReading) => setAccountUsage((list) =>
    list === null ? list : list.map((a) => (a.id === r.account ? { ...a, usage: newerUsage(a.usage, r.usage) } : a))), []);
  /** Accounts… (api.md §45.11): from the usage line's ⋯ and New run's project settings. */
  const [accountsOpen, setAccountsOpen] = useState(false);
  /** The To-dos panel (api.md §48.8): the open run's, from its header, or a pipeline's, from its row. */
  const [todosFor, setTodosFor] = useState<TodosFor | null>(null);
  /** A run's panel shows on its own tab only. */
  const todosShown = todosFor !== null && (todosFor.kind === 'pipeline' || (todosFor.project === project && todosFor.run === runId));
  /** Accounts… or To-dos beside the run: either takes the side panel's place (api.md §45.11, §48.8). */
  const aside = accountsOpen || todosShown;
  /** The pipelines' priority and to-dos per project (api.md §48.6): the last E15 read, then each E88 and E89 answer. */
  const [pipelineMarks, setPipelineMarks] = useState<Record<string, PipelineMarks>>({});
  /** Counts "Add account…" from the run header's chip while Accounts… shows: its Add field opens, focused. */
  const [accountsAddAsk, setAccountsAddAsk] = useState(0);
  /** E15's saved account of a ready run's pipeline, for Start's preset (api.md §45.2); by project and pipeline. */
  const [startAccount, setStartAccount] = useState<{ key: string; account: string | null } | null>(null);
  /** The new-run panel: its project and the template it opens with (Run in the builder or a pipeline row). `opened`: a new
   *  panel each time it opens; `pick`: Run in the builder while it is open on that project, which only chooses the pipe.
   *  `hidden`: put away for the builder (Edit / Copy and edit), the draft kept until New run or Run shows it again. */
  const [newRun, setNewRun] = useState<{ project: string; preferred: string | null; opened: number; pick: PipePick | null; hidden: boolean } | null>(null);
  const opens = useRef(0);
  const newRunOpen = newRun !== null && !newRun.hidden;
  const [templates, setTemplates] = useState<{ project: string; framework: string; list: Templates | null; error: string | null } | null>(null);
  /** E24, read each time the new-run panel opens. */
  const [frameworks, setFrameworks] = useState<{ list: Framework[] | null; error: string | null }>({ list: null, error: null });
  /** A refused Archive (E31), under its run's row: the server's words. */
  const [archiveError, setArchiveError] = useState<{ key: string; message: string } | null>(null);
  /** Bumped after an Archive or Restore: History reads its lists again. */
  const [historyAgain, setHistoryAgain] = useState(0);
  /** The run whose Archive is on its way: its button stays disabled until E31 answers. */
  const [archiving, setArchiving] = useState<string | null>(null);
  /** E72 as last read (api.md §42.5): on load, after each E73, and when a picker opens; null before. */
  const [statusLists, setStatusLists] = useState<StatusLists | null>(null);
  /** The stage Continue chatting opened (api.md §42.8): its message box opens at once. */
  const [composeFor, setComposeFor] = useState<string | null>(null);
  /** The open status picker (api.md §42.8): on a row (`runKey`) or in the header. */
  const [picker, setPicker] = useState<{ key: string; where: 'row' | 'head' } | null>(null);
  /** Runs the user archived here: leaving the list, they get no "moved to History" note. */
  const handArchived = useRef(new Set<string>());
  /** A run that went to History by itself just now, for the note at the top of the list; `error`: Undo refused. */
  const [moved, setMoved] = useState<{ project: string; id: string; error: string | null } | null>(null);
  /** The header's Restore for a run archived by hand: on its way, or refused with the server's words. */
  const [headRestore, setHeadRestore] = useState<{ sending: boolean; error: string | null }>({ sending: false, error: null });
  /** Graphs of runs other than the open one, to name their waiting blocks in the list; by `runKey`. */
  const [graphs, setGraphs] = useState<ReadonlyMap<string, Graph>>(new Map());
  /** The graphs as last drawn, for a banner's block names (read when E33 answers). */
  const graphsRef = useRef(graphs);
  graphsRef.current = graphs;
  const [loaded, setLoaded] = useState<RunDetail | null>(null);
  /** The project `loaded` was read from: right after a switch, the tab names the new run while `loaded` is the old one. */
  const [loadedProject, setLoadedProject] = useState<string | null>(null);
  const [events, setEvents] = useState<TakoEvent[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  // Continue chatting opens its stage's message box once; another panel forgets it.
  useEffect(() => setComposeFor((c) => (c === selected ? c : null)), [selected]);
  /** Bumped when a card is opened with Enter or Space, or a wait opens the panel while nothing has the focus:
   *  the panel then takes the focus. */
  const [focusPanel, setFocusPanel] = useState(0);
  /** The waits the panel opened on by itself, as run id and seq: closed once, it stays closed. */
  const autoOpened = useRef(new Set<string>());
  /** The block a wait opened the panel on while nothing had the focus: its panel takes the focus. */
  const focusWhenOpen = useRef<string | null>(null);
  /** Runs whose graph was asked for, to name their waiting blocks in the list. */
  const asked = useRef(new Set<string>());
  const [actionError, setActionError] = useState<{ block: string; message: string } | null>(null);
  /** Opens the open run's event stream again, after the last event held (E16 on a finished run). */
  const followAgain = useRef<(() => void) | null>(null);
  const lastSeq = useRef(0);
  /** The focused stage's layout, as the user set it (Expand, Back to pipeline); null: the default for the block. */
  const [expanded, setExpanded] = useState<boolean | null>(null);
  /** Each run tab's view (the chosen block, Expand, the diff a Files "changed by" line opened), for this session only,
   *  never in storage (api.md §18.6). */
  const views = useRef(new Map<string, { selected: string | null; expanded: boolean | null; diff?: DiffTarget | null }>());
  /** The diff a Files "changed by" line opened (api.md §49.8): the selected block's panel opens it, scrolled to the file. */
  const [diffShown, setDiffShown] = useState<DiffTarget | null>(null);
  /** Each Files tab's view (Changed only, open folders, the open file, the search), as run tabs' views. */
  const filesViews = useRef(new Map<string, FilesView>());
  /** A chat's message typed and not sent, by `tabKey` and block: in memory while the tab is open, never in storage. */
  const unsent = useRef(new Map<string, Map<string, string>>());
  const [error, setError] = useState<string | null>(null);
  /** The seq of the wait whose answer is in flight or written; its buttons stay disabled until its event moves it. */
  const [sentFor, setSentFor] = useState<number | null>(null);
  const sentRef = useRef<number | null>(null);
  /** A ready run: its start panel, the values and switches in it, E4 in flight, and E4's refusal. */
  const [startOpen, setStartOpen] = useState(false);
  const [draft, setDraft] = useState<StartDraft | null>(null);
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  const [startError, setStartError] = useState<{ field: string | null; message: string; anyway?: boolean } | null>(null);
  /** Bumped when the start panel opens by itself while nothing has the focus: Start takes it. */
  const [focusStart, setFocusStart] = useState(0);
  /** The result panel of a run with a worktree (api.md §11.4), and its focus when it opened by itself. */
  const [resultOpen, setResultOpen] = useState(false);
  const [focusResult, setFocusResult] = useState(0);
  /** The Rules panel (api.md §40.7): a run's (from its header) or a new run's in a project (New run's "All rules…",
   *  `back`: New run shows again when it closes). Bumped after E67: New run's switch lines read again. */
  const [rulesFor, setRulesFor] = useState<{ project: string; run: string | null; back: boolean } | null>(null);
  /** Rules opened by hand for this tab (or for new runs): a wait, Start or the result that the run's fold brings a moment
   *  later does not cover it. Another run's Rules does not hold this one's panels back. A ref, set in the click itself: an
   *  auto-open effect of the render before the click can still run after it, and must see it (a click as the run loads). */
  const rulesOpen = rulesFor !== null && (rulesFor.run === null || (rulesFor.run === runId && rulesFor.project === project));
  const rulesHeld = useRef(false);
  useEffect(() => {
    rulesHeld.current = rulesOpen;
  }, [rulesOpen]);
  const [rulesAgain, setRulesAgain] = useState(0);
  /** E26's answer for a pipeline just made, until its builder tab first shows it; by `tabKey`. */
  const initials = useRef(new Map<string, TemplateFile>());
  /** A box in the builder shows its 409 prompt: the builder is not left for another tab until it is answered, or what
   *  was typed is dropped (api.md §16.4). */
  const builderHeld = useRef(false);
  /** Bumped after E26 and when a builder tab closes: the Pipelines view reads its lists again. */
  const [pipelinesAgain, setPipelinesAgain] = useState(0);
  /** E75 as last read (api.md §44.6): when the Pipelines view shows, and after each change. */
  const [schedules, setSchedules] = useState<{ list: Schedule[]; error: string | null }>({ list: [], error: null });
  /** Schedule… or Edit (api.md §44.11): the form for one pipeline; `opened`: a new form each time. */
  const [scheduling, setScheduling] = useState<{ project: string; pipeline: string; editing: Schedule | null; opened: number } | null>(null);
  /** The schedule saved last, or whose line atop Runs was clicked (api.md §46.3): its row in Schedules is scrolled to and
   *  takes the focus (`n` counts the asks). */
  const [scheduleFocus, setScheduleFocus] = useState<{ id: string; n: number } | null>(null);
  /** Install again on a line atop Runs (api.md §46.3): the schedule being sent, and launchctl's or the server's words. */
  const [lineInstall, setLineInstall] = useState<{ id: string; sending: boolean; error: string | null } | null>(null);
  /** What was typed in a schedule form that closed unsaved, by project, pipeline and schedule (none for a new one). */
  const scheduleDrafts = useRef(new Map<string, ScheduleFormDraft>());
  /** While it is open, a run's panels do not open by themselves (as for New run). */
  const scheduleOpen = scheduling !== null;
  /** The pipeline made last (E26): marked in the Pipelines view. */
  const [made, setMade] = useState<{ project: string; name: string } | null>(null);
  /** Pipelines and History groups closed in this session (open by default: the lists are short). */
  const [shelf, setShelf] = useState<ReadonlySet<string>>(new Set());
  /** Sessions groups opened in this session (closed by default: opening one reads its E36, api.md §27.5). */
  const [sessionsOpen, setSessionsOpen] = useState<ReadonlySet<string>>(new Set());
  /** Bumped by the Sessions view's Refresh: each open group reads its E36 again. */
  const [sessionsAgain, setSessionsAgain] = useState(0);
  /** The Snippets view (api.md §39.4): New snippet asked in its head; a snippet saved from a chat, so it reads E59 again. */
  const [newSnippetAsked, setNewSnippetAsked] = useState(0);
  const [snippetsAgain, setSnippetsAgain] = useState(0);
  /** The Spend view (api.md §43.7): opened anew from the usage line's week row, so it shows This week again. */
  /** Spend opened from the usage box: bumped each time, on the account whose Spend link it was (absent: the default). */
  const [spendOpened, setSpendOpened] = useState<{ n: number; account: string }>({ n: 0, account: DEFAULT_ACCOUNT });
  /** The last message box used: a click on a snippet inserts there. */
  const lastSnippetBox = useRef<SnippetBox | null>(null);
  /** The chat's and New run's Task box while they are drawn: a click before any box was used goes to the one in view. */
  const snippetBoxes = useRef(new Map<SnippetBox, BoxPlace>());
  /** What a pipeline rename (E43) left naming the old name, said in the renamed builder tab; by `tabKey`. */
  const [pipeNote, setPipeNote] = useState<{ key: string; old: string; items: StillNamed[] } | null>(null);

  // ---- Tabs (api.md §18.6) ----

  /** Opens a tab: the preview, or kept; New run closes, as a click on a row always did. Not while the builder holds a 409
   *  prompt. */
  const openAt = useCallback((t: TabAddress, kept = false) => {
    if (builderHeld.current) return;
    setNewRun(null);
    setWs((w) => openTab(w, t, kept));
  }, []);
  const openRun = useCallback((p: string, run: string, kept = false) => openAt({ kind: 'run', project: p, run }, kept), [openAt]);
  /** Changes on a group head: the project's git, one kept tab per project (api.md §29.10). */
  const openChanges = useCallback((p: string) => openAt({ kind: 'git', project: p }, true), [openAt]);
  /** Files (api.md §49.8): a run's tab, or the project's (`run` null), one click from the run header or a pipeline row. */
  const openFiles = useCallback((p: string, run: string | null) => openAt({ kind: 'files', project: p, run }, true), [openAt]);
  /** A POST from a tab keeps it (api.md §18.6). */
  const keep = useCallback((t: TabAddress) => setWs((w) => {
    const i = w.tabs.findIndex((x) => sameTab(x, t));
    return i === -1 ? w : keepTab(w, i);
  }), []);
  const closeWhere = useCallback((gone: (t: Tab) => boolean) => setWs((w) => closeTabs(w, gone)), []);
  const closeAt = useCallback((i: number) => {
    if (builderHeld.current) return;
    setWs((w) => {
      const t = w.tabs[i];
      if (t?.kind === 'pipeline') setPipelinesAgain((n) => n + 1);
      return closeTab(w, i);
    });
  }, []);
  const activate = useCallback((i: number) => {
    if (builderHeld.current) return;
    setWs((w) => activateTab(w, i));
  }, []);
  const setView = useCallback((view: View) => setWs((w) => ({ ...w, view })), []);
  /** Each project's commit box (api.md §29.10), for this page session: a tab switch or a closed Changes tab keeps it. */
  const [commitBoxes, setCommitBoxes] = useState<Record<string, CommitBox>>({});
  const changeBox = useCallback((p: string, change: (b: CommitBox) => CommitBox) =>
    setCommitBoxes((m) => ({ ...m, [p]: change(m[p] ?? EMPTY_COMMIT_BOX) })), []);
  const autoFetch = useAutoFetch(server?.git ?? null, ws.tabs.flatMap((t) => (t.kind === 'git' ? [t.project] : [])), gitFetchMs);

  // The tabs are kept in the browser and the URL names the active one, replaced, never pushed (api.md §18.7).
  useEffect(() => {
    if (storageKey.current === null) return;
    saveWorkspace(storageKey.current, ws);
    showTabInUrl(activeTab(ws));
  }, [ws]);

  // A closed tab's unsent messages go with it.
  useEffect(() => {
    const open = new Set(ws.tabs.map(tabKey));
    for (const key of [...unsent.current.keys()]) if (!open.has(key)) unsent.current.delete(key);
  }, [ws.tabs]);

  // Alt+W closes the active tab, outside text fields and CodeMirror (api.md §18.12 #2).
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (!ev.altKey || ev.metaKey || ev.ctrlKey || !isW(ev) || typesHere(ev.target)) return;
      ev.preventDefault();
      if (ws.active !== null) closeAt(ws.active);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [ws.active, closeAt]);

  // ---- E33 (api.md §18.2) ----

  /** Names the waiting blocks of every run with an open wait; without its graph a row shows the block id. */
  const nameWaiting = useCallback((srv: Server, list: readonly AllRunsProject[]) => {
    for (const p of list) {
      for (const r of p.runs) {
        const key = runKey(p.id, r.id);
        if (r.waits.length === 0 || asked.current.has(key)) continue;
        asked.current.add(key);
        srv.runs(p.id).loadRun(r.id)
          .then((d) => {
            const g = d.graph;
            if (g) setGraphs((m) => new Map(m).set(key, g));
          })
          .catch(() => asked.current.delete(key));
      }
    }
  }, []);

  /** E33 reads in the order they were asked: a read answered late never replaces a newer one's list. */
  const reads = useRef({ asked: 0, shown: 0 });
  /** What an E33 answer tells the page's notifier (api.md §47.3); set below, where the clicks it needs are. */
  const notice = useRef<(all: AllRuns) => void>(() => {});
  const readAll = useCallback((srv: Server, live: () => boolean): Promise<void> => {
    const n = ++reads.current.asked;
    return srv.allRuns().then((all) => {
      if (!live() || n < reads.current.shown) return;
      reads.current.shown = n;
      notice.current(all);
      setAllRuns(all.projects);
      setScheduleFacts({ list: all.schedules, error: all.schedulesError });
      showUsage(all.usage);
      setDailyBudget(all.dailyBudget);
      // api.md §45.5: a newer E35 answer for an account is kept over an older E33 reading.
      setAccountUsage((was) => all.accounts?.map((a) => {
        const before = was?.find((b) => b.id === a.id);
        return before ? { ...a, usage: newerUsage(before.usage, a.usage) } : a;
      }) ?? null);
      nameWaiting(srv, all.projects);
    }, () => {});
  }, [nameWaiting, showUsage]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** E33 again now: after a run moves, an Archive, a Restore or a new run. */
  const refreshRuns = useCallback(() => (server ? readAll(server, () => mounted.current) : Promise.resolve()), [server, readAll]);
  /** E72 (api.md §42.5): read on load and when a picker opens; no poll. */
  const readStatuses = useCallback(async () => {
    if (!server) throw new Error(SERVER_DOWN);
    const lists = await server.statuses.read();
    if (mounted.current) setStatusLists(lists);
    return lists;
  }, [server]);
  useEffect(() => {
    // Not read: rows show the frozen labels, and the filter offers none until a picker reads the lists.
    if (server) readStatuses().catch(() => {});
  }, [server, readStatuses]);
  /** E75 (api.md §44.6): every project's schedules. Only the latest read lands: an older answer that comes last is dropped. */
  const schedulesRead = useRef(0);
  const readSchedules = useCallback(() => {
    if (!server) return;
    const n = ++schedulesRead.current;
    const latest = () => mounted.current && n === schedulesRead.current;
    server.schedules.list().then(
      (list) => latest() && setSchedules({ list, error: null }),
      // The server refused (a 409 on a schedules file that does not read): its words, and no rows from the old read.
      // Not reached (Tako stopped): the rows stay.
      (err: unknown) => latest() && setSchedules((s) => ({ list: err instanceof Refused ? [] : s.list, error: message(err) })),
    );
  }, [server]);
  // Read each time the Pipelines view shows: its group and the rows' "scheduled · …" (api.md §44.11).
  useEffect(() => {
    if (ws.view === 'pipelines') readSchedules();
  }, [ws.view, readSchedules]);
  /** E73, then the lists as the answer says. */
  const saveStatuses = useCallback(async (body: StatusListBody) => {
    if (!server) throw new Error(SERVER_DOWN);
    const lists = await server.statuses.save(body);
    if (mounted.current) setStatusLists(lists);
    return lists;
  }, [server]);
  const closePicker = useCallback(() => setPicker(null), []);
  /** The list in force for a project, once E72 is read. */
  const listOf = useCallback((p: string) => (statusLists === null ? null : listFor(statusLists, p)), [statusLists]);
  /** "Tako is stopped" (api.md §37.5): E58 held, every request heard; a doubt is checked with an E33 read. */
  const probe = useCallback(() => void refreshRuns(), [refreshRuns]);
  /** This page holds the `tako-presence` lock: only it notifies (api.md §47.3). */
  const holding = useRef(false);
  const stopped = useStopped(server, probe, stoppedGraceMs, (h) => {
    holding.current = h;
  });
  /** Reads the open run again after Tako was stopped and its stream reopened (api.md §37.5); null with no run open. */
  const readRunAgain = useRef<(() => void) | null>(null);
  /** What an open panel could not read while Tako was stopped, read again once it is back (New run's E24 and E15). */
  const readPanelsAgain = useRef<() => void>(() => {});
  /** Bumped when the open run could not be read and Tako is back: it is read anew. */
  const [readAgain, setReadAgain] = useState(0);
  /** Times Tako came back after it was stopped: the live text (E12) streams the browser gave up on open again. */
  const [back, setBack] = useState(0);
  const wasStopped = useRef(false);
  useEffect(() => {
    if (stopped) {
      wasStopped.current = true;
      return;
    }
    if (!wasStopped.current) return;
    wasStopped.current = false;
    void refreshRuns();
    readRunAgain.current?.();
    setBack((n) => n + 1);
    // An error that only said Tako was stopped is no longer true (api.md §37.5).
    const stale = <T extends { message: string }>(e: T | null) => (e?.message === STOPPED ? null : e);
    setError((e) => (e === STOPPED ? null : e));
    setActionError(stale);
    setArchiveError(stale);
    setStartError(stale);
    readPanelsAgain.current();
  }, [stopped, refreshRuns]);

  // The server, its projects, and the tabs kept last time; the URL's tab is activated, or added as the preview.
  useEffect(() => {
    let live = true;
    connectTo()
      .then(async (srv) => {
        const list = await srv.listProjects();
        if (!live) return;
        const key = workspaceKey(srv.kind === 'fixtures');
        const known = new Set(list.map((p) => p.id));
        // A project E13 no longer lists closes its tabs (api.md §18.6).
        let w = closeTabs(loadWorkspace(key), (t) => !known.has(t.project));
        const remembered = rememberedProject();
        const named = tabFromUrl(list.find((p) => p.id === remembered)?.id ?? list[0]?.id ?? null);
        if (named !== null && known.has(named.project)) w = openTab(w, named, false);
        firstPick.current = w.tabs.length === 0;
        storageKey.current = key;
        setServer(srv);
        setProjects(list);
        setWs(w);
        // E80 (api.md §45.7): a server before it has none, and nothing about accounts shows.
        Promise.resolve().then(() => srv.accounts.list()).then((l) => live && setAccounts(l), () => {});
      })
      .catch((err: unknown) => live && setError(message(err)));
    return () => {
      live = false;
    };
  }, [connectTo]);

  // E33 every `pollMs`, hidden too (api.md §47.3: the title and the banner work in the background), and at once when the
  // page shows again; one read at a time, so a slow server does not pile them up. A run that starts waiting in the
  // background rises to the top of its group.
  useEffect(() => {
    if (!server) return;
    let live = true;
    let reading = false;
    const tick = () => {
      if (reading) return;
      reading = true;
      void readAll(server, () => live).finally(() => {
        reading = false;
      });
    };
    tick();
    const timer = setInterval(tick, pollMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [server, pollMs, readAll]);

  // E35 with `max_age` every `usagePollMs` while the page is visible, and when it shows again (api.md §31.3): the server
  // calls /usage only when its reading is older. One poll at a time; a failed one is not retried before the next turn,
  // and showing again polls only once a minute at most. A poll shows no spinner and no error.
  useEffect(() => {
    if (!server) return;
    let live = true;
    let asking = false;
    let last = -Infinity;
    const poll = () => {
      if (asking || document.visibilityState !== 'visible') return;
      asking = true;
      last = Date.now();
      // api.md §45.11: each logged-in account is polled; `default`'s reading stays E35 without `account`.
      const others = manyAccounts(accountsRef.current) ? (accountsRef.current ?? []).filter((a) => a.loggedIn && a.id !== DEFAULT_ACCOUNT) : [];
      Promise.all([
        server.refreshUsage(USAGE_MAX_AGE).then((u) => live && showUsage(u), () => {}),
        ...others.map((a) => server.refreshAccountUsage(a.id, USAGE_MAX_AGE).then((r) => live && showAccountReading(r), () => {})),
      ]).finally(() => {
        asking = false;
      });
    };
    const shown = () => {
      if (Date.now() - last >= Math.min(60_000, usagePollMs)) poll();
    };
    poll();
    const timer = setInterval(poll, usagePollMs);
    document.addEventListener('visibilitychange', shown);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [server, usagePollMs, showUsage, showAccountReading]);
  /** The accounts for the poll above, read when it fires: a new list does not restart its timer. */
  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;

  // ---- The active run ----

  useEffect(() => {
    let stop = () => {};
    let live = true;
    setLoaded(null);
    setLoadedProject(null);
    setEvents([]);
    setSelected(null);
    setExpanded(null);
    setDiffShown(null);
    setFocusPanel(0);
    setActionError(null);
    setError(null);
    sentRef.current = null;
    setSentFor(null);
    setStartOpen(false);
    setDraft(null);
    startingRef.current = false;
    setStarting(false);
    setStartError(null);
    setFocusStart(0);
    setResultOpen(false);
    setFocusResult(0);
    setHeadRestore({ sending: false, error: null });
    if (!source || !runId || project === null) return;
    const address: TabAddress = { kind: 'run', project, run: runId };
    source
      .loadRun(runId)
      .then((run) => {
        if (!live) return;
        setLoaded(run);
        setLoadedProject(project);
        setEvents(run.events);
        // The tab's view as it was left, in this session (api.md §18.6).
        const view = views.current.get(tabKey(address));
        if (view) {
          setSelected(view.selected);
          setExpanded(view.expanded);
          setDiffShown(view.diff ?? null);
        }
        // Ready: no events but History's two (api.md §17.1).
        if (run.graph && !run.events.some(movesRun)) setDraft(startDraft(run.graph, run.start));
        // The run left behind may have moved since E33 was read (answered here, or by the runner).
        void refreshRuns();
        /** Every event held so far, to tell when nothing more will be written (api.md §3). */
        let held: readonly TakoEvent[] = run.events;
        const onEvent = (e: TakoEvent) => {
          held = appendEvents(held, [e]);
          setEvents((have) => appendEvents(have, [e]));
          // Its row's state, cost and worktree come from E33: read it again when the run or its result moves.
          // History's two events move it out of the list or into it (api.md §17.4).
          if (endsOrReopens(e) || e.type === 'worktree-committed' || e.type === 'worktree-removed' || e.type === 'worktree-failed'
            || e.type === 'run-archived' || e.type === 'run-restored') {
            void refreshRuns();
          }
          // E4 froze run.tako: from now on `source` and `graph` come from it (api.md E4).
          if (e.type !== 'run-started') return;
          source.loadRun(runId).then((frozen) => {
            if (!live) return;
            held = appendEvents(held, frozen.events);
            setLoaded(frozen);
            setEvents((have) => appendEvents(have, frozen.events));
          }, () => {});
        };
        const followFrom = (after: number) => {
          stop();
          stop = source.follow(runId, after, onEvent, setError, () => quiet(held));
        };
        // E16, E21 and E22 open an ended run again: its stream is opened anew after the last event held.
        followAgain.current = () => live && followFrom(lastSeq.current);
        // Tako back after it was stopped: what was written meanwhile, and the stream again unless the run is quiet.
        readRunAgain.current = () => {
          source.loadRun(runId).then((again) => {
            if (!live) return;
            held = appendEvents(held, again.events);
            setEvents((have) => appendEvents(have, again.events));
            if (!quiet(held)) followFrom(held.at(-1)?.seq ?? 0);
          }, () => {});
        };
        // An ended run gets nothing new; its stream would only answer 204 (api.md §3). With a worktree it still
        // gets worktree-committed after run-stopped.
        if (!quiet(run.events)) followFrom(run.events.at(-1)?.seq ?? 0);
      })
      .catch((err: unknown) => {
        if (!live) return;
        // A run that is not there any more closes its tab (api.md §18.6).
        if (err instanceof Refused && err.status === 404) closeWhere((t) => sameTab(t, address));
        else {
          setError(message(err));
          readRunAgain.current = () => setReadAgain((n) => n + 1);
        }
      });
    return () => {
      live = false;
      followAgain.current = null;
      readRunAgain.current = null;
      stop();
    };
  }, [source, project, runId, refreshRuns, closeWhere, readAgain]);

  // The tab's view, kept for this session while it is shown.
  useEffect(() => {
    if (!loaded || project === null || loaded.id !== runId) return;
    views.current.set(tabKey({ kind: 'run', project, run: runId }), { selected, expanded, diff: diffShown });
  }, [loaded, project, runId, selected, expanded, diffShown]);
  // Another block chosen: the diff opened from Files is done with.
  useEffect(() => {
    if (diffShown !== null && selected !== diffShown.block) setDiffShown(null);
  }, [selected, diffShown]);

  useEffect(() => {
    lastSeq.current = events.at(-1)?.seq ?? 0;
  }, [events]);
  /** Claude conducts the run (api.md §34.4): its one chat, `conductor`, folds as a stage; the canvas draws the pipeline. */
  const conducted = useMemo(() => isConducted(events), [events]);
  const pipelineGraph = loaded?.graph ?? null;
  const graph = useMemo(() => (pipelineGraph && conducted ? withConductor(pipelineGraph) : pipelineGraph), [pipelineGraph, conducted]);
  const folded = useMemo(() => (graph ? fold(graph, events) : null), [graph, events]);
  /** While Tako is stopped its running blocks are on hold: no "running", no ticking clock (api.md §37.5). */
  const run = useMemo(() => (folded && stopped ? onHold(folded) : folded), [folded, stopped]);
  const values = useMemo(() => (graph ? parameterValues(graph, loaded?.start ?? null) : new Map<string, string>()), [graph, loaded]);
  const waits = useMemo(() => (graph && run ? waitingBlocks(graph, run) : []), [graph, run]);
  /** The open waits as E1 sends them (api.md §15.1), for the header's words. */
  const openWaits = useMemo(() => (run ? foldedWaits(run) : []), [run]);
  /** The run's ticket (api.md §26.7), folded from the log. */
  const ticket = useMemo(() => foldTicket(events), [events]);
  /** The run's own name (api.md §27.1), folded from the log; null: its id without the date. */
  const name = useMemo(() => foldName(events), [events]);
  /** Your own status (api.md §42.2), folded from the log, and its history newest first. */
  const ownState = useMemo(() => foldStatus(events), [events]);
  const ownHistory = useMemo(() => statusHistory(events), [events]);
  /** The open run's priority and to-dos (api.md §48.2), from its log. */
  const runPriority = useMemo(() => foldPriority(events), [events]);
  const runTodos = useMemo(() => foldTodos(events), [events]);
  /** The header's model and effort (api.md §24.6); a click on a ready run's focuses Start's general picker. */
  const modelWords = useMemo(() => (graph && run ? runModelWords(graph, run, events, run.status === 'ready' ? draft : null) : null), [graph, run, events, draft]);
  const [focusModel, setFocusModel] = useState(0);
  /** Why the run is paused (api.md §23.4): a budget pause needs you; folded from the log, as E1's `pause`. */
  const pause = useMemo(() => (run?.status === 'paused' ? pauseOf(events) : null), [run, events]);
  const budgetPause = isBudgetPause(pause) ? pause : null;
  const dailyPause = isDailyPause(pause) ? pause : null;
  /** A pause that needs you: the card says why and how to go on, and the header offers no plain Resume. */
  const yourPause = budgetPause ?? dailyPause;
  /** A run `tako import` wrote: a final record, never started, paused or stopped (api.md §8). */
  const imported = useMemo(() => importedOf(events), [events]);
  /** The framework frozen at start (api.md §12.3); null for a run from before frameworks. */
  const runFramework = useMemo(() => frameworkOf(events), [events]);
  /** The run's worktrees, home first (api.md §11.3, §19.11); [] for a run in the main tree. */
  const worktrees = useMemo(() => foldWorktrees(events), [events]);
  /** Its home worktree; null for a run in the main tree. */
  const worktree = worktrees.find((w) => w.project === null) ?? null;
  /** The open run is in History (api.md §17.1): by hand, or because nothing is left to do. */
  const archived = useMemo(() => foldArchived(events), [events]);

  // A wait opens the panel on its block by itself, so its diff and choices are in view before any click.
  // Only when no panel is open, and only once per wait. Keyed by the run the waits were folded from, and only while that is
  // the run shown: right after a switch, `runId` is already the new run while `waits` are still the old one's, whose
  // block must not be selected in the new one.
  // When nothing has the focus, the panel takes it (answer box, else first choice); it never takes it from the user.
  const foldedId = loaded && loadedProject !== null && loaded.id === runId && loadedProject === project
    ? runKey(loadedProject, loaded.id) : undefined;
  useEffect(() => {
    const first = waits[0];
    const seq = first ? run?.blocks.get(first.id)?.wait?.seq : undefined;
    if (!first || seq === undefined || !foldedId) return;
    const key = `${foldedId}#${seq}`;
    if (autoOpened.current.has(key)) return;
    autoOpened.current.add(key);
    if (scheduleOpen) return;
    if (rulesHeld.current) return;
    const active = document.activeElement;
    focusWhenOpen.current = active === null || active === document.body ? first.id : null;
    setSelected((s) => s ?? first.id);
  }, [waits, run, foldedId, scheduleOpen]);
  useEffect(() => {
    if (selected === null || selected !== focusWhenOpen.current) return;
    focusWhenOpen.current = null;
    setFocusPanel((n) => n + 1);
  }, [selected]);

  // A run of one stage (solo) opens on that stage, focused, once; the stage is the whole run.
  const single = useMemo(() => {
    const leaves = graph ? leafBlocks(graph.blocks) : [];
    return leaves.length === 1 && leaves[0].kind === 'stage' ? leaves[0] : null;
  }, [graph]);
  useEffect(() => {
    if (!single || !foldedId || !run || run.status === 'ready' || autoOpened.current.has(`${foldedId}#single`)) return;
    autoOpened.current.add(`${foldedId}#single`);
    if (scheduleOpen) return;
    const active = document.activeElement;
    if (active === null || active === document.body) focusWhenOpen.current = single.id;
    setSelected((s) => s ?? single.id);
  }, [single, foldedId, run, scheduleOpen]);

  // A ready run opens its start panel by itself, once, like a wait; Start takes the focus when nothing has it.
  /** Archived by hand (a run-archived): E4 and E16 refuse it (api.md §17.2), so neither Start nor a chat is offered. */
  const byHand = archived?.by === 'user';
  const ready = run?.status === 'ready' && graph !== null && draft !== null && !byHand;
  useEffect(() => {
    if (!ready || !foldedId || autoOpened.current.has(`${foldedId}#ready`)) return;
    autoOpened.current.add(`${foldedId}#ready`);
    if (scheduleOpen) return;
    if (rulesHeld.current) return;
    const active = document.activeElement;
    if (active === null || active === document.body) setFocusStart((n) => n + 1);
    setStartOpen(true);
  }, [ready, foldedId, scheduleOpen]);
  const showStart = ready && startOpen && selected === null && !scheduleOpen && !aside;

  const select = useCallback((id: string | null, byKey = false) => {
    focusWhenOpen.current = null;
    setFocusPanel((n) => (byKey ? n + 1 : 0));
    setSelected(id);
    setExpanded(null);
    if (id !== null) {
      setStartOpen(false);
      setNewRun(null);
      setScheduling(null);
      setResultOpen(false);
      setRulesFor(null);
    }
  }, []);

  // A result to merge or discard opens its panel by itself, once per run, like a wait: when the run finishes, or when a
  // finished run is opened. It takes the place of a block's panel (the gate just approved); never of the new-run panel.
  /** The results as §15.1 reads them, one per repository (api.md §19.12): not in the user's branch yet is committed (a
   *  merge whose worktree-removed has not come still counts); to merge only when its end commit changes a file. */
  const results = useMemo(
    (): ResultFacts[] => worktrees.map((w) => ({
      project: w.project, state: w.state === 'committed' || merging(w) ? 'committed' : w.state, files: w.files,
    })),
    [worktrees],
  );
  /** A result of any repository is not in the user's branch yet. */
  const unmerged = results.some((r) => r.state === 'committed');
  // Layout, not passive: it lands in the commit that shows the run, so a click on a stage right after the first paint is
  // never undone by it.
  useLayoutEffect(() => {
    if (!unmerged || !foldedId || autoOpened.current.has(`${foldedId}#result`)) return;
    autoOpened.current.add(`${foldedId}#result`);
    if (newRunOpen || scheduleOpen) return;
    if (rulesHeld.current) return;
    const active = document.activeElement;
    select(null);
    if (active === null || active === document.body || !active.isConnected) setFocusResult((n) => n + 1);
    setResultOpen(true);
  }, [unmerged, foldedId, newRunOpen, scheduleOpen, select]);
  /** Every repository's end is committed (or settled): the results can be shown. */
  const resultsIn = worktrees.length > 0 && worktrees.every((w) => w.state !== 'open');
  const showResult = resultOpen && resultsIn && selected === null && !newRunOpen && !scheduleOpen && !showStart && !aside;
  const openResult = useCallback(() => {
    select(null);
    setNewRun(null);
    setScheduling(null);
    setStartOpen(false);
    setRulesFor(null);
    setFocusResult(0);
    setResultOpen(true);
  }, [select]);

  const openStart = useCallback(() => {
    select(null);
    setNewRun(null);
    setScheduling(null);
    setRulesFor(null);
    setFocusStart(0);
    setStartOpen(true);
  }, [select]);

  const projectOf = useCallback((id: string | null) => projects.find((p) => p.id === id) ?? null, [projects]);
  const projectName = useCallback(
    (id: string) => projectOf(id)?.name ?? allRuns?.find((p) => p.id === id)?.name ?? id,
    [projectOf, allRuns],
  );
  /** How the UI names a project (api.md §9.1): E13's `label` ("repo · live16" where two share a name), else its name. */
  const projectLabel = useCallback(
    (id: string) => projectOf(id)?.label ?? projectName(id),
    [projectOf, projectName],
  );
  /** How a run's words name its home result beside another project's (api.md §19.12): the handle, else the name. */
  const homeHandle = useCallback((id: string) => projectOf(id)?.handle ?? projectName(id), [projectOf, projectName]);

  /** E15 for the project under one framework; an answer for another project or framework chosen meanwhile is dropped.
   *  `again`: read anew for the open New run, its list kept until the answer comes, so the form stays as it is. */
  const loadTemplates = useCallback((id: string, framework: string, again = false) => {
    if (!server) return;
    setTemplates((t) => (again && t?.project === id && t.framework === framework && t.list !== null ? t : { project: id, framework, list: null, error: null }));
    const still = (t: typeof templates) => t?.project === id && t.framework === framework;
    server.templates(id, framework).then(
      (list) => setTemplates((t) => (still(t) ? { project: id, framework, list, error: null } : t)),
      (err: unknown) => setTemplates((t) => (still(t) ? { project: id, framework, list: null, error: message(err) } : t)),
    );
  }, [server]);

  /** New run (api.md §18.8): one click from anywhere. Its project: the one given (a group's +, a pipeline's Run), else
   *  the project of the last New run, else E13's first. E15 for it and its default framework, E24 every time. */
  const openNewRun = useCallback((forProject: string | null = null, template: string | null = null) => {
    if (!server || projects.length === 0) return;
    const remembered = rememberedProject();
    // A draft put away by closing (or for the builder) is the New run to come back to.
    const kept = newRun?.hidden ? newRun.project : null;
    const p = projects.find((x) => x.id === (forProject ?? kept)) ?? projects.find((x) => x.id === remembered) ?? projects[0];
    // Already there on that project, put away for the builder or asked for a pipe (Run in the builder): shown again with
    // its draft, only that pipe chosen.
    const again = newRun !== null && newRun.project === p.id && (template !== null || newRun.hidden);
    setNewRun((n) => (again && n !== null
      ? { ...n, hidden: false, pick: template === null ? n.pick : { name: template, n: (n.pick?.n ?? 0) + 1 } }
      : { project: p.id, preferred: template, opened: ++opens.current, pick: null, hidden: false }));
    select(null);
    setStartOpen(false);
    setResultOpen(false);
    server.frameworks().then(
      (list) => setFrameworks({ list, error: null }),
      (err: unknown) => setFrameworks({ list: null, error: message(err) }),
    );
    // Read anew every time: a template built or copied since (a copy in `.tako/` now says Edit) must be listed as it is.
    if (again && templates?.project === p.id) loadTemplates(p.id, templates.framework, true);
    else loadTemplates(p.id, p.framework);
  }, [server, projects, select, loadTemplates, newRun, templates]);

  /** New run's project field: another project, read with its own default framework. */
  const chooseNewRunProject = useCallback((id: string) => {
    const p = projects.find((x) => x.id === id);
    if (!p) return;
    setNewRun((n) => (n === null ? n : { ...n, project: id }));
    loadTemplates(id, p.framework);
  }, [projects, loadTemplates]);

  /** A pipeline in a builder tab (E27): a home or shipped one opens as it is; its first change copies it (Builder.tsx). */
  const openPipeline = useCallback((p: string, name: string, kept = false) => {
    if (builderHeld.current) return;
    setNewRun(null);
    openAt({ kind: 'pipeline', project: p, name }, kept);
  }, [openAt]);

  /** New pipeline (E26): an empty template, opened kept in a builder tab. */
  const newPipeline = useCallback(async (p: string, name: string, purpose: string) => {
    if (!server) return;
    const created = await server.createTemplate(p, purpose ? { name, purpose } : { name });
    initials.current.set(tabKey({ kind: 'pipeline', project: p, name: created.name }), created);
    setNewRun(null);
    select(null);
    openPipeline(p, created.name, true);
    setMade({ project: p, name: created.name });
    setPipelinesAgain((n) => n + 1);
  }, [server, select, openPipeline]);

  /** E13 again; a project whose E23 was sent after this read keeps what it has. A project no longer listed closes its tabs. */
  const readProjects = useCallback(async (srv: Server): Promise<Project[]> => {
    const order = projectRequests.current;
    const n = ++order.sent;
    const list = await srv.listProjects();
    setProjects((have) => list.map((p) => ((order.e23.get(p.id) ?? 0) > n ? have.find((h) => h.id === p.id) ?? p : p)));
    const known = new Set(list.map((p) => p.id));
    closeWhere((t) => !known.has(t.project));
    return list;
  }, [closeWhere]);

  /** E23 on a project, as the server answers it. */
  const setFramework = useCallback(async (srv: Server, id: string, framework: string) => {
    const order = projectRequests.current;
    order.e23.set(id, ++order.sent);
    const changed = await srv.setFramework(id, framework);
    setProjects((have) => have.map((p) => (p.id === changed.id ? withReadiness(changed, p) : p)));
  }, []);

  /** E23 from New run: its project's new default, as the server answers it. */
  const makeDefault = useCallback(async (framework: string) => {
    if (!server || newRun === null) return;
    await setFramework(server, newRun.project, framework);
  }, [server, newRun, setFramework]);

  /** E83 from New run (api.md §45.7): the project's own account, as the server answers it. */
  const setProjectAccount = useCallback(async (id: string, account: string | null) => {
    if (!server) return;
    const changed = await server.accounts.setProject(id, account);
    setProjects((have) => have.map((p) => (p.id === changed.id ? withReadiness(changed, p) : p)));
  }, [server]);
  /** E84 saved (api.md §45.7), from a pipeline row or from the chip's "Save Work for <pipeline>": an open New run's and Start's
   *  presets follow it, else they name another account than the server then resolves (§45.2); the rows read again. */
  const pipelineAccountSaved = useCallback((project: string, name: string, account: string | null) => {
    setTemplates((t) => (t?.project === project && t.list !== null
      ? { ...t, list: { ...t.list, templates: t.list.templates.map((x) => (x.name === name ? { ...x, account } : x)) } } : t));
    setStartAccount((s) => (s?.key === `${project}\u0000${name}` ? { ...s, account } : s));
  }, []);
  /** The chip's "Save Work for <pipeline>" in New run and Start (api.md §45.11): E84 for any pipeline, built-in ones too. */
  const savePipelineAccount = useCallback(async (project: string, name: string, account: string | null) => {
    if (!server) return;
    const saved = await server.accounts.setPipeline(project, name, account);
    pipelineAccountSaved(project, saved.pipeline, saved.account);
    setPipelinesAgain((n) => n + 1);
  }, [server, pipelineAccountSaved]);

  /** E14, one path or several (api.md §35.3), then E13 again for the list in the server's order. The projects added, as
   *  E13 lists them now. */
  const addListed = useCallback(async (paths: string[], by: AddedBy): Promise<Project[]> => {
    if (!server) return [];
    const added = by === 'path' ? [await server.addProject(paths[0])] : await server.addProjects(paths);
    void refreshRuns(); // a project removed from the list comes back (api.md §9.1)
    const list = await readProjects(server).catch(() => null);
    if (list === null) setProjects((have) => [...have, ...added.filter((a) => !have.some((p) => p.id === a.id))]);
    return added.map((a) => list?.find((p) => p.id === a.id) ?? a);
  }, [server, readProjects, refreshRuns]);

  /** E56 for "Add projects". */
  const folders = useCallback(
    (q: FolderQuery) => (server ? server.folders(q) : Promise.reject(new Error(SERVER_DOWN))),
    [server],
  );

  // Tako back (api.md §37.5): New run's lists that failed while it was stopped are read again.
  readPanelsAgain.current = () => {
    if (!server) return;
    if (frameworks.error === STOPPED) {
      server.frameworks().then((list) => setFrameworks({ list, error: null }), (err: unknown) => setFrameworks({ list: null, error: message(err) }));
    }
    if (templates !== null && templates.error === STOPPED) loadTemplates(templates.project, templates.framework);
  };

  /** One path added by "Add projects" (E14): New run opens on it. */
  const addProject = useCallback(async (path: string) => {
    if (!server) return;
    const [added] = await addListed([path], 'path');
    setNewRun({ project: added.id, preferred: null, opened: ++opens.current, pick: null, hidden: false });
    select(null);
    server.frameworks().then((l) => setFrameworks({ list: l, error: null }), (err: unknown) => setFrameworks({ list: null, error: message(err) }));
    loadTemplates(added.id, added.framework);
  }, [server, addListed, select, loadTemplates]);

  /** "Remove from list" on a group (E34): on 200 its group goes at once, with its tabs and a New run on it; E33 and E13
   *  are read again. Refused, it throws the server's words for the group to show. */
  const removeProject = useCallback(async (id: string) => {
    if (!server) return;
    await server.hideProject(id);
    // An E33 read asked before this answer would bring the group back: none of them is shown any more.
    reads.current.shown = reads.current.asked + 1;
    setAllRuns((list) => list?.filter((p) => p.id !== id) ?? list);
    setProjects((have) => have.filter((p) => p.id !== id));
    setNewRun((n) => (n?.project === id ? null : n));
    closeWhere((t) => t.project === id);
    void refreshRuns();
    readProjects(server).catch(() => {});
  }, [server, closeWhere, refreshRuns, readProjects]);

  /** Closes the panel and gives the focus back to the block's card. */
  /** New run has a draft (NewRunPanel `onDirty`): closed, it is put away, not dropped (as for the builder). */
  const newRunDirty = useRef(false);
  const noteNewRunDirty = useCallback((dirty: boolean) => {
    newRunDirty.current = dirty;
  }, []);
  const close = useCallback(() => {
    setStartOpen(false);
    // Closing never loses work: a draft waits for the next New run on its project, until Start or "Discard draft".
    setNewRun((n) => (n !== null && newRunDirty.current ? { ...n, hidden: true } : null));
    setResultOpen(false);
    setRulesFor(null);
    setScheduling(null);
    const card = selected === null ? null : cardOf(selected);
    select(null);
    card?.focus();
  }, [selected, select]);

  const block = selected && graph ? findBlock(graph.blocks, selected) : null;
  const blockView = selected ? run?.blocks.get(selected) : undefined;
  /** The stage fills the main area: a chat, or the one stage of the run, unless the user went back to the pipeline. */
  const chatLike = block?.kind === 'stage' && (block.interactive || blockView?.chat === true);
  const focus = block !== null && !newRunOpen && !scheduleOpen && (expanded ?? (chatLike || single?.id === block.id));

  /** The Rules panel shows beside a focused chat, else in place of a block's panel; a run's only on its own tab. */
  const showRules = rulesFor !== null && !newRunOpen && !scheduleOpen && !aside && !showStart && !showResult && (selected === null || focus)
    && (rulesFor.run === null || (rulesFor.run === runId && rulesFor.project === project));
  /** Schedule… (api.md §44.11) takes the panel's place as New run does; New run, a block, Start, Result or Rules opened by
   *  hand close it. */
  const scheduleShown = scheduleOpen && !newRunOpen && !aside;
  useEffect(() => {
    if (newRunOpen) setScheduling(null);
  }, [newRunOpen]);
  /** Schedule… on a pipeline row, or Edit on a schedule: the form opens where New run does; a dirty New run is put away. */
  /** The button that opened the form (Schedule… or Edit): closed, the focus goes back to it, never to the page. */
  const scheduleOpener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (scheduleOpen) return;
    const opener = scheduleOpener.current;
    scheduleOpener.current = null;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (opener?.isConnected && lost) opener.focus();
  }, [scheduleOpen]);
  const openSchedule = useCallback((p: string, pipeline: string, editing: Schedule | null) => {
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) scheduleOpener.current = document.activeElement;
    select(null);
    setStartOpen(false);
    setResultOpen(false);
    setRulesFor(null);
    setNewRun((n) => (n !== null && newRunDirty.current ? { ...n, hidden: true } : null));
    setScheduling({ project: p, pipeline, editing, opened: ++opens.current });
  }, [select]);
  /** From the run header: the chat stays focused beside it; a block's panel gives way. A dirty New run is put away. */
  const openRules = useCallback((p: string, run: string | null) => {
    if (!focus) select(null);
    setStartOpen(false);
    setResultOpen(false);
    setNewRun((n) => (n !== null && newRunDirty.current ? { ...n, hidden: true } : null));
    setScheduling(null);
    rulesHeld.current = true;
    setRulesFor({ project: p, run, back: false });
  }, [focus, select]);
  /** From New run's "All rules…": New run is put away with what was typed, and shows again when Rules closes. */
  const openNewRunRules = useCallback((p: string) => {
    select(null);
    setNewRun((n) => (n === null ? n : { ...n, hidden: true }));
    rulesHeld.current = true;
    setRulesFor({ project: p, run: null, back: true });
  }, [select]);
  const closeRules = useCallback(() => {
    if (rulesFor?.back) setNewRun((n) => (n === null ? n : { ...n, hidden: false }));
    setRulesFor(null);
  }, [rulesFor]);
  // Another New run opened over it: Rules is done.
  useEffect(() => {
    if (newRunOpen) setRulesFor((r) => (r?.back ? r : null));
  }, [newRunOpen]);

  // Escape goes back from the focused stage to the pipeline, else closes the detail panel.
  useEffect(() => {
    if (selected === null && !showStart && !newRunOpen && !showResult && !showRules && !scheduleShown && !aside) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      // Accounts… is on top of everything else: it closes first; To-dos next.
      if (accountsOpen) {
        setAccountsOpen(false);
        return;
      }
      if (todosShown) {
        setTodosFor(null);
        return;
      }
      // In the focused stage, Escape in a text box only leaves the box; the next one goes back to the pipeline.
      const t = ev.target;
      if (focus && (t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && t.type === 'text'))) {
        t.blur();
        return;
      }
      // Rules beside a focused chat closes first.
      if (showRules) closeRules();
      else if (focus) setExpanded(false);
      else close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selected, showStart, newRunOpen, showResult, showRules, scheduleShown, closeRules, close, focus, accountsOpen, aside, todosShown]);

  /** The active run tab is kept: any POST from it, and anything typed in it (api.md §18.6). */
  const keepRun = useCallback(() => {
    if (project !== null && runId !== null) keep({ kind: 'run', project, run: runId });
  }, [keep, project, runId]);

  /** E4 with the panel's values and switches. Refused, the server's words go next to the field they name. */
  const startRun = useCallback((anyway = false) => {
    if (!source || !runId || !graph || !draft || startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setStartError(null);
    keepRun();
    source.start(runId, { ...startBody(graph, draft), ...(anyway ? { daily_budget: false as const } : {}) }).catch((err: unknown) => {
      startingRef.current = false;
      setStarting(false);
      const text = message(err);
      // E4's 409 while the week is ahead of its pace (api.md §32.5): Start anyway sends `daily_budget: false`.
      if (err instanceof Refused && err.status === 409 && err.code === 'daily_budget') {
        setStartError({ field: null, message: text, anyway: true });
        return;
      }
      const fields = [...graph.parameters.map((p) => p.name), ...optionalBlocks(graph).map((b) => b.id)];
      setStartError({ field: errorField(text, fields, graph.pipeline), message: text });
    });
  }, [source, runId, graph, draft, keepRun]);

  /** E5. Resolves true once the server wrote the answer; refused, the server's words show on the block. */
  const answer = useCallback(
    (choice: Choice, wait: BlockWaitingEvent, more: AnswerMore = {}): Promise<boolean> => {
      if (!source || !runId) return Promise.resolve(false);
      if (sentRef.current === wait.seq) return Promise.resolve(false); // a double click: the first answer is on its way (api.md E5)
      sentRef.current = wait.seq;
      setSentFor(wait.seq);
      setActionError(null);
      keepRun();
      return source.answer(runId, { waiting: wait.seq, choice, ...more }).then(
        () => true,
        (err: unknown) => {
          sentRef.current = null;
          setSentFor(null);
          setActionError({ block: wait.block, message: message(err) });
          return false;
        },
      );
    },
    [source, runId, keepRun],
  );

  /** E16 or E17 on the open block: true once written; refused, the server's words show on the block. */
  const blockAction = useCallback(
    (act: (s: Source, run: string, block: string) => Promise<void>): Promise<boolean> => {
      if (!source || !runId || selected === null) return Promise.resolve(false);
      const id = selected;
      setActionError(null);
      keepRun();
      return act(source, runId, id).then(
        () => true,
        (err: unknown) => {
          setActionError({ block: id, message: message(err) });
          return false;
        },
      );
    },
    [source, runId, selected, keepRun],
  );
  const continueChat = useCallback(
    (body: ChatBody) => blockAction((s, r, b) => s.chat(r, b, body)).then((ok) => {
      if (ok) followAgain.current?.();
      return ok;
    }),
    [blockAction],
  );
  const interrupt = useCallback(() => blockAction((s, r, b) => s.interrupt(r, b)), [blockAction]);
  /** E16 from the result panel's comments: the stage then opens, its chat working on them. Refused, the server's words. */
  const sendToStage = useCallback(async (block: string, text: string) => {
    if (!source || !runId) throw new Error('No run is open.');
    keepRun();
    // The mode its "Continue as chat" would go on in: the stage's last one (chatOf), manual when it never had one.
    await source.chat(runId, block, { text, mode: stageMode(events, block) });
    followAgain.current?.();
    select(block);
  }, [source, runId, keepRun, select, events]);

  /** E54 from a stage (api.md §30.5): the ended run's stream is opened again after the last event held (api.md §3). */
  const runAgain = useCallback(async (block: string, text: string, force: boolean) => {
    if (!source || !runId) throw new Error('No run is open.');
    keepRun();
    await source.rerun(runId, { block, ...(text === '' ? {} : { text }), ...(force ? { force: true } : {}) });
    followAgain.current?.();
    void refreshRuns();
  }, [source, runId, keepRun, refreshRuns]);

  /** E19 to E22 on the open run. E21 and E22 open the ended run's stream again for their events (api.md §3). */
  // E19 to E22 on one repository's result: `repo` the handle of another project's worktree, null for home (api.md §19.12).
  const loadRunDiff = useCallback(
    (repo: string | null) => (source && runId ? source.runDiff(runId, repo ?? undefined) : Promise.resolve(null)),
    [source, runId],
  );
  const mergeCheck = useCallback(
    (repo: string | null) => (source && runId ? source.mergeCheck(runId, repo ?? undefined) : Promise.reject(new Error('No run is open.'))),
    [source, runId],
  );
  const resultAction = useCallback(
    (act: (s: Source, run: string) => Promise<void>) => {
      if (!source || !runId) return Promise.resolve();
      keepRun();
      return act(source, runId).then(() => followAgain.current?.());
    },
    [source, runId, keepRun],
  );
  const mergeResult = useCallback((repo: string | null) => resultAction((s, r) => s.merge(r, repo ?? undefined)), [resultAction]);
  const discardResult = useCallback(
    (repo: string | null, force?: boolean) => resultAction((s, r) => s.discard(r, force, repo ?? undefined)),
    [resultAction],
  );
  const attachmentUrl = useCallback(
    (name: string) => (source && runId ? source.attachmentUrl(runId, name) || null : null),
    [source, runId],
  );

  const loadFile = useCallback(
    (block: string, exec: number, kind: BlockFileKind, turn?: number, project?: string) =>
      source && runId ? source.blockFile(runId, block, exec, kind, turn, project) : Promise.resolve(null),
    [source, runId],
  );

  /** E31 on a run of any project (api.md §17.4): the open run's stream opens again for the event, as after E21; the lists
   *  are read again. Refused, the server's words go to `refused`. */
  const historyAction = useCallback(
    (p: string, id: string, act: (s: Source) => Promise<void>, refused?: (text: string) => void): Promise<void> => {
      if (!server) return Promise.resolve();
      return act(server.runs(p)).then(
        () => {
          if (p === project && id === runId) followAgain.current?.();
          setHistoryAgain((n) => n + 1);
          // Answered once E33 is read again: till then the row still offers the button (a second click, a 409).
          return refreshRuns();
        },
        (err: unknown) => {
          if (!refused) throw err;
          refused(message(err));
        },
      );
    },
    [server, project, runId, refreshRuns],
  );
  /** Archive on a run's row: one click, no confirmation (api.md §17.7). */
  const archiveRun = useCallback((p: string, id: string) => {
    if (archiving !== null) return;
    const key = runKey(p, id);
    handArchived.current.add(key);
    setArchiving(key);
    setArchiveError(null);
    void historyAction(p, id, (s) => s.archive(id), (text) => setArchiveError({ key, message: text })).finally(() => setArchiving(null));
  }, [archiving, historyAction]);

  // A run that leaves the list without Archive went to History by itself (api.md §17.1: merged, discarded, done):
  // a quiet note says so for a few seconds, with Undo (E31 restore).
  const listBefore = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (allRuns === null) return;
    const before = listBefore.current;
    const now = new Set(allRuns.flatMap((p) => p.runs.map((r) => runKey(p.id, r.id))));
    listBefore.current = now;
    if (before === null) return;
    const present = new Set(allRuns.map((p) => p.id));
    const gone = [...before].filter((k) => !now.has(k) && present.has(k.split('\u0000')[0]) && !handArchived.current.delete(k));
    const last = gone.at(-1);
    if (last !== undefined) {
      const [p, id] = last.split('\u0000');
      setMoved({ project: p, id, error: null });
    }
  }, [allRuns]);
  useEffect(() => {
    if (moved === null) return;
    const timer = setTimeout(() => setMoved(null), noteMs);
    return () => clearTimeout(timer);
  }, [moved, noteMs]);
  /** Restore from the note or the header: one click; refused, `refused` gets the server's words. */
  const restoreRun = useCallback((p: string, id: string, refused: (text: string) => void): Promise<boolean> => {
    let ok = true;
    return historyAction(p, id, (s) => s.restore(id), (text) => {
      ok = false;
      refused(text);
    }).then(() => ok);
  }, [historyAction]);
  const undoMoved = useCallback((p: string, id: string) => {
    void restoreRun(p, id, (text) => setMoved({ project: p, id, error: text })).then((ok) => ok && setMoved(null));
  }, [restoreRun]);

  /** E11, then the new run opens as a kept, active tab and is followed like any run (E2, E3). `closePanel` false: New run
   *  stays open over it (Make framework ready, whose next step may still be refused there). */
  const createRun = useCallback(
    async (p: string, body: NewRunBody, closePanel = true): Promise<string | null> => {
      if (!server) return null;
      const id = await server.createRun(p, body);
      rememberProject(p);
      void refreshRuns();
      if (closePanel) openRun(p, id, true);
      else setWs((w) => openTab(w, { kind: 'run', project: p, run: id }, true));
      return id;
    },
    [server, refreshRuns, openRun],
  );

  /** E37 (api.md §22, §27.5), then the imported finished run opens as a kept tab; the Sessions group says what was
   *  written. The new template shows in New run's pipes and in Pipelines. */
  const importSession = useCallback(
    async (p: string, id: string, name: string | undefined) => {
      if (!server) throw new Error(SERVER_DOWN);
      const result = await server.importSession(p, id, name);
      void refreshRuns();
      setWs((w) => openTab(w, { kind: 'run', project: p, run: result.imported }, true));
      setPipelinesAgain((n) => n + 1);
      if (templates?.project === p) loadTemplates(p, templates.framework);
      return result;
    },
    [server, refreshRuns, templates, loadTemplates],
  );

  // ---- The left list ----

  /** A row of a project: the active run's from its live fold (its cost too: a chat's turns add up as they end), the
   *  others from E33. The server's order; the client never sorts rows again. */
  const rowOf = useCallback((p: string, r: RunSummary): Row => {
    if (p === project && r.id === runId && run && graph) {
      const cost = r.cost === null ? null : [...run.blocks.values()].reduce((sum, v) => sum + v.totals.cost, 0);
      const facts = { state: run.status, waits: foldedWaits(run), worktrees: results, problems: r.problems, home: homeHandle(p), pause, held: stopped };
      // Its name too, from the log: a rename shows on its row with its event, before E33 is read again (api.md §27.3).
      // Its status too, from the log: set here, it shows on its row with its event (api.md §42.4).
      // Its priority and to-dos too, from the log (api.md §48.7).
      return {
        summary: { ...r, name, status: ownState, priority: runPriority?.level ?? null, todos: todoCounts(runTodos) }, state: run.status, status: runStatus(facts, blockNamer(graph)), cost, archive: archivable({ ...facts, archived }),
        own: shownStatus(ownState, listOf(p)),
      };
    }
    const facts = { state: r.state, waits: r.waits, worktrees: r.worktrees, problems: r.problems, home: homeHandle(p), pause: r.pause, held: stopped };
    const archive = archivable({ ...facts, archived: r.archived });
    return {
      summary: r, state: r.state, status: runStatus(facts, blockNamer(graphs.get(runKey(p, r.id)))), cost: r.cost, archive, own: shownStatus(r.status, listOf(p)),
    };
  }, [project, runId, run, graph, results, archived, graphs, homeHandle, pause, name, stopped, ownState, listOf, runPriority, runTodos]);
  const groups: Group[] = useMemo(() => (allRuns ?? []).map((p) => {
    const rows = p.runs.map((r) => rowOf(p.id, r));
    return { project: p, rows, needs: rows.filter((r) => r.status.needsYou).length };
  }), [allRuns, rowOf]);
  /** The status filter (api.md §42.8): its choices from the lists in force for the listed projects; a label no list has
   *  any more is All. */
  const statusChoices = useMemo(
    () => (statusLists === null ? null : filterChoices(statusLists, (allRuns ?? []).map((p) => p.id))),
    [statusLists, allRuns],
  );
  const statusFilter = filterInForce(ws.filter, statusChoices);
  /** How many listed runs each choice would show: "In review (1)"; by label ignoring case, and "none". */
  const filterCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const g of groups) {
      for (const r of g.rows) {
        const key = r.own === null ? NO_STATUS : r.own.label.toLocaleLowerCase();
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return counts;
  }, [groups]);
  const countOf = (choice: string) => filterCounts.get(choice === NO_STATUS ? NO_STATUS : choice.toLocaleLowerCase()) ?? 0;
  /** E71 on a run (api.md §42.4): the label shows when its event arrives; the open run's stream is opened again, as
   *  after E42, and E33 is read again for every other row. */
  const setRunStatus = useCallback(async (p: string, id: string, status: string | null, note: string | null) => {
    if (!server) throw new Error(SERVER_DOWN);
    await server.runs(p).setStatus(id, status, note);
    if (p === project && id === runId) followAgain.current?.();
    void refreshRuns();
  }, [server, project, runId, refreshRuns]);
  /** E86 and E87 on the open run (api.md §48.4): the page changes on the event; the stream is opened again for an ended
   *  run, as after E71, and E33 is read again for its row. */
  const setRunPriority = useCallback(async (p: string, id: string, level: Priority | null) => {
    if (!server) throw new Error(SERVER_DOWN);
    await server.runs(p).setPriority(id, level);
    if (p === project && id === runId) followAgain.current?.();
    void refreshRuns();
  }, [server, project, runId, refreshRuns]);
  const runTodo = useCallback(async (p: string, id: string, body: TodoBody) => {
    if (!server) throw new Error(SERVER_DOWN);
    await server.runs(p).todo(id, body);
    if (p === project && id === runId) followAgain.current?.();
    void refreshRuns();
  }, [server, project, runId, refreshRuns]);
  /** E15 reads of the marks per project, shown in the order asked; an E88 or E89 answer drops every read asked before it,
   *  so a list read before the change never replaces the answer (api.md §48.6). */
  const marksReads = useRef(new Map<string, { asked: number; shown: number }>());
  const marksRead = (p: string) => {
    const r = marksReads.current.get(p) ?? { asked: 0, shown: 0 };
    marksReads.current.set(p, r);
    return r;
  };
  /** An E15 read of project `p` starts: the function shows its answer, unless a newer read or an answer came first. */
  const readMarks = useCallback((p: string) => {
    const r = marksRead(p);
    const n = ++r.asked;
    return (marks: PipelineMarks) => {
      if (n < r.shown) return;
      r.shown = n;
      setPipelineMarks((m) => ({ ...m, [p]: marks }));
    };
  }, []);
  /** A pipeline's entry as E88 or E89 answered it (api.md §48.6): the truth for the page. */
  const markPipeline = useCallback((p: string, name: string, entry: { priority: Priority | null; todos: Todo[] }) => {
    const r = marksRead(p);
    r.shown = r.asked + 1;
    setPipelineMarks((m) => ({
      ...m, [p]: { entries: { ...m[p]?.entries, [name]: { priority: entry.priority, todos: entry.todos } }, problem: m[p]?.problem ?? null },
    }));
  }, []);
  /** E15 read again (a gone to-do's 409, api.md §48.10): the project's entries as it lists them now. */
  const rereadPipelines = useCallback(async (p: string) => {
    if (!server) return;
    const show = readMarks(p);
    const list = await server.templates(p, 'full').catch(() => null);
    if (list) show(marksOf(list));
  }, [server, readMarks]);
  const setPipelinePriority = useCallback(async (p: string, name: string, level: Priority | null) => {
    if (!server) throw new Error(SERVER_DOWN);
    const entry = await server.pipelines.setPriority(p, name, level);
    markPipeline(p, entry.pipeline, entry);
  }, [server, markPipeline]);
  const pipelineTodo = useCallback(async (p: string, name: string, body: TodoBody) => {
    if (!server) throw new Error(SERVER_DOWN);
    try {
      const entry = await server.pipelines.todo(p, name, body);
      markPipeline(p, entry.pipeline, entry);
    } catch (err) {
      // Gone (deleted in another tab): its words show, and the list is read again.
      if (err instanceof Refused && err.status === 409) void rereadPipelines(p);
      throw err;
    }
  }, [server, markPipeline, rereadPipelines]);
  /** How many listed runs carry `id` under the list of `scope` for project `p` (the editor's "2 runs keep …"). */
  const statusUsers = useCallback((p: string, id: string, scope: 'project' | 'default') => groups
    .filter((g) => (scope === 'project' ? g.project.id === p : statusLists?.projects[g.project.id] === undefined))
    .reduce((n, g) => n + g.rows.filter((r) => r.summary.status?.id === id).length, 0), [groups, statusLists]);
  /** The schedules that need you (api.md §46.1), in E33's order. */
  const schedulesNeeding = useMemo(() => scheduleFacts.list.filter(scheduleNeedsYou), [scheduleFacts.list]);
  /** The rail's `! N` on Runs (api.md §46.3): the runs and the schedules that need you; a broken schedules file once. */
  const needsTotal = groups.reduce((n, g) => n + g.needs, 0) + schedulesNeeding.length + (scheduleFacts.error === null ? 0 : 1);
  // The tab title (api.md §47.2): `(N) Tako` from the rail's count, `Tako` at 0; every tab, every view.
  useEffect(() => {
    document.title = tabTitle(needsTotal);
  }, [needsTotal]);
  // The tab icon's dot: changed only when the count crosses 0.
  const needsAny = needsTotal > 0;
  useEffect(() => {
    showFavicon(faviconHref(needsAny ? 1 : 0));
  }, [needsAny]);
  /** A group head's `! N` (api.md §46.3): its runs and its project's schedules that need you; `schedules_error` is rail-only. */
  const scheduleNeedsIn = (p: string) => schedulesNeeding.filter((s) => s.project === p).length;
  /** The active project's runs, as E33 lists them. */
  const runs = useMemo(() => allRuns?.find((p) => p.id === project)?.runs ?? [], [allRuns, project]);
  const rowsOf = useCallback((p: string) => groups.find((g) => g.project.id === p)?.rows ?? [], [groups]);

  // Gone runs and projects leave your own order (api.md §33.2); a project missing from E33's answer keeps its entry.
  useEffect(() => {
    if (allRuns !== null) setWs((w) => pruneRows(w, 'runs', new Map(allRuns.map((p) => [p.id, p.runs.map((r) => r.id)]))));
  }, [allRuns]);
  useEffect(() => {
    if (server !== null) setWs((w) => pruneProjects(w, new Set(projects.map((p) => p.id))));
  }, [server, projects]);

  // First load, no tab saved and none in the URL: the first run that needs you opens as the preview.
  useEffect(() => {
    if (allRuns === null || !firstPick.current) return;
    firstPick.current = false;
    for (const g of groupOrder(groups)) {
      const r = g.rows.find((x) => x.status.needsYou);
      if (r) {
        // Not through openRun: a New run opened meanwhile stays open. A tab the user opened before this effect ran (a
        // click in the same frame the list arrived) is kept: the pick is only for an empty workspace.
        setWs((w) => (w.tabs.length > 0 ? w : openTab(w, { kind: 'run', project: g.project.id, run: r.summary.id }, false)));
        return;
      }
    }
  }, [allRuns, groups]);

  // A group that starts to need you opens again: its stored choice is dropped.
  const needsBefore = useRef(new Map<string, number>());
  const needsNow = groups.map((g) => `${g.project.id}=${g.needs}`).join('\u0001');
  useEffect(() => {
    const now = new Map(needsNow === '' ? [] : needsNow.split('\u0001').map((x) => {
      const at = x.lastIndexOf('=');
      return [x.slice(0, at), Number(x.slice(at + 1))] as const;
    }));
    const started = startedNeeding(needsBefore.current, now);
    needsBefore.current = now;
    if (started.length === 0) return;
    setWs((w) => {
      const open = { ...w.open };
      for (const id of started) delete open[id];
      return { ...w, open };
    });
  }, [needsNow]);

  // A run ended, or stopped working (a chat's turn ended, where /create-agents writes its files and the chat stays open):
  // E13 again, the files decide whether its project is framework ready now (api.md §14.3).
  const runStates = groups.flatMap((g) => g.rows.map((r) => `${runKey(g.project.id, r.summary.id)}=${
    r.state === 'finished' || r.state === 'stopped' ? 'ended' : r.state === 'waiting' ? 'waiting' : 'working'}`)).join('\u0001');
  const statesBefore = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    const pairs = runStates ? runStates.split('\u0001').map((x) => x.split('=')) : [];
    const before = statesBefore.current;
    statesBefore.current = new Map(pairs.map(([id, st]) => [id, st]));
    if (!server || before === null) return;
    // A run first listed already waiting or ended (a chat whose first turn ended before E33 listed it) worked before.
    const changed = (id: string, st: string) => {
      const was = before.get(id);
      return was === undefined ? st !== 'working' : was !== st && was !== 'ended' && st !== 'working';
    };
    // A run that left the list went to History (api.md §17.1): it ended, as far as this rule is concerned.
    const now = new Set(pairs.map(([id]) => id));
    const left = [...before].some(([id, was]) => !now.has(id) && was !== 'ended');
    if (!left && !pairs.some(([id, st]) => changed(id, st))) return;
    readProjects(server).catch(() => {});
  }, [server, runStates, readProjects]);

  // ---- New run's project: readiness (api.md §14.4, moved here by §18.8) ----

  const newRunProject = newRun === null ? null : projectOf(newRun.project);
  /** Make framework ready (api.md §14.3): only what is missing, in order. No agents of its own: the /create-agents chat
   *  (E11, solo, framework full), which then opens. Framework not full: E23, only after E11 answered 200. A refusal
   *  throws the server's words and leaves the rest undone. */
  const makeReady = useCallback(async () => {
    if (!server || !newRunProject?.readiness) return;
    const id = newRunProject.id;
    const view = readinessView(newRunProject.framework, newRunProject.readiness, null);
    const chat = view.needsAgents
      ? await createRun(id, { template: 'solo', framework: 'full', parameters: { task: CREATE_AGENTS_TASK }, skipped: [] }, false)
      : null;
    // Refused, the panel stays open with the server's words; the chat's tab is open behind it.
    if (view.needsFull) await setFramework(server, id, 'full');
    if (chat !== null) setNewRun(null);
  }, [server, newRunProject, createRun, setFramework]);
  const fullProblem = frameworks.list?.find((f) => f.name === 'full')?.problem ?? null;

  /** A conflict handed to Claude: Just Claude in that repository's main folder (E11, template solo), then that chat
   *  opens. `repo`: another project's handle (api.md §19.12), its E13 project found by the folder run-started froze.
   *  The chat runs on the source run's frozen account (api.md §45.2, §45.6): a private run's work never moves to the
   *  work seat by itself. A run from before §45 names none; the server then resolves it. */
  const askClaude = useCallback(
    async (task: string, repo: string | null = null) => {
      const where = repo === null ? project : handleProject(repo, events, projects)?.id ?? null;
      if (where === null) throw new Error(`Tako no longer lists the project ${repo ?? ''}.`);
      const account = runAccount(events)?.id;
      await createRun(where, { template: 'solo', parameters: { task }, skipped: [], ...(account === undefined ? {} : { account }) });
    },
    [project, createRun, events, projects],
  );
  /** A repository of the open run by its E13 name: home, or another project by its handle (its badge, its section). */
  const repoName = useCallback(
    (repo: string | null) => (repo === null ? (project === null ? '' : projectName(project)) : handleProject(repo, events, projects)?.name ?? repo),
    [project, projectName, events, projects],
  );

  // A stage Tako ran is a conversation: its live text (E12) by turn; each turn's start and end opens E12 again (api.md §9.4).
  const isStage = selected !== null && block?.kind === 'stage' && !imported;
  // Pending again after a run again from a stage (api.md §30): its last execution is history now, not the current one.
  const rewound = selected !== null && rewoundSince(selected, events);
  const liveExec = isStage && !rewound ? shownExec(selected, events) : null;
  // Both only grow: their sum changes whenever either does.
  const liveAgain = selected && liveExec !== null ? liveReopens(selected, liveExec, events) + back : 0;
  const openLive = useCallback<OpenLiveText>(
    (after, onMessage) => (source && runId && selected && liveExec !== null
      ? source.liveText(runId, selected, liveExec, after, onMessage)
      : () => {}),
    [source, runId, selected, liveExec],
  );
  // Each stage's subagents under its card on the canvas (api.md §25.7); the open stage's from its view's live text.
  const subagents = useSubagentLines({
    source, runId: foldedId === undefined ? null : runId, graph, run, events, panel: selected && liveExec !== null ? { block: selected, exec: liveExec } : null,
    enabled: !building && !focus, full: conducted ? CONDUCTOR : null, again: back,
  });
  // A conducted run (api.md §34.6): each pipeline block's state inferred from the conductor's calls, and its calls to
  // agents not in the pipeline.
  const conductorCards = useMemo(() => (conducted ? subagents.children.get(CONDUCTOR) ?? [] : []), [conducted, subagents.children]);
  const inPipe = useMemo(
    () => (pipelineGraph ? inPipeline(pipelineGraph, values, hasStageAgents(events)) : () => true),
    [pipelineGraph, values, events],
  );
  const inferred = useMemo(() => (conducted && pipelineGraph && run ? inferStates({
    graph: pipelineGraph, events, cards: conductorCards, messages: subagents.fullMessages, values, wait: run.blocks.get(CONDUCTOR)?.wait ?? null,
  }) : null), [conducted, pipelineGraph, run, events, conductorCards, subagents.fullMessages, values]);
  /** The pipeline's blocks as drawn: a conducted run's inferred, else as folded. */
  const shownRun = useMemo((): RunView | null => (run && inferred ? {
    status: run.status,
    blocks: new Map([...run.blocks].map(([id, v]) => {
      const i = inferred.get(id);
      return [id, i ? { ...v, status: i.status, wait: null, answered: null } : v];
    })),
  } : run), [run, inferred]);
  const extras = conductorCards.filter((c) => c.parent === null && !inPipe(c.agent)).length;
  /** The conductor's flow, placed once per change of its calls, not on every render. */
  const happenedFlow = useMemo(() => (conducted ? placeFlow(flowOf(conductorCards, inPipe)) : null), [conducted, conductorCards, inPipe]);
  /** A conducted run's two sides (api.md §34.6): the pipeline, or what happened; per run, the pipeline first. */
  const [side, setSide] = useState<{ run: string | null; happened: boolean }>({ run: null, happened: false });
  const happened = conducted && side.happened && side.run === runId;
  /** A side shown takes the main area: the full-width chat gives way to it, its panel at the side. */
  const showSide = (h: boolean) => {
    setSide({ run: runId, happened: h });
    if (focus) setExpanded(false);
  };
  /** Asked to bring the conductor's open question into view: a gate's chip or card clicked. */
  const [askAt, setAskAt] = useState<number | undefined>(undefined);
  /** Opens the conductor's chat at a call's card (null: at its open question, if any, else its newest line). */
  const openConductor = useCallback((key: string | null, byKey = false) => {
    select(CONDUCTOR, byKey);
    if (key !== null) subagents.show(CONDUCTOR, key);
    else setAskAt(Date.now());
  }, [select, subagents.show]);
  // The full-width chat's flow band (api.md §34.2): its stage's calls, open unless closed for this tab.
  const [closedBands, setClosedBands] = useState<ReadonlySet<string>>(() => readClosedBands());
  const bandCards = useMemo(() => (selected ? subagents.children.get(selected) ?? [] : []), [selected, subagents.children]);
  const bandFlow = useMemo(
    () => (bandCards.length > 0 ? placeFlow(flowOf(bandCards, selected === CONDUCTOR && conducted ? inPipe : undefined)) : null),
    [bandCards, selected, conducted, inPipe],
  );
  const bandKey = `${loaded?.id ?? ''}#${selected ?? ''}`;
  const openBand = useCallback((open: boolean) => setClosedBands((was) => {
    const next = new Set(was);
    if (open) next.delete(bandKey);
    else next.add(bandKey);
    keepClosedBands(next);
    return next;
  }), [bandKey]);
  // Show flow (api.md §34.2): open or closed per stage, a per-tab choice like open groups.
  const [openFlows, setOpenFlows] = useState<ReadonlySet<string>>(() => readOpenFlows());
  const toggleFlow = useCallback((id: string, open: boolean) => {
    const key = `${loaded?.id ?? ''}#${id}`;
    setOpenFlows((was) => {
      const next = new Set(was);
      if (open) next.add(key);
      else next.delete(key);
      keepOpenFlows(next);
      return next;
    });
  }, [loaded]);
  const runFlows = useMemo(() => {
    if (!loaded) return new Set<string>();
    if (pipelineGraph?.pipeline === 'solo') return new Set(leafBlocks(pipelineGraph.blocks).map((b) => b.id));
    return new Set([...openFlows].flatMap((k) => (k.startsWith(`${loaded.id}#`) ? [k.slice(loaded.id.length + 1)] : [])));
  }, [loaded, pipelineGraph, openFlows]);

  const chosenProject = projectOf(project);
  const pipeline = graph?.pipeline ?? loaded?.start?.pipeline ?? null;
  /** The open run's other projects, from its run-started (api.md §19.2). */
  const otherHere = useMemo(() => startedProjects(events, projects), [events, projects]);
  /** Where the run works (api.md §11.1): its worktree while the branch exists, else the main folder once started.
   *  The main folder's branch is not in the API, so it is not named. */
  const where = worktree
    ? (worktree.removed ? null : `worktree · ${worktree.branch}`)
    : run && run.status !== 'ready' && !imported ? (otherHere.length > 0 ? 'main folders' : 'main folder') : null;
  /** A run with worktrees in several repos (api.md §19.11) names each repo whose branch exists, the branches as tooltip. */
  const kept = worktrees.filter((w) => !w.removed);
  const whereShown = worktrees.length > 1
    ? (kept.length === 0 ? null : {
        text: `${kept.length === 1 ? 'worktree' : 'worktrees'} · ${kept.map((w) => repoName(w.project)).join(', ')}`,
        title: kept.map((w) => `${repoName(w.project)}: ${w.branch}`).join('\n'),
      })
    : where === null ? null : { text: where, title: where };
  /** The other runs that ended, and their results: one more of them may have changed the main folder (E20 again). */
  const othersEnded = useMemo(
    () => runs.filter((r) => r.id !== runId && (r.state === 'finished' || r.state === 'stopped'))
      .map((r) => `${r.id}:${r.state}:${r.worktrees.map((w) => w.state).join(',')}`).join(' '),
    [runs, runId],
  );
  const again = imported ? readyAgain(runs, pipeline) : null;
  /** Turn 1 of a chat, or of the run's one stage, was sent the run's task (api.md §9.3). */
  const firstMessage = block?.kind === 'stage' && (block.interactive || single?.id === block.id) && block.inputs.some((i) => i.ref === 'task')
    ? taskOf(events)
    : null;
  /** E16's own conditions the page can see (api.md §10.4); the server checks the rest. */
  const continues = (v: BlockView | undefined) => v?.status === 'done' && (run?.status === 'waiting' || run?.status === 'finished')
    && ![...(run?.blocks.values() ?? [])].some((x) => x.chat)
    && !gone(worktrees.find((w) => w.project === (v.project ?? null))) && !byHand;
  const canContinue = continues(blockView);
  /** After a merge the chat goes on in a new round (api.md §42.7): the round it starts in `p`'s tree (null: home), and
   *  how to get there (its stage's panel, message box open); null where E16 would not take it (a stopped run). */
  const afterMerge = (p: string | null): { round: number; go: () => void } | null => {
    const w = worktrees.find((x) => x.project === p);
    if (!graph || w?.state !== 'merged' || !w.removed) return null;
    const stage = continueBlock(events, stageIds(graph.blocks), p, loaded?.resume ?? null);
    if (stage === null || !continues(run?.blocks.get(stage))) return null;
    return {
      round: nextRound(earlierRounds(events, p)),
      go: () => {
        select(stage);
        setComposeFor(stage);
      },
    };
  };
  /** The header's Continue chatting: the first merged tree that can go on, home first. */
  const headContinue = worktrees.map((w) => afterMerge(w.project)).find((x) => x !== null) ?? null;
  /** The open stage's tree was merged: its Continue and Send start the next round. */
  const stageRound = blockView && worktrees.find((w) => w.project === (blockView.project ?? null))?.state === 'merged'
    ? nextRound(earlierRounds(events, blockView.project ?? null)) : null;

  /** The run whose working turn holds project `p`'s main tree (api.md §10.1, §11.2, §19.5): the open run if it works there
   *  (its home, or a second repo of its chat) and a block of it works or a chat of it waits on a tool; another main-tree
   *  run if E33 says it is running there, at home or as a second repo. A chat on "your turn" holds nothing; a run in its own
   *  worktree never holds a main tree. */
  const busyIn = (p: string): string | null => {
    const openHolds = (p === project || otherHere.some((o) => projects.find((q) => q.id === p)?.path === o.path))
      && run && loaded && worktree === null
      && (run.status === 'running' || [...run.blocks.values()].some((v) => v.wait?.reason === 'tool'));
    if (openHolds) return loaded.id;
    for (const g of allRuns ?? []) {
      const r = g.runs.find((x) => !(g.id === project && x.id === runId) && x.state === 'running' && x.worktrees.length === 0
        && (g.id === p || x.projects.includes(p)));
      if (r) return r.id;
    }
    return null;
  };

  /** A tab's other projects: the open run's from its log, any other's from E33's row. */
  const otherOf = useCallback((t: Tab) => {
    if (t.kind !== 'run') return [];
    if (t.project === project && t.run === runId) return otherHere;
    return rowProjects(rowsOf(t.project).find((r) => r.summary.id === t.run)?.summary.projects ?? [], projects);
  }, [project, runId, otherHere, rowsOf, projects]);

  /** The project E33 lists a run under, `first` if it lists it there too. A busy run may be another project's: a multi-repo
   *  chat holds that main folder too (api.md §19.5). Not listed: `first`. */
  const listedUnder = (id: string, first: string) =>
    [...(allRuns ?? [])].sort((a, b) => Number(b.id === first) - Number(a.id === first)).find((p) => p.runs.some((r) => r.id === id))?.id ?? first;

  /** A tab's status sign: the active run's from its fold, any other's from E33's row; none for a run not listed. */
  const activeSign = run && graph
    ? runStatus({ state: run.status, waits: foldedWaits(run), worktrees: results, problems: 0, home: project === null ? undefined : homeHandle(project), pause, held: stopped }, blockNamer(graph))
    : null;
  const signOf = useCallback((t: Tab): TabSign | null => {
    if (t.kind !== 'run') return null;
    if (t.project === project && t.run === runId && activeSign) return activeSign;
    return rowsOf(t.project).find((r) => r.summary.id === t.run)?.status ?? null;
  }, [project, runId, activeSign, rowsOf]);
  /** A tab's ticket: the open run's from its log, any other's from E33's row (api.md §26.7). */
  const ticketOf = useCallback((t: Tab) => {
    if (t.kind !== 'run') return null;
    if (t.project === project && t.run === runId && loaded?.id === runId) return ticket;
    return rowsOf(t.project).find((r) => r.summary.id === t.run)?.summary.ticket ?? null;
  }, [project, runId, loaded, ticket, rowsOf]);

  /** A tab's run name (api.md §27.3): the open run's from its log, any other's from E33's row; null: none. */
  const nameOf = useCallback((t: Tab) => {
    // A run's Files tab is named by its run too (api.md §49.8).
    const run = t.kind === 'run' || t.kind === 'files' ? t.run : null;
    if (run === null) return null;
    if (t.project === project && run === runId && loaded?.id === runId) return name;
    return rowsOf(t.project).find((r) => r.summary.id === run)?.summary.name ?? null;
  }, [project, runId, loaded, name, rowsOf]);

  /** The schedule that started the open run (api.md §44.11), from its log. */
  const headSchedule = useMemo(() => scheduleOf(events), [events]);
  /** The header's status (api.md §42.8) as shown, and its picker. */
  const headOwn = project === null ? null : shownStatus(ownState, listOf(project));
  const headKey = project !== null && loaded ? runKey(project, loaded.id) : null;
  const headPicker = picker !== null && picker.where === 'head' && picker.key === headKey;
  const toggleHeadPicker = () => setPicker((now) => (now?.where === 'head' && now.key === headKey || headKey === null ? null : { key: headKey, where: 'head' }));
  /** The header's priority picker (api.md §48.8): open for the run of `headKey`. */
  const [prioFor, setPrioFor] = useState<string | null>(null);
  const headPrio = prioFor !== null && prioFor === headKey;
  const closePrio = useCallback(() => setPrioFor(null), []);
  /** The header's To-dos chip opens or closes the run's panel, in one click. */
  const headTodos = todosFor?.kind === 'run' && todosShown;
  const toggleTodos = () => {
    if (project === null || runId === null) return;
    setAccountsOpen(false);
    setTodosFor(headTodos ? null : { kind: 'run', project, run: runId });
  };
  /** A click on a run row's "2 to-dos" opens that run with its To-dos panel, in one click (api.md §48.8). */
  const openRunTodos = (p: string, run: string) => {
    openRun(p, run);
    setAccountsOpen(false);
    setTodosFor({ kind: 'run', project: p, run });
  };
  /** "Can resume until …" (api.md §42.6): the server's `resume`, the row's (read every 5 s) before E2's; only while the
   *  folded status is set and not the last, so a change shows with its event. */
  const headResume: Resume | null = ownState === null || ownState.end || project === null || !loaded
    ? null
    : rowsOf(project).find((r) => r.summary.id === loaded.id)?.summary.resume ?? loaded.resume;
  /** A tab's own status (api.md §42.8): the open run's from its log, any other's from E33's row; null: none. */
  const statusOf = useCallback((t: Tab) => {
    if (t.kind !== 'run') return null;
    const own = t.project === project && t.run === runId && loaded?.id === runId
      ? shownStatus(ownState, listOf(t.project))
      : rowsOf(t.project).find((r) => r.summary.id === t.run)?.own ?? null;
    return own === null ? null : { label: own.label, title: statusTitle(own) };
  }, [project, runId, loaded, ownState, listOf, rowsOf]);

  /** E42 from the run header (api.md §27.2): the name changes when its run-renamed arrives, as after E41. */
  const renameRun = useCallback(async (typed: string) => {
    if (!source || !loaded) return;
    keepRun();
    const trimmed = typed.trim();
    await source.rename(loaded.id, trimmed === '' ? null : trimmed);
    followAgain.current?.();
    void refreshRuns();
  }, [source, loaded, keepRun, refreshRuns]);

  /** E43 answered (api.md §27.4): the builder tab now names the new name and starts from the answer; what still names the
   *  old name is said there. */
  const pipeRenamed = useCallback((p: string, old: string, file: TemplateRenamed) => {
    const to: TabAddress = { kind: 'pipeline', project: p, name: file.name };
    const { stillNamed, ...rest } = file;
    initials.current.set(tabKey(to), rest);
    setWs((w) => renameInOrder(renameTab(w, { kind: 'pipeline', project: p, name: old }, to), p, old, file.name));
    const items = stillNamedItems(stillNamed);
    setPipeNote(items === null ? null : { key: tabKey(to), old, items });
    setMade((m) => (m?.project === p && m.name === old ? { project: p, name: file.name } : m));
    setPipelinesAgain((n) => n + 1);
    // A ready run whose start names the old name now shows its problem (api.md §27.4).
    void refreshRuns();
  }, [refreshRuns]);

  /** The tab the open panel's chat belongs to: the run loaded, not one being switched to. */
  const unsentKey = loaded && loadedProject !== null ? tabKey({ kind: 'run', project: loadedProject, run: loaded.id }) : null;
  /** The whole-run diff's comments (research idea #1): each file's go to a stage that is done, as a chat (E16). */
  const commentStages = graph && run && imported === null ? stageIds(graph.blocks).filter((id) => run.blocks.get(id)?.status === 'done') : [];
  const resultComments: ResultComments = {
    key: unsentKey,
    stages: commentStages,
    target: (path, p) => changedBy(events, path, p, commentStages),
    blocked: resultSendBlocked(run?.status ?? null, byHand, [...(run?.blocks.values() ?? [])].some((v) => v.chat)),
    onSend: sendToStage,
    handle: (p) => p ?? (loadedProject === null ? '' : homeHandle(loadedProject)),
  };
  // Accounts… takes the side panel's place while open (api.md §45.11), as New run and Schedule… do; a focused chat stays
  // and Accounts… shows beside it, as Rules does, so the chip can switch it while Accounts… is open.
  const panel = !newRunOpen && !scheduleOpen && (!aside || focus) && !building && block && blockView && graph && loaded && (
    <DetailPanel
      key={block.id}
      block={block}
      view={blockView}
      events={events}
      source={loaded.source}
      runFile={graph.file}
      lineFile={lineFile(graph, block.id)}
      loops={loopsAround(graph, block.id)}
      exec={rewound ? null : latestFinishedExec(block.id, events)}
      inputs={withHandles(inputFiles(graph, block, events).map((i) => {
        // A diff from another project's worktree names that repo, as the result panel does (api.md §19.12).
        const from = findBlock(graph.blocks, i.block);
        const handle = from && i.kind === 'diff' && run ? blockProject(from, run.blocks.get(i.block) ?? { performer: null, project: null }, values) : null;
        return { ...i, repo: handle === null ? null : repoName(handle), project: handle };
      }), loadedProject === null ? '' : homeHandle(loadedProject))}
      prompt={promptOf(block.id, events)}
      imported={imported !== null}
      conversation={liveExec === null ? null : {
        exec: liveExec, open: openLive, reopen: liveAgain, firstMessage, canContinue,
        root: chosenProject?.path ?? null,
        repos: chosenProject ? chatRepos(chosenProject, events, projects) : undefined,
        unsent: unsentKey === null ? '' : unsent.current.get(unsentKey)?.get(block.id) ?? '',
        onUnsent: (text) => {
          if (unsentKey === null) return;
          const mine = unsent.current.get(unsentKey) ?? new Map<string, string>();
          if (text === '') mine.delete(block.id);
          else mine.set(block.id, text);
          if (mine.size === 0) unsent.current.delete(unsentKey);
          else unsent.current.set(unsentKey, mine);
        },
        onMessages: (m) => subagents.fromPanel(block.id, liveExec, m),
        showCard: subagents.showCard?.block === block.id ? subagents.showCard : null,
        showAsk: block.id === CONDUCTOR ? askAt : undefined,
        gates: conducted && block.id === CONDUCTOR && pipelineGraph ? leafBlocks(pipelineGraph.blocks).filter((b) => b.kind === 'gate').map((b) => b.id) : undefined,
        gone: goneState(worktrees.find((w) => w.project === (blockView.project ?? null))),
        compose: composeFor === block.id,
        startsRound: stageRound,
      }}
      commentsKey={unsentKey}
      diffTarget={diffShown?.block === block.id ? diffShown : null}
      rejectStops={block.kind === 'gate' && !rejectRetries(graph, block.id)}
      onRunAgain={run && !conducted && offersRunAgain(graph, events, block, run.status, imported !== null) ? (text, force) => runAgain(block.id, text, force) : null}
      attachmentUrl={attachmentUrl}
      layout={focus ? 'focus' : 'side'}
      loadFile={loadFile}
      sentFor={sentFor}
      actionError={actionError?.block === block.id ? shownError(actionError.message) : null}
      focusFirst={focusPanel}
      onClose={close}
      onExpand={() => setExpanded(true)}
      onBack={() => setExpanded(false)}
      onAnswer={answer}
      onContinue={continueChat}
      onInterrupt={interrupt}
      onType={keepRun}
    />
  );

  /** Pipelines and History groups: open by default, closed for this session. */
  const shelfOpen = (key: string) => !shelf.has(key);
  const toggleShelf = (key: string) => setShelf((s) => {
    const next = new Set(s);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  /** The ids of every project in E33, for the one own project order of Runs, Pipelines and History (api.md §33.2). */
  const allGroupIds = (allRuns ?? []).map((p) => p.id);
  /** "Default project order" in a group's ⋯ while an own order is set (api.md §33.7 #4). */
  const defaultOrder = ws.order.groups ? () => setWs((w) => setGroupOrder(w, null)) : undefined;
  /** A view's groups: those that need you first, then your own order; each head drags, or moves with Alt+Shift+↑/↓. */
  const groupList = <G,>(
    list: readonly G[], idOf: (g: G) => string, needs: (g: G) => boolean, render: (g: G, drag: { item: DragItem; handle: DragHandle }) => ReactNode,
  ) => {
    const shown = ownShown(list, idOf, needs, ws.order.groups);
    const ids = shown.map(idOf);
    const parts = shown.map(needs);
    const part = (id: string) => parts[ids.indexOf(id)];
    return (
      <Reorderable
        ids={ids}
        parts={parts}
        limitWords="Projects that need you stay on top"
        axis="y"
        onMove={(id, to) => setWs((w) => setGroupOrder(w, placeIn(ownOrder(allGroupIds, w.order.groups), ids, id, to, (o) => part(o) === part(id))))}
      >
        {(r) => (
          <>
            {shown.map((g) => render(g, { item: r.item(idOf(g)), handle: r.handle(idOf(g)) }))}
            <span aria-live="polite" className={styles.said}>{r.said}</span>
          </>
        )}
      </Reorderable>
    );
  };

  const sideHead = (
    <div className={styles.sideHead}>
      <h2>{viewWord(ws.view)}</h2>
      {ws.view === 'sessions' && server && (
        <button type="button" className={styles.refresh} onClick={() => setSessionsAgain((n) => n + 1)}>Refresh</button>
      )}
      {ws.view === 'snippets' && server && (
        <button type="button" className={styles.refresh} onClick={() => setNewSnippetAsked((n) => n + 1)}>New snippet</button>
      )}
      {server && ws.view !== 'sessions' && ws.view !== 'snippets' && ws.view !== 'spend' && (
        <button ref={addOpener} type="button" className={styles.addProjectButton} aria-expanded={addOpen} onClick={() => setAddOpen((o) => !o)}>+ Add project</button>
      )}
      {server && projects.length > 0 && (
        <button type="button" className={styles.newRun} onClick={() => openNewRun()}>New run</button>
      )}
    </div>
  );

  /** "Add projects" under the side head (api.md §35.4): siblings of the active tab's project. Open while none is listed. */
  const sideAdd = server && ws.view !== 'sessions' && ws.view !== 'snippets' && ws.view !== 'spend' && (addOpen || projects.length === 0) && (
    <AddProjects
      className={styles.sideAdd}
      projects={projects}
      next={project}
      folders={folders}
      onClose={projects.length > 0 ? () => setAddOpen(false) : undefined}
      onAdd={async (paths, by) => {
        if (by === 'siblings') return addListed(paths, by);
        await addProject(paths[0]);
        setAddOpen(false);
      }}
    />
  );

  // ---- Claude accounts (api.md §45.11) ----

  /** A stage's account on its card, by name, when it differs from the run's (api.md §45.11); with two or more accounts. */
  const cardAccount = useCallback((block: string): string | null => {
    if (!manyAccounts(accounts)) return null;
    const run = runAccount(events)?.id;
    const own = launchAccount(events, block) ?? frozenAccount(events, block)?.id;
    return run !== undefined && own !== undefined && own !== run ? accountLabel(accounts ?? [], own) : null;
  }, [accounts, events]);
  /** The account the active tab uses (E1/E33 row `account`): its usage block comes first. */
  const inUseAccount = runTab ? rowsOf(runTab.project).find((r) => r.summary.id === runTab.run)?.summary.account ?? null : null;
  /** Start's preset (api.md §45.2): the pipeline's saved account from E15, else the project's, else `default`. */
  const startKey = project !== null && pipeline !== null ? `${project}\u0000${pipeline}` : null;
  const manyStart = manyAccounts(accounts);
  useEffect(() => {
    // While the run is ready, not only while Start shows: the header's chip names Start's account too. Once per run and
    // pipeline: not again when Accounts… reads the list anew.
    if (!server || !ready || startKey === null || project === null || !manyStart) return;
    let live = true;
    server.templates(project, 'full').then(
      (list) => {
        const t = list.templates.find((x) => x.name === pipeline);
        if (live) setStartAccount({ key: startKey, account: t?.account ?? null });
      },
      () => live && setStartAccount({ key: startKey, account: null }),
    );
    return () => {
      live = false;
    };
  }, [server, ready, startKey, project, pipeline, manyStart]);
  const startPreset: Preset | null = startAccount !== null && startAccount.key === startKey
    ? presetAccount(startAccount.account, projectOf(project)?.account ?? null) : null;

  /** Accounts… from the usage line's ⋯, the rail and the run header's chip; `add`: its Add field opens, focused. */
  const openAccounts = (add: boolean) => {
    // The block panel comes back when Accounts… closes without taking the focus from its opener.
    setFocusPanel(0);
    setAccountsAddAsk((n) => (add ? n + 1 : accountsOpen ? n : 0));
    setTodosFor(null);
    setAccountsOpen(true);
  };
  /** The run header's chip (maintainer 2026-12-08): always there with E80's list, one account too. With two or more, a
   *  ready run's picks Start's account; a chat run's (Just Claude) its next message's, and the chat shows no picker of its
   *  own; a started pipeline run shows each stage's account, read-only ("mixed" as before). */
  const chatStage = graph && graph.pipeline === 'solo' && graph.blocks.length === 1 && graph.blocks[0].kind === 'stage' ? graph.blocks[0].id : null;
  const headerChat = server && manyAccounts(accounts) && !ready && !byHand && !imported ? chatStage : null;
  /** That chat's account for its next message (api.md §45.8); by project, run and block. */
  const [chatChoice, setChatChoice] = useState<{ key: string; id: string } | null>(null);
  const chatKey = project !== null && loaded && headerChat !== null ? `${project}\u0000${loaded.id}\u0000${headerChat}` : null;
  const chatAccounts = useMemo<ChatAccountChoice | null>(() => (chatKey === null || headerChat === null ? null : {
    block: headerChat,
    chosen: chatChoice?.key === chatKey ? chatChoice.id : undefined,
    choose: (id) => setChatChoice(id === undefined ? null : { key: chatKey, id }),
  }), [chatKey, headerChat, chatChoice]);
  const accountChip = (() => {
    if (!server || accounts === null || accounts.length === 0 || !graph || !loaded) return null;
    const add = () => openAccounts(true);
    const manage = () => openAccounts(false);
    if (manyAccounts(accounts) && ready && draft) {
      const preset = startPreset?.id ?? presetAccount(null, projectOf(project)?.account ?? null).id;
      const id = draft.account ?? preset;
      return (
        <AccountChip
          accounts={accounts} label={accountLabel(accounts, id)} checked={id} onAdd={add} onManage={manage}
          onPick={(to) => {
            // As Start's own picker: the preset is no change.
            const { account: _was, ...rest } = draft;
            setDraft(to === preset ? rest : { ...rest, account: to });
            keepRun();
          }}
        />
      );
    }
    if (chatAccounts) {
      const { block } = chatAccounts;
      const id = chatAccount(events, block, chatAccounts.chosen);
      const now = chatAccount(events, block, undefined);
      return (
        <AccountChip
          accounts={accounts} label={accountLabel(accounts, id)} checked={id} onAdd={add} onManage={manage}
          onPick={(to) => {
            // The next message goes there; the chat says it copies the conversation (api.md §45.8).
            chatAccounts.choose(to === now ? undefined : to);
            if (selected !== block) select(block);
          }}
        />
      );
    }
    // One account, or a started run: what it runs on, read-only; a removed account shows "(missing)".
    const started = startedChip(accounts, graph, events);
    return <AccountChip accounts={accounts} label={started.label} title={started.title} checked={started.checked} stages={started.stages} onAdd={add} onManage={manage} />;
  })();

  /** A line atop Runs opens Pipelines; a schedule's line also scrolls to its row and focuses it (api.md §46.3). */
  const openScheduleRow = (id: string | null) => {
    setView('pipelines');
    if (id !== null) setScheduleFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }));
  };
  // api.md §47.1, §47.3: each E33 answer moves the baseline; new keys give one banner, from the lock holder only, with
  // the bell on, and never while this page is visible and focused. A click goes where that row's or line's click goes.
  notice.current = (all: AllRuns) => {
    const now = needKeys(all);
    // Opened with `new=1` and the lock not granted yet: what opened the page stays new until an answer comes with it.
    if (newAwaitsLock.current && !holding.current) return;
    newAwaitsLock.current = false;
    const fresh = freshTargets(lastKeys.current, now);
    lastKeys.current = new Set(now.map((n) => n.key));
    if (fresh.length === 0 || !bell || notifier === null || !holding.current || notifier.permission() !== 'granted') return;
    if (document.visibilityState === 'visible' && document.hasFocus()) return;
    const words = (t: NeedTarget): string => {
      if (t.kind === 'schedules-file') return fileBannerWords(all.schedulesError ?? '');
      if (t.kind === 'schedule') {
        const s = all.schedules.find((x) => x.id === t.id);
        return s ? scheduleBannerWords(projectLabel(s.project), s.pipeline, scheduleNeedsWhy(s)) : t.id;
      }
      const p = all.projects.find((x) => x.id === t.project);
      const r = p?.runs.find((x) => x.id === t.run);
      if (!p || !r) return runLabel(t.run);
      const facts = { state: r.state, waits: r.waits, worktrees: r.worktrees, problems: r.problems, home: homeHandle(p.id), pause: r.pause };
      return `${projectLabel(p.id)} · ${runLabel(r.id, r.name)} · ${runStatus(facts, blockNamer(graphsRef.current.get(runKey(p.id, r.id)))).words}`;
    };
    notifier.show('Tako', bannerBody(fresh, words), fresh.map(targetId).join('\n'), () => {
      window.focus();
      // Several: the one the banner names, as a click on its row or line.
      const [t] = fresh;
      if (t.kind === 'run') openRun(t.project, t.run);
      else openScheduleRow(t.kind === 'schedule' ? t.id : null);
    });
  };
  // ---- Priority (api.md §48.8) ----

  /** The Priority filter of Runs and of Pipelines; null: All. */
  const runsPriority = ws.priority?.runs ?? null;
  const pipelinesPriority = ws.priority?.pipelines ?? null;
  const sortedByPriority = ws.sort === 'priority';
  /** The one check item in every group's ⋯, for the whole left list. */
  const sortByPriority = { on: sortedByPriority, onToggle: () => setWs((w) => setSortByPriority(w, w.sort !== 'priority')) };
  /** **Priority: All ▾** with All, High, Medium, Low, No priority; filtered, Clear on its own line. */
  const priorityFilterBox = (view: 'runs' | 'pipelines') => {
    const chosen = view === 'runs' ? runsPriority : pipelinesPriority;
    return (
      <>
        <select
          aria-label="Priority"
          value={chosen ?? ''}
          onChange={(ev) => {
            const value = PRIORITY_FILTERS.find((f) => f === ev.target.value) ?? null;
            setWs((w) => setPriorityFilter(w, view, value));
          }}
        >
          <option value="">Priority: All</option>
          {PRIORITY_FILTERS.map((f: PriorityFilter) => <option key={f} value={f}>{PRIORITY_FILTER_WORDS[f]}</option>)}
        </select>
        {/* Clear on its own line under the selects, so it is never cut. */}
        {chosen !== null && (
          <span className={styles.filterClear}>
            <button type="button" aria-label="Clear priority" onClick={() => setWs((w) => setPriorityFilter(w, view, null))}>Clear</button>
          </span>
        )}
      </>
    );
  };

  const runsView = (
    <>
      {/* Schedules that need you (api.md §46.3): one line each, above the groups; never hidden by the status filter. */}
      {(schedulesNeeding.length > 0 || scheduleFacts.error !== null) && (
        <ul aria-label="Schedules waiting for you" className={styles.scheduleNeeds}>
          {scheduleFacts.error !== null && (
            <li>
              <button type="button" className={styles.runWaiting} onClick={() => openScheduleRow(null)}>
                <StatusText status={scheduleFileStatus(scheduleFacts.error)} />
              </button>
            </li>
          )}
          {schedulesNeeding.map((s) => (
            <li key={s.id}>
              <button type="button" className={styles.runWaiting} onClick={() => openScheduleRow(s.id)}>
                <StatusText status={scheduleNeedsStatus(s, projectLabel(s.project))} />
              </button>
              {/* Not installed: the fix in one click, E77 on as the Schedules row's Install again sends it. */}
              {!s.installed && server && (
                <div className={styles.scheduleFix}>
                  <button
                    type="button"
                    aria-label={`Install again ${s.pipeline} · ${projectLabel(s.project)}`}
                    aria-busy={(lineInstall?.id === s.id && lineInstall.sending) || undefined}
                    onClick={() => {
                      if (lineInstall?.sending) return;
                      setLineInstall({ id: s.id, sending: true, error: null });
                      server.schedules.switch(s.id, true).then(
                        (a) => setLineInstall({ id: s.id, sending: false, error: a.on && !a.installed ? a.error : null }),
                        (err: unknown) => setLineInstall({ id: s.id, sending: false, error: message(err) }),
                      ).finally(() => {
                        void refreshRuns();
                        readSchedules();
                      });
                    }}
                  >
                    Install again
                  </button>
                  {lineInstall?.id === s.id && lineInstall.error !== null && <p role="alert">{lineInstall.error}</p>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {/* Your own status (api.md §42.8): one choice at a time. Filtered, every group head stays with its `! N`, and a run
          that needs you stays in view whatever its status: a wait never hides behind a filter. */}
      <div className={styles.statusFilter}>
        <select
          aria-label="Status"
          value={statusFilter ?? ''}
          onChange={(ev) => {
            const value = ev.target.value;
            setWs((w) => {
              const { filter: _, ...rest } = w;
              return value === '' ? rest : { ...rest, filter: value };
            });
          }}
        >
          <option value="">Status: All</option>
          {(statusChoices ?? (statusFilter !== null && statusFilter !== NO_STATUS ? [statusFilter] : [])).map((c) => (
            <option key={c} value={c}>{c} ({countOf(c)})</option>
          ))}
          <option value={NO_STATUS}>No status ({countOf(NO_STATUS)})</option>
        </select>
        {statusFilter !== null && (
          <>
            <span aria-hidden="true">·</span>
            <button type="button" onClick={() => setWs((w) => {
              const { filter: _, ...rest } = w;
              return rest;
            })}
            >
              Clear
            </button>
          </>
        )}
        {/* Priority (api.md §48.8): combines with Status, both must match. */}
        {priorityFilterBox('runs')}
      </div>
      {/* Sort by priority is on (api.md §48.8): said at the head of Runs, Off one click away. */}
      {sortedByPriority && (
        <p className={styles.statusFilter}>
          Sorted by priority <span aria-hidden="true">·</span>
          <button type="button" onClick={() => setWs((w) => setSortByPriority(w, false))}>Off</button>
        </p>
      )}
      {statusFilter !== null && countOf(statusFilter) === 0 && <p className={styles.statusEmpty}>{noMatchWords(statusFilter)}</p>}
      {moved !== null && (
        <p role="status" className={styles.movedNote}>
          {runName(moved.id)} moved to History ·{' '}
          <button type="button" onClick={() => undoMoved(moved.project, moved.id)}>Undo</button>
          {shownError(moved.error) && <span className={styles.movedError}> {moved.error}</span>}
        </p>
      )}
      {groupList(groups
        .filter((g) => g.rows.length > 0 || g.project.unreadable.length > 0 || (projectOf(g.project.id)?.orphans.count ?? 0) > 0)
        .map((g) => (statusFilter === null && runsPriority === null ? g : {
          // A run that needs you stays in view whatever the filters (api.md §42.8, §48.8).
          ...g, all: g.rows.map((r) => r.summary.id),
          rows: g.rows.filter((r) => r.status.needsYou || (matchesFilter(statusFilter, r.own) && matchesPriority(runsPriority, r.summary.priority))),
        }))
        // Filtered by priority, a group with no match hides (api.md §48.8); the rail keeps its `! N`.
        .filter((g) => runsPriority === null || g.rows.length > 0),
      (g) => g.project.id, (g) => g.needs > 0, ({ project: p, rows, needs, all }, drag) => (
        <SideGroup
          key={p.id}
          drag={drag}
          onSortByActivity={ws.order.runs?.[p.id] ? () => setWs((w) => setRowOrder(w, 'runs', p.id, null)) : undefined}
          onDefaultOrder={defaultOrder}
          sortByPriority={sortByPriority}
          name={p.name}
          label={projectLabel(p.id)}
          path={p.path}
          count={rows.length}
          needs={needs + scheduleNeedsIn(p.id)}
          open={groupOpen(ws.open[p.id], needs, p.id === project, hasLive(rows.map((r) => r.state), rows.map((r) => r.own)))}
          onToggle={() => {
            const now = groupOpen(ws.open[p.id], needs, p.id === project, hasLive(rows.map((r) => r.state), rows.map((r) => r.own)));
            setWs((w) => ({ ...w, open: { ...w.open, [p.id]: !now } }));
          }}
          onNew={() => openNewRun(p.id)}
          onRemove={() => removeProject(p.id)}
          onChanges={() => openChanges(p.id)}
        >
          <RunRows
            rows={rows} all={all} order={ws.order.runs?.[p.id]} onOrder={(list) => setWs((w) => setRowOrder(w, 'runs', p.id, list))} sorted={sortedByPriority}
          >
            {(shown, drag) => (
              <ul aria-label={`Runs in ${projectLabel(p.id)}`} className={styles.runList}>
                {shown.map(({ summary: r, status, cost, archive, own }) => {
                  const key = runKey(p.id, r.id);
                  const hint = resumeHint(r.resume, new Date());
                  return (
                    // The note is the row's tooltip (api.md §42.8): on the row, so the name keeps its own.
                    <li key={r.id} className={styles.rowWithAction} title={own?.note ?? undefined} {...drag.item(r.id)} {...drag.handle(r.id)}>
                      <button
                        type="button"
                        className={status.needsYou ? styles.runWaiting : undefined}
                        aria-current={p.id === project && r.id === runId ? 'true' : undefined}
                        onClick={(ev) => (ev.target instanceof Element && ev.target.closest('[data-row-todos]') ? openRunTodos(p.id, r.id) : openRun(p.id, r.id))}
                        onDoubleClick={() => openRun(p.id, r.id, true)}
                      >
                        <span className={styles.runName}>
                          <RunName id={r.id} name={r.name} className={styles.runId} />
                          <OtherBadges projects={rowProjects(r.projects, projects)} small />
                        </span>
                        {/* Status words below the name; cost and age right of it. Their " · " stays in the text, hidden on screen. */}
                        <span className={styles.runMeta}>
                          {/* The priority word first, in its colour (api.md §48.8); on a row that needs you, after the wait,
                              so the wait leads. The name keeps the whole first line. */}
                          {r.priority && !status.needsYou && <><PriorityWord level={r.priority} />{' · '}</>}
                          {r.ticket && <><SmallTicket ticket={r.ticket} state />{' '}</>}
                          {/* Your own status first, in the text colour; a removed one in italics (api.md §42.8). */}
                          {own && (
                            <>
                              <span className={`${statusStyles.label} ${own.removed ? statusStyles.removed : ''}`} title={statusTitle(own)}>{own.label}</span>
                              {' · '}
                            </>
                          )}
                          {r.imported !== null && 'imported · '}
                          {/* api.md §45.11: the account in use on the status line, only when not the default, so it stands out. */}
                          {manyAccounts(accounts) && r.account !== null && r.account !== DEFAULT_ACCOUNT && (
                            <span className={styles.rowAccount} data-row-account>{accountLabel(accounts ?? [], r.account)} · </span>
                          )}
                          {/* A scheduled run (api.md §44.11): a clock mark and its words, muted. */}
                          {r.schedule && (
                            <span className={scheduleStyles.scheduled}><span aria-hidden="true">{CLOCK}</span> {scheduledWords(r.schedule)} · </span>
                          )}
                          <StatusText status={status} />
                          {r.priority && status.needsYou && <>{' · '}<PriorityWord level={r.priority} /></>}
                          {hint !== null && <span className={statusStyles.headLine}> · {hint}</span>}
                          {/* The open to-dos at the end, muted; a click on them opens the run with its To-dos (api.md §48.8). */}
                          {todosRowWords(r.todos) !== null && <> · <span className={priorityStyles.todosWords} data-row-todos>{todosRowWords(r.todos)}</span></>}
                          <span className={styles.sep}> · </span>
                        </span>
                        <span className={styles.runCost}>{cost === null ? 'cost unknown' : formatCost(cost)}</span>
                        {r.updated !== null && (
                          <span className={styles.runAge} title={r.updated}>
                            <span className={styles.sep}> · </span>{ageWords(r.updated, Date.now())}
                          </span>
                        )}
                      </button>
                      <span className={styles.rowActions}>
                        {/* One click opens the picker (api.md §42.8); the rest of the row still opens the tab. */}
                        <button
                          type="button"
                          className={styles.rowAction}
                          aria-label={`${r.status === null ? 'Set status' : 'Status'} of ${r.id}`}
                          aria-expanded={picker?.key === key && picker.where === 'row'}
                          data-status-opener
                          onClick={() => setPicker((now) => (now?.key === key && now.where === 'row' ? null : { key, where: 'row' }))}
                        >
                          {r.status === null ? 'Set status' : 'Status'}
                        </button>
                        {/* Only when E31 would take it (api.md §17.2): ready, or ended with no result to merge. */}
                        {archive && (
                          <button
                            type="button"
                            className={styles.rowAction}
                            aria-label={`Archive ${r.id}`}
                            disabled={archiving === key}
                            onClick={() => archiveRun(p.id, r.id)}
                          >
                            Archive
                          </button>
                        )}
                      </span>
                      {picker?.key === key && picker.where === 'row' && (
                        <StatusPicker
                          runLabel={runLabel(r.id, r.name)}
                          project={p.id}
                          projectName={projectLabel(p.id)}
                          status={r.status}
                          lists={statusLists}
                          onRead={readStatuses}
                          onSet={(id, note) => setRunStatus(p.id, r.id, id, note)}
                          onSaveList={saveStatuses}
                          usedBy={(id, scope) => statusUsers(p.id, id, scope)}
                          onClose={closePicker}
                        />
                      )}
                      {archiveError?.key === key && shownError(archiveError.message) && <p role="alert" className={styles.rowError}>{archiveError.message}</p>}
                    </li>
                  );
                })}
                {p.unreadable.map((text) => (
                  <li key={text} className={styles.unreadable}>{text}</li>
                ))}
              </ul>
            )}
          </RunRows>
          {/* Worktrees and branches whose run folder is gone (E13 `orphans`): the project's, under its runs (api.md §27.5). */}
          {(projectOf(p.id)?.orphans.count ?? 0) > 0 && <Leftovers key={`leftovers:${p.id}`} {...projectOf(p.id)!.orphans} />}
        </SideGroup>
      ))}
    </>
  );

  /** The Schedules group (api.md §44.11): every project's, at the top of the Pipelines view. */
  const scheduleList = server && (
    <ScheduleList
      schedules={schedules.list}
      error={shownError(schedules.error) ? schedules.error : null}
      projectName={projectLabel}
      statusOf={(p, run) => rowsOf(p).find((r) => r.summary.id === run)?.status ?? null}
      onOpenRun={(p, run) => openRun(p, run)}
      onEdit={(s) => openSchedule(s.project, s.pipeline, s)}
      onSwitch={async (id, on) => {
        try {
          return await server.schedules.switch(id, on);
        } finally {
          readSchedules();
        }
      }}
      onDelete={async (id) => {
        await server.schedules.remove(id);
        readSchedules();
      }}
      focus={scheduleFocus}
    />
  );
  const pipelinesView = server && groupList(allRuns ?? [], (p) => p.id, () => false, (p, drag) => {
    const key = `pipelines:${p.id}`;
    const framework = projectOf(p.id)?.framework ?? 'full';
    const current = building?.project === p.id ? building.name : made?.project === p.id ? made.name : null;
    const marks = pipelineMarks[p.id];
    // Filtered by priority, a group with no match hides (api.md §48.8); kept mounted, so its list is still read.
    const noMatch = pipelinesPriority !== null && marks !== undefined
      && !Object.values(marks.entries).some((e) => matchesPriority(pipelinesPriority, e.priority));
    return (
      <SideGroup
        key={p.id} name={p.name} label={projectLabel(p.id)} path={p.path} count={null} needs={0} open={shelfOpen(key)} onToggle={() => toggleShelf(key)}
        onRemove={() => removeProject(p.id)} onChanges={() => openChanges(p.id)} drag={drag} onDefaultOrder={defaultOrder}
        onSortByActivity={ws.order.pipelines?.[p.id] ? () => setWs((w) => setRowOrder(w, 'pipelines', p.id, null)) : undefined} sortWords="Default order"
        sortByPriority={sortByPriority} hidden={noMatch}
      >
        <PipelineList
          server={server}
          project={p.id}
          marks={marks}
          readMarks={() => readMarks(p.id)}
          priorityFilter={pipelinesPriority}
          sorted={sortedByPriority}
          onPriority={(name, level) => setPipelinePriority(p.id, name, level)}
          todosOpen={todosShown && todosFor?.kind === 'pipeline' && todosFor.project === p.id ? todosFor.name : null}
          onTodos={(name) => {
            setAccountsOpen(false);
            setTodosFor((now) => (now?.kind === 'pipeline' && now.project === p.id && now.name === name ? null : { kind: 'pipeline', project: p.id, name }));
          }}
          onFiles={() => openFiles(p.id, null)}
          framework={framework}
          again={`${pipelinesAgain}`}
          current={current}
          order={ws.order.pipelines?.[p.id]}
          onOrder={(names) => setWs((w) => setRowOrder(w, 'pipelines', p.id, names))}
          onNames={(names) => setWs((w) => pruneRows(w, 'pipelines', new Map([[p.id, names]])))}
          onOpen={(t: Template) => openPipeline(p.id, t.name)}
          onKeep={(t: Template) => openPipeline(p.id, t.name, true)}
          onRun={(name) => openNewRun(p.id, name)}
          onSchedule={(name) => openSchedule(p.id, name, null)}
          scheduled={(name) => pipelineScheduled(schedules.list, p.id, name)}
          onAccount={(name, account) => pipelineAccountSaved(p.id, name, account)}
          projectAccount={projectOf(p.id)?.account ?? null}
          onArchived={(gone) => {
            // A builder tab showing it closes (api.md §17.7); the lists are read again.
            closeWhere((t) => t.kind === 'pipeline' && t.project === p.id && gone.names.includes(t.name));
            if (made?.project === p.id && gone.names.includes(made.name)) setMade(null);
            setPipelinesAgain((n) => n + 1);
            void refreshRuns(); // History's count (E33)
          }}
        />
        {p.history.pipelines > 0 && (
          <p className={styles.inHistoryNote}>
            {p.history.pipelines} archived ·{' '}
            <a
              href="#history"
              onClick={(ev) => {
                ev.preventDefault();
                setView('history');
              }}
            >
              in History
            </a>
          </p>
        )}
        <NewPipeline onCreate={(name, purpose) => newPipeline(p.id, name, purpose)} />
      </SideGroup>
    );
  });

  const historyView = server && groupList((allRuns ?? []).filter((p) => p.history.runs + p.history.pipelines > 0), (p) => p.id, () => false, (p, drag) => {
    const key = `history:${p.id}`;
    return (
      <SideGroup
        key={p.id}
        drag={drag}
        onDefaultOrder={defaultOrder}
        name={p.name}
        label={projectLabel(p.id)}
        path={p.path}
        count={p.history.runs + p.history.pipelines}
        needs={0}
        open={shelfOpen(key)}
        onToggle={() => toggleShelf(key)}
        onRemove={() => removeProject(p.id)}
        onChanges={() => openChanges(p.id)}
      >
        <HistoryList
          server={server}
          source={server.runs(p.id)}
          project={p.id}
          home={homeHandle(p.id)}
          again={`${pipelinesAgain}:${historyAgain}:${p.history.runs}:${p.history.pipelines}`}
          current={p.id === project ? runId : null}
          pollMs={pollMs}
          others={(ids) => rowProjects(ids, projects)}
          onOpen={(id) => openRun(p.id, id)}
          onKeep={(id) => openRun(p.id, id, true)}
          restoreRun={(id) => historyAction(p.id, id, (s) => s.restore(id))}
          onPipelineRestored={() => {
            setPipelinesAgain((n) => n + 1);
            void refreshRuns();
          }}
        />
      </SideGroup>
    );
  });

  /** Every E13 project, the one Claude Code used last first (api.md §27.5): a project with sessions may have no `.tako/`. */
  const sessionsView = server && sessionOrder(projects).map((p) => (
    <SideGroup
      key={p.id}
      name={p.name}
      label={p.label}
      path={p.path}
      count={null}
      needs={0}
      open={sessionsOpen.has(p.id)}
      onToggle={() => setSessionsOpen((s) => {
        const next = new Set(s);
        if (!next.delete(p.id)) next.add(p.id);
        return next;
      })}
      onChanges={() => openChanges(p.id)}
    >
      <ImportSessions
        key={`sessions:${p.id}`}
        load={(all) => server.sessions(p.id, all)}
        again={sessionsAgain}
        onImport={(id, as) => importSession(p.id, id, as)}
        onOpenRun={(id) => openRun(p.id, id)}
        href={(id) => runHref(p.id, id)}
        onOpenPipeline={(n) => openPipeline(p.id, n)}
        pipelineHref={(n) => tabHref({ kind: 'pipeline', project: p.id, name: n })}
      />
    </SideGroup>
  ));

  /** The Snippets view's project (api.md §39.4): New run's chosen one while New run shows, else the active tab's. */
  const snippetProject = newRunOpen && newRun ? newRun.project : project;
  const savedSnippet = useCallback(() => setSnippetsAgain((n) => n + 1), []);
  const snippetHub = useMemo<SnippetHub | null>(
    () => (server ? { api: server.snippets, project, run: runId, projectName: projectLabel, last: lastSnippetBox, boxes: snippetBoxes, saved: savedSnippet } : null),
    [server, project, runId, projectLabel, savedSnippet],
  );
  /** The focused stage's strip: with one block it is one wait chip, which sits at the run header's row 2 right end
   *  (maintainer 2026-12-09); with several it stays the line of stage chips under the header. */
  const stripInHead = !building && focus && !!graph && !!run && leafBlocks(graph.blocks).length === 1;
  /** Row 2's chip already says the run's wait ("! work · your turn"): row 1 then shows no second pill for it
   *  (maintainer 2026-12-09). A conducted run's chip is a guess, so its pill stays. */
  const waitInChip = stripInHead && !inferred && openWaits.length > 0
    && openWaits.every((w) => w.block === leafBlocks(graph.blocks)[0]?.id);
  const stripSelect = (id: string) => {
    // A conducted run's block opens the conductor's chat at its call; its gate, at the question.
    if (inferred && id !== CONDUCTOR) openConductor(inferred.get(id)?.card?.key ?? null);
    else select(id);
    setExpanded(true); // a chip keeps the focus layout
  };
  const withPanel = aside
    || (building ? newRunOpen || scheduleShown : (block && !focus) || showStart || newRunOpen || showResult || showRules || scheduleShown);
  /** Any panel beside the run (a stage, Start, the result, Rules, Accounts, To-dos): the header's row 2 then drops its
   *  quiet text (maintainer 2026-12-09). */
  const quietOff = withPanel;
  const builderInitial = building ? initials.current.get(tabKey(building)) ?? null : null;
  // E26's answer is only where the builder starts: a later visit to the tab reads E27.
  const buildingKey = building ? tabKey(building) : null;
  useEffect(() => {
    if (buildingKey !== null) initials.current.delete(buildingKey);
  }, [buildingKey]);

  return (
    <BackContext.Provider value={back}>
    <SnippetsContext.Provider value={snippetHub}>
    <AccountsContext.Provider value={accounts}>
    <ChatAccountContext.Provider value={chatAccounts}>
    {stopped && (
      <p className={styles.stoppedLine} role="status">
        <strong>{STOPPED}</strong> Open Tako.app, or run <code>tako serve</code> in a terminal. This page reconnects by itself.
      </p>
    )}
    <div className={`${styles.app} ${withPanel ? styles.withPanel : ''}`}>
      <Rail
        view={ws.view}
        needs={needsTotal}
        onView={setView}
        bell={notifier === null ? undefined : { notifier, on: bell, onChange: switchBell }}
        onAccounts={server ? () => openAccounts(false) : undefined}
        quit={server?.kind === 'live' ? (force) => server.quit(force) : undefined}
        projectName={projectName}
        runName={(p, id) => runLabel(id, rowsOf(p).find((r) => r.summary.id === id)?.summary.name ?? null)}
      />
      <div className={styles.side}>
        <nav className={styles.runs} aria-label={viewWord(ws.view)}>
          {sideHead}
          {sideAdd}
          {ws.view === 'runs' && runsView}
          {ws.view === 'pipelines' && scheduleList}
          {/* Priority at the head of Pipelines (api.md §48.8). */}
          {ws.view === 'pipelines' && server && <div className={styles.statusFilter}>{priorityFilterBox('pipelines')}</div>}
          {ws.view === 'pipelines' && pipelinesView}
          {ws.view === 'history' && historyView}
          {ws.view === 'sessions' && sessionsView}
          {ws.view === 'snippets' && server && (
            <SnippetsView
              api={server.snippets}
              project={snippetProject}
              projectName={snippetProject === null ? null : projectLabel(snippetProject)}
              newAsked={newSnippetAsked}
              again={snippetsAgain}
            />
          )}
          {ws.view === 'spend' && server && <SpendView key={spendOpened.n} load={server.spend} initialAccount={spendOpened.account} />}
        </nav>
        {server?.kind === 'fixtures' && <p className={styles.recorded}>recorded runs</p>}
        {server && (
          <UsageLine
            usage={usage}
            refresh={() => server.refreshUsage()}
            onUsage={showUsage}
            dailyBudget={dailyBudget}
            onSaveDailyBudget={async (b, account) => {
              const saved = await server.saveDailyBudget(b, account);
              if (account === undefined) setDailyBudget(saved);
              // The pace follows the days: E33 answers it anew.
              void refreshRuns();
            }}
            onSpend={(account = DEFAULT_ACCOUNT) => {
              setSpendOpened((s) => ({ n: s.n + 1, account }));
              setView('spend');
            }}
            accounts={accountUsage?.map((a) => (a.id === DEFAULT_ACCOUNT ? { ...a, usage: newerUsage(a.usage, usage) } : a)) ?? null}
            inUse={inUseAccount}
            refreshAccount={(id) => server.refreshAccountUsage(id)}
            onAccountUsage={(r) => {
              showAccountReading(r);
              if (r.account === DEFAULT_ACCOUNT) showUsage(r.usage);
            }}
            onAccounts={() => openAccounts(false)}
          />
        )}
      </div>

      <TabStrip
        tabs={ws.tabs}
        active={ws.active}
        projectName={projectName}
        projectLabel={projectLabel}
        sign={signOf}
        others={otherOf}
        ticket={ticketOf}
        runName={nameOf}
        status={statusOf}
        onActivate={activate}
        onKeep={(i) => setWs((w) => keepTab(w, i))}
        onClose={closeAt}
        onMove={(from, to) => setWs((w) => moveTab(w, from, to))}
      />

      <main className={styles.main}>
        {building && server && (
          <Builder
            key={`${building.project}:${building.name}`}
            server={server}
            project={building.project}
            projectName={projectName(building.project)}
            projectLabel={projectLabel(building.project)}
            projectPath={projectOf(building.project)?.path ?? null}
            name={building.name}
            initial={builderInitial}
            framework={projectOf(building.project)?.framework ?? 'full'}
            onRun={(name) => openNewRun(building.project, name)}
            onClose={() => {
              const i = ws.tabs.findIndex((t) => sameTab(t, building));
              if (i !== -1) closeAt(i);
            }}
            onSaved={() => {
              keep(building);
              setPipelinesAgain((n) => n + 1);
              // New run open beside the builder: its pipe list read anew, so the form shows the saved fields.
              if (newRun?.project === building.project && templates?.project === building.project) {
                loadTemplates(building.project, templates.framework, true);
              }
            }}
            onHold={(held) => {
              builderHeld.current = held;
            }}
            onGone={() => closeWhere((t) => sameTab(t, building))}
            nameOf={projectName}
            onRenamed={(file) => pipeRenamed(building.project, building.name, file)}
            stillNamed={pipeNote?.key === tabKey(building) ? pipeNote : null}
            onOpenRun={(id) => openRun(building.project, id)}
            runHref={(id) => runHref(building.project, id)}
            onOpenTemplate={(name) => openPipeline(building.project, name)}
            templateHref={(name) => tabHref({ kind: 'pipeline', project: building.project, name })}
          />
        )}
        {gitTab && server && (
          <GitPanel
            key={gitTab.project}
            api={server.git}
            project={gitTab.project}
            label={projectLabel(gitTab.project)}
            pollMs={gitPollMs}
            fresh={autoFetch.fresh[gitTab.project] ?? null}
            fetchFailed={autoFetch.failed[gitTab.project] ?? null}
            onFetched={() => autoFetch.clear(gitTab.project)}
            chatName={(p, id) => runLabel(id, rowsOf(p).find((r) => r.summary.id === id)?.summary.name ?? null)}
            onOpenRun={(p, id) => openRun(p, id)}
            runHref={runHref}
            box={commitBoxes[gitTab.project] ?? EMPTY_COMMIT_BOX}
            onBox={(change) => changeBox(gitTab.project, change)}
            onAskClaude={async (task) => {
              await createRun(gitTab.project, { template: 'solo', parameters: { task }, skipped: [] });
            }}
          />
        )}
        {filesTab && server && (
          <FilesPanel
            key={tabKey(filesTab)}
            api={server.files}
            project={filesTab.project}
            run={filesTab.run}
            label={filesTab.run === null ? projectLabel(filesTab.project) : runLabel(filesTab.run, nameOf(filesTab))}
            source={filesTab.run === null ? null : server.runs(filesTab.project)}
            git={filesTab.run === null ? server.git : null}
            working={filesTab.run !== null && rowsOf(filesTab.project).find((r) => r.summary.id === filesTab.run)?.summary.state === 'running'}
            pollMs={filesPollMs}
            onOpenDiff={(target) => {
              if (filesTab.run === null) return;
              // The run opens at that block, its diff (E10) or its turn's open and scrolled to the file.
              views.current.set(tabKey({ kind: 'run', project: filesTab.project, run: filesTab.run }), { selected: target.block, expanded: null, diff: target });
              openRun(filesTab.project, filesTab.run, true);
            }}
            view={filesViews.current.get(tabKey(filesTab)) ?? null}
            onView={(v) => filesViews.current.set(tabKey(filesTab), v)}
            onOpenMain={() => openFiles(filesTab.project, null)}
            mainHref={tabHref({ kind: 'files', project: filesTab.project, run: null })}
          />
        )}
        {/* Hidden while Tako is stopped: the line above says it (api.md §37.5). */}
        {!building && shownError(error) && !stopped && <p role="alert" className={styles.error}>{error}</p>}
        {tab === null && server && <p className={styles.nothingOpen}>Nothing open. Pick a run on the left, or New run.</p>}
        {!building && loaded && project !== null && (
          <header className={styles.runHead}>
            {/* Two rows (maintainer 2026-12-09): row 1 the run and its state with Pause / Stop at the right; row 2 the
                settings in full, then where it works and its pipeline, the wait chip at the right. Each row wraps
                whole parts at narrow widths; no control's label is cut. */}
            <div className={styles.headRow} data-head-row="run">
              {/* The project is never cut; the run name gives way first, from its end (RunName). */}
              <span className={styles.project} title={chosenProject?.path}>
                <Badge name={projectName(project)} /> {projectLabel(project)}{otherHere.length === 0 && ' ·'}
              </span>
              {/* A multi-repo chat names each other project too, its folder as tooltip (api.md §19.7). */}
              {otherHere.map((o, i) => (
                <span key={o.path} className={styles.project} title={o.path}>
                  <Badge name={o.name} /> {o.name}{i === otherHere.length - 1 && ' ·'}
                </span>
              ))}
              {/* Click to rename (api.md §27.3): Enter saves (E42), Escape cancels, empty goes back to the id's name. */}
              <NameEdit text={runLabel(loaded.id, name)} title={loaded.id} label="Run name" onSave={renameRun} className={styles.runIdHead} />
              {/* Running beats waiting (runner.md §4), so a parallel branch's wait shows here as in its row (api.md §15.1). */}
              {run && (run.status === 'waiting' || run.status === 'running') && openWaits.length > 0
                ? !waitInChip && openWaits.map((w) => (
                    <button key={w.block} type="button" className={styles.runState} onClick={() => select(w.block)}>
                      <StatusText status={runStatus({ state: run.status, waits: [w], worktrees: [], problems: 0 }, blockNamer(graph))} />
                    </button>
                  ))
                : ready
                ? (
                    <button type="button" className={`${styles.runState} ${styles.runReady}`} onClick={openStart}>
                      <span aria-hidden="true">{RUN_ICON.ready}</span> {runWords('ready')}
                    </button>
                  )
                : run && yourPause
                ? (
                    // Paused at its budget or the daily budget (api.md §23.4, §32.5): needs you; the card under the header says
                    // why and how to go on.
                    <span className={styles.runState}>
                      <StatusText status={runStatus({ state: run.status, waits: [], worktrees: [], problems: 0, pause: yourPause })} />
                    </span>
                  )
                : run && (
                    <span className={styles.runState}>
                      {stopped && run.status === 'running'
                        ? <><span aria-hidden="true">{ON_HOLD.icon}</span> {ON_HOLD.words}</>
                        : <><span aria-hidden="true">{RUN_ICON[run.status]}</span> {runWords(run.status)}</>}
                    </span>
                  )}
              {byHand ? (
                <span className={styles.inHistory}>
                  In History. Restore it to continue.{' '}
                  <button
                    type="button"
                    className={styles.control}
                    disabled={headRestore.sending}
                    onClick={() => {
                      setHeadRestore({ sending: true, error: null });
                      keepRun();
                      void restoreRun(project, loaded.id, (text) => setHeadRestore({ sending: false, error: text }))
                        .then((ok) => ok && setHeadRestore({ sending: false, error: null }));
                    }}
                  >
                    Restore
                  </button>
                  {shownError(headRestore.error) && <span role="alert" className={styles.controlError}> {headRestore.error}</span>}
                </span>
              ) : archived && <span>in History</span>}
              {/* A merged run goes on in one click from its header (api.md §42.7), saying it starts a new round. */}
              {headContinue && (
                <button type="button" className={styles.control} onClick={headContinue.go}>Continue chatting{startsRound(headContinue.round)}</button>
              )}
              {resultsIn && (results.some(toMerge) ? (
                <button type="button" className={styles.runState} onClick={openResult}>
                  <StatusText status={runStatus({ state: 'finished', waits: [], worktrees: results, problems: 0, home: homeHandle(project) })} />
                </button>
              ) : (
                <button type="button" className={`${styles.runState} ${styles.runReady}`} onClick={openResult}>
                  result · {settledWords(results, homeHandle(project))}
                </button>
              ))}
              {imported && <span>{importedWords(imported)}</span>}
              {again && (
                <span>
                  Run it again:{' '}
                  <a
                    href={runHref(project, again.id)}
                    onClick={(ev) => {
                      ev.preventDefault();
                      openRun(project, again.id);
                    }}
                  >
                    open {again.id}
                  </a>{' '}
                  (ready to start)
                </span>
              )}
              {source && run && !imported && (
                // Keyed by paused or not: the event of a sent Pause or Resume enables the buttons again.
                <RunControls
                  key={`${loaded.id}:${run.status === 'paused' ? 'paused' : 'on'}`}
                  status={run.status}
                  resume={yourPause === null}
                  pause={!conducted}
                  onCommand={(command) => {
                    keepRun();
                    return source.control(loaded.id, command);
                  }}
                />
              )}
            </div>
            <div className={styles.headRow} data-head-row="settings">
              {/* Your own status (api.md §42.8): the label ▾ and the note, either opens the picker with the history. */}
              {server && source && (
                <span className={statusStyles.headStatus}>
                  <button
                    type="button"
                    className={styles.control}
                    aria-expanded={headPicker}
                    title={headOwn ? statusTitle(headOwn) : undefined}
                    data-status-opener
                    onClick={toggleHeadPicker}
                  >
                    {headOwn ? <span className={headOwn.removed ? statusStyles.removed : undefined}>{headOwn.label}</span> : 'Set status'} ▾
                  </button>
                  {headOwn?.note && (
                    <button type="button" className={statusStyles.headNote} data-status-opener onClick={toggleHeadPicker}>{headOwn.note}</button>
                  )}
                  {headPicker && (
                    <StatusPicker
                      place="head"
                      runLabel={runLabel(loaded.id, name)}
                      project={project}
                      projectName={projectLabel(project)}
                      status={ownState}
                      lists={statusLists}
                      history={ownHistory}
                      onRead={readStatuses}
                      onSet={(id, note) => {
                        keepRun();
                        return setRunStatus(project, loaded.id, id, note);
                      }}
                      onSaveList={saveStatuses}
                      usedBy={(id, scope) => statusUsers(project, id, scope)}
                      onClose={closePicker}
                    />
                  )}
                </span>
              )}
              {headResume && (
                <span className={statusStyles.headLine} title={resumeLine(headResume).title ?? undefined}>{resumeLine(headResume).text}</span>
              )}
              {ownState?.end && archived === null && (
                <span className={statusStyles.headLine}>{endLine(results.some(toMerge), [...(run?.blocks.values() ?? [])].some((v) => v.chat))}</span>
              )}
              {/* What the run is under, Enforced first (api.md §40.7); a chat is a run. */}
              {server && (
                <button
                  type="button"
                  className={styles.control}
                  aria-pressed={showRules && rulesFor?.run === loaded.id}
                  onClick={() => (showRules && rulesFor?.run === loaded.id ? closeRules() : openRules(project, loaded.id))}
                >
                  Rules
                </button>
              )}
              {/* Claude conducts (api.md §34.6): its chat one click away; the pipeline or what happened; calls outside it counted. */}
              {conducted && (
                <>
                  <button type="button" className={styles.control} onClick={() => openConductor(null)}>Claude conducts</button>
                  <span className={styles.conductsWords}>{CONDUCTS_WORDS}</span>
                  <span className={styles.sides} role="group" aria-label="Show">
                    <button type="button" className={styles.control} aria-pressed={!happened} onClick={() => showSide(false)}>Pipeline</button>
                    <button type="button" className={styles.control} aria-pressed={happened} onClick={() => showSide(true)}>What happened</button>
                  </span>
                  {!happened && extras > 0 && (
                    <button type="button" className={styles.control} onClick={() => showSide(true)}>
                      {extras} {extras === 1 ? 'call' : 'calls'} not in the pipeline
                    </button>
                  )}
                </>
              )}
              {/* The ticket and its menu (api.md §26.8, §28.8); E41 writes run-ticket, which an ended run's stream needs reopened for. */}
              {server && source && (
                <RunTicket
                  key={loaded.id}
                  ticket={ticket}
                  started={events.some(movesRun)}
                  api={server}
                  onPin={async (ref) => {
                    keepRun();
                    await source.pinTicket(loaded.id, ref);
                    followAgain.current?.();
                    void refreshRuns();
                  }}
                />
              )}
              {accountChip}
              {/* Priority and to-dos (api.md §48.8), with the settings chips: "Priority: High ▾" (none: "Priority ▾", muted), then
                  "To-dos 3", which opens the panel beside the run. A copied priority says so in its tooltip. */}
              {server && source && (
                <span className={priorityStyles.chipWrap}>
                  <button
                    type="button"
                    className={styles.control}
                    aria-label={`Priority: ${runPriority ? runPriority.level : 'none'}`}
                    aria-expanded={headPrio}
                    aria-haspopup="dialog"
                    title={runPriority?.from === 'pipeline' && pipeline !== null ? copiedWords(pipeline) : undefined}
                    data-priority-opener
                    onClick={() => setPrioFor((now) => (now === headKey ? null : headKey))}
                  >
                    {runPriority ? <>Priority: <PriorityWord level={runPriority.level} /></> : <span className={priorityStyles.none}>Priority</span>} ▾
                  </button>
                  {headPrio && (
                    <PriorityPicker
                      label={runLabel(loaded.id, name)}
                      level={runPriority?.level ?? null}
                      onSet={(level) => {
                        keepRun();
                        return setRunPriority(project, loaded.id, level);
                      }}
                      onClose={closePrio}
                    />
                  )}
                </span>
              )}
              {server && source && (
                <button type="button" className={styles.control} aria-pressed={headTodos} onClick={toggleTodos}>{todosChip(todoCounts(runTodos))}</button>
              )}
              {/* Files (api.md §49.8): at the end of the settings, after To-dos; one click opens the run's Files tab. */}
              {server && (
                <button type="button" className={styles.control} onClick={() => openFiles(project, loaded.id)}>Files</button>
              )}
              {/* With a side panel open, row 2 drops its quiet text (the model as plain words, folder, pipeline) instead
                  of wrapping it onto more lines (maintainer 2026-12-09); the chips stay, in full. */}
              {modelWords && (modelWords.chat !== null || ready || !quietOff) && (
                <RunModel
                  text={modelWords.text}
                  title={modelWords.title}
                  onOpen={modelWords.chat !== null ? () => select(modelWords.chat) : ready ? () => {
                    openStart();
                    setFocusModel((n) => n + 1);
                  } : undefined}
                />
              )}
              {/* Where it works, as quiet text in full (maintainer 2026-12-09): it wraps as a whole, never cut at normal widths. */}
              {whereShown && !quietOff && <span className={styles.headQuiet} title={whereShown.title}>{whereShown.text}</span>}
              {/* The template as New run names it: Just Claude is one stage, not a pipeline. Its framework is the tooltip. */}
              {pipeline !== null && !quietOff && (
                <span className={styles.headQuiet} title={runFramework === null ? undefined : `Framework ${runFramework}`}>
                  {pipeline === 'solo' ? templateLabel({ name: pipeline }) : `pipeline ${pipeline}`}
                </span>
              )}
              {headSchedule && (
                <span className={scheduleStyles.scheduled}><span aria-hidden="true">{CLOCK}</span> {scheduledWords(headSchedule)}</span>
              )}
              {/* A one-stage run's wait chip ("! work · your turn") sits at row 2's right end, not on a line of its own. */}
              {stripInHead && graph && run && (
                <StageStrip place="head" graph={graph} run={shownRun ?? run} inferred={inferred} selectedId={selected} onSelect={stripSelect} />
              )}
            </div>
          </header>
        )}
        {!building && loaded && source && budgetPause && (
          <BudgetPauseCard
            key={`${loaded.id}:${JSON.stringify(budgetPause)}`}
            pause={budgetPause}
            next={budgetPause.next === null ? null : blockNamer(graph)(budgetPause.next)}
            onResume={(budget) => {
              keepRun();
              return source.control(loaded.id, 'resume', { budget });
            }}
          />
        )}
        {!building && loaded && source && dailyPause && (
          <DailyPauseCard
            key={`${loaded.id}:${JSON.stringify(dailyPause)}`}
            pause={dailyPause}
            next={dailyPause.next === null ? null : blockNamer(graph)(dailyPause.next)}
            onGoOn={() => {
              keepRun();
              return source.control(loaded.id, 'resume', { daily_budget: false });
            }}
          />
        )}
        {!building && loaded && !graph && (
          <ul className={styles.problems}>
            {loaded.problems.map((p, i) => (
              <li key={i}>{problemText(p)}</li>
            ))}
          </ul>
        )}
        {!building && focus && graph && run && (
          <>
            {!stripInHead && <StageStrip graph={graph} run={shownRun ?? run} inferred={inferred} selectedId={selected} onSelect={stripSelect} />}
            {bandFlow && selected && (
              <FlowBand
                placed={bandFlow}
                calls={bandCards.length}
                open={!closedBands.has(bandKey)}
                onOpen={openBand}
                onCall={(key) => subagents.show(selected, key)}
              />
            )}
            {panel}
          </>
        )}
        {!building && !focus && happened && happenedFlow && (
          <FlowScroller width={happenedFlow.width} className={`${styles.canvas} ${styles.happened}`}>
            <FlowDrawing placed={happenedFlow} onCall={(key) => openConductor(key)} label="What happened" />
          </FlowScroller>
        )}
        {!building && !focus && !happened && pipelineGraph && shownRun && (
          <div className={styles.canvas}>
            <Canvas
              key={loaded?.id}
              graph={pipelineGraph}
              run={shownRun}
              accountOf={cardAccount}
              values={values}
              projectName={repoName}
              selectedId={selected}
              panel={selected ?? (showResult ? '#result' : showStart ? '#start' : newRunOpen ? '#new-run' : scheduleShown ? '#schedule' : null)}
              // A conducted run's blocks have no panel of their own: a click opens the conductor's chat at the block's call.
              onSelect={inferred ? (id, byKey) => (id === null ? select(null) : openConductor(inferred.get(id)?.card?.key ?? null, byKey)) : select}
              subagents={subagents.children}
              onChild={(id, subagent) => {
                select(id);
                subagents.show(id, subagent);
              }}
              inferred={inferred ?? undefined}
              // Approve / Reject on the gate card (api.md §34.6): E5 allow with that option; the chat shows the same question.
              onGate={inferred ? (id, label) => {
                const ask = inferred.get(id)?.ask;
                if (ask) void answer('allow', ask.wait, { answers: { [ask.question]: label } });
              } : undefined}
              sentFor={sentFor}
              flows={runFlows}
              onFlow={pipelineGraph.pipeline === 'solo' ? undefined : toggleFlow}
            />
          </div>
        )}
      </main>

      {newRun !== null && newRunProject && (
        <NewRunPanel
          key={newRun.opened}
          projectId={newRun.project}
          project={newRunProject.label}
          projects={projects}
          onProject={chooseNewRunProject}
          onAddProject={addProject}
          onAddProjects={addListed}
          folders={folders}
          projectPath={newRunProject.path}
          templates={templates?.project === newRun.project ? templates.list : null}
          loadError={templates?.project === newRun.project ? shownError(templates.error) : null}
          frameworks={frameworks.list}
          frameworksError={shownError(frameworks.error)}
          framework={templates?.project === newRun.project ? templates.framework : newRunProject.framework}
          projectFramework={newRunProject.framework}
          onFramework={(name) => loadTemplates(newRun.project, name)}
          onMakeDefault={makeDefault}
          busyIn={busyIn}
          onCreate={async (body) => {
            await createRun(newRun.project, body);
          }}
          onOpenRun={(id, p) => openRun(p ?? listedUnder(id, newRun.project), id)}
          runProject={(id) => listedUnder(id, newRun.project)}
          onClose={close}
          onDirty={noteNewRunDirty}
          onDiscard={() => setNewRun((n) => (n === null ? n : { project: n.project, preferred: null, opened: ++opens.current, pick: null, hidden: false }))}
          preferred={newRun.preferred}
          pick={newRun.pick}
          hidden={newRun.hidden || aside}
          // The builder opens with the room New run had; New run is put away with what was typed, for New run or Run.
          onEdit={async (t) => {
            if (builderHeld.current) return;
            setWs((w) => openTab(w, { kind: 'pipeline', project: newRun.project, name: t.name }, false));
            setNewRun((n) => (n === null ? n : { ...n, hidden: true }));
          }}
          estimate={server ? (body) => server.estimate(newRun.project, body) : undefined}
          usage={usage}
          tickets={server ?? undefined}
          projectAccount={newRunProject.account}
          usageOf={(id) => accountUsage?.find((a) => a.id === id)?.usage ?? null}
          onProjectAccount={(account) => setProjectAccount(newRun.project, account)}
          onPipelineAccount={(name, account) => savePipelineAccount(newRun.project, name, account)}
          onAddAccount={server ? () => openAccounts(true) : undefined}
          onManageAccounts={server ? () => openAccounts(false) : undefined}
        >
          {server && (
            <NewRunRules
              key={`rules:${newRunProject.id}:${rulesAgain}`}
              api={server.rules}
              project={newRunProject.id}
              projectName={newRunProject.label}
              onAll={() => openNewRunRules(newRunProject.id)}
            />
          )}
          {newRunProject.readiness && (
            <ProjectReadiness
              key={`readiness:${newRunProject.id}`}
              framework={newRunProject.framework}
              readiness={newRunProject.readiness}
              fullProblem={fullProblem}
              setupChat={setupChatOf(rowsOf(newRunProject.id).map((r) => ({ id: r.summary.id, pipeline: r.summary.pipeline, state: r.state })))}
              onMakeReady={makeReady}
            />
          )}
        </NewRunPanel>
      )}
      {!building && !newRunOpen && showStart && graph && draft && (
        <StartPanel
          graph={graph}
          draft={draft}
          onChange={(d) => {
            setDraft(d);
            keepRun();
          }}
          sending={starting}
          error={startError && shownError(startError.message) ? startError : null}
          focusFirst={focusStart}
          onClose={close}
          onStart={startRun}
          estimate={server && project !== null ? (body) => server.estimate(project, body) : undefined}
          tickets={server ?? undefined}
          focusModel={focusModel}
          usage={usage}
          accountPreset={startPreset}
          usageOf={(id) => accountUsage?.find((a) => a.id === id)?.usage ?? null}
          onPipelineAccount={project !== null && pipeline !== null ? (account) => savePipelineAccount(project, pipeline, account) : undefined}
          onProjectAccount={project !== null ? (account) => setProjectAccount(project, account) : undefined}
          projectAccount={projectOf(project)?.account ?? null}
          projectName={project !== null ? projectLabel(project) : undefined}
          onAddAccount={server ? () => openAccounts(true) : undefined}
          onManageAccounts={server ? () => openAccounts(false) : undefined}
        />
      )}
      {!building && showResult && loaded && project !== null && (
        <ResultPanel
          key={loaded.id}
          runId={loaded.id}
          worktrees={worktrees}
          repoName={repoName}
          loadDiff={loadRunDiff}
          check={mergeCheck}
          onMerge={mergeResult}
          onDiscard={discardResult}
          onOpenRun={(id, p) => openRun(p ?? project, id)}
          onAskClaude={askClaude}
          recheckWhen={othersEnded}
          runHref={(id, p) => runHref(p ?? project, id)}
          focusFirst={focusResult}
          onClose={close}
          comments={resultComments}
          rounds={(p) => earlierRounds(events, p)}
          onContinue={(p) => afterMerge(p)?.go ?? null}
        />
      )}
      {!building && showRules && rulesFor && server && (
        <RulesPanel
          key={`${rulesFor.project}:${rulesFor.run ?? ''}`}
          api={server.rules}
          project={rulesFor.project}
          projectName={projectLabel(rulesFor.project)}
          projectPath={projectOf(rulesFor.project)?.path ?? null}
          chat={rulesFor.run !== null && pipeline === 'solo'}
          run={rulesFor.run}
          nameOf={rulesFor.run === null ? undefined : blockNamer(graph)}
          onClose={closeRules}
          onChanged={() => setRulesAgain((n) => n + 1)}
        />
      )}
      {scheduleShown && scheduling && server && (
        <SchedulePanel
          key={scheduling.opened}
          project={scheduling.project}
          projectName={projectLabel(scheduling.project)}
          pipeline={scheduling.pipeline}
          editing={scheduling.editing}
          // E15 as Run reads it: under the project's framework (api.md §12.2).
          load={() => server.templates(scheduling.project, projectOf(scheduling.project)?.framework ?? 'full')}
          estimate={(body) => server.estimate(scheduling.project, body)}
          usage={usage}
          projectAccount={projectOf(scheduling.project)?.account ?? null}
          usageOf={(id) => accountUsage?.find((a) => a.id === id)?.usage ?? null}
          dailyPause={dailyBudget?.mode === 'pause'}
          bellHint={bellHintShown(notifier, bell)}
          dailyBudgetOf={(id) => (id === DEFAULT_ACCOUNT ? dailyBudget : accountUsage?.find((a) => a.id === id)?.dailyBudget ?? null)}
          save={(body) => server.schedules.save(body)}
          switchOn={(id) => server.schedules.switch(id, true)}
          kept={scheduleDrafts.current.get(scheduleKey(scheduling)) ?? null}
          onDraft={(d) => scheduleDrafts.current.set(scheduleKey(scheduling), d)}
          onSaved={(id) => {
            scheduleDrafts.current.delete(scheduleKey(scheduling));
            readSchedules();
            setScheduleFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }));
          }}
          onClose={() => setScheduling(null)}
        />
      )}
      {accountsOpen && server && (
        <AccountsPanel api={server.accounts} onChange={setAccounts} onClose={() => setAccountsOpen(false)} addAsked={accountsAddAsk} />
      )}
      {/* To-dos (api.md §48.8), beside the run or the pipeline. */}
      {todosShown && todosFor && server && (todosFor.kind === 'run' ? (
        <TodosPanel
          key={`run:${todosFor.project}:${todosFor.run}`}
          label={runLabel(todosFor.run, name)}
          todos={runTodos}
          onOp={(body) => {
            keepRun();
            return runTodo(todosFor.project, todosFor.run, body);
          }}
          onClose={() => setTodosFor(null)}
        />
      ) : (
        <TodosPanel
          key={`pipeline:${todosFor.project}:${todosFor.name}`}
          label={todosFor.name}
          pipeline={todosFor.name}
          todos={pipelineMarks[todosFor.project]?.entries[todosFor.name]?.todos ?? []}
          problem={pipelineMarks[todosFor.project]?.problem ?? null}
          onOp={(body) => pipelineTodo(todosFor.project, todosFor.name, body)}
          onClose={() => setTodosFor(null)}
        />
      ))}
      {!focus && panel}
    </div>
    </ChatAccountContext.Provider>
    </AccountsContext.Provider>
    </SnippetsContext.Provider>
    </BackContext.Provider>
  );
}

/** A schedule form's draft key: the project, the pipeline, and the schedule edited (none for a new one). */
const scheduleKey = (s: { project: string; pipeline: string; editing: Schedule | null }) => `${s.project}\u0000${s.pipeline}\u0000${s.editing?.id ?? ''}`;

/** E23 answers the project without `readiness` (api.md §12.2): the facts read before still hold, the framework is new. */
function withReadiness(changed: Project, before: Project): Project {
  return changed.readiness === null ? { ...changed, readiness: before.readiness } : changed;
}

/** A worktree discarded: a stage that worked there cannot go on as a chat (api.md §10.4). After a merge it can, in a new
 *  round (§42.7). */
function gone(w: Worktree | undefined): boolean {
  return w?.state === 'discarded';
}

/** Discarded, as E16's refusal names it; null while the worktree is there, merged, or there is none (api.md §42.7). */
function goneState(w: Worktree | undefined): 'discarded' | null {
  return w?.state === 'discarded' ? w.state : null;
}

/** The run's `task` value, as run-started records it. */
function taskOf(events: readonly TakoEvent[]): string | null {
  const first = events.find((e) => e.type === 'run-started');
  return first?.type === 'run-started' ? first.parameters?.task ?? null : null;
}

/** A gate's inputs (diffs and outputs) that have a finished execution to show. */
function inputFiles(graph: Graph, block: Block, events: readonly TakoEvent[]): { block: string; exec: number; kind: BlockFileKind }[] {
  if (block.kind !== 'gate') return [];
  return gateInputs(graph, block).flatMap((i) => {
    const exec = latestFinishedExec(i.block, events);
    return exec === null ? [] : [{ ...i, exec }];
  });
}
