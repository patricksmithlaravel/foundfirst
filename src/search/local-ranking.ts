/**
 * Rank passages for a question on this machine, with no model call.
 *
 * Passages are ordered by weighted keyword overlap (BM25). This only has to find
 * a good first set: the model can search and read further, so a miss here costs
 * a second call, not a wrong answer.
 */

/** The parts of a passage that ranking reads. */
export interface Rankable {
  title: string;
  body: string;
}

/** How often a word counts per place it appears: a title says more about a passage than its body. */
const TITLE_WEIGHT = 4;

/** BM25 saturation and length normalisation. */
const K1 = 1.2;
const B = 0.75;

/** Passages whose titles lend their words to the second pass, and how much those words count. */
const EXPANSION_PASSAGES = 3;
const EXPANSION_WEIGHT = 0.35;

/** English words that say nothing about a topic but can be rare in a collection, and so would score highly. */
export const STOP_WORDS = new Set(
  ("a an and any are as at be been because by can did do does for from had has have how in into is it its many me much must my of on or our " +
    "should tell that the their there these they this to was we were what when where which while who whom why will with would you").split(" "),
);

/** Scripts written without spaces, where a run of characters is not one word. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

/** Drop a plural "s" so "sensors" finds "sensor". */
function singular(word: string): string {
  return word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

/** One word, or its overlapping character pairs in a script without spaces. */
function termsOf(word: string): string[] {
  if (!UNSPACED.test(word)) return STOP_WORDS.has(word) ? [] : [singular(word)];
  const characters = [...word];
  return characters.length < 3 ? [word] : characters.slice(1).map((character, index) => characters[index] + character);
}

/** Split text into searchable terms. A code such as `RHP-4` counts whole and in parts. */
function terms(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+(?:-[\p{L}\p{M}\p{N}]+)*/gu) ?? [];
  return words.flatMap((word) => (word.includes("-") ? [word, ...word.split("-").flatMap(termsOf)] : termsOf(word)));
}

/** Weighted term counts of one passage. */
function countTerms(passage: Rankable): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (text: string, weight: number): void => {
    for (const term of terms(text)) counts.set(term, (counts.get(term) ?? 0) + weight);
  };
  add(passage.title, TITLE_WEIGHT);
  add(passage.body, 1);
  return counts;
}

/** A passage's position in the input and how well it matched. */
export interface Ranked {
  index: number;
  score: number;
}

/** Order positions by score, keeping input order between equal scores. */
function byScore(scores: number[]): Ranked[] {
  return scores.map((score, index) => ({ index, score })).sort((a, b) => b.score - a.score || a.index - b.index);
}

/**
 * Order `passages` by how well they match `question`, best first.
 *
 * A second pass adds the title words of the best matches at a lower weight.
 * That connects names: a question about the "Pellin box" finds the passage titled
 * "Bow Thruster Control Unit (BTC-9)", whose words then find "BTC-9 service interval".
 *
 * @returns Every passage, with a score of 0 where nothing matched.
 */
export function rankPassages(question: string, passages: readonly Rankable[]): Ranked[] {
  const documents = passages.map(countTerms);
  const lengths = documents.map((counts) => [...counts.values()].reduce((sum, count) => sum + count, 0));
  const averageLength = lengths.reduce((sum, length) => sum + length, 0) / (lengths.length || 1) || 1;
  const frequency = new Map<string, number>();
  for (const counts of documents) for (const term of counts.keys()) frequency.set(term, (frequency.get(term) ?? 0) + 1);

  const score = (query: Map<string, number>): number[] =>
    documents.map((counts, index) => {
      let total = 0;
      for (const [term, weight] of query) {
        const count = counts.get(term);
        if (count === undefined) continue;
        const containing = frequency.get(term) ?? 0;
        const rarity = Math.log(1 + (documents.length - containing + 0.5) / (containing + 0.5));
        total += (weight * rarity * count * (K1 + 1)) / (count + K1 * (1 - B + (B * lengths[index]) / averageLength));
      }
      return total;
    });

  const query = new Map(terms(question).map((term) => [term, 1]));
  const first = byScore(score(query));
  const best = first[0]?.score ?? 0;
  if (best === 0) return first;
  for (const { index, score: matched } of first.slice(0, EXPANSION_PASSAGES)) {
    const weight = (EXPANSION_WEIGHT * matched) / best;
    for (const term of terms(passages[index].title)) query.set(term, Math.max(query.get(term) ?? 0, weight));
  }
  return byScore(score(query));
}
