import { describe, expect, it } from 'vitest';
import { lineDiff } from './lineDiff';

describe('lineDiff: the typed lines that differ from the disk', () => {
  it('nothing when equal', () => expect(lineDiff('a\nb\n', 'a\nb\n')).toEqual({ lines: [], count: 0 }));
  it('an edited line is one line', () => expect(lineDiff('a\nB\nc', 'a\nb\nc')).toEqual({ lines: [2], count: 1 }));
  it('a line typed in is marked', () => expect(lineDiff('# mine\na\nb', 'a\nb')).toEqual({ lines: [1], count: 1 }));
  it('a line only on disk marks where it is missing', () => expect(lineDiff('a\nc', 'a\nb\nc')).toEqual({ lines: [2], count: 1 }));
  it('two runs', () => expect(lineDiff('x\na\nb\ny', 'a\nb\n# by hand')).toEqual({ lines: [1, 4], count: 2 }));
});
