/**
 * Find misspelt occurrences of a search term, so that a typing error in one
 * document does not hide it from a count or list.
 */

/** Shorter words have too many real neighbours one letter away. */
const MIN_WORD_CHARS = 6;

/** Most misspelt forms added to one search. */
const MAX_SPELLINGS = 6;

const WORD = /[\p{L}\p{N}]+/gu;

/** How many characters `a` and `b` share from the start. */
function sharedStart(a: string, b: string): number {
  let length = 0;
  while (length < a.length && a[length] === b[length]) length++;
  return length;
}

/** Whether two different words are one typing error apart: a letter changed, added, dropped or swapped with the next. */
function isOneSlipApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  const at = sharedStart(a, b);
  const [restA, restB] = [a.slice(at), b.slice(at)];
  const isSwap = restA.length > 1 && restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2);
  return isSwap || restA.slice(1) === restB.slice(1) || restA.slice(1) === restB || restA === restB.slice(1);
}

/** Whether the words differ only in an ending or a digit, which makes them different words rather than a slip. */
function isOtherWord(word: string, other: string): boolean {
  return word.startsWith(other) || other.startsWith(word) || /\p{N}/u.test(word + other);
}

/**
 * Misspelt forms of phrases of two or more words that occur in `texts`.
 * A single word is left alone: one letter often makes a different real word.
 *
 * @param terms - Search terms, in the same letter case as `texts`.
 */
export function closeSpellings(terms: string[], texts: string[]): string[] {
  const phrases = terms.map((term) => term.trim()).filter((term) => /^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)+$/u.test(term));
  if (phrases.length === 0) return [];
  const vocabulary = [...new Set(texts.flatMap((text) => text.match(WORD) ?? []))];
  const spellings = new Set<string>();
  for (const phrase of phrases) {
    const words = phrase.split(" ");
    words.forEach((word, index) => {
      if (word.length < MIN_WORD_CHARS) return;
      for (const other of vocabulary) {
        if (isOtherWord(word, other) || !isOneSlipApart(word, other)) continue;
        const spelling = words.map((own, at) => (at === index ? other : own)).join(" ");
        if (texts.some((text) => text.includes(spelling))) spellings.add(spelling);
      }
    });
  }
  return [...spellings].filter((spelling) => !terms.includes(spelling)).slice(0, MAX_SPELLINGS);
}
