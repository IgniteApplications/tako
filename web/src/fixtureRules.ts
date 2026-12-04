// E66 to E70 on the recorded server (api.md §40.8, §41.9): a run's rules from fixtures/rules/ (frozen: E67, E69 and
// E70 never change them), a new run's from new.json with the switches and musts resolved from the two rules files,
// which E67, E69 and E70 keep in memory; E68 from suggest.json by the line's first word.
import {
  RULE_SWITCH_NAMES, type MustBody, type MustPreview, type MustSuggest, type MustTemplate, type RuleFrom, type RuleRow,
  type RuleScope, type RuleSwitchName, type RuleSwitches, type RulesAnswer, type RuleValues,
} from './contract';
import { Refused, type RulesApi } from './data';

/** Which recorded answer a run gets; any other run gets `run`. */
export const RULES_OF_RUN: Record<string, 'guardOff' | 'none' | 'perlMissing' | 'musts'> = {
  'bugfix-tkt-1234': 'guardOff',
  'bugfix-rerun': 'perlMissing',
  '2026-11-24-rate-limiter-imported': 'none',
  'bugfix-tkt-1288': 'musts',
};

export interface RecordedRules {
  run: RulesAnswer; guardOff: RulesAnswer; fresh: RulesAnswer; none: RulesAnswer; perlMissing: RulesAnswer; musts: RulesAnswer;
  /** suggest.json: E68's answer by the line's first word, `*` for any other. */
  suggest: Record<string, MustSuggest>;
}

/** Whether perl, which runs the hooks, is on PATH for a new run (api.md §40.2). Tests may change it. */
export const fixturePerl = { found: true };

interface MustEntry { id: string; template: MustTemplate; value: string; from: string | null }
type RulesFile = Partial<Record<RuleSwitchName, boolean>> & { musts: MustEntry[] };

/** The project file's musts as musts.json's run was started with them (its rows carry no `value`). */
const SEEDED_MUSTS: MustEntry[] = [
  { id: 'm-830b', template: 'no-command', value: 'git push', from: 'Never push to main.' },
  { id: 'm-6c0d', template: 'no-write', value: 'prod/**', from: 'Do not touch prod/.' },
];

/** A file as the server would find it: the switches `fresh` says came from `from`. */
const seeded = (fresh: RulesAnswer, from: RuleFrom, musts: MustEntry[]): RulesFile => ({
  ...Object.fromEntries(RULE_SWITCH_NAMES.filter((n) => fresh.switches[n].from === from).map((n) => [n, fresh.switches[n].on])),
  musts,
});

/** The co-author switch takes the line out of Claude's instructions; it blocks nothing (api.md §40.5 "Plain words"). */
export const COAUTHOR_CAVEAT = 'Nothing blocks the line: Claude could still write it';
/** Rules.rakumod NO-ONE: why a stage refuses what needs an answer. */
const NO_ONE = 'In stages it is refused: no one is there to answer.';
/** The sandbox's built-in allow list (api.md §41.2); the fixtures have no `sandbox_allow`. */
const SANDBOX_ALWAYS = 'always allowed: ~/.npm, ~/.raku, ~/.cache, registry.npmjs.org';
const SWITCH_WORDS = 'Rules take no_coauthor, commit_guard and sandbox: true, false, or null to remove.';

const row = (over: Partial<RuleRow> & Pick<RuleRow, 'force' | 'kind' | 'text'>): RuleRow => ({
  name: null, effect: null, caveat: null, detail: null, where: null, source: 'Tako', changed: null, must: null, madeMust: null, canMust: false,
  ...over,
});

/** A switch row as the server words it for a new run (api.md §40.5, §41.7, Rules.rakumod `switch-rows`, no run
 *  context): the guard enforced while it runs, `off` when off or without perl; the co-author line advice when on, `off`
 *  when off; the sandbox enforced when on, with `caveatOn`, `off` when off. A switch row never offers Make it a must. */
function switchRow(name: RuleSwitchName, on: boolean, source: string, allowGit: RuleRow | undefined, perl: boolean, caveatOn: string): RuleRow {
  const base = { kind: 'switch', name, source };
  if (name === 'commit_guard') {
    if (on && perl) {
      return row({
        ...base, force: 'enforced', text: 'Each commit or merge waits for your OK', caveat: `${NO_ONE} A script that commits is not caught`,
        detail: "Tako's hook on git commit, merge, pull, cherry-pick, revert, rebase, am",
      });
    }
    const noPerl = on;
    const caveat = [
      ...(noPerl ? ["perl was not found, so Tako's check cannot run."] : []),
      allowGit ? `\`${allowGit.source}\` allows git.` : 'They still wait for your OK, as any command does, unless a project rule allows git.',
    ].join(' ').replace(/\.$/, '');
    return row({
      ...base, force: 'off', text: allowGit ? 'Claude commits without asking' : 'Commits get no extra check from Tako', caveat,
      detail: `${noPerl ? 'commit_guard on; perl missing' : 'commit_guard off'}${allowGit ? `; allow ${ruleOf(allowGit)}` : ''}`,
    });
  }
  if (name === 'sandbox') {
    return on
      ? row({
        ...base, force: 'enforced', text: 'Commands need your OK to write outside the project or reach unlisted sites', caveat: caveatOn,
        detail: `Sandbox on; ${SANDBOX_ALWAYS}`,
      })
      : row({ ...base, force: 'off', text: 'Commands Claude runs can write anywhere and reach any site', detail: 'Sandbox off' });
  }
  return on
    ? row({
      ...base, force: 'advice', text: 'Claude is no longer told to add itself as co-author', caveat: COAUTHOR_CAVEAT,
      detail: 'attribution: {"commit": "", "pr": ""}',
    })
    : row({ ...base, force: 'off', text: 'Claude adds itself as co-author to commits', detail: "Claude Code's default" });
}

/** A permission row's rule, from its exact setting ("allow Bash(git:*)"), or its text in a recording from before the
 *  plain words. */
const ruleOf = (r: RuleRow) => (r.detail ?? r.text).replace(/^(allow|ask|deny) /, '');
const allowsGit = (r: RuleRow) => r.kind === 'permission' && r.effect === 'allow' && /^Bash\(git[ :*)]/.test(ruleOf(r));

/** The server's sentences per template (api.md §41.1, §41.5; Rules.rakumod `must-preview`, `must-caveat`,
 *  `must-rule-lines`): `text` is the words' first part, the row's text. With the sandbox on, path and host musts have
 *  no caveat and no limit; only a host must gets a sandbox line (no sandbox path lists, runner.md V31). */
interface Sentences { text: string; stages: string; limit: string | null; label: string | null; rules: string[] }
function sentences(template: MustTemplate, v: string, sandbox: boolean, projectName: string | null): Sentences {
  const turnOn = `Turn on the sandbox${projectName === null ? '' : ` for ${projectName}`} to close that.`;
  const needs = 'A stage whose work needs it will fail its task without saying so.';
  const script = `The hook sees the command, not what a script runs: a script (sh ./x.sh) can still run ${v}.`;
  switch (template) {
    case 'no-command':
      return {
        text: `Claude cannot run \`${v}\``, stages: `Stages cannot run ${v}. ${needs}`, limit: script,
        label: 'A script that runs it is not caught', rules: [`permissions.deny: Bash(${v}:*)`, `tako-hook must: deny ${v}`],
      };
    case 'ask-command':
      return {
        text: `Claude asks you before running \`${v}\``, stages: `Stages never run ${v}: nobody can answer there. ${needs}`, limit: script,
        label: 'In stages it is refused: no one is there to answer. A script that runs it is not caught',
        rules: [`permissions.ask: Bash(${v}:*)`, `tako-hook must: ask ${v}`],
      };
    case 'no-write':
      return {
        text: `Claude cannot change files in \`${v}\``, stages: `Stages cannot write in ${v}. A stage whose work is there will fail its task without saying so.`,
        limit: sandbox ? null : `Without the sandbox, a program (python3, a script) can still write here. ${turnOn}`,
        label: sandbox ? null : "Blocks Claude's edits and shell writes. A program Claude starts (python3, a script) can still write there",
        rules: [`permissions.deny: Edit(${v})`],
      };
    case 'no-read':
      return {
        text: `Claude cannot read files in \`${v}\``, stages: `Stages cannot read ${v}. ${needs}`,
        limit: sandbox ? null : `Without the sandbox, a program (python3, a script) can still read here. ${turnOn}`,
        label: sandbox ? null : "Blocks Claude's reads and shell reads. A program Claude starts can still read there",
        rules: [`permissions.deny: Read(${v})`],
      };
    case 'no-host':
      return {
        text: `Claude cannot reach \`${v}\``, stages: `Stages cannot reach ${v}. ${needs}`,
        limit: sandbox ? null : `Without the sandbox, a program (python3, a script) can still connect to ${v}. ${turnOn}`,
        label: sandbox ? null : 'Blocks web fetches and commands that name the host. A program Claude starts can still connect',
        rules: [`permissions.deny: WebFetch(domain:${v})`, `tako-hook must: deny commands that name ${v}`,
          ...(sandbox ? [`sandbox.network.deniedDomains: ${v}`] : [])],
      };
  }
}
const words = (text: string) => `${text}, in chats and stages, from the next run or chat.`;
/** The templates whose must is Tako's hook: without perl they are advice (api.md §41.3). */
const BY_HOOK = new Set<MustTemplate>(['no-command', 'ask-command', 'no-host']);

/** 41.1's value checks; the server's words when one fails. */
function checkValue(template: MustTemplate, v: string): string | null {
  if (template === 'no-command' || template === 'ask-command') {
    if (v.trim() === '' || v.length > 200 || /[\n\r:*]/.test(v)) {
      return 'Command words are the start of a command, like git push: at most 200 characters, one line, no : or *.';
    }
    return /["';|&()$`\\]/.test(v) ? 'Use plain command words: quotes and shell characters cannot be matched.' : null;
  }
  // A host and a path are checked trimmed, as the server does.
  const t = v.trim();
  if (template === 'no-host') return /^(\*\.)?[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*$/.test(t) ? null : 'A host is a name like api.stripe.com or *.stripe.com.';
  return t === '' || t.includes('..') || t.startsWith('/') || t.startsWith('~') || t.includes('//')
    ? 'A path is a glob in the project, like prod/** — not /etc or ../x.'
    : null;
}

const TEMPLATES: readonly string[] = ['no-command', 'ask-command', 'no-write', 'no-read', 'no-host'];
/** At most this many musts in one rules file. */
export const MUSTS_PER_FILE = 50;
export const TOO_MANY_MUSTS = `A rules file holds at most ${MUSTS_PER_FILE} musts; remove one first.`;

/** A value as the server stores it (Rules.rakumod `normal-value`): command words with single spaces, a host trimmed
 *  and in lower case, a path trimmed. */
export function normalValue(template: MustTemplate, v: string): string {
  if (template === 'no-command' || template === 'ask-command') return v.trim().split(/\s+/).join(' ');
  return template === 'no-host' ? v.trim().toLowerCase() : v.trim();
}

/** A rules file that does not parse: E67, E69 (a save) and E70 then answer 409 instead of writing over it. Tests set
 *  it; null: both files read. */
export const fixtureBroken: { scope: RuleScope | null } = { scope: null };

/** `pathOf` answers a project's main folder or throws its 404; `hasRun` whether the project has the run. */
export function fixtureRules(
  recorded: RecordedRules, pathOf: (project: string) => string, hasRun: (project: string, run: string) => Promise<boolean>,
): RulesApi {
  let mine = seeded(recorded.fresh, 'mine', []);
  const projects = new Map<string, RulesFile>();
  const projectFile = (id: string) => projects.get(id) ?? seeded(recorded.fresh, 'project', SEEDED_MUSTS);
  const fileOf = (scope: RuleScope, project: string | null) => (scope === 'mine' ? mine : projectFile(project ?? ''));
  const store = (scope: RuleScope, project: string | null, file: RulesFile) => {
    if (scope === 'mine') mine = file;
    else projects.set(project ?? '', file);
  };
  const nameOf = (project: string) => pathOf(project).split('/').filter(Boolean).pop() ?? project;

  const resolve = (project: string | null): RuleSwitches => {
    const own: Partial<RulesFile> = project === null ? {} : projectFile(project);
    const one = (n: RuleSwitchName) => {
      const p = own[n];
      if (p !== undefined) return { on: p, from: 'project' as const };
      const m = mine[n];
      return m !== undefined ? { on: m, from: 'mine' as const } : { on: n !== 'sandbox', from: 'default' as const };
    };
    return { no_coauthor: one('no_coauthor'), commit_guard: one('commit_guard'), sandbox: one('sandbox') };
  };
  const sourceOf = (from: RuleFrom) => (from === 'project' ? '.tako/rules.json' : from === 'mine' ? '~/.tako/rules.json' : 'Tako');

  /** Both files' musts, the project's first; the same template and value counts once (api.md §41.2). */
  const mustsOf = (project: string | null): { m: MustEntry; scope: RuleScope }[] => {
    const all = [
      ...(project === null ? [] : projectFile(project).musts.map((m) => ({ m, scope: 'project' as const }))),
      ...mine.musts.map((m) => ({ m, scope: 'mine' as const })),
    ];
    return all.filter((x, i) => all.findIndex((y) => y.m.template === x.m.template && y.m.value === x.m.value) === i);
  };
  const mustRow = ({ m, scope }: { m: MustEntry; scope: RuleScope }, sandbox: boolean, projectName: string): RuleRow => {
    const s = sentences(m.template, m.value, sandbox, projectName);
    const perlless = BY_HOOK.has(m.template) && !fixturePerl.found;
    return row({
      force: perlless ? 'advice' : 'enforced', kind: 'must', text: s.text, caveat: perlless ? "perl was not found, so Tako's check cannot run" : s.label, detail: s.rules.join('; '),
      source: sourceOf(scope), must: { id: m.id, template: m.template, scope, from: m.from },
    });
  };

  /** new.json's rows under the switches and musts as they resolve now: the switch rows, the musts right after the
   *  guard, and the caveats that follow them. */
  const freshRows = (project: string | null, switches: RuleSwitches): RuleRow[] => {
    const rows = project === null ? recorded.fresh.rules.filter((r) => r.kind === 'switch') : recorded.fresh.rules;
    const allowGit = rows.find(allowsGit);
    const out: RuleRow[] = [];
    for (const r of rows) {
      if (r.kind === 'switch' && r.name !== null) {
        const s = switches[r.name];
        out.push(switchRow(r.name, s.on, sourceOf(s.from), allowGit, fixturePerl.found, recorded.fresh.sandboxCaveatOn));
        if (r.name === 'commit_guard' && project !== null) out.push(...mustsOf(project).map((x) => mustRow(x, switches.sandbox.on, nameOf(project))));
      } else if (allowsGit(r)) {
        out.push({ ...r, caveat: switches.commit_guard.on && fixturePerl.found ? "Commits still wait for your OK (Tako's commit check)" : null });
      }
      else if (r.kind === 'setting' && (r.detail ?? r.text).startsWith('attribution')) {
        out.push({ ...r, caveat: switches.no_coauthor.on ? "Tako's co-author switch replaces it" : null });
      } else out.push(r);
    }
    const rank = { enforced: 0, advice: 1, off: 2 };
    return out.sort((a, b) => rank[a.force] - rank[b.force]);
  };

  const scopeOf = (body: { scope?: unknown; project?: unknown }): { scope: RuleScope; project: string | null } => {
    if (body.scope !== 'mine' && body.scope !== 'project') throw new Refused(400, 'scope: mine or project.');
    if (body.scope === 'mine') return { scope: 'mine', project: null };
    if (typeof body.project !== 'string') throw new Refused(400, 'project: needed with scope project.');
    pathOf(body.project);
    return { scope: 'project', project: body.project };
  };

  const later = <T,>(f: () => T | Promise<T>): Promise<T> => Promise.resolve().then(f);
  /** The 409 of a write to a file that does not parse: the server never writes over it. */
  const refuseBroken = (scope: RuleScope, project: string | null) => {
    if (fixtureBroken.scope !== scope) return;
    const path = scope === 'mine' ? '/Users/you/.tako/rules.json' : `${pathOf(project ?? '')}/.tako/rules.json`;
    throw new Refused(409, `${path} is not valid JSON; fix or delete it first`);
  };

  return {
    read: (project, run) => later(async () => {
      if (project !== null) pathOf(project);
      if (run !== null) {
        if (project === null || !(await hasRun(project, run))) throw new Refused(404, `There is no run ${run}.`);
        // Frozen: its boundary lines match the run's own musts only, as recorded (api.md §41.7).
        return recorded[RULES_OF_RUN[run] ?? 'run'];
      }
      const switches = resolve(project);
      return { ...recorded.fresh, switches, frozen: false, rules: freshRows(project, switches) };
    }),
    set: (body) => later(() => {
      const entries = Object.entries(body).filter(([k]) => k !== 'scope' && k !== 'project');
      if (entries.length === 0) throw new Refused(400, SWITCH_WORDS);
      const values: RuleValues = {};
      for (const [k, v] of entries) {
        const name = RULE_SWITCH_NAMES.find((n) => n === k);
        if (name === undefined || (v !== true && v !== false && v !== null)) throw new Refused(400, SWITCH_WORDS);
        values[name] = v;
      }
      const { scope, project } = scopeOf(body);
      refuseBroken(scope, project);
      const next: RulesFile = { ...fileOf(scope, project) };
      for (const n of RULE_SWITCH_NAMES) {
        const v = values[n];
        if (v === null) delete next[n];
        else if (v !== undefined) next[n] = v;
      }
      store(scope, project, next);
      return resolve(project);
    }),
    suggest: (project, text) => later(() => {
      pathOf(project);
      if (text.length < 1 || text.length > 500) throw new Refused(400, 'text: 1 to 500 characters.');
      const first = text.trim().split(/\s+/)[0] ?? '';
      return recorded.suggest[first] ?? recorded.suggest['*'];
    }),
    must: (body: MustBody) => later((): MustPreview => {
      const { scope, project } = scopeOf(body);
      if (!TEMPLATES.includes(body.template)) throw new Refused(400, 'template: one of no-command, ask-command, no-write, no-read, no-host.');
      const refused = checkValue(body.template, body.value);
      if (refused !== null) throw new Refused(400, refused);
      const value = normalValue(body.template, body.value);
      const file = fileOf(scope, project);
      const sandbox = resolve(project).sandbox.on;
      const s = sentences(body.template, value, sandbox, project === null ? null : nameOf(project));
      const from = body.from === null ? null : body.from.slice(0, 200);
      const existing = file.musts.find((m) => m.template === body.template && m.value === value);
      const duplicate = existing !== undefined;
      // A preview names no id; a save of one already there answers its id, writing nothing (Server.rakumod `save-must`).
      let id: string | null = body.dryRun ? null : existing?.id ?? null;
      if (!body.dryRun && !duplicate) {
        refuseBroken(scope, project);
        if (file.musts.length >= MUSTS_PER_FILE) throw new Refused(400, TOO_MANY_MUSTS);
        const taken = new Set(file.musts.map((m) => m.id));
        let n = file.musts.length;
        let next: string;
        do next = `m-${(0x1a2b + n++ * 0x9e3).toString(16).slice(-4).padStart(4, '0')}`; while (taken.has(next));
        id = next;
        store(scope, project, { ...file, musts: [...file.musts, { id: next, template: body.template, value, from }] });
      }
      return {
        must: { id, template: body.template, value, from, scope },
        words: words(s.text), rules: s.rules, stages: s.stages, limit: s.limit, duplicate,
      };
    }),
    removeMust: (id, scope, project) => later(() => {
      const where = scopeOf(scope === 'mine' ? { scope } : { scope, project });
      refuseBroken(where.scope, where.project);
      const file = fileOf(where.scope, where.project);
      if (!file.musts.some((m) => m.id === id)) throw new Refused(404, `There is no must ${id} in ${where.scope === 'mine' ? '~/.tako/rules.json' : '.tako/rules.json'}.`);
      store(where.scope, where.project, { ...file, musts: file.musts.filter((m) => m.id !== id) });
    }),
  };
}
