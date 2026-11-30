// Which lines of what was typed differ from the file on disk (api.md §16.4, the 409 prompt). A plain longest-common-
// subsequence over lines: templates are short, so O(n·m) is fine, and no diff library is needed.

/** `lines`: the typed text's lines (from 1) to mark; `count`: how many lines differ, an edited line counted once. */
export interface LineDiff { lines: number[]; count: number }

export function lineDiff(typed: string, disk: string): LineDiff {
  const a = typed.split('\n');
  const b = disk.split('\n');
  // common[i][j]: the longest common run of a[i..] and b[j..].
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const lines = new Set<number>();
  let count = 0;
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    // One run of differences: typed lines only here, disk lines only there; an edited line is one of each.
    let typedOnly = 0;
    let diskOnly = 0;
    const at = i;
    while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && a[i] === b[j])) {
      if (j >= b.length || (i < a.length && common[i + 1][j] >= common[i][j + 1])) {
        lines.add(++i);
        typedOnly++;
      } else {
        j++;
        diskOnly++;
      }
    }
    // Lines only on disk are marked where they are missing: the typed line at that place.
    if (typedOnly === 0) lines.add(Math.min(at + 1, a.length));
    count += Math.max(typedOnly, diskOnly);
  }
  return { lines: [...lines].sort((x, y) => x - y), count };
}
