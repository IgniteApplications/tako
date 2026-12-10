// The recorded runs in web/fixtures/, behind the same Server as the live API. Loaded only in
// development builds (src/data.ts `connect`), so a production bundle carries none of it.
import type {
  Agents, Answers, Attachment, ClaudeUsage, DailyBudget, Project, BlockWaitingEvent, ChatMode, Framework, Graph, MergeCheck, Problem, RunSummary, Session, Start, StartBody,
  TakoEvent, Budget, ResumeBody, RunPause, StageChoice, LiveMessage,
} from './contract';
import { DAILY_BUDGET_MODES, WEEKDAYS } from './contract';
import { COMMAND_EVENT, commandRefusal } from './controls';
import { Refused, localIsoTime, type RulesApi, type Server, type Source } from './data';
import { fold, foldName, foldStatus, foldUpdated, movesRun } from './fold';
import { archiveRefusal, foldArchived } from './archive';
import { foldedWaits, needsYou } from './status';
import { latestFinishedExec, loopsAround, rejectRetries } from './graph';
import { rerunBlocks, rerunRefusal, switchedOff, treeBefore } from './rerun';
import {
  ParseError, parseAgents, parseEstimate, parseEvent, parseEventLines, parseFrameworks, parseGraph, parseMergeCheck, parseProblems, parseRecordedLive, parseProjects, parseRunList,
  parseStart, parseTemplates,
} from './parse';
import { missingParameter } from './start';
import { runId } from './newRun';
import { frameworkRefusal, offers } from './framework';
import { foldWorktree, foldWorktrees, runEnded, worksInMainTree, type Worktree } from './worktree';
import { fixtureEstimate, fixtureTemplates, pipelineText, type FixtureTemplates } from './fixtureTemplates';
import { problemText } from './labels';
import { QUESTION_TOOL } from './questions';
import { budgetRefusal, isBudgetPause, isDailyPause, pauseOf, reachedKey } from './budget';
import { dailyResumesAt, dailyWords, localWhen, percent } from './usage';
import { fixturePace } from './fixturePace';
import { readinessView } from './readiness';
import { isName } from './builderRules';
import { isEffort, modelForm } from './models';
import { stageBlocks } from './start';
import type { JiraKey, JiraKeyBody, JiraSite, LinearKey, Ticket, TicketInfo, TicketSetup } from './contract';
import { parseCommands, parseGitDraft, parseGitStatus, parseRecordedTickets, parseSnippetList } from './parse';
import { fixtureSnippets } from './fixtureSnippets';
import { fixtureRules } from './fixtureRules';
import { parseMustSuggest, parseRules } from './parse';
import { fixtureGit } from './fixtureGit';
import { filesFixtureOf, fixtureFiles, filesRecording } from './fixtureFiles';
import { listFolders, parseFolderTree, pathRefusal, projectId, realPath } from './fixtureFolders';
import { foldTicket, jiraSiteOf, readTicketRef, refreshed, ticketSite, trackerOf } from './linear';
import { CONDUCTOR, conductRefusal, isConducted, withConductor } from './conduct';
import { fileOf, fixtureStatuses, listInForce, type StatusFile } from './fixtureStatuses';
import { parseSpend, parseStatusLists } from './parse';
import { fixtureSpend } from './fixtureSpend';
import type { AccountFrom, Resume, RuleRow } from './contract';
import { DEFAULT_ACCOUNT, launchAccount, runAccount } from './accounts';
import { fixtureSchedules } from './fixtureSchedules';
import { parseSchedules } from './parse';
import { scheduleOf } from './schedule';
import { fixtureAccounts } from './fixtureAccounts';
import { applyTodo, brokenWords, checkedPriority, fixturePipelines, pipelinesFile } from './fixturePipelines';
import { foldPriority, foldTodos, todoCounts } from './priority';
import type { Priority } from './contract';
import { parseAccounts } from './parse';

const files = import.meta.glob('../fixtures/**/*.{json,jsonl,tako,md,diff}', { query: '?raw', import: 'default', eager: true });
/** Recorded attachments (E18), served by Vite from the fixtures folder. */
const attachmentFiles = import.meta.glob('../fixtures/*/attachments/*', { query: '?url', import: 'default', eager: true });

/** Git's side of E54 that the log cannot tell (api.md §30.5), per run id: files changed by hand in the worktree, and
 *  snapshots git removed. Tests may change it. */
export const fixtureRerun = { handEdits: new Map<string, string[]>(), goneTrees: new Set<string>() };

/** E16 after a merge (api.md §42.7 step 4), per run id: the reason the round-2 tree cannot be made. As the server does,
 *  the block then waits with reason `failure` and only `retry`, which makes the tree again and resends E16's message.
 *  Tests may change it. */
export const fixtureRound = { treeFails: new Map<string, string>() };

/** `~/.tako/projects.json` as the recorded server meets it (api.md §45.2): null, it reads; a text, the refusal E4, E11 and
 *  E43 answer (409) rather than fall to `default`. Tests set it. */
export const fixtureProjectsFile: { broken: string | null } = { broken: null };
const projectsReadable = () => {
  if (fixtureProjectsFile.broken !== null) throw new Refused(409, fixtureProjectsFile.broken);
};

/** `~/.tako/pipelines.json` as the recorded server meets it (api.md §48.5): null, it reads; a text, the 409 E88, E89 and
 *  E43 answer, and E15's `pipelines_problem`. Tests set it. */
export const fixturePipelinesFile: { broken: string | null } = { broken: null };
/** The 409's words for the recorded home (api.md §48.5). */
export const PIPELINES_BROKEN = brokenWords('/Users/you/.tako/pipelines.json');

/** The weekly level of an account other than `default` on the recorded server, by id (api.md §45.6); absent: 12%.
 *  Tests set it to put that account ahead of its pace; a new server reads it. */
export const fixtureAccountWeek = new Map<string, number>();

/** How long the recorded server's Claude takes to answer a chat message. Tests may change it. */
export const fixtureReply = { ms: 1500 };

/** Recordings of events.jsonl alone (api.md §45.12): the run whose graph, start and run file they share. */
const SAME_SHAPE: Readonly<Record<string, string>> = { 'account-switch-lost': 'account-switch' };

/** A recorded run's folder: fixtures/<id>/, or fixtures/statuses/<id>/ (api.md §42.9), or fixtures/priority/<id>/ (§48.9). */
function runDir(id: string): string {
  for (const set of ['statuses', 'priority']) if (files[`../fixtures/${set}/${id}/events.jsonl`] !== undefined) return `${set}/${id}`;
  return id;
}

function fixtureFile(path: string): string {
  const text = files[`../fixtures/${path}`];
  if (typeof text !== 'string') throw new ParseError(`fixture ${path} is missing`);
  return text;
}

/** The run's fold as the server folds it: a conducted run's chat, `conductor`, is one more stage (api.md §34.7). */
const foldRun = (r: { graph: Graph; events: TakoEvent[] }) => fold(isConducted(r.events) ? withConductor(r.graph) : r.graph, r.events);

/** E4's and E11's checks for Claude conducting (api.md §34.4); null: none, or Tako conducts. */
function conductorRefusal(
  graph: Graph, body: { conductor?: string; stages?: Readonly<Record<string, StageChoice>>; budget?: unknown }, fromFile: Start['conductor'],
): string | null {
  if ((body.conductor ?? fromFile) !== 'session') return null;
  // api.md §45.2: one session, so one account.
  if (Object.values(body.stages ?? {}).some((c) => c.account !== undefined)) return 'A run conducted by Claude runs in one session, so on one account.';
  return conductRefusal(graph, { stages: body.stages !== undefined, budget: body.budget !== undefined });
}

/** E4's and E11's run-level `model` and `effort`: a conducted run only (api.md §34.4), checked as a stage's choice. */
function runChoiceRefusal(body: { conductor?: string; model?: unknown; effort?: unknown }, fromFile: Start['conductor']): string | null {
  if (body.model === undefined && body.effort === undefined) return null;
  if ((body.conductor ?? fromFile) !== 'session') return 'model and effort for the run go only with conductor session; use stages.';
  return choiceRefusal(body);
}

interface FixtureRun {
  graph: Graph; start: Start; source: string; events: TakoEvent[]; listeners: Set<(e: TakoEvent) => void>;
  /** The last seq of the recorded log: an event after it was written here. */
  recordedSeq?: number;
  /** Attachment name -> where it is served: recorded files, and files sent here (as data URLs, in memory only). */
  attachments?: Map<string, string>;
  /** E11 `projects` as run-started freezes them (api.md §19.2): handle -> path. */
  projects?: Record<string, string>;
}

function recordedAttachments(id: string): Map<string, string> {
  const prefix = `../fixtures/${runDir(id)}/attachments/`;
  return new Map(Object.entries(attachmentFiles).flatMap(([path, url]) =>
    path.startsWith(prefix) && typeof url === 'string' ? [[path.slice(prefix.length), url]] : []));
}

/** A recorded run whose run.tako does not parse: its text and the problems the server names. Only E31 writes to its log. */
interface BrokenRun { source: string; problems: Problem[]; events: TakoEvent[]; listeners: Set<(e: TakoEvent) => void> }

/** E12 as recorded: blocks/<id>.<exec>.live.jsonl holds each message's `data` with its SSE `id`. A recorded line may say
 *  `after_seq`: it is sent only once the run's log has that event (a subagent that ends after you allowed its request).
 *  `subagents`: `?only=subagents`, the `started` and `ended` messages only (api.md §25.7). */
function recordedLive(
  run: FixtureRun | undefined, id: string, block: string, exec: number, after: number, onMessage: (m: LiveMessage) => void, subagents: boolean,
): () => void {
  const text = files[`../fixtures/${runDir(id)}/blocks/${block}.${exec}.live.jsonl`];
  if (typeof text !== 'string') return () => {};
  let live = true;
  void Promise.resolve().then(() => {
    const seq = run?.events.at(-1)?.seq ?? 0;
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      const raw: unknown = JSON.parse(line);
      const m = parseRecordedLive(raw, `${block}.${exec}.live.jsonl`);
      const due = typeof raw === 'object' && raw !== null && 'after_seq' in raw && typeof raw.after_seq === 'number' ? raw.after_seq : 0;
      if (due > seq) break;
      if (subagents && !('started' in m || 'ended' in m)) continue;
      if (live && m.id > after) onMessage(m);
    }
  });
  return () => {
    live = false;
  };
}

/** One project's runs, and a new run added to them (E11 after its checks). */
type FixtureSource = Source & {
  /** E4's daily budget check (api.md §32.5), set by the recorded server: the 409's words while ahead, else null. */
  dailyCheck: ((account: string) => string | null) | null;
  /** The recorded server's accounts (api.md §45.2), set by it: E4's and E11's resolution for a pipeline (the body's
   *  `account` beats it), and the ids the registry knows. Null: run-started gets no `account`. */
  accounts: { resolve: (pipeline: string) => { id: string; from: AccountFrom }; known: (id: string) => boolean } | null;
  /** The pipeline's priority a start copies (api.md §48.3), set by the recorded server; null: none to copy. */
  pipelinePriority: ((pipeline: string) => Priority | null) | null;
  add(summary: RunSummary, run: FixtureRun, body: StartBody, attachments?: Attachment[], framework?: Framework): Promise<void>;
  /** The run whose turn holds the working tree (api.md §10.1): a block works, or a chat waits on a tool. */
  working(): string | null;
  /** A run whose chat also works in the main tree at `path` (api.md §19.5) and whose turn is working now. */
  holds(path: string): string | null;
  /** A run written whole, as E37 writes one (api.md §22): listed as it is, nothing begun. */
  put(summary: RunSummary, run: FixtureRun): void;
  /** E43 renamed pipeline `from` to `to` (api.md §27.4): a ready run whose start names `from` shows C12 and cannot start,
   *  as the server checks it; one naming `to` (renamed back) is whole again. */
  pipelineRenamed(from: string, to: string): void;
};

/** What Claude Code resolves an alias to (api.md §24.3); a full `claude-` id runs as itself, any other name is unknown. */
const REAL_MODELS: Record<string, string> = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' };
const realModel = (model: string): string | null => REAL_MODELS[model] ?? (/^claude-[a-z0-9.-]+$/.test(model) ? model : null);

/** The server's 400 for a model or effort it cannot take (api.md §24.2); null when both are fine. `at`: where, "stages: fix: ". */
function choiceRefusal(c: { model?: unknown; effort?: unknown }, at = ''): string | null {
  if ('model' in c && c.model !== undefined && (typeof c.model !== 'string' || !modelForm(c.model))) {
    return `${at}model: an alias (opus, sonnet, haiku) or a full id: letters, digits, ".", "_", "-", ":", "[", "]", the first a letter.`;
  }
  if (c.effort !== undefined && c.effort !== null && (typeof c.effort !== 'string' || !isEffort(c.effort))) {
    return `${at}effort: one of low, medium, high, xhigh, max, or null for Claude Code's default.`;
  }
  return null;
}

/** E11's and E4's `stages` checked as the server does (api.md §24.2): stage blocks only, each value giving a field. */
function stagesRefusal(graph: Graph, stages: Readonly<Record<string, StageChoice>> | undefined): string | null {
  for (const [block, c] of Object.entries(stages ?? {})) {
    if (!stageBlocks(graph).some((b) => b.id === block)) return `stages: "${block}" is not a stage of ${graph.pipeline}.`;
    if (Object.keys(c).length === 0) return `stages: ${block}: give model or effort, or leave the stage out.`;
    const bad = choiceRefusal(c, `stages: ${block}: `);
    if (bad) return bad;
  }
  return null;
}

/** E1's order (api.md §15.2): runs that need you first, then ready ones, then the rest; within each, as listed (newest first). */
const e1Rank = (r: RunSummary) => (needsYou(r) ? 0 : r.state === 'ready' ? 1 : 2);
const byE1 = (a: RunSummary, b: RunSummary) => e1Rank(a) - e1Rank(b);

/** The recorded runs listed in `list` (runs.json: the first project's) and in its History (runs.archived.json, E1
 *  `?archived=1`). Each call starts from the files again; answers live in memory only. `project`: its E13 id, for the
 *  `run_project` of a busy answer (api.md §11.2); null when not served as a project. */
/** `more`: other run lists listed here too (the dev app's Tako lists accounts/runs.json with its accounts, api.md §45.12). */
export function fixtureSource(list = 'runs.json', project: string | null = null, also: readonly string[] = [], more: readonly string[] = []): FixtureSource {
  const history = list.replace(/\.json$/, '.archived.json');
  const summaries = [
    ...parseRunList(JSON.parse(fixtureFile(list))).runs,
    ...more.flatMap((m) => parseRunList(JSON.parse(fixtureFile(m))).runs),
    // `also`: runs of fixtures/statuses/ listed here too (the dev app's Tako lists round-two-changed, api.md §42.9).
    ...(also.length === 0 ? [] : parseRunList(JSON.parse(fixtureFile('statuses/runs.json'))).runs.filter((r) => also.includes(r.id))),
    ...(files[`../fixtures/${history}`] === undefined ? [] : parseRunList(JSON.parse(fixtureFile(history))).runs),
  ];
  const runs = new Map<string, FixtureRun>();
  const broken = new Map<string, BrokenRun>();
  for (const { id } of summaries) {
    const dir = runDir(id);
    if (files[`../fixtures/${dir}/problems.json`] !== undefined) {
      broken.set(id, {
        source: fixtureFile(`${dir}/run.tako`), problems: parseProblems(JSON.parse(fixtureFile(`${dir}/problems.json`)), `${dir}/problems.json`),
        events: [], listeners: new Set(),
      });
      continue;
    }
    const events = parseEventLines(fixtureFile(`${dir}/events.jsonl`));
    // A recording of only events.jsonl takes its drawing and run file from the run it repeats (SAME_SHAPE).
    const shape = files[`../fixtures/${dir}/graph.json`] === undefined && SAME_SHAPE[id] !== undefined ? runDir(SAME_SHAPE[id]) : dir;
    runs.set(id, {
      graph: parseGraph(JSON.parse(fixtureFile(`${shape}/graph.json`)), `${shape}/graph.json`),
      start: parseStart(JSON.parse(fixtureFile(`${shape}/start.json`)), `${shape}/start.json`),
      source: fixtureFile(`${shape}/run.tako`),
      events,
      recordedSeq: events.at(-1)?.seq ?? 0,
      listeners: new Set(),
      attachments: recordedAttachments(id),
    });
  }
  return store(summaries, runs, broken, project);
}

/** A project without recorded runs. */
function emptySource(project: string | null = null): FixtureSource {
  return store([], new Map(), new Map(), project);
}

function store(summaries: RunSummary[], runs: Map<string, FixtureRun>, broken: Map<string, BrokenRun>, home: string | null): FixtureSource {
  const get = (id: string): FixtureRun => {
    const run = runs.get(id);
    if (run) return run;
    const bad = broken.get(id);
    // As the server refuses a command on a run that does not parse.
    if (bad) throw new Error(`Run has problems: ${bad.problems.map((p) => p.message).join('\n')}`);
    // As E2 answers a run that is not there: 404 (a tab on it closes, api.md §18.6).
    throw new Refused(404, `No run ${id}.`);
  };
  const replay = (id: string, block: string, exec: number, after: number, onMessage: (m: LiveMessage) => void, subagents: boolean) =>
    recordedLive(runs.get(id), id, block, exec, after, onMessage, subagents);
  /** Any recorded run's log, one whose run.tako does not parse too (E31 writes to both). */
  const logOf = (id: string): Pick<FixtureRun, 'events' | 'listeners'> => broken.get(id) ?? get(id);
  /** Writes one line as the server would, and delivers it on the stream. */
  const write = (r: Pick<FixtureRun, 'events' | 'listeners'>, line: Record<string, unknown>) => {
    const event = parseEvent({ seq: (r.events.at(-1)?.seq ?? 0) + 1, time: localIsoTime(new Date()), ...line }, 'fixture event');
    r.events.push(event);
    r.listeners.forEach((l) => l(event));
  };

  // ---- Chats (api.md §10), as the runner would drive them; Claude's answers are not simulated, only its turns. ----

  /** Saves files as the server does (api.md §10.2) and returns their names. */
  const save = (r: FixtureRun, list: readonly Attachment[] | undefined): string[] => {
    const store = (r.attachments ??= new Map());
    return (list ?? []).map((a) => {
      const name = `${store.size + 1}-${a.name.replace(/[^A-Za-z0-9._-]/g, '-')}`;
      store.set(name, `data:${a.type};base64,${a.data}`);
      return name;
    });
  };
  const blockEvents = (r: FixtureRun, block: string) => r.events.filter((e) => e.block === block);
  const lastTurn = (r: FixtureRun, block: string) =>
    blockEvents(r, block).reduce((n, e) => ((e.type === 'block-started' || e.type === 'block-continued') && e.turn ? e.turn : n), 0);
  const modeOf = (r: FixtureRun, block: string): ChatMode =>
    blockEvents(r, block).reduce<ChatMode>((m, e) => ((e.type === 'block-started' || e.type === 'block-continued') && e.mode ? e.mode : m), 'manual');
  /** Claude's turn ends a moment later, unless something else happened to the block meanwhile. */
  const askedOf = (r: FixtureRun, block: string) => foldRun(r).blocks.get(block)?.asked ?? null;
  const reply = (r: FixtureRun, block: string, exec: number, turn: number) => {
    const at = r.events.length;
    setTimeout(() => {
      if (r.events.length !== at) return;
      // api.md §24.3, §24.4 step 5: the turn wait names the real model; an unknown one fails at once, cannot-start.
      const asked = askedOf(r, block);
      const real = asked === null ? undefined : realModel(asked.model);
      if (asked !== null && real === null) {
        const detail = `Claude Code does not know the model "${asked.model}". Pick another model.`;
        write(r, { type: 'block-failed', block, exec, class: 'cannot-start', detail });
        write(r, { type: 'block-waiting', block, exec, reason: 'turn', turn, cost: 0, duration: 0, text: detail, model: null, choices: ['answer', 'accept'] });
        return;
      }
      write(r, {
        type: 'block-waiting', block, exec, reason: 'turn', turn, cost: 0.01, duration: 2, choices: ['answer', 'accept'],
        ...(real === undefined ? {} : { model: real }),
      });
    }, fixtureReply.ms);
  };
  /** A turn's `model_requested` and `effort_requested` (api.md §24.1): what the message sent, else the chat's current. */
  const askedFor = (r: FixtureRun, block: string, body: { model?: string; effort?: string | null }) => {
    const now = askedOf(r, block);
    return {
      model_requested: body.model ?? now?.model ?? 'sonnet',
      effort_requested: body.effort !== undefined ? body.effort : now?.effort ?? null,
    };
  };
  const openChat = (r: FixtureRun) => [...foldRun(r).blocks.values()].some((b) => b.chat);
  /** An unknown account id is a 400 everywhere (api.md §45.7). */
  const accountRefusal = (id: string | undefined) => {
    if (id !== undefined && source.accounts !== null && !source.accounts.known(id)) throw new Refused(400, `There is no account "${id}".`);
  };
  /** A turn's `account` (api.md §45.4): the one asked for, else the chat's last; a switch names the old one and the copy
   *  (§45.8). Nothing in a run without an account. */
  const turnAccount = (r: FixtureRun, block: string, asked: string | undefined) => {
    const was = launchAccount(r.events, block) ?? runAccount(r.events)?.id ?? null;
    const now = asked ?? was;
    if (now === null) return {};
    return was !== null && now !== was ? { account: now, account_from: was, transcript: 'copy' } : { account: now };
  };
  /** A new round for `block`'s tree when it was merged and removed (api.md §42.7): worktree-created at the same path and
   *  branch, then `git worktree add`. The reason that cannot be made (fixtureRound), else null. */
  const roundFails = (r: FixtureRun): string | null => {
    const id = [...runs].find(([, x]) => x === r)?.[0];
    return id === undefined ? null : fixtureRound.treeFails.get(id) ?? null;
  };
  /** E16's turn held back by a round's failure wait, to send again on `retry`. */
  const heldTurn = new Map<FixtureRun, { block: string; message: string; mode: ChatMode }>();
  const newRound = (r: FixtureRun, block: string): string | null => {
    const at = foldRun(r).blocks.get(block)?.project ?? null;
    const w = foldWorktrees(r.events).find((x) => x.project === at);
    // Read from the log, not the fold's state: a reopened run shows every tree open.
    const trail = r.events.filter((e) => e.type.startsWith('worktree-') && ('project' in e && typeof e.project === 'string' ? e.project : null) === at);
    if (!w || trail.at(-1)?.type !== 'worktree-removed' || trail.at(-2)?.type !== 'worktree-merged') return null;
    const merged = r.events.findLast((e) => e.type === 'worktree-merged' && (e.project ?? null) === at);
    write(r, {
      type: 'worktree-created', ...(at === null ? {} : { project: at }), path: w.path, branch: w.branch,
      base: `9d8e7f6${String(r.events.length).padStart(33, '0')}`, head: merged?.type === 'worktree-merged' ? merged.commit : null, setup: [],
    });
    return roundFails(r);
  };
  /** The round's tree could not be made (api.md §42.7 step 4): cannot-start, then a failure wait offering only retry. */
  const roundWait = (r: FixtureRun, block: string, exec: number, why: string) => {
    write(r, { type: 'block-failed', block, exec, class: 'cannot-start', detail: why });
    write(r, {
      type: 'block-waiting', block, exec, reason: 'failure', text: `The run's worktree for this round could not be made: ${why}`, choices: ['retry'],
    });
  };
  /** api.md §11.3, §19.11: each worktree's end state is committed on its branch once nothing can change it any more; its
   *  files are those of the blocks that worked in its project. */
  const commit = (r: FixtureRun) => {
    const where = new Map<string, string | null>();
    for (const e of r.events) if (e.type === 'block-started') where.set(e.block, e.project ?? null);
    for (const w of foldWorktrees(r.events)) {
      if (w.state === 'merged' || w.state === 'discarded') continue;
      // The files since this round's base (api.md §42.7): after the project's last worktree-created.
      const from = r.events.findLastIndex((e) => e.type === 'worktree-created' && (e.project ?? null) === w.project);
      const files = new Set(r.events.slice(from + 1).flatMap((e) => (e.type === 'block-finished' && (where.get(e.block) ?? null) === w.project && Array.isArray(e.raw.files) ? e.raw.files : []))
        .filter((f): f is string => typeof f === 'string'));
      write(r, {
        type: 'worktree-committed', ...(w.project === null ? {} : { project: w.project }),
        commit: `e0d${String(r.events.length).padStart(37, '0')}`, files: [...files],
      });
    }
  };
  /** run-finished, after the worktree's commit; run-stopped, before it. */
  const finish = (r: FixtureRun) => {
    commit(r);
    write(r, { type: 'run-finished' });
  };
  const stop = (r: FixtureRun, line: Record<string, unknown>) => {
    write(r, { type: 'run-stopped', ...line });
    commit(r);
  };
  const finishIfDone = (r: FixtureRun) => {
    const left = [...foldRun(r).blocks.values()].some((b) => b.status !== 'done' && b.status !== 'skipped');
    if (!left) finish(r);
  };
  /** E5 on a chat wait (api.md §10.3). */
  const answerChat = (r: FixtureRun, wait: BlockWaitingEvent, body: {
    choice: string; text?: string; attachments?: Attachment[]; mode?: ChatMode; verdict?: string; answers?: Answers; model?: string; effort?: string | null;
    account?: string;
  }) => {
    const exec = wait.exec ?? 1;
    const base = { block: wait.block, exec };
    // api.md §24.2: model and effort go only with a message on a turn wait; an account too (§45.7).
    const choosing = body.model !== undefined || body.effort !== undefined || body.account !== undefined;
    if (choosing && (body.choice !== 'answer' || wait.reason !== 'turn')) {
      throw new Refused(400, 'model and effort go with a message: choice answer on a turn wait, or E16.');
    }
    accountRefusal(body.account);
    const badChoice = choiceRefusal(body);
    if (badChoice) throw new Refused(400, badChoice);
    // As the runner: files go only with a message on a turn wait (api.md E5, "a chat adds attachments").
    if (body.attachments?.length && (body.choice !== 'answer' || wait.reason !== 'turn')) throw new Refused(400, 'Attachments go only with a message in a chat.');
    if (body.choice === 'accept') {
      if (wait.verdicts?.length && !wait.verdicts.includes(body.verdict ?? '')) throw new Refused(400, `Pick a verdict: ${wait.verdicts.join(', ')}.`);
      write(r, { type: 'human-answered', ...base, waiting: wait.seq, choice: 'accept', ...(body.verdict ? { verdict: body.verdict } : {}) });
      write(r, { type: 'block-finished', ...base, ...(body.verdict ? { verdict: body.verdict } : {}) });
      finishIfDone(r);
      return;
    }
    if (body.choice === 'answer' && !body.text && !body.attachments?.length) throw new Refused(400, 'A message needs text or a file.');
    // api.md §10.7: a question is allowed only with `answers`, and `answers` go only there.
    const question = wait.tool === QUESTION_TOOL && body.choice === 'allow';
    if (question && !body.answers) throw new Refused(400, 'Answer the questions: allow needs answers.');
    if (!question && body.answers) throw new Refused(400, 'Answers go only with allow on a question.');
    const names = save(r, body.attachments);
    const mode = body.choice === 'deny' ? undefined : body.mode;
    write(r, {
      type: 'human-answered', ...base, waiting: wait.seq, choice: body.choice,
      ...(body.text ? { text: body.text } : {}), ...(names.length ? { attachments: names } : {}), ...(mode ? { mode } : {}),
      ...(body.answers ? { answers: body.answers } : {}),
      ...(body.model !== undefined ? { model: body.model } : {}), ...(body.effort !== undefined ? { effort: body.effort } : {}),
      ...(body.account !== undefined ? { account: body.account } : {}),
    });
    if (body.choice === 'answer') {
      const turn = lastTurn(r, wait.block) + 1;
      write(r, {
        type: 'block-continued', ...base, reason: 'answer', turn, mode: mode ?? modeOf(r, wait.block), stream: 0, ...askedFor(r, wait.block, body),
        ...(body.text ? { message: body.text } : {}), ...(names.length ? { attachments: names } : {}),
        ...turnAccount(r, wait.block, body.account),
      });
      reply(r, wait.block, exec, turn);
      return;
    }
    write(r, { type: 'block-continued', ...base, reason: body.choice, ...(mode ? { mode } : {}) });
    reply(r, wait.block, exec, lastTurn(r, wait.block));
  };

  /** E4 once checked: the values into the run file, then run-started and the switched-off blocks. */
  const begin = (id: string, r: FixtureRun, body: StartBody, framework?: Framework) => {
    const kinds = new Map(r.graph.parameters.map((p) => [p.name, p.kind === 'text' ? 'text' as const : 'name' as const]));
    const lines = new Map(r.start.values.map((v) => [v.name, v.line]));
    // The run file keeps its template and takes the values (building-blocks.md §5); E2 shows them from here on.
    r.start = {
      ...r.start,
      values: Object.entries(body.parameters).map(([name, value]) => ({
        name, value, kind: kinds.get(name) ?? 'text', line: lines.get(name) ?? r.start.line,
      })),
      skip: body.skipped.map((name) => ({ name, line: r.start.line })),
    };
    // As the server records them: the defaults, then the values given (Server.rakumod start-run).
    const defaults = Object.fromEntries(r.graph.parameters.flatMap((p) => (p.default === null ? [] : [[p.name, p.default]])));
    const parameters = { ...defaults, ...body.parameters };
    const conductor = body.conductor ?? r.start.conductor;
    // api.md §45.2: resolved once, at start; the body's `account` is a change for this run.
    const account = source.accounts === null ? null : body.account !== undefined ? { id: body.account, from: 'run' } : source.accounts.resolve(r.graph.pipeline);
    write(r, {
      type: 'run-started', pipeline: r.graph.pipeline, parameters, skipped: body.skipped, conductor,
      ...(account === null ? {} : { account }),
      // api.md §34.4: conductor.md is written next to run.tako; the recorded server writes no file, so the hash is made up.
      ...(conductor === 'session' ? { conductor_prompt: { file: 'conductor.md', hash: 'sha256:4be1c0de' } } : {}),
      ...(body.budget ? { budget: body.budget } : {}),
      ...(body.daily_budget === false ? { daily_budget: false } : {}),
      ...(body.stages ? { stages: body.stages } : {}),
      ...(body.ticket ? { ticket: freezeTicket(body.ticket) } : {}),
      ...(framework ? { framework: frozen(framework) } : {}),
      ...(r.projects ? { projects: r.projects, append_file: 'append.md' } : {}),
    });
    // api.md §48.3: the pipeline's priority, copied once, unless the ready run had its own already.
    const copied = source.pipelinePriority?.(r.graph.pipeline) ?? null;
    if (copied !== null && !r.events.some((e) => e.type === 'run-priority')) write(r, { type: 'run-priority', priority: copied, from: 'pipeline' });
    for (const block of body.skipped) write(r, { type: 'block-skipped', block, reason: 'switched off' });
    if (worksInMainTree(r.graph)) return;
    write(r, {
      type: 'worktree-created', path: `/Users/you/.tako/worktrees/-Users-you-project/${id}`, branch: `tako/${id}`,
      base: '5e0c41d9b2a7e4c18f3d6a90b1c2d3e4f5a6b7c8', head: 'c2a8e7105d3f9b1e6a4c8d2f0b7e5a3c1d9f8e6b', setup: [{ path: '.claude', how: 'copy' }],
    });
    // api.md §34.4 step 5: the conductor's chat begins with conductor.md as its first message.
    if (conductor !== 'session') return;
    write(r, {
      type: 'block-started', block: CONDUCTOR, exec: 1, performer: 'claude', turn: 1, mode: 'manual', stream: 0, prompt_file: 'conductor.md',
      model_requested: body.model ?? 'sonnet', effort_requested: body.effort ?? null,
      ...(account === null ? {} : { account: account.id }),
    });
    reply(r, CONDUCTOR, 1, 1);
  };

  /** E1's `state` and `waiting` as the server folds them, so an answer given here shows in the list. */
  const now = (s: RunSummary): RunSummary => {
    const bad = broken.get(s.id);
    if (bad) {
      return {
        ...s, archived: foldArchived(bad.events), name: foldName(bad.events), problems: bad.problems.length, status: foldStatus(bad.events), resume: null,
        priority: foldPriority(bad.events)?.level ?? null, todos: todoCounts(foldTodos(bad.events)),
      };
    }
    const r = get(s.id);
    const run = foldRun(r);
    const trees = foldWorktrees(r.events);
    return {
      ...s, state: run.status, waits: foldedWaits(run), pause: run.status === 'paused' ? pauseOf(r.events) ?? { reason: 'you' } : null,
      worktrees: trees.length === 0 ? s.worktrees : trees.map((w) => ({ project: w.project, branch: w.branch, state: w.state, files: w.files })),
      archived: foldArchived(r.events),
      updated: foldUpdated(r.events) ?? s.updated,
      ticket: rowTicket(r.events),
      name: foldName(r.events),
      status: foldStatus(r.events),
      resume: resumeOf(r, s),
      // api.md §44.10: the log's `run-started.schedule`.
      schedule: scheduleOf(r.events),
      account: rowAccount(r.events),
      // api.md §48.7: from the fold of the log.
      priority: foldPriority(r.events)?.level ?? null,
      todos: todoCounts(foldTodos(r.events)),
    };
  };
  /** E31 on a run archived by hand: only Discard and Clean up still apply (api.md §17.2). */
  const inHistory = (id: string, events: readonly TakoEvent[]) => {
    if (foldArchived(events)?.by === 'user') throw new Refused(409, `Run ${id} is in History. Restore it first.`);
  };
  /** The run's worktree in `project` (a handle; absent: home), or the 404 of E19 to E22 (api.md §19.12). */
  const treeOf = (id: string, project?: string): Worktree => {
    const w = foldWorktrees(get(id).events).find((x) => x.project === (project ?? null));
    if (!w) throw new Refused(404, project === undefined ? `Run ${id} has no worktree; it worked in the main tree.` : `Run ${id} has no worktree in ${project}.`);
    return w;
  };
  /** E20 as git would answer it: the recorded answer, with the run working in the main tree. */
  const check = (id: string, project?: string): MergeCheck => {
    const r = get(id);
    const w = treeOf(id, project);
    if (w.state !== 'committed') {
      throw new Refused(409, `The result of ${id} is not committed yet: the run is ${foldRun(r).status}.`);
    }
    const recorded = parseMergeCheck(JSON.parse(fixtureFile('quick-worktree/merge-ok.json')), 'merge-ok.json');
    const busy = source.working();
    return busy === null ? recorded : { ...recorded, run: busy, runProject: home, can: false };
  };

  /** Ready runs whose pipe was renamed away (pipelineRenamed): kept whole, to come back when it is renamed back. */
  const orphans = new Map<string, FixtureRun>();
  const source: FixtureSource = {
    kind: 'fixtures',
    dailyCheck: null,
    accounts: null,
    pipelinePriority: null,
    pipelineRenamed(from, to) {
      for (const s of summaries) {
        const r = runs.get(s.id);
        if (s.pipeline === from && r && !r.events.some(movesRun)) {
          const lines = r.source.split('\n');
          const at = lines.findIndex((l) => /^\s*start\s/.test(l));
          const line = at === -1 ? 1 : at + 1;
          runs.delete(s.id);
          orphans.set(s.id, r);
          broken.set(s.id, {
            source: r.source, events: r.events, listeners: r.listeners,
            problems: [{
              check: 'C12', file: `.tako/runs/${s.id}/run.tako`, line, block: null,
              message: `line ${line}, start "${from}": there is no pipeline "${from}" — check the spelling, or add the pipeline.`,
            }],
          });
        }
        const back = orphans.get(s.id);
        if (s.pipeline === to && back) {
          orphans.delete(s.id);
          broken.delete(s.id);
          runs.set(s.id, back);
        }
      }
    },
    // E1 (api.md §17.3): the runs not in History, and how many are.
    listRuns: () => Promise.resolve().then(() => {
      const all = summaries.map(now);
      return { runs: all.filter((r) => r.archived === null).sort(byE1), unreadable: [], archived: all.filter((r) => r.archived !== null).length };
    }),
    listArchived: () => Promise.resolve().then(() => {
      const gone = summaries.map(now).filter((r) => r.archived !== null);
      return { runs: gone.sort((a, b) => (b.archived?.at ?? '').localeCompare(a.archived?.at ?? '')), unreadable: [], archived: 0 };
    }),
    working: () => {
      for (const [id, r] of runs) {
        if (foldWorktree(r.events) !== null) continue; // it works in its own tree (api.md §11.2)
        const run = foldRun(r);
        if (run.status === 'running' || [...run.blocks.values()].some((v) => v.wait?.reason === 'tool')) return id;
      }
      return null;
    },
    holds: (path) => {
      for (const [id, r] of runs) {
        const started = r.events.find((e) => e.type === 'run-started');
        if (started?.type !== 'run-started' || !Object.values(started.projects ?? {}).includes(path)) continue;
        const run = foldRun(r);
        if (run.status === 'running' || [...run.blocks.values()].some((v) => v.wait?.reason === 'tool')) return id;
      }
      return null;
    },
    loadRun: (id) =>
      Promise.resolve().then(() => {
        const bad = broken.get(id);
        if (bad) {
          return {
            id, state: 'ready' as const, source: bad.source, graph: null, start: null, problems: bad.problems, events: [...bad.events],
            archived: foldArchived(bad.events), resume: null,
          };
        }
        const r = get(id);
        const state = foldRun(r).status;
        return {
          id, state, source: r.source, graph: r.graph, start: r.start, problems: [], events: [...r.events], archived: foldArchived(r.events),
          resume: resumeOf(r, summaries.find((x) => x.id === id)),
        };
      }),
    follow(id, afterSeq, onEvent) {
      const r = logOf(id); // a run that does not parse gets only E31's events
      r.events.filter((e) => e.seq > afterSeq).forEach(onEvent);
      r.listeners.add(onEvent);
      return () => r.listeners.delete(onEvent);
    },
    start: (id, body) =>
      Promise.resolve().then(() => {
        // What the server would check for E4 (api.md §2), then write.
        const r = get(id);
        inHistory(id, r.events);
        if (r.events.some(movesRun)) throw new Refused(409, 'Run is already running.');
        const missing = missingParameter(r.graph, r.start, body);
        if (missing) throw new Refused(400, missing);
        const badBudget = budgetRefusal(body.budget);
        if (badBudget) throw new Refused(400, badBudget);
        const badStages = stagesRefusal(r.graph, body.stages);
        if (badStages) throw new Refused(400, badStages);
        const badConductor = conductorRefusal(r.graph, body, r.start.conductor) ?? runChoiceRefusal(body, r.start.conductor);
        if (badConductor) throw new Refused(400, badConductor);
        accountRefusal(body.account);
        for (const c of Object.values(body.stages ?? {})) accountRefusal(c.account);
        projectsReadable(); // api.md §45.2: an unreadable store refuses rather than fall to `default`
        if (body.ticket !== undefined) freezeTicket(body.ticket); // api.md §26.5: 400 before anything is written
        // api.md §32.5: ahead of the week's pace in `pause` mode, unless "anyway"; Just Claude is never refused.
        // api.md §45.6: the run's account's daily budget and pace.
        const account = body.account ?? source.accounts?.resolve(r.graph.pipeline).id ?? 'default';
        const ahead = r.graph.pipeline === 'solo' || body.daily_budget === false ? null : source.dailyCheck?.(account) ?? null;
        if (ahead) throw new Refused(409, ahead, null, null, null, 'daily_budget');
        begin(id, r, body);
      }),
    answer: (id, body) =>
      Promise.resolve().then(() => {
        // What the server would check and write for E5 (api.md §2), then deliver on the stream.
        const r = get(id);
        const wait = r.events.find((e) => e.seq === body.waiting);
        if (!wait || wait.type !== 'block-waiting') throw new Error('No such wait.');
        if (r.events.some((e) => e.type === 'human-answered' && e.waiting === body.waiting)) {
          throw new Error(`Block ${wait.block} is no longer waiting.`);
        }
        if (!wait.choices.includes(body.choice)) throw new Error(`${body.choice} is not a choice here.`);
        if (wait.reason === 'turn' || wait.reason === 'tool') {
          answerChat(r, wait, body);
          return;
        }
        if (body.choice === 'answer' && !body.text) throw new Error('An answer needs text.');
        const exec = wait.exec === undefined ? {} : { exec: wait.exec };
        write(r, {
          type: 'human-answered', block: wait.block, ...exec, waiting: body.waiting, choice: body.choice,
          ...(body.text ? { text: body.text } : {}),
        });
        // A round's failure wait (api.md §42.7 step 4): retry makes the tree again, then resends E16's turn.
        const held = heldTurn.get(r);
        if (wait.reason === 'failure' && body.choice === 'retry' && held?.block === wait.block) {
          const n = wait.exec ?? 1;
          const why = roundFails(r);
          if (why !== null) {
            roundWait(r, wait.block, n, why);
            return;
          }
          heldTurn.delete(r);
          const turn = Math.max(lastTurn(r, wait.block), 1);
          write(r, { type: 'block-continued', block: wait.block, exec: n, reason: 'retry', message: held.message, turn, mode: held.mode, stream: 0 });
          reply(r, wait.block, n, turn);
          return;
        }
        // A gate: the runner then finishes it with its verdict (runner.md §7), and the run if nothing is left.
        // A reject stops the run, unless a loop around the gate tests it (runner.md R1).
        if (wait.reason === 'gate' && (body.choice === 'approve' || body.choice === 'reject')) {
          write(r, { type: 'block-finished', block: wait.block, ...exec, verdict: body.choice === 'approve' ? 'approved' : 'rejected' });
          if (body.choice === 'reject' && !rejectRetries(r.graph, wait.block)) {
            stop(r, { reason: 'gate rejected' });
            return;
          }
          finishIfDone(r);
        }
      }),
    control: (id, command, body) =>
      Promise.resolve().then(() => {
        // What the server would check and write for E6 to E8 (api.md §2).
        const r = get(id);
        const refused = commandRefusal(command, foldRun(r).status);
        if (refused) throw new Error(refused);
        if (command === 'stop') stop(r, {});
        else if (command === 'resume') write(r, { type: 'run-resumed', ...resumeBudget(pauseOf(r.events), body) });
        else write(r, { type: COMMAND_EVENT[command] });
      }),
    blockFile: (id, block, exec, kind, turn, project) =>
      Promise.resolve().then(() => {
        get(id);
        // runner.md §2: blocks/<id>.<exec>.output.md and .diff, a chat turn's diff .turn-N.diff; a use's slash is a subfolder.
        // Another tree of a multi-repo chat: .<handle>.diff, .turn-N.<handle>.diff (api.md §19.6).
        const tree = project === undefined ? '' : `${project}.`;
        const name = kind === 'output' ? 'output.md' : turn === undefined ? `${tree}diff` : `turn-${turn}.${tree}diff`;
        const text = files[`../fixtures/${runDir(id)}/blocks/${block}.${exec}.${name}`];
        return typeof text === 'string' ? text : null;
      }),
    chat: (id, block, body) =>
      Promise.resolve().then(() => {
        // E16's checks (api.md §10.4), then block-continued with reason chat.
        const r = get(id);
        inHistory(id, r.events);
        const run = foldRun(r);
        const exec = latestFinishedExec(block, r.events);
        if (run.blocks.get(block)?.status !== 'done' || exec === null) {
          throw new Refused(409, `Block ${block} is not done; it can be continued as a chat once it has finished.`);
        }
        if (run.status !== 'waiting' && run.status !== 'finished') throw new Refused(409, `Run is ${run.status}; a stage can be continued as a chat when it waits or has finished.`);
        if (openChat(r)) throw new Refused(409, 'Finish the chat with work first (Done).');
        // The worktree of the block's project (api.md §19.11).
        const at = run.blocks.get(block)?.project ?? null;
        const w = foldWorktrees(r.events).find((x) => x.project === at);
        if (w?.state === 'discarded') throw new Refused(409, `The worktree of this run is gone: it was ${w.state}.`);
        // After a merge (api.md §42.7): a new round in a new worktree at the same path and branch.
        if (w?.state === 'merged' && !w.removed) throw new Refused(409, 'Tako is still cleaning up the first round. Try again in a moment.');
        const badChoice = choiceRefusal(body);
        if (badChoice) throw new Refused(400, badChoice);
        accountRefusal(body.account);
        const noTree = newRound(r, block);
        const names = save(r, body.attachments);
        const turn = Math.max(lastTurn(r, block), 1) + 1;
        write(r, {
          type: 'block-continued', block, exec, reason: 'chat', message: body.text, turn, mode: body.mode ?? 'manual', stream: 0,
          ...askedFor(r, block, body),
          ...(names.length ? { attachments: names } : {}),
          ...turnAccount(r, block, body.account),
        });
        if (noTree !== null) {
          heldTurn.set(r, { block, message: body.text, mode: body.mode ?? 'manual' });
          roundWait(r, block, exec, noTree);
        } else {
          reply(r, block, exec, turn);
        }
      }),
    interrupt: (id, block) =>
      Promise.resolve().then(() => {
        // E17 (api.md §10.4): only while Claude works, or asks to use a tool.
        const r = get(id);
        const last = blockEvents(r, block).at(-1);
        const working = last && (last.type === 'block-started' || last.type === 'block-continued' || (last.type === 'block-waiting' && last.reason === 'tool'));
        if (!last || !working || !foldRun(r).blocks.get(block)?.chat) throw new Refused(409, `Claude is not working in ${block}.`);
        const exec = last.exec ?? 1;
        write(r, { type: 'block-interrupted', block, exec });
        write(r, { type: 'block-waiting', block, exec, reason: 'turn', turn: lastTurn(r, block), choices: ['answer', 'accept'] });
      }),
    attachmentUrl: (id, name) => runs.get(id)?.attachments?.get(name) ?? '',
    runDiff: (id, project) =>
      Promise.resolve().then(() => {
        // E19: written before each worktree-committed; recorded for quick-worktree and the multi-repo run (api.md §19.12).
        // After a merge each round has its own (api.md §42.7): an earlier round's end is result.<n>.diff, the last
        // recorded one result.diff. A round made here has no recorded diff: Claude's turns are not simulated, so its end
        // changes nothing, and round 1's diff is never served for it.
        const r = get(id);
        const tree = project ?? null;
        const w = foldWorktrees(r.events).find((x) => x.project === tree);
        if (w?.end == null) return null;
        const mine = (e: TakoEvent) => (('project' in e && typeof e.project === 'string' ? e.project : null) === tree);
        const recorded = parseEventLines(fixtureFile(`${runDir(id)}/events.jsonl`));
        const ends = recorded.flatMap((e) => (e.type === 'worktree-committed' && mine(e) ? [e.commit] : []));
        const roundsOf = (log: readonly TakoEvent[]) => log.filter((e) => e.type === 'worktree-created' && mine(e)).length;
        const at = ends.indexOf(w.end);
        if (at === -1 && roundsOf(r.events) > roundsOf(recorded)) return '';
        const handle = project === undefined ? '' : `${project}.`;
        const name = at === -1 || at === ends.length - 1 ? `result.${handle}diff` : `result.${handle}${at + 1}.diff`;
        const text = files[`../fixtures/${runDir(id)}/${name}`];
        return typeof text === 'string' ? text : '';
      }),
    mergeCheck: (id, project) => Promise.resolve().then(() => check(id, project)),
    merge: (id, project) =>
      Promise.resolve().then(() => {
        // E21 (api.md §11.4): refused unless E20 says can; then the merge and the clean-up, as §11.6 records them.
        const c = check(id, project);
        if (c.busyGit !== null) throw new Refused(409, `Your main tree is in the middle of a git ${c.busyGit}. Finish or abort it, then merge again.`);
        if (c.dirty.length > 0) {
          throw new Refused(409, `These files have uncommitted changes in your tree, and the run changed them too: ${c.dirty.join(', ')}. Commit or stash them, then merge again.`);
        }
        if (c.conflicts.length > 0) {
          throw new Refused(409, `The run's change conflicts with ${c.into ?? 'HEAD'} in: ${c.conflicts.join(', ')}. Merge it yourself: git cherry-pick tako/${id}, then press Discard.`);
        }
        if (c.run !== null) {
          throw new Refused(409, `Claude is working in the main tree (${c.run}). Wait for its turn to end, or press Stop.`, c.run, null, c.runProject);
        }
        if (c.into === null) throw new Refused(409, 'Your main tree is on no branch (detached HEAD). Check out a branch, then merge again.');
        if (c.applied) throw new Refused(409, `The change is already in ${c.into}. Press Discard.`);
        const r = get(id);
        const at = project === undefined ? {} : { project };
        write(r, { type: 'worktree-merged', ...at, into: c.into, onto: 'd41f0c3a6e2b8f1d4c7a9e0b3f5d2c8a1e6b4f7d', commit: '0b6e95d17c3a2f8e4d1b6c9a0e5f3d7b2c8a4e1f' });
        write(r, { type: 'worktree-removed', ...at });
      }),
    discard: (id, _force, project) =>
      Promise.resolve().then(() => {
        // E22 (api.md §11.4, §19.12).
        const r = get(id);
        const w = treeOf(id, project); // 404 first, as the server answers (api.md §19.12)
        if (!runEnded(r.events) || w.state !== 'committed') throw new Refused(409, `Run ${id} is still running. Stop it first.`);
        const at = project === undefined ? {} : { project };
        write(r, { type: 'worktree-discarded', ...at });
        write(r, { type: 'worktree-removed', ...at });
      }),
    rerun: (id, body) =>
      Promise.resolve().then(() => {
        // E54 (api.md §30.5): the checks in their order, then run-rewound; the runner then starts the stage as a new
        // execution on the tree put back. Git's side comes from `fixtureRerun`.
        const r = get(id);
        const refused = rerunRefusal(r.graph, r.events, body, {
          handEdits: fixtureRerun.handEdits.get(id) ?? [], treeGone: fixtureRerun.goneTrees.has(id),
        });
        if (refused) throw new Refused(refused.status, refused.error, null, refused.dirtyWorktree ?? null, null, refused.code ?? null);
        const tree = treeBefore(r.graph, r.events, body.block) ?? '';
        const text = body.text?.trim() ?? '';
        write(r, {
          type: 'run-rewound', from: body.block, blocks: rerunBlocks(r.graph, body.block, switchedOff(r.events)), tree,
          ...(text === '' ? {} : { text }),
        });
        fixtureRerun.handEdits.delete(id); // put back: the hand edits are gone
        const was = foldRun(r).blocks.get(body.block);
        const performer = r.events.findLast((e) => e.type === 'block-started' && e.block === body.block);
        write(r, {
          type: 'block-started', block: body.block, exec: (was?.exec ?? 0) + 1,
          ...(performer?.type === 'block-started' && performer.performer !== undefined ? { performer: performer.performer } : {}),
          ...(loopsAround(r.graph, body.block).length > 0 ? { round: 1 } : {}), tree,
        });
      }),
    archive: (id) =>
      Promise.resolve().then(() => {
        // E31 (api.md §17.2, §17.4): the refusals in their order, then run-archived.
        const log = logOf(id);
        const r = runs.get(id);
        const refused = archiveRefusal(id, {
          state: r ? foldRun(r).status : 'ready',
          worktrees: r ? foldWorktrees(r.events) : [],
          archived: foldArchived(log.events),
        });
        if (refused) throw new Refused(409, refused.error);
        write(log, { type: 'run-archived' });
      }),
    restore: (id) =>
      Promise.resolve().then(() => {
        const log = logOf(id);
        if (foldArchived(log.events) === null) throw new Refused(409, `Run ${id} is not in History.`);
        write(log, { type: 'run-restored' });
      }),
    pinTicket: (id, ref) =>
      Promise.resolve().then(() => {
        // E41 (api.md §26.6): any started run, History's too; a ready run picks its ticket in Start (E4).
        const log = logOf(id);
        if (!log.events.some(movesRun)) throw new Refused(409, `Run ${id} has not started. Pick the ticket in the Start panel.`);
        write(log, { type: 'run-ticket', ticket: ref === null ? null : freezeTicket(ref) });
      }),
    rename: (id, name) =>
      Promise.resolve().then(() => {
        // E42 (api.md §27.2): any run, History's and ready ones too; trimmed, empty is null; unchanged writes nothing.
        const log = logOf(id);
        if (name !== null && typeof name !== 'string') throw new Refused(400, 'name: a text or null.');
        const trimmed = name === null ? '' : name.trim();
        if ([...new Intl.Segmenter().segment(trimmed)].length > 80 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
          throw new Refused(400, "A run's name is one line of at most 80 characters.");
        }
        const next = trimmed === '' ? null : trimmed;
        if (next === foldName(log.events)) return;
        write(log, { type: 'run-renamed', name: next });
      }),
    setStatus: (id, status, note) =>
      Promise.resolve().then(() => {
        // E71 (api.md §42.4): any run, History's, ready and stopped ones too; label and end frozen from the list in force.
        const log = logOf(id);
        if (status !== null && typeof status !== 'string') throw new Refused(400, 'status: an id of the list, or null.');
        const list = listInForce(statusFile, home ?? '');
        const at = status === null ? -1 : list.findIndex((x) => x.id === status);
        if (status !== null && at === -1) {
          throw new Refused(400, `There is no status "${status}" in ${fixtureNames.get(home ?? '') ?? home}'s list. Open the list again.`);
        }
        const trimmed = status === null || note === null ? '' : note.trim();
        if ([...new Intl.Segmenter().segment(trimmed)].length > 120 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
          throw new Refused(400, 'A note is one line of at most 120 characters.');
        }
        const next = trimmed === '' ? null : trimmed;
        const now = foldStatus(log.events);
        if (status === null ? now === null : now?.id === status && now.note === next) return;
        write(log, status === null
          ? { type: 'run-status', status: null, label: null, end: false, note: null }
          : { type: 'run-status', status, label: list[at].label, end: at === list.length - 1, note: next });
      }),
    setPriority: (id, priority) =>
      Promise.resolve().then(() => {
        // E86 (api.md §48.4): any run, as E71; the same level writes nothing.
        const log = logOf(id);
        const level = checkedPriority(priority);
        if ((foldPriority(log.events)?.level ?? null) === level) return;
        write(log, { type: 'run-priority', priority: level });
      }),
    todo: (id, body) =>
      Promise.resolve().then(() => {
        // E87 (api.md §48.4): one op on the folded list; an unchanged op writes nothing.
        const log = logOf(id);
        const used = new Set(log.events.flatMap((e) => (e.type === 'run-todo' && e.op === 'add' ? [e.todo] : [])));
        const next = applyTodo(foldTodos(log.events), body, used);
        if (!next.changed) return;
        write(log, {
          type: 'run-todo', op: body.op, todo: next.todo,
          ...(body.op === 'add' || body.op === 'edit' ? { text: next.todos.find((t) => t.id === next.todo)?.text ?? '' } : {}),
          ...(body.op === 'move' ? { after: body.after } : {}),
        });
      }),
    liveText: (id, block, exec, after, onMessage) => replay(id, block, exec, after, onMessage, false),
    liveSubagents: (id, block, exec, after, onMessage) => replay(id, block, exec, after, onMessage, true),
    readSubagents: (id, block, exec) =>
      new Promise((resolve) => {
        const got: LiveMessage[] = [];
        replay(id, block, exec, 0, (m) => got.push(m), true);
        void Promise.resolve().then(() => resolve(got));
      }),
    readText: (id, block, exec) =>
      new Promise((resolve) => {
        const got: LiveMessage[] = [];
        replay(id, block, exec, 0, (m) => got.push(m), false);
        void Promise.resolve().then(() => resolve(got));
      }),
    put: (summary, run) => {
      runs.set(summary.id, run);
      summaries.unshift(summary);
    },
    add: (summary, run, body, attachments, framework) =>
      Promise.resolve().then(() => {
        runs.set(summary.id, run);
        summaries.unshift(summary);
        begin(summary.id, run, body, framework);
        // An interactive first stage is a chat: turn 1 begins with the task and its files (api.md §9.3, §10.1).
        const first = run.graph.blocks[0];
        if (first?.kind !== 'stage' || !first.interactive) return;
        const names = save(run, attachments);
        // api.md §24.1: this run's choice for the stage, else the fallback (`claude` has no agent file).
        const choice = body.stages?.[first.id];
        // api.md §45.4: the account this launch uses, always set once the run has one.
        const account = choice?.account ?? runAccount(run.events)?.id;
        write(run, {
          type: 'block-started', block: first.id, exec: 1, performer: 'claude', turn: 1, mode: 'manual', stream: 0,
          model_requested: choice?.model ?? 'sonnet', effort_requested: choice?.effort ?? null,
          ...(names.length ? { attachments: names } : {}),
          ...(account === undefined ? {} : { account }),
        });
        reply(run, first.id, 1, 1);
      }),
  };
  return source;
}

/** E1's and E33's row `account` (api.md §45.5): the newest launch's, else run-started's, else `default`. */
function rowAccount(events: readonly TakoEvent[]): string {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if ((e.type === 'block-started' || (e.type === 'block-continued' && (e.reason === 'answer' || e.reason === 'chat'))) && e.account !== undefined) return e.account;
  }
  return runAccount(events)?.id ?? DEFAULT_ACCOUNT;
}

/** run-started's `framework` as the server freezes it (api.md §12.3); the recorded server copies no file, so the hash is made up. */
const frozen = (f: Framework) => ({
  name: f.name, prompt_source: f.prompt, prompt_file: f.prompt === null ? null : 'framework.md',
  hash: f.prompt === null ? null : `sha256:${'0'.repeat(64)}`,
  user_claude_md: f.userClaudeMd, user_skills: f.userSkills, auto_memory: f.autoMemory,
});

/** E13's `readiness` as the server reads it each time (api.md §14.2): the recorded facts, `ready` from them and the
 *  framework now. */
const readNow = (p: Project): Project =>
  (p.readiness === null ? p : { ...p, readiness: { ...p.readiness, ready: readinessView(p.framework, p.readiness, null).ready } });

/** The server's 409 when Claude works in the main tree (api.md §9.3). */
/** The session the recorded imported run came from. */
const RECORDED_SESSION: Omit<Session, 'imported'> = {
  id: '5d0c2e91-7a4b-4c3e-9f10-2b6a8e4d1c07', short: '5d0c2e91', started: '2026-11-24T09:02:11+01:00', updated: '2026-11-24T09:31:55+01:00',
  message: 'Add a rate limit to the public search endpoint.', calls: 4,
};
/** E36's sessions of the first project (api.md §22), newest first: one not imported yet, one imported already. */
const RECORDED_SESSIONS: readonly Omit<Session, 'imported'>[] = [
  {
    id: '7f3e9a12-0000-4000-8000-000000000002', short: '7f3e9a12', started: '2026-11-26T14:05:00+01:00', updated: '2026-11-26T14:48:30+01:00',
    message: 'Add a search box to the settings page.', calls: 4,
  },
  RECORDED_SESSION,
];
/** The recorded imported run and its ready run, which an E37 here copies under the new name. */
const IMPORTED_RUN = '2026-11-24-rate-limiter-imported';
const READY_RUN = '2026-11-25-rate-limiter';
const IMPORTED_PIPELINE = 'rate-limiter';

/** The server's slug (Session.rakumod `slug`): lower case, other characters one `-`, leading words without a letter
 *  dropped, at most `words` words. */
function slug(text: string, words: number): string {
  const w = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  while (w.length > 0 && !/^[a-z]/.test(w[0] ?? '')) w.shift();
  return w.slice(0, words).join('-');
}

/** E7's checks on a budget pause (api.md §23.4), and the `budget` its run-resumed carries. A pause from E6 resumes as before.
 *  A daily budget pause (§32.6) goes on only "anyway": the recorded run paused in `pause` mode, still ahead. */
function resumeBudget(pause: RunPause | null, body: ResumeBody | undefined): { budget?: Budget | null; daily_budget?: false } {
  const budget = body?.budget;
  if (isDailyPause(pause)) {
    if (body?.daily_budget === false) return { daily_budget: false };
    throw new Refused(409, `${dailyWords(pause.reached.used, pause.reached.allowed)} Go on anyway, or wait until it resumes.`);
  }
  if (!isBudgetPause(pause)) return budget === undefined ? {} : { budget };
  const key = reachedKey(pause);
  const now = key === 'cost' ? `cost $${(pause.reached.cost ?? 0).toFixed(2)}` : `5-hour window ${percent(pause.reached.fiveHour ?? 0)}%`;
  const was = key === 'cost' ? `$${(pause.budget.cost ?? 0).toFixed(2)}` : `${percent(pause.budget.five_hour ?? 0)}%`;
  if (budget === undefined) throw new Refused(409, `This run paused at its budget (${now}, budget ${was}). Raise the budget, or resume without one.`);
  if (budget === null) return { budget };
  const bad = budgetRefusal(budget);
  if (bad) throw new Refused(400, bad);
  const level = pause.reached.fiveHour;
  if (budget.five_hour !== undefined && level !== undefined && budget.five_hour <= level) {
    throw new Refused(409, `The 5-hour window is at ${percent(level)}% already; a budget of ${percent(budget.five_hour)}% would pause again at once.`);
  }
  const spent = pause.reached.cost;
  if (budget.cost !== undefined && spent !== undefined && budget.cost <= spent) {
    throw new Refused(409, `This run has cost $${spent.toFixed(2)} already; a budget of $${budget.cost.toFixed(2)} would pause again at once.`);
  }
  return { budget };
}

export const busyText = (project: string, run: string) =>
  `Claude is working in ${project}'s main tree (${run}). Wait for its turn to end, or press Stop.`;

/** The recorded server: projects.json, templates.json for every project, and the recorded runs in
 *  the first project (and in notes). A new run (E11) is checked as the server checks it, then started as E4 starts one.
 *  `accounts` (api.md §45.12): the three accounts of accounts/list.json and the pipeline accounts of
 *  templates-with-accounts.json; without, one account, as with no ~/.tako/accounts.json. */
export function fixtureServer({ accounts: withAccounts = false }: { accounts?: boolean } = {}): Server {
  tickets = recordedTickets(); // each server starts from ticket.json
  statusFile = recordedStatuses(); // and from statuses/statuses.json
  const projects = parseProjects(JSON.parse(fixtureFile('projects.json')), 'projects.json');
  for (const p of projects) fixtureNames.set(p.id, p.name);
  const templates = parseTemplates(JSON.parse(fixtureFile('templates.json')), 'templates.json');
  const frameworks = parseFrameworks(JSON.parse(fixtureFile('frameworks.json')), 'frameworks.json');
  // The first project has runs.json; another has <name>.runs.json if recorded (notes: a chat with Claude's questions).
  const sources = new Map<string, FixtureSource>(projects.map((p, i) => [
    p.id, i === 0 ? fixtureSource('runs.json', p.id, DEV_STATUS_RUNS, withAccounts ? ['accounts/runs.json'] : []) : files[`../fixtures/${p.name}.runs.json`] !== undefined ? fixtureSource(`${p.name}.runs.json`, p.id) : emptySource(p.id),
  ]));
  /** E33's `usage` (api.md §20), a sample timed from now: the 5-hour window resets later today, the week on another day,
   *  and the week at 80% or more. E35 reads it anew: as of now, and the call itself counts toward the 5-hour window. */
  const minutes = (n: number) => localIsoTime(new Date(Date.now() + n * 60_000));
  let usage: ClaudeUsage = {
    fiveHour: { used: 0.43, resetsAt: minutes(130) },
    sevenDay: { used: 0.82, resetsAt: minutes(4 * 24 * 60 + 90) },
    seenAt: minutes(-12),
  };
  /** `~/.tako/daily-budget.json` (api.md §32.2): the default until E55 saves another, kept in memory. */
  let dailyBudget: DailyBudget = { days: ['mon', 'tue', 'wed', 'thu', 'fri'], mode: 'warn' };
  /** The reading with its pace, as E33 and E35 answer it (api.md §32.4). */
  const paced = (): ClaudeUsage => ({ ...usage, pace: fixturePace(usage.sevenDay, dailyBudget, new Date()) });
  /** E11's 409 while the week is ahead of its pace in `pause` mode (api.md §32.5); null when it may start. `account`
   *  (api.md §45.6): the run's account, with its own setting and reading. */
  const aheadOfPace = (account = 'default'): string | null => {
    const u = account === 'default' ? paced() : pacedFor(account);
    const mode = account === 'default' ? dailyBudget.mode : acc.dailyBudget(account).mode;
    if (mode !== 'pause' || !u || !u.pace || !u.sevenDay || u.sevenDay.used < u.pace.allowed) return null;
    const resumes = dailyResumesAt(u.pace.next);
    return `${dailyWords(u.sevenDay.used, u.pace.allowed)} Start anyway, or wait until ${(resumes && localWhen(resumes, new Date())) ?? u.pace.next}.`;
  };
  for (const s of sources.values()) s.dailyCheck = aheadOfPace;
  /** A second account's sample reading: early in both of its windows, unless a test sets its week (fixtureAccountWeek). */
  const otherUsage = (id: string): ClaudeUsage => ({
    fiveHour: { used: 0.03, resetsAt: minutes(200) }, sevenDay: { used: fixtureAccountWeek.get(id) ?? 0.12, resetsAt: minutes(5 * 24 * 60) },
    seenAt: minutes(-20),
  });
  const recordedAccounts = withAccounts ? parseAccounts(JSON.parse(fixtureFile('accounts/list.json')), 'accounts/list.json') : null;
  const acc = fixtureAccounts(recordedAccounts, {
    project: (id) => project(id),
    pipelines: (id) => offeredIn(id).map((t) => t.name),
    saved: withAccounts
      ? Object.fromEntries(parseTemplates(JSON.parse(fixtureFile('templates-with-accounts.json')), 'templates-with-accounts.json').templates
        .flatMap((t) => (t.account === null ? [] : [[t.name, t.account]])))
      : {},
    // An account never logged in has no reading yet.
    usage: (id) => (id === 'default' ? usage : recordedAccounts?.find((a) => a.id === id)?.loggedIn ? otherUsage(id) : null),
  });
  /** A reading with its account's pace (api.md §45.5). */
  const pacedFor = (id: string): ClaudeUsage | null => {
    if (id === 'default') return paced();
    const u = acc.usage(id);
    return u && { ...u, pace: fixturePace(u.sevenDay, acc.dailyBudget(id), new Date()) };
  };
  const accountsOf = (projectId: string) => ({ resolve: (pipeline: string) => acc.resolve(projectId, pipeline), known: acc.known });
  for (const [id, s] of sources) s.accounts = accountsOf(id);
  // E88 and E89 (api.md §48.9): in memory, seeded from priority/templates.shop.json once it is recorded.
  const pipes = fixturePipelines(
    pipelinesFile(recordedPipelines(projects)), (id, name) => offeredIn(id).some((t) => t.name === name), (id) => project(id).name,
    () => fixturePipelinesFile.broken,
  );
  for (const [id, s] of sources) s.pipelinePriority = (pipeline) => pipes.startPriority(id, pipeline);
  /** Removed from the list (E34, api.md §9.1): left out of E13 and E33, not a project for the other endpoints, until E14. */
  const hidden = new Set<string>();
  const listed = () => projects.filter((p) => !hidden.has(p.id));
  const project = (id: string) => {
    const p = listed().find((q) => q.id === id);
    if (!p) throw new Refused(404, `There is no project ${id}.`);
    return p;
  };
  /** E56's folders (api.md §35.6): fixtures/folders.json. */
  const folderTree = parseFolderTree(JSON.parse(fixtureFile('folders.json')));
  /** E14 (api.md §35.3): every path checked, all or nothing, every refusal named. A known project is listed again
   *  (E34's `hidden`, api.md §9.1); a new one joins the list in memory, with no runs and no recorded readiness. */
  const addPaths = (paths: readonly string[]): Project[] => {
    const known = (path: string) => projects.find((p) => p.path === realPath(path));
    const refused = paths.flatMap((path) => (known(path) ? [] : [pathRefusal(folderTree, path)].filter((r) => r !== null)));
    if (refused.length > 0) throw new Refused(400, refused.join(' '));
    return paths.map((path) => {
      const was = known(path);
      if (was) {
        hidden.delete(was.id);
        return was;
      }
      const real = realPath(path) ?? path;
      const name = real.slice(real.lastIndexOf('/') + 1);
      const handle = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const p: Project = {
        id: projectId(real), name, label: name, path: real, source: 'added', used: null,
        handle: /^[a-z]/.test(handle) && !projects.some((q) => q.handle === handle) ? handle : null,
        orphans: { count: 0, folders: [], branches: [], pins: [] }, framework: 'full', readiness: null, account: null,
      };
      projects.push(p);
      builders.set(p.id, fixtureTemplates(agentsOf(p), () => templates.templates, graphOf, recordedText, [], []));
      return p;
    });
  };
  /** The drawing of a new run: templates/<name>.graph.json, else a recorded run of that pipeline. */
  const graphOf = async (name: string): Promise<Graph | null> => {
    const own = files[`../fixtures/templates/${name}.graph.json`];
    if (typeof own === 'string') return parseGraph(JSON.parse(own), `templates/${name}.graph.json`);
    for (const s of sources.values()) {
      for (const r of (await s.listRuns()).runs) {
        if (r.pipeline !== name || (r.problems ?? 0) > 0) continue;
        const g = (await s.loadRun(r.id)).graph;
        if (g) return g;
      }
    }
    return null;
  };
  /** A shipped template's file as written: the pipeline part of a recorded run.tako of it. */
  const recordedText = (name: string): string | null => {
    const r = parseRunList(JSON.parse(fixtureFile('runs.json'))).runs.find((x) => x.pipeline === name && (x.problems ?? 0) === 0);
    const text = r ? files[`../fixtures/${r.id}/run.tako`] : undefined;
    return typeof text === 'string' ? pipelineText(text) : null;
  };
  // E25 to E28 (api.md §13): the first project starts with one template of its own, review-fix, which has a problem.
  // agents.json for every project; agents.<name>.json: a project's own agents, listed to the others (api.md §19.9).
  const shared = parseAgents(JSON.parse(fixtureFile('agents.json')), 'agents.json').agents;
  const agentsOf = (p: Project): Agents => ({
    agents: shared,
    projects: projects.flatMap((q) => {
      const own = files[`../fixtures/agents.${q.name}.json`];
      if (q.id === p.id || q.handle === null || typeof own !== 'string') return [];
      return [{ id: q.id, handle: q.handle, agents: parseAgents(JSON.parse(own), `agents.${q.name}.json`).agents }];
    }),
  });
  const seed = [{
    graph: parseGraph(JSON.parse(fixtureFile('builder/review-fix.graph.json')), 'builder/review-fix.graph.json'),
    purpose: 'a builder, then QA on its diff, then you approve.',
    text: fixtureFile('builder/review-fix.tako'),
  }];
  // Its History (api.md §17.6): templates.json's `archived`, older copies of review-fix.
  const archivedSeed = templates.archived.map((a) => ({ ...seed[0], file: a.file }));
  // notes' own `nightly` (api.md §44.12): a ready copy of quick, derived from the recorded quick run's drawing, so
  // Pipelines shows Run and Schedule… where the recorded schedules live.
  const quick = parseGraph(JSON.parse(fixtureFile('quick-worktree/graph.json')), 'quick-worktree/graph.json');
  const nightly = [{
    graph: { ...quick, pipeline: 'nightly', file: '.tako/nightly.tako' },
    purpose: templates.templates.find((t) => t.name === 'quick')?.purpose ?? '',
    text: null,
  }];
  const builders = new Map<string, FixtureTemplates>(projects.map((p, i) => [
    p.id, fixtureTemplates(
      agentsOf(p), () => templates.templates, graphOf, recordedText, i === 0 ? seed : p.name === 'notes' ? nightly : [], i === 0 ? archivedSeed : [],
    ),
  ]));
  const builder = (id: string): FixtureTemplates => {
    project(id);
    const b = builders.get(id);
    if (!b) throw new Refused(404, `There is no project ${id}.`);
    return b;
  };
  /** E15's list: the project's own templates first; a copy in `.tako/` wins over the shipped one of its name. */
  const offeredIn = (id: string) => {
    const b = builders.get(id);
    const own = b?.listed() ?? [];
    return [...own, ...templates.templates.filter((t) => !own.some((o) => o.name === t.name) && !b?.hides(t.name))];
  };
  // E75 to E78 (api.md §44.12): schedules/list.json, changed in memory; E33 reads the same memory (api.md §46.4).
  const schedules = fixtureSchedules(parseSchedules(JSON.parse(fixtureFile('schedules/list.json')), 'schedules/list.json'), {
    project,
    templates: offeredIn,
    facts: async (id, run) => {
      const s = sources.get(id);
      // A run in History too: a run whose result went away moves there by itself.
      const rows = s ? [...(await s.listRuns()).runs, ...(await s.listArchived()).runs] : [];
      const row = rows.find((r) => r.id === run);
      return row ? { state: row.state, waits: row.waits, worktrees: row.worktrees, pause: row.pause } : null;
    },
    // E76 checks as E11 does (api.md §44.7), in E11's words.
    runRefusal: async (id, name) => {
      const p = project(id);
      const f = frameworks.find((x) => x.name === p.framework);
      const t = offeredIn(p.id).find((x) => x.name === name);
      if (!t) return null;
      if (f && !offers(f, t)) return `Framework ${p.framework} does not offer the template ${t.name}.`;
      const own = t.source === 'repository' ? await builders.get(p.id)?.read(t.name).catch(() => null) : null;
      if (own && own.problems.length > 0) return `Run has problems: ${own.problems.map(problemText).join('\n')}`;
      if (own?.graph?.blocks.length === 0) return `The template "${t.name}" has no blocks yet.`;
      return null;
    },
    // api.md §46.2: the daily budget of the account its fires use (E79's, §45.2), as E55 left it.
    budgetPauses: (id, pipeline) => {
      const account = acc.resolve(id, pipeline).id;
      return (account === 'default' ? dailyBudget : acc.dailyBudget(account)).mode === 'pause';
    },
  });
  return {
    kind: 'fixtures',
    agents: (id) => Promise.resolve().then(() => builder(id).agents()),
    createTemplate: (id, body) => Promise.resolve().then(() => builder(id).create(body)),
    template: (id, name) => Promise.resolve().then(() => builder(id).read(name)),
    editTemplate: (id, name, body) => Promise.resolve().then(() => builder(id).edit(name, body.version, body.ops)),
    saveText: (id, name, body) => Promise.resolve().then(() => builder(id).saveText(name, body.version, body.text)),
    archiveTemplate: (id, name) => Promise.resolve().then(() => builder(id).archive(name)),
    renameTemplate: (id, name, body) =>
      Promise.resolve().then(async () => {
        // E43 (api.md §27.4): the file renamed, then what still names the old name: ready runs whose start names it.
        projectsReadable(); // api.md §45.7: the saved account must move with it
        pipes.readable(); // api.md §48.5: and the priority and to-dos
        const { file, templates: uses } = await builder(id).rename(name, body.version, body.name);
        const runs = sources.get(id);
        const ready = file.name === name || !runs ? [] : (await runs.listRuns()).runs.filter((r) => r.state === 'ready' && r.pipeline === name).map((r) => r.id).sort();
        // A shipped or home pipe of the old name is listed again: the start still names a pipe.
        if (file.name !== name && !offeredIn(id).some((t) => t.name === name)) runs?.pipelineRenamed(name, file.name);
        // api.md §45.7: the saved account moves to the new name in the same write.
        if (file.name !== name) acc.renamed(id, name, file.name);
        // api.md §48.5: the entry moves; the old name keeps nothing.
        if (file.name !== name) pipes.renamed(id, name, file.name);
        return { ...file, stillNamed: { runs: ready, templates: uses } };
      }),
    restoreTemplate: (id, file) => Promise.resolve().then(() => builder(id).restore(file)),
    listProjects: () => Promise.resolve().then(() => listed().map((p) => ({ ...readNow(p), account: acc.projectAccount(p.id) }))),
    addProject: (path) => Promise.resolve().then(() => addPaths([path])[0]),
    addProjects: (paths) =>
      Promise.resolve().then(() => {
        if (paths.length === 0 || paths.length > 50) throw new Refused(400, 'paths: 1 to 50 folders.');
        return addPaths(paths);
      }),
    folders: (q) => Promise.resolve().then(() => listFolders(folderTree, q, (path) => listed().find((p) => p.path === path)?.id ?? null)),
    templates: (id, name) =>
      Promise.resolve().then(() => {
        // E15 with ?framework= (api.md §9.2): what that framework offers; without it, the project's default.
        const want = name ?? project(id).framework;
        const f = frameworks.find((x) => x.name === want && want !== 'legacy');
        if (!f) throw new Refused(400, `There is no framework "${want}".`);
        // `archived` is not filtered by framework (api.md §17.6).
        return {
          ...templates, archived: builder(id).archived(),
          // api.md §45.7: each row's saved account.
          templates: offeredIn(id).filter((t) => offers(f, t)).map((t) => ({ ...t, account: acc.pipelineAccount(id, t.name), ...pipes.entry(id, t.name) })),
          // api.md §48.6.
          pipelinesProblem: pipes.problem(),
        };
      }),
    frameworks: () => Promise.resolve().then(() => [...frameworks]),
    setFramework: (id, name) =>
      Promise.resolve().then(() => {
        // E23 (api.md §12.2): unknown, legacy or with a problem is refused; kept in memory only.
        const p = project(id);
        const refused = frameworkRefusal(frameworks, name);
        if (refused) throw new Refused(400, refused);
        const changed = { ...p, framework: name };
        projects.splice(projects.indexOf(p), 1, changed);
        // As E23 answers (api.md §12.2): the project without `readiness`; E13 reads it again.
        return { ...changed, readiness: null, account: acc.projectAccount(p.id) };
      }),
    async createRun(id, body) {
      // api.md §9.3, in its order: body, framework and template, the task, another run running, the checks.
      const p = project(id);
      const fname = body.framework ?? p.framework;
      const refused = frameworkRefusal(frameworks, fname);
      if (refused) throw new Refused(400, refused);
      const f = frameworks.find((x) => x.name === fname);
      const t = offeredIn(p.id).find((x) => x.name === body.template);
      if (!t) throw new Refused(400, `There is no template "${body.template}" in ${p.name}.`);
      if (f && !offers(f, t)) throw new Refused(400, `Framework ${fname} does not offer the template ${t.name}.`);
      if (t.problem !== null) {
        const line = /^line (\d+)/.exec(t.problem)?.[1];
        throw new Refused(400, `The template "${t.name}" does not parse${line ? ` (line ${line})` : ''} — fix it in the builder's Text.`);
      }
      // api.md §26.5: the ticket is read in step 1, frozen from the ref and E39's memo.
      const ticket = body.ticket === undefined ? null : freezeTicket(body.ticket);
      if (t.task !== null && !body.parameters[t.task]?.trim()) throw new Refused(400, `The task "${t.task}" is empty.`);
      const badBudget = budgetRefusal(body.budget);
      if (badBudget) throw new Refused(400, badBudget);
      // api.md §32.5: ahead of the week's pace in `pause` mode, unless "anyway"; Just Claude is never refused.
      const ahead = t.name === 'solo' || body.daily_budget === false ? null : aheadOfPace(body.account ?? acc.resolve(p.id, t.name).id);
      if (ahead) throw new Refused(409, ahead, null, null, null, 'daily_budget');
      const runs = sources.get(p.id) ?? emptySource();
      const own = t.source === 'repository' ? await builders.get(p.id)?.read(t.name).catch(() => null) : null;
      if (own && own.problems.length > 0) throw new Refused(400, `Run has problems: ${own.problems.map(problemText).join('\n')}`);
      if (own?.graph?.blocks.length === 0) throw new Refused(400, `The template "${t.name}" has no blocks yet.`);
      const graph = own?.graph ?? (await graphOf(t.name));
      // api.md §19.3: other projects only for Just Claude, each known, not home, once, with a handle.
      const others = (body.projects ?? []).map((q) => {
        if (t.tree !== 'main') throw new Refused(400, `Only Just Claude can work in a second repository for now; template ${t.name} works in a worktree.`);
        const o = listed().find((x) => x.id === q);
        if (!o) throw new Refused(400, `There is no project ${q}.`);
        if (o.id === p.id) throw new Refused(400, `${o.name} is the run's own project.`);
        if (o.handle === null) throw new Refused(400, `${o.name} has no handle Tako can use.`);
        return o;
      });
      if (new Set(others.map((o) => o.id)).size < others.length) throw new Refused(400, 'A project is named twice in projects.');
      // Only a run in the main tree waits for the main tree (api.md §11.2); a worktree is new. With other projects, each
      // of their main trees too, held by its own runs or by another project's chat that works there (api.md §19.5).
      // The 409 names the run and its project (`run_project`, api.md §11.2): another project's chat may hold this tree.
      const holder = (q: Project): { run: string; project: string } | null => {
        const own = sources.get(q.id)?.working() ?? null;
        if (own !== null) return { run: own, project: q.id };
        for (const [id, x] of sources) {
          const run = x.holds(q.path);
          if (run !== null) return { run, project: id };
        }
        return null;
      };
      for (const q of graph && worksInMainTree(graph) ? [p, ...others] : []) {
        const busy = holder(q);
        if (busy) throw new Refused(409, busyText(q.name, busy.run), busy.run, null, busy.project);
      }
      const missing = t.parameters.find((q) => q.default === null && !body.parameters[q.name]?.trim());
      if (missing) {
        throw new Refused(400, `Run has problems: line 1, start "${t.name}": the parameter "${missing.name}" has no default and is not given — `
          + `add a line ${missing.kind === 'text' ? `${missing.name} "..."` : `${missing.name} agent-name`}.`);
      }
      if (!graph) throw new Refused(400, `The recorded runs have no drawing of ${t.name}; start it with Tako's server running.`);
      const badStages = stagesRefusal(graph, body.stages);
      if (badStages) throw new Refused(400, badStages);
      const badConductor = conductorRefusal(graph, body, 'tako') ?? runChoiceRefusal(body, 'tako');
      if (badConductor) throw new Refused(400, badConductor);
      // api.md §45.7: an unknown account is a 400 everywhere.
      for (const a of [body.account, ...Object.values(body.stages ?? {}).map((c) => c.account)]) {
        if (a !== undefined && !acc.known(a)) throw new Refused(400, `There is no account "${a}".`);
      }
      projectsReadable(); // api.md §45.2
      const taken = new Set((await runs.listRuns()).runs.map((r) => r.id));
      const newId = runId(localIsoTime(new Date()).slice(0, 10), t.name, body.parameters[t.task ?? ''] ?? '', taken, ticket);
      const file = `.tako/runs/${newId}/run.tako`;
      const start: Start = { pipeline: t.name, line: 1, values: [], skip: [], conductor: 'tako' };
      const lines = [`start ${t.name} {`, ...Object.entries(body.parameters).map(([k, v]) => `  ${k} ${JSON.stringify(v)}`), '}'];
      await runs.add(
        {
          id: newId, pipeline: t.name, state: 'ready', waits: [], started: null, updated: null, cost: 0, problems: 0, imported: null, worktrees: [], archived: null,
          projects: body.projects ?? [], pause: null, ticket: null, name: null, status: null, resume: null, schedule: null, account: null, priority: null, todos: null,
        },
        {
          graph: { ...graph, file }, start, source: lines.join('\n'), events: [], listeners: new Set(),
          ...(others.length > 0 ? { projects: Object.fromEntries(others.map((o) => [o.handle ?? o.name, o.path])) } : {}),
        },
        {
          parameters: body.parameters, skipped: body.skipped, ...(body.budget ? { budget: body.budget } : {}), ...(body.stages ? { stages: body.stages } : {}),
          ...(body.ticket !== undefined ? { ticket: body.ticket } : {}),
          ...(body.daily_budget === false ? { daily_budget: false as const } : {}),
          ...(body.conductor !== undefined ? { conductor: body.conductor } : {}),
          ...(body.model !== undefined ? { model: body.model } : {}), ...(body.effort !== undefined ? { effort: body.effort } : {}),
          ...(body.account !== undefined ? { account: body.account } : {}),
        },
        body.attachments,
        f,
      );
      return newId;
    },
    estimate: (id, body) =>
      Promise.resolve().then(() => {
        // E38 (api.md §23.3): the template as E11 finds it; nothing is written, no checks run.
        const p = project(id);
        const t = offeredIn(p.id).find((x) => x.name === body.template);
        if (!t) throw new Refused(400, `There is no template "${body.template}" in ${p.name}.`);
        // api.md §45.6: the run's account as E11 resolves it; the other accounts' factor is a sample.
        const run = body.account ?? acc.resolve(p.id, t.name).id;
        return parseEstimate(fixtureEstimate(t, body, agentsOf(p).agents, { run, perDollar: (id) => (acc.known(id) ? 0.02 : null) }), 'fixture estimate');
      }),
    runs(id) {
      let s = sources.get(id);
      if (!s) {
        sources.set(id, (s = emptySource(id)));
        s.dailyCheck = aheadOfPace;
        s.accounts = accountsOf(id);
      }
      return s;
    },
    async sessions(id, all) {
      // E36 (api.md §22): only the first project has recorded sessions. `imported` from the runs as they are now.
      const p = project(id);
      const own = projects[0]?.id === p.id ? RECORDED_SESSIONS : [];
      const source = this.runs(p.id);
      const runs = [...(await source.listRuns()).runs, ...(await source.listArchived()).runs];
      const listed = own.map((s) => ({ ...s, imported: runs.filter((r) => r.imported?.session === s.id).map((r) => r.id).sort() }));
      return { total: listed.length, sessions: all ? listed : listed.slice(0, 50) };
    },
    async importSession(id, sessionId, name) {
      // E37 (api.md §22), all or nothing, with the server's words. The runs written are the recorded imported run and its
      // ready run, copied under the new name with the session's id and first message.
      const p = project(id);
      const s = RECORDED_SESSIONS.find((x) => x.id === sessionId && projects[0]?.id === p.id);
      if (name !== undefined && (!isName(name) || name === 'agents')) {
        throw new Refused(400, `"${name}" is not a name — use lower-case letters, digits and single hyphens, starting with a letter.`);
      }
      if (!s) throw new Refused(404, `There is no Claude Code session ${sessionId} for ${p.name}.`);
      if (s.calls === 0) throw new Refused(409, `Session ${s.short} has no agent calls; there is nothing to import.`);
      const n = name ?? (isName(slug(s.message, 4)) ? slug(s.message, 4) : `session-${s.short}`);
      const taken = offeredIn(p.id).find((t) => t.name === n);
      if (taken) throw new Refused(409, `There is already a template "${n}" (${taken.source}). Nothing written; choose another name.`);
      const imported = `${(s.started ?? s.updated).slice(0, 10)}-${n}-imported`;
      const ready = `${localIsoTime(new Date()).slice(0, 10)}-${n}`;
      const runs = sources.get(p.id) ?? emptySource(p.id);
      const ids = new Set([...(await runs.listRuns()).runs, ...(await runs.listArchived()).runs].map((r) => r.id));
      const inTheWay = [imported, ready].find((r) => ids.has(r));
      if (inTheWay) throw new Refused(409, `Nothing written: .tako/runs/${inTheWay} already exists. Choose another name.`);
      const old = RECORDED_SESSION;
      const quoted = (text: string) => JSON.stringify(text).slice(1, -1);
      /** A recorded file of `run` as this import would write it: the new name, session and first message. */
      const file = (run: string, path: string) => fixtureFile(`${run}/${path}`)
        .replaceAll(IMPORTED_PIPELINE, n).replaceAll(old.id, s.id).replaceAll(old.short, s.short).replaceAll(quoted(old.message), quoted(s.message));
      const copy = (run: string, as: string, summary: Partial<RunSummary>) => {
        const recordedSummary = parseRunList(JSON.parse(fixtureFile('runs.json'))).runs.find((r) => r.id === run);
        if (!recordedSummary) throw new ParseError(`fixture runs.json has no ${run}`);
        const events = parseEventLines(file(run, 'events.jsonl'));
        runs.put(
          { ...recordedSummary, id: as, pipeline: n, ...summary },
          {
            graph: { ...parseGraph(JSON.parse(file(run, 'graph.json')), `${run}/graph.json`), file: `.tako/runs/${as}/run.tako` },
            start: parseStart(JSON.parse(file(run, 'start.json')), `${run}/start.json`), source: file(run, 'run.tako'), events, listeners: new Set(),
          },
        );
      };
      await builder(p.id).create({ name: n, from: IMPORTED_PIPELINE });
      copy(IMPORTED_RUN, imported, { imported: { session: s.id, file: `~/.claude/projects/${s.id}.jsonl`, at: localIsoTime(new Date()) } });
      copy(READY_RUN, ready, {});
      return { template: n, imported, ready, calls: s.calls, parallels: 1, missing: 0 };
    },
    async hideProject(id) {
      // E34 (api.md §9.1): refused for the server's own folder and while a run of it is live (a paused one too).
      const p = project(id);
      if (p.source === 'serve') throw new Refused(409, `Tako was started on ${p.name} (--repo), so it stays in the list.`);
      const live = (await this.runs(id).listRuns()).runs.filter((r) => r.state === 'running' || r.state === 'waiting' || r.state === 'paused');
      if (live.length > 0) {
        throw new Refused(409, `${p.name} has runs that are running, waiting or paused (${live.map((r) => r.id).join(', ')}). Stop them or let them finish, then remove it from the list.`);
      }
      hidden.add(id);
    },
    // E33 as the server answers it (api.md §18.1), from the runs as they are now: an answer given here shows. Through
    // `this.runs`, so a test that serves its own runs gets them listed too. A project shows when it has a `.tako/`:
    // runs, History, or pipelines of its own.
    async allRuns() {
      const all = await Promise.all(listed().map(async (p) => {
        const list = await this.runs(p.id).listRuns();
        const b = builders.get(p.id);
        const pipelines = b?.archived().length ?? 0;
        const has = list.runs.length > 0 || list.archived > 0 || pipelines > 0 || (b?.listed().length ?? 0) > 0;
        if (!has) return null;
        const runs = list.runs.map((r) => (r.state === 'ready' ? r : { ...r, problems: null }));
        return { id: p.id, name: p.name, path: p.path, history: { runs: list.archived, pipelines }, runs, unreadable: list.unreadable };
      }));
      return {
        projects: all.filter((p) => p !== null), usage: paced(), dailyBudget, ...schedules.forAllRuns(),
        // api.md §45.5: one entry per account, in registry order.
        accounts: acc.list().map((a) => ({
          id: a.id, name: a.name, plan: a.plan, managed: a.managed, loggedIn: a.loggedIn, usage: pacedFor(a.id),
          dailyBudget: a.id === 'default' ? dailyBudget : acc.dailyBudget(a.id),
        })),
      };
    },
    async refreshUsage(maxAge) {
      // A poll (api.md §31.5): `refreshed: false`, `why: "fresh"`, at once, so the suite never waits on a timer.
      if (maxAge !== undefined) {
        if (!Number.isInteger(maxAge) || maxAge < 60 || maxAge > 3600) throw new Refused(400, 'max_age: seconds between 60 and 3600, e.g. 300.');
        return paced();
      }
      // The button (api.md §20): one Claude call, about as long as a short answer takes.
      await new Promise((resolve) => setTimeout(resolve, 400));
      const five = usage.fiveHour;
      usage = { ...usage, fiveHour: five && { ...five, used: Math.min(1, Math.round(five.used * 100 + 1) / 100) }, seenAt: minutes(0) };
      return paced();
    },
    async refreshAccountUsage(account, maxAge) {
      // E35 with `account` (api.md §45.5): `default` as before; another account's reading, its own call.
      if (!acc.known(account)) throw new Refused(400, `There is no account "${account}".`);
      if (account === 'default') return { account, usage: await this.refreshUsage(maxAge) };
      if (maxAge === undefined) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        const u = acc.usage(account);
        acc.setUsage(account, u && { ...u, seenAt: minutes(0) });
      }
      return { account, usage: pacedFor(account) };
    },
    saveDailyBudget: (body, account) =>
      Promise.resolve().then(() => {
        // E55 (api.md §32.4): both keys, checked as the server checks them; `account` (§45.6) another account's.
        if (body.days.length === 0 || body.days.some((d) => !WEEKDAYS.includes(d))) {
          throw new Refused(400, 'days: pick at least one of mon, tue, wed, thu, fri, sat, sun.');
        }
        if (!DAILY_BUDGET_MODES.includes(body.mode)) throw new Refused(400, 'mode: one of warn, pause, off.');
        if (account !== undefined && !acc.known(account)) throw new Refused(400, `There is no account "${account}".`);
        const saved = { days: WEEKDAYS.filter((d) => body.days.includes(d)), mode: body.mode };
        if (account !== undefined && account !== 'default') {
          acc.setDailyBudget(account, saved);
          return saved;
        }
        dailyBudget = saved;
        return dailyBudget;
      }),
    // E80 to E84 (api.md §45.12): accounts/list.json, changed in memory.
    accounts: acc.api,
    ticketSetup: () => Promise.resolve().then(() => ticketSetup()),
    ticket: (ref) => Promise.resolve().then(() => askTicket(ref)),
    saveLinearKey: (key) => Promise.resolve().then(() => saveLinearKey(key)),
    saveJiraKey: (body) => Promise.resolve().then(() => saveJiraKey(body)),
    // Recorded runs: no server to quit, nothing to hold or hear (api.md §37.6). The page counts as the presence holder,
    // so its notifications work as on a live server (api.md §47.3).
    quit: () => Promise.reject(new Error('The recorded runs have no server to quit.')),
    watch: () => () => {},
    holdPresence: (onHold) => {
      onHold?.(true);
      return () => onHold?.(false);
    },
    // E46 to E53 (api.md §29.11): the first project as status.json; the others with a Claude turn running (status-turn.json).
    git: fixtureGit({
      start: (id) => {
        const i = listed().findIndex((p) => p.id === project(id).id);
        const name = i === 0 ? 'git/status.json' : 'git/status-turn.json';
        return parseGitStatus(JSON.parse(fixtureFile(name)), name);
      },
      diff: (name) => {
        const text = files[`../fixtures/git/diff/${name}`];
        return typeof text === 'string' ? text : undefined;
      },
      draft: parseGitDraft(JSON.parse(fixtureFile('git/draft.json')), 'git/draft.json'),
      pushRefused: JSON.parse(fixtureFile('git/push-refused.json')),
    }),
    // E90 to E94 (api.md §49.9): web/fixtures/files/, the tree chosen by the run's own events.
    files: fixtureFiles(filesRecording, async (root) => (root.run === null ? 'main' : filesFixtureOf((await sources.get(root.project)?.loadRun(root.run))?.events ?? []))),
    // E59 to E65 (api.md §39.6): list.json is the first project's and the personal snippets, changed in memory.
    snippets: fixtureSnippets(
      parseSnippetList(JSON.parse(fixtureFile('snippets/list.json')), 'snippets/list.json'),
      parseCommands(JSON.parse(fixtureFile('snippets/commands.json')), 'snippets/commands.json'),
      projects[0].id,
      (id) => project(id).path,
    ),
    // E66 to E70 (api.md §40.8, §41.9): a run's rules recorded in fixtures/rules/, a new run's from new.json, E68 from
    // suggest.json, E67, E69 and E70 in memory.
    // E72 and E73 (api.md §42.9): statuses/statuses.json, changed in memory.
    statuses: fixtureStatuses(statusFile, (id) => listed().some((p) => p.id === id)),
    // E88 and E89 (api.md §48.9).
    pipelines: pipes.api,
    // E74 (api.md §43.8): spend/<range>.json by `range`.
    spend: fixtureSpend((range) => parseSpend(JSON.parse(fixtureFile(`spend/${range}.json`)), `spend/${range}.json`), { known: acc.known, usage: pacedFor }),
    schedules,
    rules: withAccountRows(acc, async (id, run) => {
      // E66's account (api.md §45.9): the run's, else the project's resolved one; with a run, each account its stages use.
      if (run === null) return { account: acc.projectAccount(id) ?? 'default', uses: new Map() };
      const s = sources.get(project(id).id);
      const detail = s ? await s.loadRun(run).catch(() => null) : null;
      const events = detail?.events ?? [];
      const runId = runAccount(events)?.id ?? 'default';
      const started = events.find((e) => e.type === 'run-started');
      const uses = new Map<string, string[]>();
      for (const b of detail?.graph ? stageBlocks(detail.graph) : []) {
        const on = (started?.type === 'run-started' ? started.stages?.[b.id]?.account : undefined) ?? runId;
        uses.set(on, [...(uses.get(on) ?? []), b.id]);
      }
      return { account: runId, uses };
    }, fixtureRules(
      {
        run: rulesFixture('rules/run.json'), guardOff: rulesFixture('rules/guard-off.json'),
        fresh: rulesFixture('rules/new.json'), none: rulesFixture('rules/none.json'),
        perlMissing: rulesFixture('rules/perl-missing.json'), musts: rulesFixture('rules/musts.json'),
        suggest: suggestFixture('rules/suggest.json'),
      },
      (id) => project(id).path,
      async (id, run) => {
        const s = sources.get(project(id).id);
        if (!s) return false;
        return [...(await s.listRuns()).runs, ...(await s.listArchived()).runs].some((r) => r.id === run);
      },
    )),
  };
}

/** E66 with `account` and, for a managed account, its row (api.md §45.9). Only with two or more accounts: one account
 *  answers as before. */
function withAccountRows(
  acc: ReturnType<typeof fixtureAccounts>,
  accountOf: (project: string, run: string | null) => Promise<{ account: string; uses: ReadonlyMap<string, string[]> }>,
  rules: RulesApi,
): RulesApi {
  return {
    ...rules,
    async read(project, run) {
      // A run recorded with its own E66 answer (mixed-accounts/rules.json) is answered with it, unchanged.
      const own = run === null ? undefined : files[`../fixtures/${runDir(run)}/rules.json`];
      if (typeof own === 'string' && acc.list().length >= 2) return parseRules(JSON.parse(own), `${run}/rules.json`);
      const answer = await rules.read(project, run);
      if (project === null || acc.list().length < 2) return answer;
      const { account: id, uses } = await accountOf(project, run);
      const it = acc.list().find((x) => x.id === id);
      if (!it) return answer;
      // As Server.rakumod managed-rows: one row per managed account the run uses (a new run: its account), `where` the
      // stages on it when not every stage is.
      const all = [...uses.values()].reduce((n, l) => n + l.length, 0);
      const used = uses.size === 0 ? [it] : acc.list().filter((a) => uses.has(a.id));
      const rows: RuleRow[] = used.filter((a) => a.managed).map((a) => {
        const on = uses.get(a.id) ?? [];
        const plan = a.plan === null ? '' : ` (${a.plan[0].toUpperCase()}${a.plan.slice(1)})`;
        return {
          force: 'enforced', kind: 'managed', name: null, effect: null,
          // The server's words (Server.rakumod managed-rows): they may apply; Tako cannot list them.
          text: `${a.org ?? 'The organization'}'s managed settings may apply to runs on ${a.name}${plan}. Tako cannot list them.`,
          caveat: null, where: on.length > 0 && on.length < all ? [...on].sort() : null, source: `account ${a.id}`,
          changed: null, detail: null, must: null, madeMust: null, canMust: false,
        };
      });
      return {
        ...answer,
        account: { id: it.id, name: it.name, plan: it.plan, org: it.org, managed: it.managed },
        rules: [...answer.rules, ...rows],
      };
    },
  };
}

const rulesFixture = (name: string) => parseRules(JSON.parse(fixtureFile(name)), name);
/** suggest.json: E68's answers by the line's first word (`*`: any other). */
function suggestFixture(name: string) {
  const all: unknown = JSON.parse(fixtureFile(name));
  if (typeof all !== 'object' || all === null || Array.isArray(all)) throw new Error(`${name}: expected an object`);
  return Object.fromEntries(Object.entries(all).map(([word, v]) => [word, parseMustSuggest(v, `${name}.${word}`)]));
}

// ---- Tickets (api.md §26.9, §28.9): ticket.json's Linear key, Jira sites and known tickets; E40 and E45 save or remove
// credentials, in memory only. ----

interface FixtureTickets { linear: boolean; sites: JiraSite[]; known: Ticket[]; memo: Map<string, Ticket> }
function recordedTickets(): FixtureTickets {
  const { setup, known } = parseRecordedTickets(JSON.parse(fixtureFile('ticket.json')));
  return { linear: setup.linear.key, sites: setup.jira, known, memo: new Map() };
}
let tickets: FixtureTickets = recordedTickets();

/** The pipeline entries of priority/templates.shop.json (api.md §48.9), under shop's E13 id; none before it is recorded. */
function recordedPipelines(projects: readonly Project[]): Parameters<typeof pipelinesFile>[0] {
  const shop = projects.find((p) => p.name === 'shop');
  if (!shop || files['../fixtures/priority/templates.shop.json'] === undefined) return {};
  return { [shop.id]: parseTemplates(JSON.parse(fixtureFile('priority/templates.shop.json')), 'priority/templates.shop.json').templates };
}

/** `~/.tako/statuses.json` of the recorded server (api.md §42.9); each fixtureServer starts from the recorded answer. */
function recordedStatuses(): StatusFile {
  return fileOf(parseStatusLists(JSON.parse(fixtureFile('statuses/statuses.json')), 'statuses/statuses.json'));
}
let statusFile: StatusFile = recordedStatuses();
/** E13 names by id, for E71's words; filled by fixtureServer. */
const fixtureNames = new Map<string, string>();

/** `resume` of E1, E33 and E2 (api.md §42.6) as the recorded server answers it: only with a status that is not the last;
 *  the row's recorded one when it has one, else the block of the last turn with a session, kept 30 days (the default)
 *  from that turn's day. An imported run has no session: null. */
function resumeOf(r: { graph: Graph; events: TakoEvent[]; recordedSeq?: number }, recorded: RunSummary | undefined): Resume | null {
  const status = foldStatus(r.events);
  if (status === null || status.end) return null;
  const started = r.events.find((e) => e.type === 'run-started');
  if (started?.type === 'run-started' && started.imported) return null;
  const stages = new Set(stageBlocks(r.graph).map((b) => b.id));
  const turn = r.events.findLast((e) => (e.type === 'block-started' || e.type === 'block-continued') && (stages.has(e.block) || e.block === CONDUCTOR));
  // The recorded answer until a turn is written here. A turn writes the transcript (a lost session starts fresh under
  // the same id, Runner.rakumod session-fallback), and the server stats it on every read: the date moves on.
  const turnHere = turn !== undefined && turn.seq > (r.recordedSeq ?? Infinity);
  if (recorded?.resume && !turnHere) return recorded.resume;
  if (turn === undefined || turn.block === undefined) return null;
  const days = recorded?.resume?.days ?? 30;
  const day = new Date(`${turn.time.slice(0, 10)}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return { block: turn.block, until: day.toISOString().slice(0, 10), days, from: recorded?.resume?.from ?? 'default', gone: false };
}

/** Runs of fixtures/statuses/ the dev app lists under Tako too: a second merge to open (api.md §42.9). */
const DEV_STATUS_RUNS = ['round-two-changed'];

/** The memo is keyed by tracker, site and id (api.md §28.1): ABC-123 can exist in both trackers. */
const memoKey = (t: Ticket) => `${trackerOf(t)} ${trackerOf(t) === 'jira' ? ticketSite(t) ?? '' : ''} ${t.id}`;
const saved = () => ({ linear: tickets.linear, sites: tickets.sites.map((s) => s.site) });

function ticketSetup(): TicketSetup {
  return { linear: { key: tickets.linear }, jira: tickets.sites.map((s) => ({ ...s })) };
}

/** A ref read by api.md §28.2; not a ticket, the server's 400. */
function readRef(ref: string): Ticket {
  const read = readTicketRef(ref, saved());
  if ('error' in read) throw new Refused(400, read.error);
  return read.ticket;
}

/** E44 with `ref` (api.md §28.5): with credentials for that tracker and site, it knows only ticket.json's tickets; its
 *  answer fills the memo. A Jira site not saved: id and link, no call. */
function askTicket(ref: string): TicketInfo {
  const t = readRef(ref);
  const tracker = trackerOf(t);
  const credentials = tracker === 'linear' ? tickets.linear : tickets.sites.some((s) => s.site === ticketSite(t));
  if (!credentials) return { tracker, credentials, ticket: t, checked: null, error: null };
  const known = tickets.known.find((k) => memoKey(k) === memoKey(t));
  if (!known) {
    const error = tracker === 'linear' ? `Linear has no ticket ${t.id} this key can see.` : `Jira has no ticket ${t.id} this token can see.`;
    return { tracker, credentials, ticket: t, checked: null, error };
  }
  tickets.memo.set(memoKey(t), known);
  return { tracker, credentials, ticket: known, checked: localIsoTime(new Date()), error: null };
}

/** E40 (api.md §26.4): Linear accepts a `lin_api_` key; both answers clear Linear's memo. */
function saveLinearKey(key: string | null): LinearKey {
  if (key !== null && !/^lin_api_\w+$/.test(key)) throw new Refused(400, 'Linear did not accept this key.');
  for (const k of tickets.memo.keys()) if (k.startsWith('linear ')) tickets.memo.delete(k);
  tickets.linear = key !== null;
  return { key: tickets.linear, name: key === null ? null : 'You' };
}

/** E45 (api.md §28.6): Jira accepts a classic `ATATT` token; adds the site or replaces its entry, other sites stay.
 *  `token: null` removes that site. Both clear that site's memo. */
function saveJiraKey(body: JiraKeyBody): JiraKey {
  const site = jiraSiteOf(body.site);
  if (site === null) throw new Refused(400, 'Not a Jira Cloud site. Use <name>.atlassian.net.');
  for (const k of tickets.memo.keys()) if (k.startsWith(`jira ${site} `)) tickets.memo.delete(k);
  const others = tickets.sites.filter((s) => s.site !== site);
  if (body.token === null) {
    tickets.sites = others;
    return { credentials: false, site, name: null };
  }
  const email = body.email ?? '';
  if (!/^[^\s:@]+@[^\s:@]+$/.test(email) || !/^ATATT[\x21-\x7e]+$/.test(body.token)) {
    throw new Refused(400, 'Jira did not accept this email and token.');
  }
  tickets.sites = [...others, { site, email, token: true }];
  return { credentials: true, site, name: 'You' };
}

/** E11, E4, E41 (api.md §26.5, §28.7): the ticket from the ref and E44's memo; they never call a tracker. Not a ticket: 400. */
function freezeTicket(ref: string): Ticket {
  const t = readRef(ref);
  return tickets.memo.get(memoKey(t)) ?? t;
}

/** An E1 or E33 row's ticket (api.md §26.7): the log's, its title and state from E44's memo when it has the ticket. */
function rowTicket(events: readonly TakoEvent[]): Ticket | null {
  const t = foldTicket(events);
  return t === null ? null : refreshed(t, tickets.memo.get(memoKey(t)) ?? null);
}
