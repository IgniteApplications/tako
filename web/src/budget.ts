// Usage estimate and budget (api.md §23): E38's answer in words, the budget fields, a run paused at its budget. Pure; no React.
import type { Budget, ClaudeUsage, Estimate, Range, RunPause, TakoEvent } from './contract';
import { dailyWords, localWhen, percent } from './usage';

export type BudgetPause = Extract<RunPause, { reason: 'budget' }>;
export type DailyPause = Extract<RunPause, { reason: 'daily-budget' }>;

/** The pause in force, from the log (api.md §23.4): the last `run-paused`, until a `run-resumed`, the run's end, or E54's
 *  `run-rewound` (api.md §30.1). */
export function pauseOf(events: readonly TakoEvent[]): RunPause | null {
  let pause: RunPause | null = null;
  for (const e of events) {
    if (e.type === 'run-paused') {
      const used = e.reached?.used;
      const allowed = e.reached?.allowed;
      pause = e.reason === 'budget' && e.budget && e.reached
        ? { reason: 'budget', budget: e.budget, reached: e.reached, next: e.next ?? null, resumesAt: e.resumesAt ?? null }
        : e.reason === 'daily-budget' && used !== undefined && allowed !== undefined
          ? { reason: 'daily-budget', reached: { used, allowed, seenAt: e.reached?.seenAt ?? null }, next: e.next ?? null, resumesAt: e.resumesAt ?? null }
          : { reason: 'you' };
    } else if (e.type === 'run-resumed' || e.type === 'run-stopped' || e.type === 'run-finished' || e.type === 'run-rewound') {
      pause = null;
    }
  }
  return pause;
}

export const isBudgetPause = (p: RunPause | null | undefined): p is BudgetPause => p?.reason === 'budget';
export const isDailyPause = (p: RunPause | null | undefined): p is DailyPause => p?.reason === 'daily-budget';

const two = (n: number) => n.toFixed(2);
/** "$1.28–4.10", "$1.28" when both ends meet. */
export const money = (r: Range): string => (two(r.low) === two(r.high) ? `$${two(r.low)}` : `$${two(r.low)}–${two(r.high)}`);
/** "3–13%", "3%" when both ends meet. */
const share = (r: Range): string => {
  const [low, high] = [percent(r.low), percent(r.high)];
  return low === high ? `${low}%` : `${low}–${high}%`;
};

/** Whether the run may pass its budget (api.md §23.5): now + `high` reaches a `five_hour` budget, or `high` a `cost` one. */
function mayPause(e: Estimate, usage: ClaudeUsage | null, budget: Budget | null): boolean {
  if (budget === null) return false;
  const now = usage?.fiveHour?.used;
  const window = budget.five_hour !== undefined && e.fiveHour !== null && now !== undefined && now + e.fiveHour.high >= budget.five_hour;
  return window || (budget.cost !== undefined && e.cost.high >= budget.cost);
}

/** New run's estimate line (api.md §23.5): the window share with today's level, the dollars, and what to know about them.
 *  `usage`: the run's account's reading. With stages on other accounts (api.md §45.6), each account's window share is
 *  said by its name (`nameOf`, given with two or more accounts); the dollars stay the whole run's. */
export function estimateLine(e: Estimate, usage: ClaudeUsage | null, budget: Budget | null = null, nameOf?: (id: string) => string): string {
  const dollars = `about ${money(e.cost)}`;
  const level = usage?.fiveHour ? ` (now ${percent(usage.fiveHour.used)}%)` : '';
  // With two or more accounts (`nameOf`), the window is named by its account: "Private's 5-hour window" (api.md §45.6).
  const named = nameOf !== undefined && (e.account !== null || e.otherAccounts.length > 0);
  const whose = (id: string | null) => (named ? `${nameOf(id ?? 'default')}'s` : 'your');
  const others = named
    ? e.otherAccounts.map((o) => (o.fiveHour === null ? `${whose(o.account)} window % unknown yet` : `≈ ${share(o.fiveHour)} of ${whose(o.account)} 5-hour window`))
    : [];
  const parts = e.fiveHour === null
    ? [dollars, `${named ? `${whose(e.account)} ` : ''}window % unknown yet`, ...others]
    : [`≈ ${share(e.fiveHour)} of ${whose(e.account)} 5-hour window${level}`, ...others, dollars];
  if (e.basis === 'partly-guess') {
    const guessed = [...new Set(e.stages.filter((s) => s.from === 'guess').map((s) => s.performer ?? s.block))];
    parts.push(`partly a guess: no past runs of ${guessed.join(', ')}`);
  }
  if (mayPause(e, usage, budget)) parts.push('may pause at your budget');
  if (e.stages.some((s) => s.chat)) parts.push('plus what you talk');
  const line = parts.join(' · ');
  return e.basis === 'guess' ? `A guess, no past runs to go by: ${line}` : line;
}

const FROM_WORDS = { project: 'past runs in this project', all: 'past runs in all projects', guess: 'a guess' } as const;

/** The line's tooltip: what each stage's and loop's number is based on. */
export function estimateBasis(e: Estimate, nameOf?: (id: string) => string): string {
  /** With stages on other accounts (api.md §45.6), each stage names its account. */
  const on = (s: Estimate['stages'][number]) => (nameOf && e.otherAccounts.length > 0 && s.account !== null ? `, on ${nameOf(s.account)}` : '');
  return [
    ...e.stages.map((s) => `${s.block}${s.performer === null ? '' : ` (${s.performer})`}: ${money(s)}, ${FROM_WORDS[s.from]}${on(s)}`),
    ...e.loops.map((l) => `${l.block}: ${l.low === l.high ? l.low : `${l.low}–${l.high}`} rounds, ${l.runs > 0 ? `from ${l.runs} past runs` : 'no past runs'}`),
  ].join('\n');
}

// ---- The budget fields (api.md §23.5) ----

/** The two fields as typed: a percent of the 5-hour window, dollars for this run. Both empty: no budget. */
export interface BudgetDraft { percent: string; dollars: string }
export const NO_BUDGET: BudgetDraft = { percent: '', dollars: '' };

const number = (text: string): number | null => {
  const n = Number(text.trim());
  return text.trim() === '' || !Number.isFinite(n) ? null : n;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

export const PERCENT_PROBLEM = 'The 5-hour budget is a percent from 1 to 100.';
export const DOLLARS_PROBLEM = 'The dollar budget is an amount above $0.';

/** The budget the fields give, or why they give none. */
export function budgetOf(d: BudgetDraft): { budget: Budget | null; problem: string | null } {
  const p = number(d.percent);
  const c = number(d.dollars);
  if (d.percent.trim() !== '' && (p === null || p < 1 || p > 100)) return { budget: null, problem: PERCENT_PROBLEM };
  if (d.dollars.trim() !== '' && (c === null || c <= 0)) return { budget: null, problem: DOLLARS_PROBLEM };
  const budget: Budget = { ...(p === null ? {} : { five_hour: round2(p / 100) }), ...(c === null ? {} : { cost: c }) };
  return { budget: Object.keys(budget).length > 0 ? budget : null, problem: null };
}

/** The server's 400 for a budget of the wrong shape (api.md §23.4), for the recorded runs. */
export function budgetRefusal(b: Budget | undefined): string | null {
  if (b === undefined) return null;
  if (b.five_hour === undefined && b.cost === undefined) return 'budget: give five_hour, cost or both, e.g. {"five_hour": 0.7}.';
  if (b.five_hour !== undefined && !(b.five_hour > 0 && b.five_hour <= 1)) return 'budget: five_hour is a share of the window between 0 and 1, e.g. 0.7.';
  if (b.cost !== undefined && !(b.cost > 0)) return 'budget: cost is dollars for this run, above 0, e.g. 5.0.';
  return null;
}

// ---- A run paused at its budget (api.md §23.4, §23.5) ----

/** The budget key that was reached: `cost` when the pause names a cost, else the window. */
export const reachedKey = (p: BudgetPause): 'five_hour' | 'cost' => (p.reached.cost !== undefined ? 'cost' : 'five_hour');

/** After "waiting for you · " (api.md §23.4): "budget reached · resumes 12:51", "budget reached ($5.12 of $5.00)". */
export function budgetWords(p: BudgetPause, now: Date): string {
  const at = p.resumesAt === null ? null : localWhen(p.resumesAt, now);
  if (at !== null) return `budget reached · resumes ${at}`;
  if (p.reached.cost !== undefined && p.budget.cost !== undefined) return `budget reached ($${two(p.reached.cost)} of $${two(p.budget.cost)})`;
  return 'budget reached';
}

/** After "waiting for you · " for any pause that needs you (api.md §23.4, §32.5); null for a pause you made. */
export function pauseWords(p: RunPause | null | undefined, now: Date): string | null {
  if (isBudgetPause(p)) return budgetWords(p, now);
  if (!isDailyPause(p)) return null;
  const at = p.resumesAt === null ? null : localWhen(p.resumesAt, now);
  return at === null ? 'daily budget reached' : `daily budget reached · resumes ${at}`;
}

/** The daily card's text after "Paused: daily budget reached." (api.md §32.7). `next`: the stage's name. */
export function dailyPauseText(p: DailyPause, next: string | null, now: Date): string {
  const stage = next === null ? '' : ` The next stage, ${next}, has not started.`;
  const at = p.resumesAt === null ? null : localWhen(p.resumesAt, now);
  const resumes = at === null ? '' : ` It resumes on its own ${/^\d/.test(at) ? `at ${at}` : at}.`;
  return `${dailyWords(p.reached.used, p.reached.allowed)}${stage}${resumes}`;
}

/** The card's text after "Paused: budget reached." (api.md §23.5). `next`: the stage's name. */
export function pauseText(p: BudgetPause, next: string | null, now: Date): string {
  const what = reachedKey(p) === 'cost'
    ? `This run has cost $${two(p.reached.cost ?? 0)}; its budget is $${two(p.budget.cost ?? 0)}.`
    : `The 5-hour window is at ${percent(p.reached.fiveHour ?? 0)}%; this run's budget is ${percent(p.budget.five_hour ?? 0)}%.`;
  const stage = next === null ? '' : ` The next stage, ${next}, has not started.`;
  const at = p.resumesAt === null ? null : localWhen(p.resumesAt, now);
  const resumes = at === null ? ' It will not resume on its own.' : ` It resumes on its own at ${at}, when the window resets.`;
  return `${what}${stage}${resumes}`;
}

/** The raise field's first value: 15 points (at most 100%) or $3 above what was reached. */
export function raiseFrom(p: BudgetPause): string {
  if (reachedKey(p) === 'cost') return two((p.reached.cost ?? p.budget.cost ?? 0) + 3);
  return String(Math.min(100, percent(p.reached.fiveHour ?? p.budget.five_hour ?? 0) + 15));
}

/** E7's new budget from the raise field: the reached key replaced, the other kept; null when the text is no amount. */
export function raisedBudget(p: BudgetPause, text: string): Budget | null {
  const n = number(text);
  if (n === null) return null;
  if (reachedKey(p) === 'cost') return n > 0 ? { ...p.budget, cost: round2(n) } : null;
  return n >= 1 && n <= 100 ? { ...p.budget, five_hour: round2(n / 100) } : null;
}
