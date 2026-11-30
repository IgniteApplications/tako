// A unified diff (git diff) -> lines with a kind, for plain monospace display. Pure; no diff library.

export type DiffKind = 'add' | 'del' | 'hunk' | 'file' | 'same';
/** `path`: the file the line belongs to (its new name; the old one for a deleted file), null before the first file.
 *  `oldLine`, `newLine`: the line's number before and after, from the hunk header; null where the side has no line. */
export interface DiffLine { kind: DiffKind; text: string; path: string | null; oldLine: number | null; newLine: number | null }

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** A path git wrote in C quotes (a non-ASCII or odd name, `core.quotePath`): `"b/\303\274.md"` -> `b/ü.md`. */
function unquote(p: string): string {
  if (!(p.length > 1 && p.startsWith('"') && p.endsWith('"'))) return p;
  const esc: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };
  const bytes: number[] = [];
  const body = p.slice(1, -1);
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch !== '\\') bytes.push(...new TextEncoder().encode(ch));
    else if (/^[0-7]{3}$/.test(body.slice(i + 1, i + 4))) {
      bytes.push(parseInt(body.slice(i + 1, i + 4), 8));
      i += 3;
    } else bytes.push(esc[body[++i]] ?? 92);
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** `a/x` or `b/x` from a `---` / `+++` line; null for /dev/null. */
function headerPath(t: string): string | null {
  const p = unquote(t.slice(4).replace(/\t.*$/, ''));
  if (p === '/dev/null') return null;
  return p.startsWith('a/') || p.startsWith('b/') ? p.slice(2) : p;
}

/** The `b/` name of `diff --git a/x b/y`; null if it can't be told. */
function gitPath(t: string): string | null {
  const at = t.lastIndexOf(' b/');
  return at === -1 ? null : t.slice(at + 3);
}

export function diffLines(text: string): DiffLine[] {
  // CRLF (a diff saved on Windows, or a file with CRLF lines): the \r is not part of a name or of the code.
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/);
  const out: DiffLine[] = [];
  let inHunk = false;
  let path: string | null = null;
  let oldPath: string | null = null;
  /** The header lines of the file being read: they get its path once the header ends. */
  let header: DiffLine[] = [];
  let oldNo = 0;
  let newNo = 0;
  const endHeader = () => {
    for (const h of header) h.path = path;
    header = [];
  };
  for (const t of lines) {
    if (t.startsWith('diff ')) {
      endHeader(); // a file with no hunk (a rename, a binary file) ends here
      inHunk = false;
      path = gitPath(t);
      oldPath = null;
    }
    const hunk = HUNK.exec(t);
    if (t.startsWith('@@')) {
      inHunk = true;
      endHeader();
      oldNo = hunk ? Number(hunk[1]) : 0;
      newNo = hunk ? Number(hunk[2]) : 0;
      out.push({ kind: 'hunk', text: t, path, oldLine: null, newLine: null });
      continue;
    }
    // Before the first @@ of a file, "--- a/x" and "+++ b/x" name files; inside a hunk they are lines.
    if (!inHunk) {
      if (t.startsWith('--- ')) oldPath = headerPath(t);
      if (t.startsWith('+++ ')) path = headerPath(t) ?? oldPath ?? path;
      const line: DiffLine = { kind: 'file', text: t, path, oldLine: null, newLine: null };
      header.push(line);
      out.push(line);
      continue;
    }
    if (t.startsWith('+')) out.push({ kind: 'add', text: t, path, oldLine: null, newLine: newNo++ });
    else if (t.startsWith('-')) out.push({ kind: 'del', text: t, path, oldLine: oldNo++, newLine: null });
    // "\ No newline at end of file" is a note about the line above, not a line.
    else if (t.startsWith('\\')) out.push({ kind: 'same', text: t, path, oldLine: null, newLine: null });
    else out.push({ kind: 'same', text: t, path, oldLine: oldNo++, newLine: newNo++ });
  }
  endHeader();
  return out;
}
