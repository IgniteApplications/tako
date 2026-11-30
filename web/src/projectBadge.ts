// A project's two-letter badge and its colour (docs/design/style.md "Project badge"). Pure; same name, same badge.

/** The name's words: split at every character that is not a letter or digit, and where a lower-case letter is followed
 *  by an upper-case one. */
function words(name: string): string[] {
  return name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter((w) => w !== '');
}

/** Two or more words: the first letter of each of the first two. One word: its first two characters. Upper-cased.
 *  Nothing left: `?`. `Tako` -> TA, `api-gateway` -> AG, `webShop` -> WS. */
export function badgeLetters(name: string): string {
  const w = words(name);
  if (w.length === 0) return '?';
  const letters = w.length >= 2 ? [...w[0]][0] + [...w[1]][0] : [...w[0]].slice(0, 2).join('');
  return letters.toUpperCase();
}

/** Which of `--badge-1` … `--badge-6`: FNV-1a (32-bit) over the name's UTF-8 bytes, modulo 6, plus 1. */
export function badgeColour(name: string): number {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(name)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h % 6) + 1;
}
