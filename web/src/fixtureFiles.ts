// E90 to E94 (api.md §49) as recorded in web/fixtures/files/ (§49.9), so the Files tab behaves on a fixture as on a
// live server. Never reads a disk.
import type { FileChanges, FileContent, FileEntry, FileFolder, TakoEvent } from './contract';
import { isConducted } from './conduct';
import { movesRun } from './fold';
import { foldWorktree } from './worktree';
import { FilesGoneError, Refused, type FilesApi, type FilesRoot } from './data';
import { parseErrorBody, parseFileChanges, parseFileContent, parseFileFolder, parseFileSearch, parseFilesGone } from './parse';

/** Which recording a tree answers from: §49.9's `worktree-run/` (with its working and after variants), `conducted-run/`,
 *  `main-chat/`, a merged run (`gone-merged.json`), or a run that has no files yet. A pipeline's tab is always the
 *  project's main folder (`project.tree.root.json`). */
export type FilesFixture = 'worktree' | 'working' | 'after' | 'conducted' | 'main' | 'merged' | 'none';

export interface FilesRecording {
  /** A recorded answer by its §49.9 name (`worktree-run/tree.src.json`, `file.text.json`); undefined when none. */
  json(name: string): unknown;
  /** The image a recorded E92 sends for `path`; undefined when none. */
  image(path: string): string | undefined;
}

const recordedFiles = import.meta.glob('../fixtures/files/**/*.json', { query: '?raw', import: 'default', eager: true });
const recordedImages = import.meta.glob('../fixtures/files/**/*.{png,jpg,gif,webp}', { query: '?url', import: 'default', eager: true });

/** web/fixtures/files/, as recorded. */
export const filesRecording: FilesRecording = {
  json(name) {
    const raw = recordedFiles[`../fixtures/files/${name}`];
    return typeof raw === 'string' ? JSON.parse(raw) : undefined;
  },
  image(path) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const hit = Object.entries(recordedImages).find(([k]) => k.endsWith(`/${name}`));
    return typeof hit?.[1] === 'string' ? hit[1] : undefined;
  },
};

/** Every recorded E91 answer (`file.*.json`). */
const fileAnswers = (rec: FilesRecording): FileContent[] =>
  Object.keys(recordedFiles)
    .map((k) => k.replace('../fixtures/files/', ''))
    .filter((n) => /^file\.[^/]+\.json$/.test(n))
    .map((n) => parseFileContent(rec.json(n), n));

/** A folder with no recorded E90 (`vendor`, `fixtures`): the recorded E91 answers in it, as its entries. */
function entriesFrom(answers: readonly FileContent[], dir: string): FileEntry[] {
  return answers
    .filter((f) => f.path.slice(0, Math.max(f.path.lastIndexOf('/'), 0)) === dir)
    .map((f): FileEntry => {
      const name = f.path.slice(f.path.lastIndexOf('/') + 1);
      return f.kind === 'link'
        ? { kind: 'link', name, target: f.target ?? '' }
        : { kind: 'file', name, size: f.size, mtime: f.mtime, change: f.change, ignored: false };
    });
}

const prefix = (which: FilesFixture, root: FilesRoot): string =>
  root.run === null ? 'project.' : which === 'main' ? 'main-chat/' : 'worktree-run/';

export function fixtureFiles(rec: FilesRecording, which: (root: FilesRoot) => Promise<FilesFixture>): FilesApi {
  /** A run with no tree answers 409 with `gone` (api.md §49.1). */
  const tree = async (root: FilesRoot): Promise<FilesFixture> => {
    const w = root.run === null ? 'main' : await which(root);
    if (w === 'merged') {
      const body = rec.json('gone-merged.json');
      throw new FilesGoneError(parseErrorBody(body) ?? 'gone', parseFilesGone(body) ?? 'merged');
    }
    if (w === 'none') throw new FilesGoneError('This run has no files yet.', 'none');
    return w;
  };
  return {
    async list(root, dir) {
      const w = await tree(root);
      const at = prefix(w, root);
      const name = root.run === null && dir === '' ? 'project.tree.root.json' : `${at}tree.${dir === '' ? 'root' : dir.replaceAll('/', '__')}.json`;
      const body = rec.json(name);
      if (body !== undefined) return parseFileFolder(body, name);
      // A folder not recorded: the recorded files in it, under the top's root.
      const top: FileFolder = parseFileFolder(rec.json(root.run === null ? 'project.tree.root.json' : `${at}tree.root.json`));
      return { ...top, dir, entries: entriesFrom(fileAnswers(rec), dir) };
    },
    async file(root, path): Promise<FileContent> {
      await tree(root);
      const hit = fileAnswers(rec).find((f) => f.path === path);
      if (hit) return hit;
      // A link out of the tree is 403 (outside.json, recorded for src/shared); anything else not listed is 404
      // (not-listed.json, recorded for src/nope.ts, its path put in).
      const outside = parseErrorBody(rec.json('outside.json'));
      if (outside?.startsWith(`${path} `)) throw new Refused(403, outside);
      const notListed = parseErrorBody(rec.json('not-listed.json')) ?? 'There is no file src/nope.ts here, or git ignores it.';
      throw new Refused(404, notListed.replace('src/nope.ts', path));
    },
    imageUrl: (_root, path) => rec.image(path) ?? '',
    async search(root, q, caseSensitive) {
      await tree(root);
      if (q.length < 1 || q.length > 200 || /[\r\n]/.test(q)) throw new Refused(400, 'Search for 1 to 200 characters on one line.');
      const limit = parseFileSearch(rec.json('search.limit.json'));
      if (limit.q === q) return limit;
      const all = parseFileSearch(rec.json('search.json'));
      const has = (t: string) => (caseSensitive ? t.includes(q) : t.toLowerCase().includes(q.toLowerCase()));
      const matches = all.matches.filter((m) => has(m.text));
      return { q, caseSensitive, matches, files: new Set(matches.map((m) => m.path)).size, truncated: null };
    },
    async changes(root): Promise<FileChanges> {
      if (root.run === null) throw new Refused(404, 'A pipeline has no "changed by".');
      const w = await which(root);
      const name = w === 'main' ? 'main-chat/changes.json' : w === 'conducted' ? 'conducted-run/changes.json'
        : w === 'working' ? 'worktree-run/changes.working.json' : w === 'after' ? 'worktree-run/changes.after.json' : 'worktree-run/changes.json';
      const answer = parseFileChanges(rec.json(name), name);
      return w === 'merged' ? { ...answer, gone: 'merged' } : w === 'none' ? { ...answer, gone: 'none', files: [] } : answer;
    },
  };
}

/** Which recording a run's tree answers from, by its own events: merged or discarded is gone; a worktree is the
 *  worktree run (conducted, ADR-033, its own); none is the main folder; nothing started yet has no files. */
export function filesFixtureOf(events: readonly TakoEvent[]): FilesFixture {
  if (!events.some(movesRun)) return 'none';
  const w = foldWorktree(events);
  if (w === null) return 'main';
  if (w.state === 'merged' || w.state === 'discarded' || w.removed) return 'merged';
  return isConducted(events) ? 'conducted' : 'worktree';
}
