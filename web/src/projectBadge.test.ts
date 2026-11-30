import { describe, expect, it } from 'vitest';
import { badgeColour, badgeLetters } from './projectBadge';

describe('project badge (style.md "Project badge")', () => {
  it('two letters from the name: the first two words, else the first two characters, upper-cased', () => {
    expect(badgeLetters('Tako')).toBe('TA');
    expect(badgeLetters('blog')).toBe('BL');
    expect(badgeLetters('api-gateway')).toBe('AG');
    expect(badgeLetters('webShop')).toBe('WS');
    expect(badgeLetters('my_big.app')).toBe('MB');
    expect(badgeLetters('x')).toBe('X');
    expect(badgeLetters('--')).toBe('?');
    expect(badgeLetters('')).toBe('?');
  });

  it('the colour is FNV-1a over the name, modulo 6: the same in every browser', () => {
    expect(badgeColour('Tako')).toBe(1);
    expect(badgeColour('api-gateway')).toBe(3);
    expect(badgeColour('blog')).toBe(4);
    expect(badgeColour('shop')).toBe(6);
    for (const n of ['notes', 'Ünïcode', '']) expect(badgeColour(n)).toBeGreaterThanOrEqual(1);
  });
});
