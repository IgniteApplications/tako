// Your own statuses (api.md §42.6, §42.8): the words the page shows for what the server says. Pure; no React. The server
// decides the status (the fold of run-status), `resume` and the lists; this only joins and words them.
import type { OwnStatus, Resume, StatusChoice, StatusLists, TakoEvent } from './contract';

/** The list in force for a project (api.md §42.1), as E72 says: its own, else the default. */
export function listFor(lists: StatusLists, project: string): readonly StatusChoice[] {
  return lists.projects[project] ?? lists.default;
}

/** A status as shown (api.md §42.6 "Words come from the UI"): the list's current label for its id; else the frozen label,
 *  `removed` (in italics, "not in the list any more"). Lists not read yet: the frozen label as it is. */
export interface ShownStatus { label: string; removed: boolean; note: string | null; end: boolean }
export function shownStatus(status: OwnStatus | null, list: readonly StatusChoice[] | null): ShownStatus | null {
  if (status === null) return null;
  if (list === null) return { label: status.label, removed: false, note: status.note, end: status.end };
  const now = list.find((s) => s.id === status.id);
  return { label: now?.label ?? status.label, removed: now === undefined, note: status.note, end: status.end };
}

/** The row's and tab's tooltip: the label, then the note. */
export const statusTitle = (s: ShownStatus): string =>
  [s.removed ? `${s.label} (not in the list any more)` : s.label, s.note].filter((x) => x !== null).join(' · ');

/** The filter's stored value for "No status" (api.md §42.8). */
export const NO_STATUS = 'none';

/** The filter's choices (api.md §42.8): each label in force in any of `projects`, once, ignoring case, in list order. */
export function filterChoices(lists: StatusLists, projects: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const p of projects) for (const s of listFor(lists, p)) if (!seen.has(s.label.toLocaleLowerCase())) seen.set(s.label.toLocaleLowerCase(), s.label);
  return [...seen.values()];
}

/** The filter in force: `chosen` (a label or "none"), or null (All) when nothing is chosen or no list has the label any
 *  more. Lists not read yet: as chosen. */
export function filterInForce(chosen: string | undefined, choices: readonly string[] | null): string | null {
  if (chosen === undefined) return null;
  if (chosen === NO_STATUS || choices === null) return chosen;
  return choices.find((c) => c.toLocaleLowerCase() === chosen.toLocaleLowerCase()) ?? null;
}

/** A row's shown status matches the filter: All, "none" for no status, else its label ignoring case. */
export function matchesFilter(filter: string | null, shown: ShownStatus | null): boolean {
  if (filter === null) return true;
  if (filter === NO_STATUS) return shown === null;
  return shown !== null && shown.label.toLocaleLowerCase() === filter.toLocaleLowerCase();
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2 Jan" for "2027-01-02" or a time on that day, as written (no time zone moves it). */
export function dayWords(day: string): string {
  const [, m, d] = day.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1] ?? '?'}`;
}

/** "3 Dec 10:12" for an event's time, as written. */
export const dayTimeWords = (time: string): string => `${dayWords(time)} ${time.slice(11, 16)}`;

/** Whole days from `now`'s local day to `day` (YYYY-MM-DD). */
export function daysUntil(day: string, now: Date): number {
  const [y, m, d] = day.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
}

/** A row shows when the conversation goes: when it is gone, or its last day is 7 days away or less (api.md §42.8). */
export const RESUME_HINT_DAYS = 7;
export function resumeHint(resume: Resume | null, now: Date): string | null {
  if (resume === null) return null;
  // Gone by its date: the transcript may still be there (api.md §42.6), so never more sure than "may".
  if (resume.gone || resume.until === null) return 'conversation may be gone';
  return daysUntil(resume.until, now) <= RESUME_HINT_DAYS ? `chat kept until ${dayWords(resume.until)}` : null;
}

/** What the next message does once the conversation is gone (api.md §42.6, runner.md §5). */
export const RECAP_WORDS = 'your next message starts a new session with a recap';

/** The header's line (api.md §42.8) and its tooltip: until when the chat is kept, and what happens after. */
export function resumeLine(resume: Resume): { text: string; title: string | null } {
  if (resume.gone || resume.until === null) {
    return { text: `Conversation may be gone; if so, ${RECAP_WORDS}`, title: null };
  }
  return {
    text: `Chat kept until ${dayWords(resume.until)}; after that, ${RECAP_WORDS}`,
    title: `Claude Code deletes a conversation after ${resume.days} days without activity; raise cleanupPeriodDays in ~/.claude/settings.json to keep it longer`,
  };
}

/** The header's line for a status that ends the work on a run not yet in History (api.md §42.8): what is left. */
export function endLine(toMerge: boolean, chatOpen: boolean): string {
  const left = toMerge ? ' · merge or discard its result' : chatOpen ? ' · press Done in the chat' : '';
  return `Goes to History when nothing is left to do${left}`;
}

/** The tab's label, cut to 14 characters (api.md §42.8). */
export function tabLabel(label: string, max = 14): string {
  const chars = [...new Intl.Segmenter().segment(label)].map((s) => s.segment);
  return chars.length <= max ? label : `${chars.slice(0, max - 1).join('')}…`;
}

/** How many of `rows` carry status `id` (E33's rows): "2 runs keep In review until you change them". */
export function keepWords(count: number, label: string): string {
  return count === 1 ? `1 run keeps ${label} until you change it` : `${count} runs keep ${label} until you change them`;
}

/** The last status's button in the picker (api.md §42.1: the last status ends the work). */
export const endingLabel = (label: string): string => `${label} · to History`;

/** The filter's empty result: "No run is In review". */
export const noMatchWords = (filter: string): string => (filter === NO_STATUS ? 'No run is without a status' : `No run is ${filter}`);

/** The round E16 starts on a merged tree: the rounds merged so far, plus one (api.md §42.7). */
export const nextRound = (earlier: readonly EarlierRound[]): number => earlier.length + 2;

/** "· starts round 2": what a send or Continue chatting does on a merged run. */
export const startsRound = (n: number): string => ` · starts round ${n}`;

// ---- Rounds after a merge (api.md §42.7) ----

/** An earlier round of a worktree: merged into `into` on `day`. */
export interface EarlierRound { round: number; into: string; time: string }

/** The rounds of `project`'s worktree (null: home) before the current one: each merge that a later worktree-created
 *  followed (E16 after a merge), oldest first. */
export function earlierRounds(events: readonly TakoEvent[], project: string | null): EarlierRound[] {
  const mine = (e: TakoEvent) => e.type.startsWith('worktree-') && ('project' in e && typeof e.project === 'string' ? e.project : null) === project;
  const lastCreated = events.findLastIndex((e) => e.type === 'worktree-created' && mine(e));
  return events.slice(0, Math.max(lastCreated, 0))
    .flatMap((e) => (e.type === 'worktree-merged' && mine(e) ? [{ into: e.into, time: e.time }] : []))
    .map((m, i) => ({ round: i + 1, ...m }));
}

/** "Round 1 · merged into main · 3 Dec". */
export const roundWords = (r: EarlierRound): string => `Round ${r.round} · merged into ${r.into} · ${dayWords(r.time)}`;

/** The stage a next message continues after a merge (api.md §42.6 `block`): E2's `resume` when it says and worked in
 *  `project` (null: home), else the block of the last turn of a stage in `stages` that worked there. Null when none. */
export function continueBlock(
  events: readonly TakoEvent[], stages: readonly string[], project: string | null, resume: Resume | null,
): string | null {
  const where = new Map<string, string | null>();
  let last: string | null = null;
  for (const e of events) {
    if (e.type === 'block-started') where.set(e.block, e.project ?? null);
    if ((e.type === 'block-started' || e.type === 'block-continued') && stages.includes(e.block) && (where.get(e.block) ?? null) === project) last = e.block;
  }
  // Multi-repo (§19.10): `resume` names one stage of the run; another repository's Continue goes on in its own.
  if (resume !== null && stages.includes(resume.block) && where.get(resume.block) === project) return resume.block;
  return last;
}
