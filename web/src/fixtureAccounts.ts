// The recorded server's Claude accounts (api.md §45.12): E80 from fixtures/accounts/list.json, E81 to E84 in memory.
// Without the recorded list it behaves as a missing ~/.tako/accounts.json: one account, `default`, never checked.
import type { Account, AccountFrom, ClaudeUsage, DailyBudget, Project } from './contract';
import type { AccountsApi } from './data';
import { Refused } from './data';
import { DEFAULT_ACCOUNT } from './accounts';

/** E80 for a missing file (api.md §45.1). */
export const ONLY_DEFAULT: Account = {
  id: DEFAULT_ACCOUNT, name: 'Default', dir: null, email: null, org: null, plan: null, loggedIn: false, managed: false, checked: null,
  login: 'claude auth login', problem: null,
};

/** An id made from a name at E81 (api.md §45.1): lower-case, other characters `-`, then `-2`, `-3` on a clash. */
export function accountId(name: string, taken: readonly string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 21) || 'account';
  const start = /^[a-z]/.test(base) ? base : `a-${base}`.slice(0, 21);
  if (!taken.includes(start)) return start;
  for (let n = 2; ; n++) if (!taken.includes(`${start}-${n}`)) return `${start}-${n}`;
}

export interface FixtureAccounts {
  api: AccountsApi;
  list(): Account[];
  known(id: string): boolean;
  /** E11's, E4's and E79's resolution (api.md §45.2) for a project's pipeline, without the body's `account`. */
  resolve(project: string, pipeline: string): { id: string; from: AccountFrom };
  /** E13's and E15's `account`. */
  projectAccount(project: string): string | null;
  pipelineAccount(project: string, pipeline: string): string | null;
  /** E43 carries the entry to the new name (api.md §45.7). */
  renamed(project: string, from: string, to: string): void;
  /** Each account's reading and daily setting, for E33 `accounts` and E35. */
  usage(id: string): ClaudeUsage | null;
  setUsage(id: string, u: ClaudeUsage | null): void;
  dailyBudget(id: string): DailyBudget;
  setDailyBudget(id: string, b: DailyBudget): void;
}

/** `recorded`: list.json's accounts, else only `default`. `projects`: the E13 rows (E83 answers one), `pipelines`: the
 *  names E15 lists for a project (E84's 404). `saved`: pipeline accounts by name, as templates-with-accounts.json has
 *  them, for every project. */
export function fixtureAccounts(recorded: Account[] | null, opts: {
  project: (id: string) => Project;
  pipelines: (id: string) => readonly string[];
  saved?: Readonly<Record<string, string>>;
  usage: (id: string) => ClaudeUsage | null;
}): FixtureAccounts {
  let accounts: Account[] = recorded ? structuredClone(recorded) : [{ ...ONLY_DEFAULT }];
  const projects = new Map<string, string>();
  const pipelines = new Map<string, Map<string, string>>();
  const readings = new Map<string, ClaudeUsage | null>();
  const budgets = new Map<string, DailyBudget>();
  const known = (id: string) => accounts.some((a) => a.id === id);
  const noSuch = (id: string) => new Refused(400, `There is no account "${id}".`);
  const pipeOf = (project: string) => {
    let m = pipelines.get(project);
    if (!m) pipelines.set(project, (m = new Map(Object.entries(opts.saved ?? {}))));
    return m;
  };
  const pipelineAccount = (project: string, pipeline: string) => pipeOf(project).get(pipeline) ?? null;
  const api: AccountsApi = {
    list: () => Promise.resolve().then(() => structuredClone(accounts)),
    save: (body) =>
      Promise.resolve().then(() => {
        const name = body.name.trim();
        if (name.length < 1 || name.length > 40) throw new Refused(400, 'name: 1 to 40 characters.');
        if (body.id !== undefined) {
          const a = accounts.find((x) => x.id === body.id);
          if (!a) throw new Refused(404, `There is no account "${body.id}".`);
          accounts = accounts.map((x) => (x === a ? { ...x, name } : x));
          return structuredClone({ ...a, name });
        }
        const id = accountId(name, accounts.map((a) => a.id));
        const dir = `/Users/you/.tako/accounts/${id}`;
        const a: Account = {
          id, name, dir, email: null, org: null, plan: null, loggedIn: false, managed: false, checked: null,
          login: `CLAUDE_CONFIG_DIR='${dir.replace(/'/g, "'\\''")}' claude auth login`, problem: null,
        };
        accounts = [...accounts, a];
        return structuredClone(a);
      }),
    // E82: the recorded logins stay as they are; the check only stamps `checked` (no terminal login happens here).
    check: (id) =>
      Promise.resolve().then(() => {
        if (id !== undefined && !known(id)) throw new Refused(404, `There is no account "${id}".`);
        const at = new Date().toISOString();
        accounts = accounts.map((a) => (id === undefined || a.id === id ? { ...a, checked: at } : a));
        return structuredClone(accounts);
      }),
    // E85 (api.md §45.7): the entry goes; saved ids stay, so their runs refuse to start.
    remove: (id) =>
      Promise.resolve().then(() => {
        if (id === DEFAULT_ACCOUNT) throw new Refused(400, "default is Claude Code's own login; it cannot be removed.");
        if (!known(id)) throw new Refused(404, `There is no account "${id}".`);
        accounts = accounts.filter((a) => a.id !== id);
        return structuredClone(accounts);
      }),
    setProject: (project, account) =>
      Promise.resolve().then(() => {
        const p = opts.project(project);
        if (account !== null && !known(account)) throw noSuch(account);
        if (account === null) projects.delete(p.id);
        else projects.set(p.id, account);
        return { ...p, account };
      }),
    setPipeline: (project, pipeline, account) =>
      Promise.resolve().then(() => {
        const p = opts.project(project);
        if (account !== null && !known(account)) throw noSuch(account);
        if (!opts.pipelines(p.id).includes(pipeline)) throw new Refused(404, `There is no pipeline "${pipeline}" in ${p.name}.`);
        if (account === null) pipeOf(p.id).delete(pipeline);
        else pipeOf(p.id).set(pipeline, account);
        return { pipeline, account };
      }),
  };
  return {
    api,
    list: () => structuredClone(accounts),
    known,
    resolve: (project, pipeline) => {
      const saved = pipelineAccount(project, pipeline);
      if (saved !== null) return { id: saved, from: 'pipeline' };
      const own = projects.get(project);
      if (own !== undefined) return { id: own, from: 'project' };
      return { id: DEFAULT_ACCOUNT, from: 'default' };
    },
    projectAccount: (project) => projects.get(project) ?? null,
    pipelineAccount,
    renamed: (project, from, to) => {
      const m = pipeOf(project);
      const id = m.get(from);
      if (id === undefined) return;
      m.delete(from);
      m.set(to, id);
    },
    usage: (id) => (readings.has(id) ? readings.get(id) ?? null : opts.usage(id)),
    setUsage: (id, u) => void readings.set(id, u),
    // api.md §45.6: an account with no entry gets the default setting.
    dailyBudget: (id) => budgets.get(id) ?? { days: ['mon', 'tue', 'wed', 'thu', 'fri'], mode: 'warn' },
    setDailyBudget: (id, b) => void budgets.set(id, b),
  };
}
