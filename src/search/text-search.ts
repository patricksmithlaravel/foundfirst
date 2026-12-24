/**
 * Exact text search over the documents, for answers that depend
 * on a detail the model has not been shown.
 *
 * A term matches wherever its characters occur, ignoring case. Every matching
 * document is always named: when there are too many to quote, the quotes get
 * shorter and then disappear, so a count or list built on the result stays
 * complete. A term with wildcards lists each different text it matched instead,
 * which shows, for example, which serial numbers occur more than once.
 */

import { closeSpellings } from "./close-spelling.js";
import { sectionTracker, unwrapLines } from "./section-path.js";

/** A document as the search sees it. */
export interface SearchableDocument {
  /** The number a result names this document by. */
  number: number;
  title: string;
  /** Everything the document says. */
  text: string;
  /** The source file this document is. */
  file?: string;
}

/** One line, both as it is matched and as it is quoted, with the section it is in. */
interface DocumentLine {
  heading: string;
  line: string;
  /** In the document's own letter case, which matters for names and codes. */
  written: string;
  isHeading: boolean;
}

/** A document with its text ready for matching. */
interface PreparedDocument extends Pick<SearchableDocument, "number" | "title" | "file"> {
  lines: DocumentLine[];
  /** Title and lines together, for matching the whole document, and the same as written. */
  text: string;
  written: string;
}

/** A term split at its `+` signs; a document must match every part. */
interface ParsedTerm {
  term: string;
  parts: RegExp[];
  /** A single part with wildcards, answered with its different matches. */
  isPattern: boolean;
}

/** What one search has shown so far, so that nothing is quoted twice. */
interface SeenQuotes {
  quotes: Set<string>;
  withoutOpenings: boolean;
}

/** How much of each matching document to show. */
interface DetailLevel {
  quotes: number;
  chars: number;
  /** Characters of the document's beginning, which usually says what it is about. */
  opening: number;
  /** Use this level only for results up to this size. */
  within: number;
}

/** Largest result returned for one search, in characters, shared by its terms. */
const RESULT_CHARS = 16_000;

/** A document gets its quotes once more for each stretch of this length. */
const LONG_DOCUMENT_CHARS = 20_000;

/** Characters of a title shown in a result. */
const TITLE_CHARS = 110;

/** From most to least detail. The first is for a few documents, to save asking for them in full. */
const DETAIL_LEVELS: DetailLevel[] = [
  { quotes: 6, chars: 500, opening: 600, within: 7_000 },
  { quotes: 3, chars: 240, opening: 0, within: RESULT_CHARS },
  { quotes: 1, chars: 200, opening: 0, within: RESULT_CHARS },
  { quotes: 1, chars: 100, opening: 0, within: RESULT_CHARS },
  { quotes: 0, chars: 0, opening: 0, within: RESULT_CHARS },
];

/** A pattern's match on more documents than this lists their numbers without titles. */
const TITLED_MATCHES = 20;

/** Bounds on `*`, so that no pattern can take long to match: how many count as wildcards, and how much each covers. */
const MAX_STARS = 3;
const STAR_CHARS = 40;

/** Follows a list of numbers, where the matching lines did not fit. */
const TOO_MANY = "Too many to quote. To see the lines that matter, join the term with the section or a word they are in, such as fuel + probable cause.";

/** Ends a result in which no term matched, so that a badly chosen term is not taken as proof that something never happened. */
const NOTHING_FOUND = "No document matched any term. Search again with shorter terms or other wordings and formats before you conclude that there is nothing.";

/** Marks a pattern: `#` is one digit, `*` the rest of a word. */
const WILDCARD = /[#*]/;

/** Text with typographic quotes, dashes and spacing made uniform. */
function uniform(text: string): string {
  return text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[‐-―]/g, "-").replace(/[^\S\n]+/g, " ");
}

/** The same in lower case, for matching. */
export function normalise(text: string): string {
  return uniform(text).toLowerCase();
}

/** Normalise a document once, noting the section each line is in. */
function prepare({ text, ...document }: SearchableDocument): PreparedDocument {
  const place = sectionTracker();
  const lines: PreparedDocument["lines"] = [];
  for (const raw of unwrapLines(uniform(text))) {
    const written = raw.trim();
    const { isHeading, section } = place(written);
    const line = written.toLowerCase();
    // In a few alphabets lower case has another length, and positions would not carry over.
    if (line) lines.push({ heading: section, line, written: written.length === line.length ? written : line, isHeading });
  }
  const matched = [normalise(document.title), ...lines.map(({ line }) => line)].join("\n");
  const written = [uniform(document.title), ...lines.map((line) => line.written)].join("\n");
  return { ...document, lines, text: matched, written: written.length === matched.length ? written : matched };
}

/** A `#` with no digit or other `#` beside it, as in `2024-05-#`: any number, since the writer may not know its length. */
const LONE_DIGIT = /(?<![#\d])#(?![#\d])/g;

/**
 * The expression for one part of a term. A plain part matches with a space or a
 * hyphen between its words, and with or without an apostrophe before a final s,
 * since writers differ. The hyphens of an option such as `--force` must be there. A part with wildcards matches
 * whole words only.
 */
export function termExpression(part: string): RegExp {
  const source = part.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  if (!WILDCARD.test(part)) return new RegExp(source.replace(/(?<=\p{L})'?s(?![\p{L}\p{N}])/gu, "'?s").replace(/ |(?<=[\p{L}\p{N}])-(?=[\p{L}\p{N}])/gu, (joint) => (joint === " " ? "[ -]" : "[ -]?")), "gu");
  let stars = 0;
  const pattern = source.replace(LONE_DIGIT, "\\d+").replaceAll("#", "\\d").replace(/\*+/g, () => (++stars <= MAX_STARS ? `[\\p{L}\\p{N}\\-]{0,${STAR_CHARS}}` : "\\*"));
  return new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "gu");
}

/** Read one search term. */
function parseTerm(term: string): ParsedTerm {
  const parts = normalise(term).split("+").map((part) => part.trim()).filter((part) => /[\p{L}\p{N}#]/u.test(part));
  return { term, parts: parts.map(termExpression), isPattern: parts.length === 1 && WILDCARD.test(parts[0]) };
}

/** The part of `line` around position `at`, at most `chars` long. */
export function excerpt(line: string, at: number, chars: number): string {
  if (line.length <= chars) return line;
  const start = Math.max(0, Math.min(at - Math.floor(chars / 3), line.length - chars));
  return `${start > 0 ? "…" : ""}${line.slice(start, start + chars)}${start + chars < line.length ? "…" : ""}`;
}

/** `12. Title`, as every result names a document. */
function nameOf({ number, title }: PreparedDocument): string {
  return `${number}. ${excerpt(title, 0, TITLE_CHARS)}`;
}

/** The parts of `line` around several matches, at most about `chars` long together. */
function excerptAll(line: string, positions: number[], chars: number): string {
  const first = Math.min(...positions);
  if (line.length <= chars || Math.max(...positions) - first < chars / 2) return excerpt(line, first, chars);
  return positions.sort((a, b) => a - b).map((at) => excerpt(line, at, Math.floor(chars / positions.length))).join(" ");
}

/** How many lines to quote: a long document gets more, since its matches can be about many things. */
function quotesFor({ text }: PreparedDocument, quotes: number): number {
  return quotes * (1 + Math.floor(text.length / LONG_DOCUMENT_CHARS));
}

/**
 * The lines of a document that match any part, quoted with their section; those
 * that match the most parts first. Says how many equally good ones are left out.
 */
function quoteLines(document: PreparedDocument, parts: RegExp[], { quotes, chars }: DetailLevel): string[] {
  if (quotes === 0) return [];
  const matching = document.lines
    .map((line) => ({ ...line, positions: parts.map((part) => line.line.search(part)).filter((at) => at >= 0) }))
    .filter(({ positions }) => positions.length > 0)
    .sort((a, b) => b.positions.length - a.positions.length || Number(a.isHeading) - Number(b.isHeading));
  const limit = quotesFor(document, quotes);
  const missing = matching.slice(limit).filter(({ positions, isHeading }) => !isHeading && positions.length === matching[0].positions.length).length;
  return [
    ...matching.slice(0, limit).map(({ heading, written, positions, isHeading }) => `   ${heading && !isHeading ? `[${heading}] ` : ""}${excerptAll(written, positions, chars)}`),
    ...(missing > 0 ? [`   (${missing} more matching lines in this document)`] : []),
  ];
}

/** The beginning of a document on one line. */
function openingOf({ lines }: PreparedDocument, chars: number): string[] {
  if (chars === 0) return [];
  return [`   begins: ${excerpt(lines.map(({ written }) => written).join(" / "), 0, chars)}`];
}

/** A pattern's matches: each different text once, with the documents it is in. */
function renderPattern({ term, parts: [part] }: ParsedTerm, documents: PreparedDocument[], maxChars: number): string {
  // Matches that differ only in letter case count as one, shown as first written.
  const found = new Map<string, { written: string; hits: Set<PreparedDocument> }>();
  for (const document of documents) {
    for (const { 0: match, index } of document.text.matchAll(part)) {
      const entry = found.get(match) ?? { written: document.written.slice(index, index + match.length), hits: new Set() };
      found.set(match, { ...entry, hits: entry.hits.add(document) });
    }
  }
  const matches = [...found.values()].map(({ written, hits }): [string, PreparedDocument[]] => [written, [...hits]]).sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }));
  const heading = `"${term}": ${found.size} different matches, each with the documents it is in`;
  const numbers = (hits: PreparedDocument[]): string => hits.map(({ number }) => number).join(", ");
  const titled = [heading, ...matches.map(([match, hits]) => `${match}: ${hits.length > TITLED_MATCHES ? numbers(hits) : hits.map(nameOf).join("; ")}`)].join("\n");
  if (titled.length <= maxChars) return titled;
  return [heading, ...keepBothEnds(matches.map(([match, hits]) => `${match}: ${numbers(hits)}`), maxChars)].join("\n");
}

/** As many lines as fit, half from each end: in a sorted list the lowest and highest matter most. */
function keepBothEnds(lines: string[], maxChars: number): string[] {
  let used = 0;
  let count = 0;
  while (count < lines.length) {
    // Taken in turn from the start and the end.
    const next = count % 2 === 0 ? lines[count / 2] : lines[lines.length - (count + 1) / 2];
    used += next.length + 1;
    if (used > maxChars) break;
    count++;
  }
  if (count === lines.length) return lines;
  const fromStart = Math.ceil(count / 2);
  const fromEnd = lines.length - Math.floor(count / 2);
  return [...lines.slice(0, fromStart), `[${lines.length - count} more in between did not fit; use a narrower pattern.]`, ...lines.slice(fromEnd)];
}

/** The documents that match every part of a term. */
function matchingDocuments({ parts }: ParsedTerm, documents: PreparedDocument[]): PreparedDocument[] {
  return parts.length === 0 ? [] : documents.filter(({ text }) => parts.every((part) => text.search(part) >= 0));
}

/** Render a term's documents at one level of detail, leaving out quotes in `seen`. Returns the new quotes too. */
function renderAt(level: DetailLevel, { parts }: ParsedTerm, hits: PreparedDocument[], seen: SeenQuotes): { text: string; quoted: string[] } {
  const entries: string[] = [];
  const quoted: string[] = [];
  const repeated: number[] = [];
  for (const hit of hits) {
    const key = (quote: string): string => `${hit.number}${quote}`;
    const fresh = [...(seen.withoutOpenings ? [] : openingOf(hit, level.opening)), ...quoteLines(hit, parts, level)].filter((quote) => !seen.quotes.has(key(quote)));
    if (fresh.length === 0 && seen.quotes.has(key(""))) repeated.push(hit.number);
    else entries.push([nameOf(hit), ...fresh].join("\n"));
    quoted.push(key(""), ...fresh.map(key));
  }
  if (repeated.length > 0) entries.push(`Also, as quoted above: ${repeated.join(", ")}`);
  return { text: entries.join("\n"), quoted };
}

/** Render documents under a heading in about `maxChars`, adding what is quoted to `seen`. */
function renderGroup(heading: string, parsed: ParsedTerm, hits: PreparedDocument[], maxChars: number, seen: SeenQuotes): string {
  for (const level of DETAIL_LEVELS) {
    const { text, quoted } = renderAt(level, parsed, hits, seen);
    if (text.length > Math.min(maxChars, level.within)) continue;
    for (const quote of quoted) seen.quotes.add(quote);
    return `${heading}\n${text}`;
  }
  return `${heading}\nNumbers: ${hits.map(({ number }) => number).join(", ")}\n${TOO_MANY}`;
}

/** Whether one passage, together with the name of its section, holds every part of a term. */
function hasPassageWithAll({ lines }: PreparedDocument, parts: RegExp[]): boolean {
  return lines.some(({ heading, line, isHeading }) => !isHeading && parts.every((part) => `${heading.toLowerCase()}\n${line}`.search(part) >= 0));
}

/** Render a term's documents. For a joined term, those with all its parts in one passage come first. */
function renderDocuments(parsed: ParsedTerm, hits: PreparedDocument[], total: number, maxChars: number, seen: SeenQuotes): string {
  const heading = `"${parsed.term}": ${hits.length} of ${total} documents`;
  const together = parsed.parts.length > 1 ? hits.filter((hit) => hasPassageWithAll(hit, parsed.parts)) : [];
  if (together.length === 0 || together.length === hits.length) return renderGroup(heading, parsed, hits, maxChars, seen);
  const first = renderGroup(`${heading}\nAll in one passage or section, ${together.length}:`, parsed, together, maxChars, seen);
  const apart = hits.filter((hit) => !together.includes(hit));
  return `${first}\n${renderGroup(`In separate passages, ${apart.length}:`, parsed, apart, maxChars - first.length, seen)}`;
}

/** How a search is limited. */
interface SearchLimits {
  maxChars?: number;
  /** Leave out how each document begins, when the title already tells. */
  withoutOpenings?: boolean;
}

/** Search `documents` for each term. A term's parts, joined by `+`, must all be in the document. */
export function searchText(terms: string[], documents: readonly SearchableDocument[], { maxChars = RESULT_CHARS, withoutOpenings = false }: SearchLimits = {}): string {
  const prepared = documents.map(prepare);
  const parsed = [...terms, ...closeSpellings(terms.map(normalise), prepared.map(({ text }) => text))].map(parseTerm);
  // The rarest terms first: they need the least room and leave the rest to the others.
  const plain = parsed.filter(({ isPattern }) => !isPattern)
    .map((term) => ({ term, hits: matchingDocuments(term, prepared) }))
    .sort((a, b) => a.hits.length - b.hits.length);
  const patterns = parsed.filter(({ isPattern }) => isPattern)
    .map((term) => ({ term, hits: matchingDocuments(term, prepared) }))
    .sort((a, b) => a.hits.length - b.hits.length);
  const foundNothing = [...plain, ...patterns].every(({ hits }) => hits.length === 0);
  const seen: SeenQuotes = { quotes: new Set(), withoutOpenings };
  const renderers = [
    ...plain.map(({ term, hits }) => (maxChars: number) => renderDocuments(term, hits, documents.length, maxChars, seen)),
    ...patterns.map(({ term }) => (maxChars: number) => renderPattern(term, prepared, maxChars)),
  ];
  const results: string[] = [];
  let room = maxChars;
  renderers.forEach((render, index) => {
    const text = render(room / (renderers.length - index));
    room = Math.max(0, room - text.length);
    results.push(text);
  });
  if (foundNothing) results.push(NOTHING_FOUND);
  return results.join("\n\n");
}
