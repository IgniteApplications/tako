// E56 and E14's path checks as the server makes them (api.md §35.2, §35.3), over fixtures/folders.json. Pure.
import type { FolderQuery, Folders } from './contract';
import { Refused } from './data';
import { ParseError } from './parse';

/** fixtures/folders.json: per folder's real path, its subfolders and whether each has a `.git` folder. */
export type FolderTree = Record<string, { name: string; git: boolean }[]>;

/** fixtures/folders.json read at the edge. */
export function parseFolderTree(v: unknown): FolderTree {
  const bad = () => new ParseError('folders.json: expected {"<folder>": [{"name": "…", "git": true}, …]}');
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw bad();
  return Object.fromEntries(Object.entries(v).map(([dir, entries]: [string, unknown]) => {
    if (!Array.isArray(entries)) throw bad();
    return [dir, entries.map((e: unknown) => {
      if (typeof e !== 'object' || e === null || !('name' in e) || !('git' in e) || typeof e.name !== 'string' || typeof e.git !== 'boolean') throw bad();
      return { name: e.name, git: e.git };
    })];
  }));
}

export const FIXTURE_HOME = '/Users/you';
const CAP = 200;

/** `~`, `~/…` or absolute, as its real path without a trailing `/`; null for anything else. */
export function realPath(path: string, home = FIXTURE_HOME): string | null {
  const full = path === '~' ? home : path.startsWith('~/') ? `${home}/${path.slice(2)}` : path.startsWith('/') ? path : null;
  if (full === null) return null;
  const trimmed = full.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

const join = (dir: string, name: string) => (dir === '/' ? `/${name}` : `${dir}/${name}`);

/** E56: the folder's subfolders by name, dot names only for a dot prefix, `listed` by `listedAt`. Refused, the server's words. */
export function listFolders(tree: FolderTree, q: FolderQuery, listedAt: (path: string) => string | null): Folders {
  const real = realPath(q.path);
  if (real === null) throw new Refused(400, `path must be absolute or start with ~/: ${q.path}`);
  const entries = tree[real];
  if (!entries) throw new Refused(400, `No folder ${real}.`);
  const prefix = (q.prefix ?? '').toLowerCase();
  const all = entries
    .filter((e) => e.name.toLowerCase().startsWith(prefix) && (!e.name.startsWith('.') || prefix.startsWith('.')) && (!q.repos || e.git))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return {
    path: real,
    more: all.length > CAP,
    folders: all.slice(0, CAP).map((e) => {
      const path = join(real, e.name);
      return { name: e.name, path, git: e.git, listed: listedAt(path) };
    }),
  };
}

/** E14's check of one path (api.md §9.1): null when it is a git repository, else the server's words. */
export function pathRefusal(tree: FolderTree, path: string): string | null {
  const real = realPath(path);
  if (real === null) return `path must be absolute or start with ~/: ${path}`;
  const cut = real.lastIndexOf('/');
  const entry = tree[cut === 0 ? '/' : real.slice(0, cut)]?.find((e) => e.name === real.slice(cut + 1));
  return entry?.git ? null : `${real} is not a git repository (it has no .git folder).`;
}

/** E13's `id` (api.md §9.1): the real path with every non-alphanumeric character as `-`. */
export const projectId = (real: string) => real.replace(/[^A-Za-z0-9]/g, '-');
