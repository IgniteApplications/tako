// E75 to E78 on the recorded server (api.md §44.12): `~/.tako/schedules.json` in memory, starting from
// fixtures/schedules/list.json (an E75 answer), checked as the server checks it (§44.1, §44.7). No LaunchAgent is ever
// written: `fixtureLaunchctl.fails` stands for a failing launchctl. E79 has no fixture: the UI never calls it.
import type { AllRuns, Budget, Project, Schedule, ScheduleBody, ScheduleFacts, Template } from './contract';
import { SCHEDULE_DAYS } from './contract';
import { Refused, localIsoTime, type SchedulesApi } from './data';
import { budgetRefusal } from './budget';

/** launchctl as the recorded server meets it: null, it loads; a text, `bootstrap` fails with it. Tests may change it. */
export const fixtureLaunchctl: { fails: string | null } = { fails: null };

/** `~/.tako/schedules.json` as the recorded server meets it: null, it reads; a text, it does not (a bad entry, broken
 *  JSON) and E75 to E78 answer 409 with it, as the server does (api.md §44.1). Tests may change it. */
export const fixtureScheduleFile: { broken: string | null } = { broken: null };
const readable = () => {
  if (fixtureScheduleFile.broken !== null) throw new Refused(409, fixtureScheduleFile.broken);
};

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The next local instant after `now` that matches `days` and `time` (api.md §44.6 `next`). */
export function nextFire(days: Schedule['days'], time: string, now: Date): Date {
  const [, h, m] = TIME.exec(time) ?? ['', '0', '0'];
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(h), Number(m));
  const weekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6;
  while (at <= now || (days === 'weekdays' && weekend(at))) at.setDate(at.getDate() + 1);
  return at;
}

/** `<project name>-<pipeline>-<hhmm>`, lower-case, other characters to `-`, `-2`, `-3` on a clash (api.md §44.1). */
export function scheduleId(project: string, pipeline: string, time: string, taken: ReadonlySet<string>): string {
  const base = `${project}-${pipeline}-${time.replace(':', '')}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** What the recorded server needs from the rest of it. */
export interface ScheduleWorld {
  /** An E13 project, or the 404's words. */
  project(id: string): Project;
  /** The templates offered in the project (E15). */
  templates(project: string): Template[];
  /** The facts of a run's row now (api.md §15.1), so `last` follows a merge; null when not listed. */
  facts(project: string, run: string): Promise<ScheduleFacts | null>;
  /** E11's refusal of the template where Run would be refused, in its words: the project's framework does not offer it,
   *  its checks find problems, it has no blocks. Null: it would start. */
  runRefusal?(project: string, pipeline: string): Promise<string | null>;
  /** api.md §46.2 `budget_pauses`: the daily budget of the account the schedule's fires use is in `pause` mode now.
   *  Absent: the schedule's own recorded value. */
  budgetPauses?(project: string, pipeline: string): boolean;
}

/** E76's checks (api.md §44.7), in its order, as the server words them; a refusal throws its 400 or 404. */
async function checked(body: ScheduleBody, world: ScheduleWorld): Promise<void> {
  const budget: Budget | undefined = body.budget;
  if (budget === undefined || budget === null || (budget.five_hour === undefined && budget.cost === undefined)) {
    throw new Refused(400, 'A schedule needs a budget: a share of the 5-hour window, dollars, or both.');
  }
  const bad = budgetRefusal(budget);
  if (bad) throw new Refused(400, bad);
  if (!SCHEDULE_DAYS.includes(body.days)) throw new Refused(400, 'days: weekdays or daily.');
  if (typeof body.time !== 'string' || !TIME.test(body.time)) throw new Refused(400, 'time: HH:MM, 24-hour, like 07:00.');
  const p = world.project(body.project);
  const t = world.templates(p.id).find((x) => x.name === body.pipeline);
  if (!t) throw new Refused(400, `There is no template "${body.pipeline}" in ${p.name}.`);
  if (t.tree !== 'worktree') {
    throw new Refused(400, `"${t.name}" works in your main folder. A schedule starts only pipelines that work in their own worktree.`);
  }
  if (t.problem !== null) throw new Refused(400, `Run has problems: ${t.problem}`);
  // Where Run would be refused first (its framework does not offer it), with Run's words.
  const run = (await world.runRefusal?.(p.id, t.name)) ?? null;
  if (run !== null) throw new Refused(400, run);
  if (t.task !== null && !body.parameters[t.task]?.trim()) throw new Refused(400, `The task "${t.task}" is empty.`);
}

/** E75 to E78 over `list`, changed in place; `forAllRuns`: E33's `schedules` and `schedules_error` from the same memory
 *  (api.md §46.2, §46.4), so E77 or E78 here changes what E33 says. */
export function fixtureSchedules(
  list: Schedule[], world: ScheduleWorld, now: () => Date = () => new Date(),
): SchedulesApi & { forAllRuns(): Pick<AllRuns, 'schedules' | 'schedulesError'> } {
  const find = (id: string) => {
    readable();
    const s = list.find((x) => x.id === id);
    if (!s) throw new Refused(404, `There is no schedule ${id}.`);
    return s;
  };
  /** Writes the plist and loads it (api.md §44.2): the schedule is saved either way. */
  const install = (s: Schedule) => {
    s.installed = s.on && fixtureLaunchctl.fails === null;
    s.next = s.on ? localIsoTime(nextFire(s.days, s.time, now())) : null;
    return s.on && fixtureLaunchctl.fails !== null ? fixtureLaunchctl.fails : null;
  };
  /** By project name, then time (api.md §44.6). */
  const sorted = () => {
    const name = (s: Schedule) => {
      try {
        return world.project(s.project).name.toLowerCase();
      } catch {
        return s.project.toLowerCase();
      }
    };
    return [...list].sort((a, b) => name(a).localeCompare(name(b)) || a.time.localeCompare(b.time));
  };
  const pauses = (s: Schedule) => world.budgetPauses?.(s.project, s.pipeline) ?? s.budgetPauses;
  return {
    forAllRuns: () => (fixtureScheduleFile.broken !== null ? { schedules: [], schedulesError: fixtureScheduleFile.broken } : {
      schedules: sorted().map((s) => ({
        id: s.id, project: s.project, pipeline: s.pipeline, days: s.days, time: s.time, on: s.on, installed: s.installed,
        budgetPauses: pauses(s),
        // `last` without `facts` (api.md §46.2).
        last: s.last === null ? null : (({ facts: _, ...entry }) => structuredClone(entry))(s.last),
      })),
      schedulesError: null,
    }),
    list: async () => {
      readable();
      const out: Schedule[] = [];
      for (const s of sorted()) {
        // `next` from now, as the server answers each E75; a fired run's facts as its row reads now.
        const next = s.on ? localIsoTime(nextFire(s.days, s.time, now())) : null;
        const facts = s.last?.outcome === 'fired' ? await world.facts(s.project, s.last.run) ?? s.last.facts : s.last?.facts ?? null;
        out.push(structuredClone({ ...s, next, budgetPauses: pauses(s), last: s.last === null ? null : { ...s.last, facts } }));
      }
      return out;
    },
    save: (body) =>
      Promise.resolve().then(async () => {
        readable();
        await checked(body, world);
        const was = body.id === undefined ? null : find(body.id);
        const fields = {
          project: body.project, pipeline: body.pipeline, parameters: { ...body.parameters }, skipped: [...body.skipped],
          days: body.days, time: body.time, budget: { ...body.budget },
        };
        let s: Schedule;
        if (was) {
          s = Object.assign(was, fields);
        } else {
          const id = scheduleId(world.project(body.project).name, body.pipeline, body.time, new Set(list.map((x) => x.id)));
          s = { id, ...fields, on: true, installed: false, budgetPauses: true, next: null, last: null, history: [] };
          list.push(s);
        }
        const error = install(s);
        return { id: s.id, installed: s.installed, error, warning: null };
      }),
    switch: (id, on) =>
      Promise.resolve().then(() => {
        const s = find(id);
        s.on = on;
        const error = install(s);
        return { on: s.on, installed: s.installed, error };
      }),
    remove: (id) =>
      Promise.resolve().then(() => {
        list.splice(list.indexOf(find(id)), 1);
      }),
  };
}
