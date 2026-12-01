import { describe, expect, it } from 'vitest';
import { listFolders, parseFolderTree, pathRefusal, realPath, type FolderTree } from './fixtureFolders';
import { fixtureServer } from './fixtureSource';
import { liveServer } from './data';
import { ParseError } from './parse';

const TREE: FolderTree = {
  '/Users/you': [{ name: 'dev', git: false }, { name: '.config', git: false }],
  '/Users/you/dev': [
    { name: 'shop-web', git: true }, { name: 'Shop-API', git: true }, { name: 'shop-docs', git: false }, { name: 'blog', git: true },
  ],
};
const none = () => null;

describe('E56 on the recorded server (api.md §35.2)', () => {
  it('lists one folder by name, the prefix case-blind, repos only on asking, dot names only for a dot prefix', () => {
    expect(listFolders(TREE, { path: '~/dev', prefix: 'shop' }, none).folders.map((f) => f.name)).toEqual(['Shop-API', 'shop-docs', 'shop-web']);
    expect(listFolders(TREE, { path: '/Users/you/dev/', repos: true }, none).folders.map((f) => f.name)).toEqual(['Shop-API', 'blog', 'shop-web']);
    expect(listFolders(TREE, { path: '~' }, none).folders.map((f) => f.name)).toEqual(['dev']);
    expect(listFolders(TREE, { path: '~', prefix: '.' }, none).folders.map((f) => f.name)).toEqual(['.config']);
  });

  it('marks git and listed, gives the real path, and refuses in the server\'s words', () => {
    const answer = listFolders(TREE, { path: '~/dev', prefix: 'shop-w' }, (p) => (p === '/Users/you/dev/shop-web' ? 'id-web' : null));
    expect(answer).toEqual({ path: '/Users/you/dev', more: false, folders: [{ name: 'shop-web', path: '/Users/you/dev/shop-web', git: true, listed: 'id-web' }] });
    expect(() => listFolders(TREE, { path: '~/dev/shpo' }, none)).toThrow('No folder /Users/you/dev/shpo.');
    expect(() => listFolders(TREE, { path: 'dev' }, none)).toThrow('path must be absolute or start with ~/: dev');
  });

  it('cuts at 200 with `more`', () => {
    const many: FolderTree = { '/x': Array.from({ length: 201 }, (_, i) => ({ name: `r${String(i).padStart(3, '0')}`, git: true })) };
    const answer = listFolders(many, { path: '/x' }, none);
    expect(answer.folders).toHaveLength(200);
    expect(answer.more).toBe(true);
  });

  it('E14\'s check: a git repository, else the server\'s words', () => {
    expect(pathRefusal(TREE, '~/dev/blog')).toBeNull();
    expect(pathRefusal(TREE, '~/dev/shop-docs')).toBe('/Users/you/dev/shop-docs is not a git repository (it has no .git folder).');
    expect(pathRefusal(TREE, '~/nope')).toBe('/Users/you/nope is not a git repository (it has no .git folder).');
    expect(realPath('/')).toBe('/');
  });

  it('reads folders.json at the edge', () => {
    expect(() => parseFolderTree({ '/x': [{ name: 'a' }] })).toThrow(ParseError);
    expect(parseFolderTree({ '/x': [{ name: 'a', git: true }] })).toEqual({ '/x': [{ name: 'a', git: true }] });
  });
});

describe('E14 `paths` on the recorded server (api.md §35.3)', () => {
  it('adds all or nothing, naming every refusal; added, E13 and E56 list them', async () => {
    const s = fixtureServer();
    await expect(s.addProjects(['~/dev/shop-billing', '~/dev/shop-docs', '~/nope'])).rejects.toMatchObject({
      status: 400,
      message: '/Users/you/dev/shop-docs is not a git repository (it has no .git folder). /Users/you/nope is not a git repository (it has no .git folder).',
    });
    expect((await s.listProjects()).map((p) => p.name)).not.toContain('shop-billing');

    const added = await s.addProjects(['~/dev/shop-billing', '/Users/you/dev/shop-search', '~/dev/shop-web']);
    expect(added.map((p) => [p.id, p.handle, p.source])).toEqual([
      ['-Users-you-dev-shop-billing', 'shop-billing', 'added'],
      ['-Users-you-dev-shop-search', 'shop-search', 'added'],
      ['-Users-you-dev-shop-web', 'shop-web', 'added'],
    ]);
    expect((await s.listProjects()).map((p) => p.name)).toEqual(['Tako', 'shop', 'shop-web', 'notes', 'blog', 'shop-billing', 'shop-search']);
    const siblings = await s.folders({ path: '/Users/you/dev', prefix: 'shop-', repos: true });
    expect(siblings.folders.map((f) => [f.name, f.listed])).toEqual([
      ['shop-api', null],
      ['shop-billing', '-Users-you-dev-shop-billing'],
      ['shop-search', '-Users-you-dev-shop-search'],
      ['shop-web', '-Users-you-dev-shop-web'],
    ]);
    // A new project is a project for the other endpoints.
    expect((await s.templates('-Users-you-dev-shop-billing')).templates.length).toBeGreaterThan(0);
  });
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('E56 and E14 `paths` on the live API', () => {
  it('asks E56 with path, prefix and repos=1, and E14 with `paths`; a refusal throws the server\'s words', async () => {
    const asked: [string, string | undefined][] = [];
    const s = liveServer((url, init) => {
      asked.push([url, typeof init?.body === 'string' ? init.body : undefined]);
      if (url.startsWith('/api/folders')) return Promise.resolve(json({ path: '/Users/you/dev', more: false, folders: [{ name: 'shop-api', path: '/Users/you/dev/shop-api', git: true, listed: null }] }));
      return Promise.resolve(json({ error: '/Users/you/dev/shop-docs is not a git repository (it has no .git folder).' }, 400));
    });
    expect((await s.folders({ path: '~/dev', prefix: 'shop-', repos: true })).folders[0].name).toBe('shop-api');
    await s.folders({ path: '/' });
    await expect(s.addProjects(['/Users/you/dev/shop-docs'])).rejects.toThrow('/Users/you/dev/shop-docs is not a git repository (it has no .git folder).');
    expect(asked).toEqual([
      ['/api/folders?path=%7E%2Fdev&prefix=shop-&repos=1', undefined],
      ['/api/folders?path=%2F', undefined],
      ['/api/projects', '{"paths":["/Users/you/dev/shop-docs"]}'],
    ]);
  });
});
