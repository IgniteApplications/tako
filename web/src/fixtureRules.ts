// E66 and E67 on the recorded server (api.md §40.8): a run's rules from fixtures/rules/ (frozen: E67 never changes
// them), a new run's from new.json with the switches resolved from the two rules files, which E67 keeps in memory.
import { RULE_SWITCH_NAMES, type RuleFrom, type RuleRow, type RuleSwitchName, type RuleSwitches, type RulesAnswer, type RuleValues } from './contract';
import { Refused, type RulesApi } from './data';

/** Which recorded answer a run gets; any other run gets `run`. */
export const RULES_OF_RUN: Record<string, 'guardOff' | 'none' | 'perlMissing'> = {
  'bugfix-tkt-1234': 'guardOff',
  'bugfix-rerun': 'perlMissing',
  '2026-11-24-rate-limiter-imported': 'none',
};

export interface RecordedRules { run: RulesAnswer; guardOff: RulesAnswer; fresh: RulesAnswer; none: RulesAnswer; perlMissing: RulesAnswer }

/** Whether perl, which runs the guard, is on PATH for a new run (api.md §40.2). Tests may change it. */
export const fixturePerl = { found: true };

type RulesFile = Partial<Record<RuleSwitchName, boolean>>;

/** The personal file as the server would find it: the keys `fresh` says came from `mine`. */
const seeded = (fresh: RulesAnswer, from: RuleFrom): RulesFile =>
  Object.fromEntries(RULE_SWITCH_NAMES.filter((n) => fresh.switches[n].from === from).map((n) => [n, fresh.switches[n].on]));

/** The co-author switch takes the line out of Claude's instructions; it blocks nothing (api.md §40.5). */
export const COAUTHOR_CAVEAT = "Removed from Claude's instructions; Claude could still write one";

/** A switch row as the server words it (api.md §40.5, Rules.rakumod `switch-rows`): the guard enforced while it runs,
 *  advice when off or without perl; the co-author line always advice. */
function switchRow(name: RuleSwitchName, on: boolean, source: string, allowGit: RuleRow | undefined, perl: boolean): RuleRow {
  const base = { kind: 'switch', name, effect: null, where: null, source, changed: null };
  if (name === 'commit_guard') {
    if (on && perl) return { ...base, force: 'enforced', text: 'Commits ask first: yes', caveat: 'It sees the command, not what a script runs' };
    if (on) return { ...base, force: 'advice', text: 'Commits ask first: no', caveat: 'perl not found: the guard cannot run' };
    const caveat = allowGit ? `${allowGit.source} allows ${allowGit.text}: commits go through` : 'Commits still ask unless a rule allows git';
    return { ...base, force: 'advice', text: 'Commits ask first: no', caveat };
  }
  return on
    ? { ...base, force: 'advice', text: 'Co-author line: removed', caveat: COAUTHOR_CAVEAT }
    : { ...base, force: 'advice', text: 'Co-author line: Claude adds it', caveat: null };
}

const allowsGit = (r: RuleRow) => r.kind === 'permission' && r.effect === 'allow' && /^Bash\(git[ :*)]/.test(r.text);

/** `pathOf` answers a project's main folder or throws its 404; `hasRun` whether the project has the run. */
export function fixtureRules(
  recorded: RecordedRules, pathOf: (project: string) => string, hasRun: (project: string, run: string) => Promise<boolean>,
): RulesApi {
  let mine = seeded(recorded.fresh, 'mine');
  const projects = new Map<string, RulesFile>();
  const projectFile = (id: string) => projects.get(id) ?? seeded(recorded.fresh, 'project');

  const resolve = (project: string | null): RuleSwitches => {
    const own = project === null ? {} : projectFile(project);
    const one = (n: RuleSwitchName) => {
      const p = own[n];
      if (p !== undefined) return { on: p, from: 'project' as const };
      const m = mine[n];
      return m !== undefined ? { on: m, from: 'mine' as const } : { on: true, from: 'default' as const };
    };
    return { no_coauthor: one('no_coauthor'), commit_guard: one('commit_guard') };
  };
  const sourceOf = (from: RuleFrom) => (from === 'project' ? '.tako/rules.json' : from === 'mine' ? '~/.tako/rules.json' : 'Tako');

  /** new.json's rows under the switches as they resolve now: the switch rows and the caveats that follow them. */
  const freshRows = (project: string | null, switches: RuleSwitches): RuleRow[] => {
    const rows = project === null ? recorded.fresh.rules.filter((r) => r.kind === 'switch') : recorded.fresh.rules;
    const allowGit = rows.find(allowsGit);
    return rows.map((r) => {
      if (r.kind === 'switch' && r.name !== null) {
        const s = switches[r.name];
        return switchRow(r.name, s.on, sourceOf(s.from), allowGit, fixturePerl.found);
      }
      if (allowsGit(r)) return { ...r, caveat: switches.commit_guard.on && fixturePerl.found ? "Tako's hook still asks before a commit" : null };
      if (r.kind === 'setting' && r.text.startsWith('attribution')) {
        return { ...r, caveat: switches.no_coauthor.on ? 'Overridden by Tako: no co-author line' : null };
      }
      return r;
    }).sort((a, b) => (a.force === b.force ? 0 : a.force === 'enforced' ? -1 : 1));
  };

  const later = <T,>(f: () => T | Promise<T>): Promise<T> => Promise.resolve().then(f);

  return {
    read: (project, run) => later(async () => {
      if (project !== null) pathOf(project);
      if (run !== null) {
        if (project === null || !(await hasRun(project, run))) throw new Refused(404, `There is no run ${run}.`);
        return recorded[RULES_OF_RUN[run] ?? 'run'];
      }
      const switches = resolve(project);
      return { ...recorded.fresh, switches, frozen: false, rules: freshRows(project, switches) };
    }),
    set: (body) => later(() => {
      const refused = () => new Refused(400, 'Rules take no_coauthor and commit_guard: true, false, or null to remove.');
      const entries = Object.entries(body).filter(([k]) => k !== 'scope' && k !== 'project');
      if (entries.length === 0) throw refused();
      const values: RuleValues = {};
      for (const [k, v] of entries) {
        const name = RULE_SWITCH_NAMES.find((n) => n === k);
        if (name === undefined || (v !== true && v !== false && v !== null)) throw refused();
        values[name] = v;
      }
      if (body.scope !== 'mine' && body.scope !== 'project') throw new Refused(400, 'scope: mine or project.');
      if (body.scope === 'project' && typeof body.project !== 'string') throw new Refused(400, 'project: needed with scope project.');
      const apply = (file: RulesFile): RulesFile => {
        const next = { ...file };
        for (const n of RULE_SWITCH_NAMES) {
          const v = values[n];
          if (v === null) delete next[n];
          else if (v !== undefined) next[n] = v;
        }
        return next;
      };
      if (body.scope === 'mine') {
        mine = apply(mine);
        return resolve(null);
      }
      pathOf(body.project);
      projects.set(body.project, apply(projectFile(body.project)));
      return resolve(body.project);
    }),
  };
}
