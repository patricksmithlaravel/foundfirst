/**
 * Choose what to search for from the question alone, so that the first model
 * call already holds the matching lines and often needs no search of its own.
 *
 * Only terms that single out some documents are worth the room: a name, a code,
 * a rare word, a month. Words most documents contain are left to the model,
 * which can join them with something narrower.
 */

import { STOP_WORDS } from "./local-ranking.js";

/** A term in more than this share of the documents singles out nothing, unless it is in very few of them. */
const COMMON_SHARE = 0.25;
const FEW_DOCUMENTS = 5;

/** Longest run of words tried as one phrase, and the most terms returned. */
const MAX_PHRASE_WORDS = 6;
const MAX_TERMS = 8;

/** Shorter words are not searched for. One that occurs nowhere is shortened to find its other forms, but not below the other bounds. */
const MIN_WORD_CHARS = 3;
const MIN_STEM_CHARS = 4;
const MIN_STEM_SHARE = 0.65;

/** Words that ask for an answer rather than say what it is about. */
const ASKING_WORDS = new Set("across all any both contain containing contains did each ever every form forms full give happen happened include includes including involve involved involving it list long mention mentioned mentions more most name names number one phrase place report reported reports say show such than them total two use uses went word words".split(" "));

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** A month, with its year when given: `July 2024`. "May" alone is usually the verb. */
const MONTH_REFERENCE = new RegExp(`\\b(${MONTHS.join("|")})\\b(?:\\s+(\\d{4}))?`, "g");

/** A name, code or number, by how the question writes it. */
const NAME = /[\p{Lu}\p{N}]/u;

/** Words as the question writes them, keeping codes such as `AB-12` and names such as `Rust's` whole. */
const WORD = /[\p{L}\p{M}\p{N}]+(?:[-'./][\p{L}\p{M}\p{N}]+)*/gu;

/** The months a question names, as patterns for dates written `2024-07-31`. */
function datePatterns(question: string): string[] {
  return [...question.matchAll(MONTH_REFERENCE)]
    .filter(([, month, year]) => month !== "may" || year !== undefined)
    .map(([, month, year]) => `${year ?? "####"}-${String(MONTHS.indexOf(month) + 1).padStart(2, "0")}-##`);
}

/** The word itself, or its longest beginning that occurs; undefined when none does. */
function occurringForm(word: string, count: (term: string) => number): string | undefined {
  const singular = word.replace(/(?:'s|s)$/, "");
  if (singular.length >= MIN_STEM_CHARS && count(singular) > 0) return singular;
  if (count(word) > 0) return word;
  if (/\p{N}/u.test(word)) return undefined;
  const shortest = Math.max(MIN_STEM_CHARS, Math.ceil(word.length * MIN_STEM_SHARE));
  for (let length = word.length - 1; length >= shortest; length--) {
    if (count(word.slice(0, length)) > 0) return word.slice(0, length);
  }
  return undefined;
}

/** Two words written as one in the question, as with `windshear`, when the documents separate them. */
function splitForm(word: string, count: (term: string) => number): string | undefined {
  for (let at = MIN_STEM_CHARS; at <= word.length - MIN_STEM_CHARS; at++) {
    const split = `${word.slice(0, at)} ${word.slice(at)}`;
    if (count(split) > 0) return split;
  }
  return undefined;
}

/** A phrase without the ordinary words around the name in it: `near Nome` is about Nome. */
function nameIn(written: string[]): string[] {
  const isName = written.map((word) => NAME.test(word));
  return written.slice(isName.indexOf(true), isName.lastIndexOf(true) + 1);
}

/** The longest phrase of two or more words that starts at `start` and occurs in a document. */
function phraseAt(words: string[], start: number, count: (term: string) => number): string[] {
  for (let length = Math.min(MAX_PHRASE_WORDS, words.length - start); length > 1; length--) {
    const phrase = words.slice(start, start + length);
    if (phrase.some((word, index) => (index === 0 || index === length - 1) && (STOP_WORDS.has(word) || ASKING_WORDS.has(word)))) continue;
    if (count(phrase.join(" ")) > 0) return phrase;
  }
  return [];
}

/** A term found in the documents, and whether it names something rather than describes it. */
interface FoundTerm {
  term: string;
  isName: boolean;
}

/** The terms a single word gives: the form of it that occurs, and the same written as two words. */
function wordTerms(word: string, count: (term: string) => number): string[] {
  if (word.length < MIN_WORD_CHARS || STOP_WORDS.has(word) || ASKING_WORDS.has(word)) return [];
  return [occurringForm(word, count), splitForm(word, count)].filter((term) => term !== undefined);
}

/** Split the question into the phrases and words that occur in the documents. */
function occurringTerms(written: string[], count: (term: string) => number): FoundTerm[] {
  const words = written.map((word) => word.toLowerCase());
  const found: FoundTerm[] = [];
  for (let at = 0; at < words.length; at++) {
    const phrase = phraseAt(words, at, count);
    const asWritten = written.slice(at, at + Math.max(1, phrase.length));
    // The first word of a question has a capital whatever it is.
    const isName = asWritten.some((word, index) => at + index > 0 && NAME.test(word));
    const terms = phrase.length > 0 ? [(isName ? nameIn(asWritten) : phrase).join(" ").toLowerCase()] : wordTerms(words[at], count);
    found.push(...terms.map((term) => ({ term, isName })));
    at += asWritten.length - 1;
  }
  return found;
}

/**
 * Search terms for `question`, the rarest first. When the question names
 * something the documents contain, its ordinary words add little and are left out.
 *
 * @param texts - The documents to be searched, in lower case with uniform quotes and spacing.
 */
export function questionTerms(question: string, texts: readonly string[]): string[] {
  const text = question.replace(/[‘’]/g, "'");
  const counts = new Map<string, number>();
  const count = (term: string): number => {
    const start = new RegExp(`(?<![\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\/-]/g, (character) => (character === "-" || character === "/" ? character : `\\${character}`))}`, "u");
    const known = counts.get(term) ?? texts.filter((document) => start.test(document)).length;
    counts.set(term, known);
    return known;
  };
  const limit = Math.max(FEW_DOCUMENTS, texts.length * COMMON_SHARE);
  const found = occurringTerms(text.match(WORD) ?? [], count);
  const dates = datePatterns(text.toLowerCase());
  // A year says little beside the month it belongs to.
  const rare = found.filter(({ term }) => count(term) <= limit && !(dates.length > 0 && /^\d{4}$/.test(term)));
  const names = rare.filter(({ isName }) => isName);
  const chosen = [...new Set((names.length > 0 ? names : rare).map(({ term }) => term))].sort((a, b) => count(a) - count(b));
  // A phrase that names a section narrows the terms to what that section says.
  const sections = found.map(({ term }) => term).filter((term) => term.includes(" ") && count(term) > limit);
  const terms = sections.length > 0 ? chosen.flatMap((term) => sections.map((section) => `${term} + ${section}`)) : chosen;
  return [...new Set([...terms, ...dates])].slice(0, MAX_TERMS);
}
