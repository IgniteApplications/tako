// E46 to E53 (api.md §29) as recorded in web/fixtures/git/: a small in-memory repository per project that the writes
// change as git would, so the panel behaves on a fixture as on a live server. Never runs git.
import type { GitCommit, GitDraft, GitFile, GitStatus } from './contract';
import { GitRefused, localIsoTime, type GitApi } from './data';
import { parseGitRefusal } from './parse';

export interface GitRecording {
  /** Where each project starts: status.json or status-turn.json. */
  start(project: string): GitStatus;
  /** diff/<path with / as __>[.staged].diff; undefined when not recorded. */
  diff(name: string): string | undefined;
  /** draft.json. */
  draft: GitDraft;
  /** push-refused.json: E52 answers it as its 409. Null: push succeeds. */
  pushRefused: unknown;
}

const refused = (status: number, error: string, body: object = {}, run: string | null = null, runProject: string | null = null) =>
  new GitRefused(status, error, parseGitRefusal(body), run, runProject);

/** The recorded diff file's name for a path: `src/app.ts` -> `src__app.ts.staged.diff`. */
export const diffName = (path: string, staged: boolean) => `${path.replaceAll('/', '__')}${staged ? '.staged' : ''}.diff`;

let commits = 0;

export function fixtureGit(rec: GitRecording): GitApi {
  const repos = new Map<string, GitStatus>();
  const repo = (project: string): GitStatus => {
    let r = repos.get(project);
    if (!r) repos.set(project, (r = rec.start(project)));
    return r;
  };
  const answer = (project: string, next: GitStatus): GitStatus => {
    repos.set(project, next);
    return structuredClone(next);
  };
  const listed = (r: GitStatus, path: string): GitFile => {
    const f = r.files.find((x) => x.path === path);
    if (!f) throw refused(400, `${path} is not among the changed files. Refresh the list.`);
    return f;
  };
  const later = <T>(f: () => T): Promise<T> => Promise.resolve().then(f);

  return {
    status: (project) => later(() => structuredClone(repo(project))),
    diff: (project, path, staged) => later(() => {
      listed(repo(project), path);
      return rec.diff(diffName(path, staged)) ?? '';
    }),
    stage: (project, paths, staged) => later(() => {
      const r = repo(project);
      const files = paths.map((p) => listed(r, p));
      const changing = files.filter((f) => f.changing).map((f) => f.path);
      if (staged && changing.length > 0) {
        throw refused(409, `Claude is changing ${changing.join(', ')}. Tick it when its turn ends.`, { changing }, r.run, r.runProject);
      }
      const moved = (f: GitFile): GitFile => {
        if (!paths.includes(f.path)) return f;
        if (staged) {
          if (f.tree === null) return f;
          const index = f.tree === 'untracked' ? 'added' : f.index === 'added' || f.index === 'renamed' ? f.index : f.tree;
          return { ...f, index, tree: null };
        }
        if (f.index === null) return f;
        const tree = f.index === 'added' || f.index === 'renamed' ? 'untracked' : f.tree ?? f.index;
        return { ...f, index: null, tree, from: null };
      };
      return answer(project, { ...r, files: r.files.map(moved) });
    }),
    commit: (project, message) => later(() => {
      const r = repo(project);
      if (message.trim() === '') throw refused(400, 'Write a commit message first.');
      if (!r.files.some((f) => f.index !== null)) throw refused(409, 'Nothing is staged. Tick the files to commit.');
      const hex = (++commits).toString(16).padStart(7, '0');
      const made: GitCommit = {
        commit: `${hex}${'0'.repeat(33)}`, short: hex, subject: message.trim().split('\n')[0], author: 'You', time: localIsoTime(new Date()),
        pushed: r.upstream === null ? null : false,
      };
      const files = r.files.flatMap((f) => (f.index === null ? [f] : f.tree === null ? [] : [{ ...f, index: null }]));
      return answer(project, { ...r, files, head: hex, unborn: false, ahead: r.upstream === null ? null : (r.ahead ?? 0) + 1, log: [made, ...r.log].slice(0, 10) });
    }),
    fetch: (project) => later(() => answer(project, { ...repo(project), fetchedAt: localIsoTime(new Date()) })),
    pull: (project) => later(() => {
      const r = repo(project);
      if (r.run !== null) {
        throw refused(409, `Claude is working in this project's main tree (${r.run}). Wait for its turn to end, or press Stop.`, {}, r.run, r.runProject);
      }
      if (r.upstream === null) throw refused(409, `${r.branch ?? 'HEAD'} has no upstream. Push it once first.`);
      const ahead = r.ahead ?? 0;
      const behind = r.behind ?? 0;
      if (ahead > 0 && behind > 0) {
        throw refused(409, `Your branch and ${r.upstream} have both moved (${ahead} ahead, ${behind} behind). Tako pulls only fast-forward. Ask Claude to rebase or merge it.`, { diverged: true });
      }
      return answer(project, { ...r, behind: 0, fetchedAt: localIsoTime(new Date()) });
    }),
    push: (project) => later(() => {
      const r = repo(project);
      if (rec.pushRefused !== null) {
        const body = typeof rec.pushRefused === 'object' && rec.pushRefused !== null ? rec.pushRefused : {};
        const error = 'error' in body && typeof body.error === 'string' ? body.error : 'Push refused.';
        throw refused(409, error, body);
      }
      if ((r.ahead ?? 0) === 0 && r.upstream !== null) throw refused(409, 'Nothing to push.');
      return answer(project, {
        ...r, upstream: r.upstream ?? `origin/${r.branch ?? 'main'}`, ahead: 0, behind: r.behind ?? 0, log: r.log.map((c) => ({ ...c, pushed: true })),
      });
    }),
    draft: (project) => later(() => {
      if (!repo(project).files.some((f) => f.index !== null)) throw refused(409, 'Nothing is staged. Tick the files first.');
      return { ...rec.draft };
    }),
  };
}
