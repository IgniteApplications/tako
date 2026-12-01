import { describe, expect, it } from 'vitest';
import { addedWords, completedPath, completionQuery, markListed, parentFolder, siblingPrefix, siblingsQuery, startPoints, tabCompletion } from './projectPaths';

describe('the path field (api.md §35.4)', () => {
  it('asks E56 for the folder up to the last / with the rest as prefix; nothing without a /', () => {
    expect(completionQuery('~/dev/sh')).toEqual({ path: '~/dev', prefix: 'sh' });
    expect(completionQuery('~/dev/')).toEqual({ path: '~/dev', prefix: '' });
    expect(completionQuery('~/')).toEqual({ path: '~', prefix: '' });
    expect(completionQuery('/Us')).toEqual({ path: '/', prefix: 'Us' });
    expect(completionQuery('~')).toBeNull();
    expect(completionQuery('')).toBeNull();
  });

  it('completes the last part with a name', () => {
    expect(completedPath('~/dev/sh', 'shop-web')).toBe('~/dev/shop-web');
    expect(completedPath('/', 'Users')).toBe('/Users');
  });

  it('starts at ~ and the parent folders of listed projects, once each', () => {
    expect(startPoints([{ path: '/Users/you/dev/shop' }, { path: '/Users/you/dev/shop-web' }, { path: '/srv/repo' }, { path: '/top' }]))
      .toEqual(['~/', '/', '/Users/you/dev/', '/srv/']);
    expect(startPoints([])).toEqual(['~/']);
  });
});

describe('siblings (api.md §35.4 #2)', () => {
  it('the prefix is the name up to and including its first -, _ or .', () => {
    expect(siblingPrefix('shop-web')).toBe('shop-');
    expect(siblingPrefix('shop_api-x')).toBe('shop_');
    expect(siblingPrefix('shop.docs')).toBe('shop.');
    expect(siblingPrefix('shop')).toBeNull();
    expect(siblingPrefix('-x')).toBeNull();
  });

  it('asks the parent for git repos, by the prefix unless every repo is wanted', () => {
    const p = { name: 'shop-web', path: '/Users/you/dev/shop-web' };
    expect(siblingsQuery(p, false)).toEqual({ path: '/Users/you/dev', prefix: 'shop-', repos: true });
    expect(siblingsQuery(p, true)).toEqual({ path: '/Users/you/dev', repos: true });
    expect(siblingsQuery({ name: 'shop', path: '/Users/you/dev/shop' }, false)).toEqual({ path: '/Users/you/dev', repos: true });
    expect(parentFolder('/top')).toBe('/');
  });

  it('names what was added', () => {
    expect(addedWords(['shop-billing', 'shop-search'])).toBe('Added shop-billing, shop-search');
  });
});

describe('Tab and E14\'s answer (review 2026-12-01)', () => {
  const f = (name: string, git = true) => ({ name, git });
  it('Tab adds the part all matches share, case-blind; one folder whole with its /; nothing to add: null', () => {
    expect(tabCompletion('~/dev/sh', [f('shop'), f('shop-api'), f('Shop-web')])).toBe('~/dev/shop');
    expect(tabCompletion('~/dev/shop', [f('shop'), f('shop-api')])).toBeNull();
    expect(tabCompletion('~/d', [f('dev', false)])).toBe('~/dev/');
    expect(tabCompletion('~/dev/shop-b', [f('shop-billing')])).toBe('~/dev/shop-billing');
    expect(tabCompletion('~/x', [])).toBeNull();
    // Only appended: what was typed keeps its letters.
    expect(tabCompletion('~/de', [f('Dev', false)])).toBe('~/dev/');
    expect(tabCompletion('~/de', [f('Desktop', false), f('dev', false)])).toBeNull();
  });

  it('marks the folders E14 added as listed', () => {
    const rows = [{ path: '/d/a', listed: null }, { path: '/d/b', listed: null }];
    expect(markListed(rows, [{ id: 'id-b', path: '/d/b' }])).toEqual([{ path: '/d/a', listed: null }, { path: '/d/b', listed: 'id-b' }]);
  });
});
