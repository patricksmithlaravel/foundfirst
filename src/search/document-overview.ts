/**
 * What the model is shown of a collection of documents before it is asked.
 *
 * A small collection is shown whole, as a cached prompt prefix every question
 * shares. A larger one is searched: the first message holds the passages closest
 * to the question and the lines that match its own words, found on this machine,
 * and the model can search and read further.
 */

import { collectFacts, firstQueryFor, type FirstQuery } from "./collection-facts.js";
import { rankPassages } from "./local-ranking.js";
import { questionTerms } from "./question-terms.js";
import { sectionTracker } from "./section-path.js";
import { normalise, searchText, type SearchableDocument } from "./text-search.js";
import type { FactTable } from "./fact-table.js";

/** One source document. */
export interface SourceDocument {
  file: string;
  text: string;
}

/** Collections up to this size are shown whole. */
const WHOLE_CHARS = 40_000;

/** Documents named with the first message, and how much of each beginning identifies it. */
const CLOSEST_DOCUMENTS = 10;
const LABEL_CHARS = 130;

/** Passages shown with the first message: their size, and their total. */
const PASSAGE_CHARS = 1_000;
const PASSAGES_CHARS = 5_000;
const PASSAGE_MIN_SHARE = 0.3;

/** Room for the documents the model asks to read, and the least each one gets. */
const READING_CHARS = 24_000;
const READING_MIN_CHARS = 4_000;

/**
 * Documents up to this length are not shortened when they are asked for, as
 * long as they fit in this much together: a log with a line left out gives a
 * wrong total, and nothing shows that the line is missing.
 */
const SHORT_DOCUMENT_CHARS = 8_000;
const SHORT_DOCUMENTS_CHARS = 48_000;

/** Room for the search on the question's own words. */
const FIRST_SEARCH_CHARS = 4_000;

/** A term in no more documents than this points at them: their passages come first. */
const POINTING_DOCUMENTS = 3;

/** Characters shown of a document as an example of how they are written. */
const OPENING_CHARS = 900;

/** Lines read for a label. */
const LABEL_LINES = 12;

/** The name of a field such as `Location: Nome`. */
const FIELD = /^([^:]{2,40}): /;

/** A line without list, heading and emphasis marks. */
function plainLine(line: string): string {
  return line.replace(/^\s*(?:#+|[-*+>])\s+/, "").replace(/\*\*/g, "").trim();
}

/** The first lines of a document that have text. */
function firstLines(text: string): string[] {
  return text.slice(0, OPENING_CHARS * 2).split("\n").map(plainLine).filter(Boolean).slice(0, LABEL_LINES);
}

/**
 * A line that tells each document from the others: how it begins, without the
 * lines and field names that most of the collection shares.
 */
function labelsOf(documents: readonly SourceDocument[]): string[] {
  const openings = documents.map(({ text }) => firstLines(text));
  const shared = new Map<string, number>();
  for (const lines of openings) {
    for (const key of new Set(lines.flatMap((line) => [line, FIELD.exec(line)?.[1] ?? line]))) shared.set(key, (shared.get(key) ?? 0) + 1);
  }
  const isShared = (key: string | undefined): boolean => key !== undefined && documents.length > 2 && (shared.get(key) ?? 0) > documents.length / 2;
  return openings.map((lines, index) => {
    const parts = lines.filter((line) => !isShared(line)).map((line) => (isShared(FIELD.exec(line)?.[1]) ? line.replace(FIELD, "") : line));
    return `${documents[index].file} — ${parts.join(" · ").slice(0, LABEL_CHARS)}`;
  });
}

/** Part of a document, small enough to show on its own. */
interface Passage {
  index: number;
  heading: string;
  text: string;
}

/** Cut a document at paragraph ends into passages, each under the heading it belongs to. */
function passagesOf({ text }: SourceDocument, index: number): Passage[] {
  const passages: Passage[] = [];
  let current: Passage = { index, heading: "", text: "" };
  const place = sectionTracker();
  for (const line of text.split("\n")) {
    const { isHeading, section } = place(line);
    if (isHeading || current.text.length + line.length > PASSAGE_CHARS) {
      if (current.text.trim()) passages.push(current);
      current = { index, heading: section, text: "" };
    }
    if (!isHeading) current.text += `${line}\n`;
  }
  if (current.text.trim()) passages.push(current);
  return passages;
}

/** The passages closest to the question that fit, grouped by document in order of the best. */
function closestPassages(question: string, documents: readonly SourceDocument[], labels: string[], pointedAt: ReadonlySet<number>): { shown: Passage[]; order: number[] } {
  const passages = documents.flatMap(passagesOf);
  const all = rankPassages(question, passages.map(({ index, heading, text }) => ({ title: `${labels[index]} ${heading}`, body: text })));
  const isPointedAt = ({ index }: { index: number }): boolean => pointedAt.has(passages[index].index);
  const ranked = [...all.filter(isPointedAt), ...all.filter((passage) => !isPointedAt(passage))];
  const cutoff = (ranked[0]?.score ?? 0) * PASSAGE_MIN_SHARE;
  const shown: Passage[] = [];
  let used = 0;
  for (const { index, score } of ranked) {
    if (shown.length > 0 && (score < cutoff || used + passages[index].text.length > PASSAGES_CHARS)) break;
    shown.push(passages[index]);
    used += passages[index].text.length;
  }
  return { shown, order: [...new Set(ranked.map(({ index }) => passages[index].index))] };
}

/** The documents a term singles out. A term joined with a section only counts when it is a code, since a section name is no subject. */
function documentsPointedAt(terms: string[], texts: string[]): Set<number> {
  const subjects = terms.filter((term) => !term.includes(" + ") || /\p{N}/u.test(term)).map((term) => term.split(" + ")[0]);
  const hits = subjects.map((subject) => texts.flatMap((text, index) => (text.includes(subject) ? [index] : [])));
  return new Set(hits.filter(({ length }) => length <= POINTING_DOCUMENTS).flat());
}

/** Passages under their document's number and label. */
function renderPassages(shown: Passage[], labels: string[]): string {
  const byDocument = new Map<number, Passage[]>();
  for (const passage of shown) byDocument.set(passage.index, [...(byDocument.get(passage.index) ?? []), passage]);
  return [...byDocument]
    .map(([index, passages]) => `--- ${index + 1}. ${labels[index]} ---\n${passages.map(({ heading, text }) => `${heading ? `[${heading}] ` : ""}${text.trim()}`).join("\n[…]\n")}`)
    .join("\n\n");
}

/** One document in full, under its number. */
function renderDocument({ file, text }: SourceDocument, index: number): string {
  return `--- ${index + 1}. ${file} ---\n${text.trim()}`;
}

/** The parts of a long document closest to the question, in the order they are written, in about `maxChars`. */
function renderExcerpts(question: string, document: SourceDocument, index: number, maxChars: number): string {
  const passages = passagesOf(document, index);
  const ranked = rankPassages(question, passages.map(({ heading, text }) => ({ title: heading, body: text })));
  const kept = new Set<number>();
  let used = 0;
  for (const { index: position } of ranked) {
    if (used + passages[position].text.length > maxChars) break;
    kept.add(position);
    used += passages[position].text.length;
  }
  const parts = passages.filter((_, position) => kept.has(position)).map(({ heading, text }) => `${heading ? `[${heading}] ` : ""}${text.trim()}`);
  return `--- ${index + 1}. ${document.file} (only the parts closest to the question, ${Math.round((used / document.text.length) * 100)}% of it: do not count or add up from these; search for anything else in it, or ask for it alone to read more) ---\n${parts.join("\n[…]\n")}`;
}

/** The short ones among `requested` that fit in full together. */
function shortDocuments(documents: readonly SourceDocument[], requested: ReadonlySet<string>): Set<string> {
  let used = 0;
  const short = documents.filter(({ file, text }) => requested.has(file) && text.length <= SHORT_DOCUMENT_CHARS && (used += text.length) <= SHORT_DOCUMENTS_CHARS);
  return new Set(short.map(({ file }) => file));
}

/** Render the requested documents, a long one as the parts closest to the question. */
export function readDocuments(question: string, documents: readonly SourceDocument[], files: readonly string[]): string {
  const requested = new Set(files);
  const inFull = shortDocuments(documents, requested);
  const maxChars = Math.max(READING_MIN_CHARS, Math.floor(READING_CHARS / Math.max(1, requested.size - inFull.size)));
  const rendered = documents.flatMap((document, index) => {
    if (!requested.has(document.file)) return [];
    return [inFull.has(document.file) || document.text.length <= maxChars ? renderDocument(document, index) : renderExcerpts(question, document, index, maxChars)];
  });
  return rendered.join("\n\n") || "[No document matches those numbers.]";
}

/** What is found on this machine before the first call, and the means to look for more. */
export interface CollectionSearch {
  /** How a document about the question begins, so the model can tell what to search for. */
  opening: string;
  /** What a search on the question's own words found; empty when it had none worth searching. */
  first: string;
  /** Search every document for each term. */
  find(terms: string[]): string;
  /** Tables of the facts the documents share, when they are alike enough to have any. */
  facts?: FactTable[];
  /** A query for those tables that the question itself amounts to. */
  firstQuery?: FirstQuery;
}

/** A collection that is searched, as the model first sees it. */
export interface CollectionOverview {
  /** The documents closest to the question, numbered, one per line. */
  listing: string;
  /** The file behind each number: document 1 is `files[0]`. */
  files: string[];
  search: CollectionSearch;
}

/** The overview of a collection, and the passages to show with the first call. */
export interface DocumentOverview {
  /** Every document in full, when the collection is small enough; nothing else is then needed. */
  whole?: string;
  /** Set when the collection is too large to show whole. */
  overview?: CollectionOverview;
  /** The passages closest to the question, rendered. */
  passages: string;
  /** The files those passages are from. */
  files: string[];
}

/** Build the overview of `documents`, which are in a stable order, for `question`. */
export function buildDocumentOverview(question: string, documents: readonly SourceDocument[]): DocumentOverview {
  const allFiles = documents.map(({ file }) => file);
  const whole = documents.map(renderDocument).join("\n\n");
  if (whole.length <= WHOLE_CHARS) return { whole, passages: "", files: allFiles };
  const labels = labelsOf(documents);
  const searchable: SearchableDocument[] = documents.map(({ file, text }, index) => ({ number: index + 1, title: labels[index], text, file }));
  const texts = searchable.map(({ title, text }) => normalise(`${title}\n${text}`));
  const terms = questionTerms(question, texts);
  const facts = collectFacts(searchable, ({ file = "" }) => file);
  const { shown, order } = closestPassages(question, documents, labels, documentsPointedAt(terms, texts));
  return {
    overview: {
      listing: order.slice(0, CLOSEST_DOCUMENTS).map((index) => `${index + 1}. ${labels[index]}`).join("\n"),
      files: allFiles,
      search: {
        opening: documents[order[0]].text.trim().slice(0, OPENING_CHARS),
        first: terms.length > 0 ? searchText(terms, searchable, { maxChars: FIRST_SEARCH_CHARS, withoutOpenings: true }) : "",
        find: (requested) => searchText(requested, searchable),
        facts,
        firstQuery: facts && firstQueryFor(question, facts, texts),
      },
    },
    passages: renderPassages(shown, labels),
    files: [...new Set(shown.map(({ index }) => documents[index].file))],
  };
}
