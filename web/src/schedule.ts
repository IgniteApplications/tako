// Scheduled runs (api.md §44.11): a schedule's row, its last result and history in words, and the form's body. Pure; no
// React. The server decides every outcome; these only word what E75 says.
import type { AllRunsSchedule, Budget, RunSchedule, Schedule, ScheduleBody, ScheduleDays, ScheduleEntry, ScheduleLast, TakoEvent, Template } from './contract';
import { NEEDS_YOU, runStatus, type RunStatusView } from './status';
import { localWhen, percent } from './usage';
import { newRunBody, type NewRunDraft } from './newRun';

/** The schedule a run was started by (api.md §44.5): its `run-started.schedule`; null when started by hand. */
export function scheduleOf(events: readonly TakoEvent[]): RunSchedule | null {
  const started = events.find((e) => e.type === 'run-started');
  return started?.type === 'run-started' ? started.schedule ?? null : null;
}

/** The muted words on a scheduled run's row and header (api.md §44.11), after the clock mark. */
export const scheduledWords = (s: RunSchedule): string => `scheduled · ${s.when}`;

/** The clock mark of a scheduled run (api.md §44.11); the words beside it say the same without it. */
export const CLOCK = '◷';

/** A schedule's days and time as its row says them: "weekdays 07:00", "every day 18:30" (the daily budget's words too). */
export const whenWords = (days: ScheduleDays, time: string): string => `${days === 'daily' ? 'every day' : 'weekdays'} ${time}`;

/** "budget $3.00", "budget 70%", "budget 70% or $5.00" (the run pauses at whichever comes first, api.md §23.4). */
export function budgetLine(b: Budget): string {
  const parts = [
    ...(b.five_hour !== undefined ? [`${percent(b.five_hour)}%`] : []),
    ...(b.cost !== undefined ? [`$${b.cost.toFixed(2)}`] : []),
  ];
  return `budget ${parts.join(' or ')}`;
}

/** "next: Mon 07:00 (or the first wake after)" (api.md §44.6 `next`); null when off. */
export function nextLine(s: Pick<Schedule, 'on' | 'next'>, now: Date): string | null {
  if (!s.on || s.next === null) return null;
  return `next: ${localWhen(s.next, now) ?? s.next} (or the first wake after)`;
}

/** What an entry offers besides its words: Open run, for a fired run and for the open run a skip names. */
export interface EntryView { words: string; run: string | null; status: RunStatusView | null }

/** The words of an entry (api.md §44.11 `last` table). `status`: the fired run's words, from `last.facts` or its row;
 *  null when unknown, then it reads "fired". */
export function entryView(e: ScheduleEntry, status: RunStatusView | null): EntryView {
  switch (e.outcome) {
    case 'fired':
      return { words: status?.words ?? 'fired', run: e.run, status };
    case 'failed':
      return { words: `failed: ${e.error}`, run: null, status: null };
    case 'skipped':
      return e.why === 'open' ? { words: 'skipped: last run still open', run: e.run, status: null }
        : e.why === 'daily-budget' ? { words: 'skipped: daily budget reached', run: null, status: null }
        : { words: 'skipped: schedule was off', run: null, status: null };
  }
}

/** The run's words from `last.facts` (api.md §44.6): the same function as a run row (status.ts). */
export function lastStatus(last: ScheduleLast, now: Date = new Date()): RunStatusView | null {
  if (last.outcome !== 'fired' || last.facts === null) return null;
  return runStatus({ ...last.facts, problems: null }, (id) => id, now);
}

/** The line atop the Runs list for a schedule that needs you (api.md §46.3), as a run row's status: "waiting for you ·
 *  schedule update-docs · shop · failed Wed 07:00: …", "… · skipped Wed 07:00: daily budget reached", "… · not installed".
 *  Only for a schedule `scheduleNeedsYou` counts; `project`: the project's name. */
export function scheduleNeedsStatus(s: AllRunsSchedule, project: string, now: Date = new Date()): RunStatusView {
  return { icon: '!', words: `${NEEDS_YOU} · schedule ${s.pipeline} · ${project} · ${scheduleNeedsWhy(s, now)}`, needsYou: true, problem: false };
}

/** Why a schedule needs you, the end of its line: "not installed", "failed Wed 07:00: …", "skipped Wed 07:00: daily
 *  budget reached". */
export function scheduleNeedsWhy(s: AllRunsSchedule, now: Date = new Date()): string {
  const at = (iso: string) => localWhen(iso, now) ?? iso;
  return !s.installed || s.last === null ? 'not installed'
    : s.last.outcome === 'failed' ? `failed ${at(s.last.time)}: ${s.last.error}`
    : `skipped ${at(s.last.time)}: daily budget reached`;
}

/** The one line for a `schedules.json` that does not read (api.md §46.3): no schedule can fire. */
export const scheduleFileStatus = (error: string): RunStatusView => ({ icon: '!', words: `${NEEDS_YOU} · schedules: ${error}`, needsYou: true, problem: false });

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const pad = (n: number) => String(n).padStart(2, '0');

/** A history line's time, local, with its date: the 10 entries may span two weeks. "Thu 3 Dec 07:00". */
export function entryTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The form's days and time as typed. */
export interface ScheduleDraft { days: ScheduleDays; time: string }
export const NEW_SCHEDULE: ScheduleDraft = { days: 'weekdays', time: '07:00' };

/** E76's body (api.md §44.7): New run's parameters and switched-off blocks, the days, the time and the budget; `id`
 *  when editing. The server checks it all. */
export function scheduleBody(
  project: string, t: Template, draft: NewRunDraft, when: ScheduleDraft, budget: Budget, id: string | null,
): ScheduleBody {
  const { template, parameters, skipped } = newRunBody(t, draft);
  return { ...(id === null ? {} : { id }), project, pipeline: template, parameters, skipped, days: when.days, time: when.time, budget };
}

/** The form's draft from a schedule (Edit): its parameters over the template's defaults, its switched-off blocks. */
export function draftOf(t: Template, s: Pick<Schedule, 'parameters' | 'skipped'>, base: NewRunDraft): NewRunDraft {
  return { values: { ...base.values, ...s.parameters }, skipped: s.skipped.filter((b) => t.optional.some((o) => o.name === b)) };
}

/** The budget fields' text for a budget (Edit). */
export function budgetText(b: Budget): { percent: string; dollars: string } {
  return { percent: b.five_hour === undefined ? '' : String(percent(b.five_hour)), dollars: b.cost === undefined ? '' : String(b.cost) };
}

/** Whether Schedule… shows on a pipeline row (api.md §44.11): only a pipeline in its own worktree that parses. */
export const schedulable = (t: Pick<Template, 'tree' | 'problem'>): boolean => t.tree === 'worktree' && t.problem === null;

/** A pipeline row's "scheduled · weekdays 07:00" (api.md §44.11): its schedules that are on, joined; null when none. */
export function pipelineScheduled(schedules: readonly Schedule[], project: string, pipeline: string): string | null {
  const on = schedules.filter((s) => s.on && s.project === project && s.pipeline === pipeline);
  return on.length === 0 ? null : `scheduled · ${on.map((s) => whenWords(s.days, s.time)).join(', ')}`;
}
