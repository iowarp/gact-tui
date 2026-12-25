export interface Term {
  term: string;
  sounds: readonly string[];
  mine: boolean;
}

const ONES =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');

const digits = (word: string) =>
  ONES.includes(word)
    ? String(ONES.indexOf(word))
    : TENS.includes(word)
      ? String((TENS.indexOf(word) + 2) * 10)
      : word === 'hundred'
        ? '00'
        : word === 'thousand'
          ? '000'
          : word;

/** "HDF five" and "HDF5" give the same key, and so do "x compact three D" and "XCompact3D". */
export const termKey = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(digits)
    .join('');

/** A name CLIO found by itself replaces words only when its spelling cannot be ordinary prose. */
const distinctive = (term: string) =>
  /\p{Ll}\p{Lu}|\p{Lu}{2}\p{Ll}/u.test(term) || (/\p{Lu}{2}/u.test(term) && /\d/.test(term));

const LONGEST = 6; // words in one spoken term

export function fixTerms(text: string, terms: readonly Term[]): string {
  const byKey = new Map<string, string>();
  for (const { term, sounds, mine } of [...terms].sort((a, b) => Number(a.mine) - Number(b.mine))) {
    if (mine || distinctive(term)) {
      for (const key of [term, ...sounds].map(termKey)) {
        if (key) byKey.set(key, term);
      }
    }
  }
  const words = [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu)];
  let out = '';
  let from = 0;
  for (let i = 0; i < words.length; ) {
    let taken = 0;
    for (let n = Math.min(LONGEST, words.length - i); n > 0 && !taken; n -= 1) {
      const last = words[i + n - 1]!;
      const start = words[i]!.index;
      const end = last.index + last[0].length;
      const span = text.slice(start, end);
      const term = /[.,;:?!]\s/.test(span) ? undefined : byKey.get(termKey(span));
      if (term === undefined) continue;
      out += text.slice(from, start) + term;
      from = end;
      taken = n;
    }
    i += taken || 1;
  }
  return out + text.slice(from);
}
