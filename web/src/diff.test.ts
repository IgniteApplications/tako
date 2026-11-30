import { describe, expect, it } from 'vitest';
import { diffLines } from './diff';

describe('diffLines', () => {
  it('marks added, removed, hunk and file lines and keeps the signs in the text', () => {
    const text = [
      'diff --git a/x.kt b/x.kt',
      '--- a/x.kt',
      '+++ b/x.kt',
      '@@ -1,3 +1,3 @@',
      ' keep',
      '-old',
      '+new',
      '--- not a header, a removed line starting with --',
      '',
    ].join('\n');
    expect(diffLines(text).map(({ kind, text: t }) => ({ kind, text: t }))).toEqual([
      { kind: 'file', text: 'diff --git a/x.kt b/x.kt' },
      { kind: 'file', text: '--- a/x.kt' },
      { kind: 'file', text: '+++ b/x.kt' },
      { kind: 'hunk', text: '@@ -1,3 +1,3 @@' },
      { kind: 'same', text: ' keep' },
      { kind: 'del', text: '-old' },
      { kind: 'add', text: '+new' },
      { kind: 'del', text: '--- not a header, a removed line starting with --' },
    ]);
  });

  it('numbers each line from its hunk header: old and new side, per hunk and per file', () => {
    const text = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -12,4 +12,4 @@ function f() {',
      ' one',
      '-two',
      '+TWO',
      ' three',
      '@@ -40 +40,2 @@',
      ' forty',
      '+forty-one',
      '\\ No newline at end of file',
      'diff --git a/old.md b/old.md',
      'deleted file mode 100644',
      '--- a/old.md',
      '+++ /dev/null',
      '@@ -1,1 +0,0 @@',
      '-gone',
    ].join('\n');
    const lines = diffLines(text);
    const at = (t: string) => lines.find((l) => l.text === t);
    expect(at(' one')).toMatchObject({ path: 'src/a.ts', oldLine: 12, newLine: 12 });
    expect(at('-two')).toMatchObject({ oldLine: 13, newLine: null });
    expect(at('+TWO')).toMatchObject({ oldLine: null, newLine: 13 });
    expect(at(' three')).toMatchObject({ oldLine: 14, newLine: 14 });
    expect(at(' forty')).toMatchObject({ oldLine: 40, newLine: 40 });
    expect(at('+forty-one')).toMatchObject({ newLine: 41 });
    expect(at('\\ No newline at end of file')).toMatchObject({ oldLine: null, newLine: null });
    // A deleted file keeps its old name; its header lines carry it too.
    expect(at('-gone')).toMatchObject({ path: 'old.md', oldLine: 1, newLine: null });
    expect(at('deleted file mode 100644')).toMatchObject({ kind: 'file', path: 'old.md' });
    expect(at('diff --git a/src/a.ts b/src/a.ts')).toMatchObject({ path: 'src/a.ts' });
  });

  it('a rename with no hunk names the new file, and the next file starts afresh', () => {
    const lines = diffLines(['diff --git a/a.ts b/b.ts', 'rename from a.ts', 'rename to b.ts', 'diff --git a/c.ts b/c.ts', '--- a/c.ts', '+++ b/c.ts', '@@ -1 +1 @@', '-x', '+y'].join('\n'));
    expect(lines[1]).toMatchObject({ kind: 'file', path: 'b.ts' });
    expect(lines.at(-1)).toMatchObject({ path: 'c.ts', newLine: 1 });
  });

  it('CRLF: no \\r in a name or a line; an empty diff has no lines to number', () => {
    const lines = diffLines('diff --git a/w.ts b/w.ts\r\n--- a/w.ts\r\n+++ b/w.ts\r\n@@ -3,2 +3,2 @@\r\n-a\r\n+b\r\n c\r\n');
    expect(lines.at(-1)).toEqual({ kind: 'same', text: ' c', path: 'w.ts', oldLine: 4, newLine: 4 });
    expect(lines.find((l) => l.text === '+b')).toMatchObject({ path: 'w.ts', newLine: 3 });
    expect(diffLines('').every((l) => l.oldLine === null && l.newLine === null)).toBe(true);
  });

  it('a name git quotes (non-ASCII, core.quotePath) reads as the file\'s real name; a binary file has no numbered line', () => {
    const lines = diffLines([
      'diff --git "a/docs/\\303\\234bersicht.md" "b/docs/\\303\\234bersicht.md"',
      '--- "a/docs/\\303\\234bersicht.md"',
      '+++ "b/docs/\\303\\234bersicht.md"',
      '@@ -1 +1 @@',
      '-alt',
      '+neu',
      'diff --git a/logo.png b/logo.png',
      'Binary files a/logo.png and b/logo.png differ',
    ].join('\n'));
    expect(lines.find((l) => l.text === '+neu')).toMatchObject({ path: 'docs/Übersicht.md', newLine: 1 });
    expect(lines.at(-1)).toMatchObject({ kind: 'file', path: 'logo.png', oldLine: null, newLine: null });
  });
});
