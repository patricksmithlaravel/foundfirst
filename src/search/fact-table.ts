/**
 * A table of the facts a collection of similar documents shares, read from
 * their own layout without a model.
 *
 * Reports, records and forms repeat the same labelled lines (`Location: Nome`)
 * and the same sections. Each document becomes a row, each label and section a
 * column, so that code can filter, count, sort and list what a model would
 * otherwise have to read and copy out. A collection without such a shared layout
 * has no table.
 */

import { leadingNumber, sortableDate, unitOf } from "./fact-values.js";
import { sectionTracker, unwrapLines } from "./section-path.js";
import type { SearchableDocument } from "./text-search.js";

/** Fewer documents than this are quicker to read. */
const MIN_DOCUMENTS = 10;

/** A collection has a table when this many labels are each in this share of its documents. */
const MIN_SHARED_LABELS = 4;
const SHARED_SHARE = 0.2;

/** A label is a column when at least this many documents, and this share of them, have it. */
const MIN_COLUMN_DOCUMENTS = 3;
const COLUMN_SHARE = 0.05;

/** Columns offered at most, the most common first. */
const MAX_LABELS = 40;
const MAX_SECTIONS = 12;

/** A column with no more different values than this is described by all of them. */
const LISTED_VALUES = 8;
const LISTED_VALUE_CHARS = 40;

/** The same for the lines of tables, where names such as those of goods are written in more than one way. */
const LISTED_RECORD_VALUES = 80;
const LISTED_RECORD_CHARS = 2_000;

/** The columns added to every line of a table: the document it is from, and that document's date. */
export const DOCUMENT_COLUMN = "Document";
export const DOCUMENT_DATE_COLUMN = "Document date";

/** Kinds of document name shown at most, and what tells the names of one kind apart. */
const LISTED_NAMES = 12;
const NAME_VARIATION = /\d+|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi;

/** A label has at most this many words; a longer one is a sentence. */
const LABEL_WORDS = 5;

/** A document with less than this share of the labels that most have is of another kind. They are named when there are only a few. */
const COMMON_SHARE = 0.5;
const OTHER_KIND_SHARE = 1 / 3;
const MAX_OTHERS = 15;
const OTHER_TITLE_CHARS = 120;

/** Values named that a column cannot compare. */
const LISTED_ODDITIES = 5;

/** Share of a column's values that must be numbers, or dates, for it to be one. */
const TYPED_SHARE = 0.9;

/** A labelled line, with or without a list mark and emphasis. */
const LABELLED_LINE = /^\s*(?:[-*+] +)?(?:\*\*)?(\p{Lu}[^:\n|*[\]`]{1,40}?)(?:\*\*)?:(?:\*\*)?\s+(\S.*)$/u;

/** Where a second label follows on the same line, as in `Place: Nome   Owner: Acme`. */
const NEXT_LABEL = /\s{2,}(?=(?:\*\*)?\p{Lu}[^:\n|*[\]`]{1,40}?(?:\*\*)?:(?:\*\*)?\s+\S)/u;

/** A value made of counts, such as `2 fatal, 0 serious`: every count becomes a column too. */
const COUNTS = /^\d+ \p{L}+(?:, \d+ \p{L}+)+$/u;

/** Share of a section's documents that must begin it alike for that beginning to be left out. */
const BOILERPLATE_SHARE = 0.8;

/** What the values of a column are. */
export type ColumnKind = "number" | "date" | "short text" | "passage";

/** One column: what it is called, and what its values are. */
export interface FactColumn {
  name: string;
  kind: ColumnKind;
  /** How many rows have a value. */
  filled: number;
  /** Other headings the same thing stands under. */
  aliases?: string[];
}

/** One row: a document, or a line of a table in one. Its facts are by column name in lower case. */
export interface FactRow {
  number: number;
  /** What to cite the document as. */
  name: string;
  values: Map<string, string>;
}

/** The facts of a collection, one row per document, or one per line of the tables its documents hold. */
export interface FactTable {
  /** Set when a row is a line of a table in a document. */
  isOfRecords?: boolean;
  columns: FactColumn[];
  rows: FactRow[];
  /** Documents of another kind among the rest, such as a notice that corrects one of them. */
  others: string[];
  /** Pairs of documents whose rows are mostly the same. */
  versions?: string[];
}

/** Facts by name as first written. */
interface DocumentFacts {
  labels: Map<string, string>;
  /** Everything each section says. */
  sections: Map<string, string>;
  /** The sections that hold more than labelled lines. */
  prose: Map<string, string>;
}

/** Add a value under `name`; a repeated label keeps every different value. */
function addValue(values: Map<string, string>, name: string, value: string): void {
  const before = values.get(name);
  if (before === undefined) values.set(name, value);
  else if (!valueParts(before).includes(value)) values.set(name, `${before}; ${value}`);
}

/** The values of a label that a document gives more than one of. */
export function valueParts(value: string): string[] {
  return value.split("; ");
}

/** How most of `texts` begin, up to the end of a word: a set phrase that says nothing about any of them. */
function sharedBeginning(texts: string[]): string {
  const sorted = [...texts].sort();
  let beginning = sorted[Math.floor(sorted.length / 2)] ?? "";
  while (beginning !== "" && texts.filter((text) => text.startsWith(beginning)).length < texts.length * BOILERPLATE_SHARE) {
    beginning = beginning.slice(0, Math.max(0, beginning.trimEnd().lastIndexOf(" ") + 1));
  }
  return beginning;
}

/** The label and value of a labelled line. */
function labelledLine(line: string): RegExpExecArray | null {
  const match = LABELLED_LINE.exec(line);
  return match && match[1].trim().split(/\s+/).length <= LABEL_WORDS ? match : null;
}

/** Add a labelled line's value, and each count in it under a name of its own. */
function addLabel(labels: Map<string, string>, label: string, value: string): void {
  addValue(labels, label, value);
  if (!COUNTS.test(value)) return;
  for (const [, count, what] of value.matchAll(/(\d+) (\p{L}+)/gu)) labels.set(`${label} ${what}`, count);
}

/** Add every label of a labelled line, which can hold several. */
function addLabels(labels: Map<string, string>, line: string): void {
  for (const part of line.split(NEXT_LABEL)) {
    const [, label, value] = labelledLine(part) ?? [];
    if (label && value) addLabel(labels, label.trim(), value.trim());
  }
}

/** Read the labelled lines of one document, and its text by section. */
function readFacts(text: string): DocumentFacts {
  const facts: DocumentFacts = { labels: new Map(), sections: new Map(), prose: new Map() };
  const place = sectionTracker();
  for (const line of unwrapLines(text)) {
    const { isHeading, section } = place(line);
    if (isHeading || line.trim() === "") continue;
    const name = section.split(" > ")[0];
    const isLabelled = labelledLine(line) !== null;
    if (isLabelled) addLabels(facts.labels, line);
    if (name === "") continue;
    facts.sections.set(name, `${facts.sections.get(name) ?? ""} ${line.trim()}`.trimStart());
    if (!isLabelled) facts.prose.set(name, name);
  }
  return facts;
}

/** The names that enough documents have, most common first. */
function sharedNames(facts: Map<string, string>[], minimum: number, limit: number): string[] {
  const counts = new Map<string, number>();
  for (const values of facts) for (const name of values.keys()) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].filter(([, count]) => count >= minimum).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([name]) => name);
}

/** What the values of a labelled column are. */
export function kindOf(values: string[]): ColumnKind {
  if (values.length === 0) return "short text";
  const share = (test: (value: string) => boolean): number => values.filter(test).length / values.length;
  if (share((value) => sortableDate(value) !== undefined) >= TYPED_SHARE) return "date";
  return share((value) => leadingNumber(value) !== undefined && !COUNTS.test(value)) >= TYPED_SHARE ? "number" : "short text";
}

/** Leave out how nearly every document begins the section `name`. */
function dropSharedBeginning(name: string, facts: readonly DocumentFacts[]): void {
  const beginning = sharedBeginning(facts.flatMap(({ sections }) => sections.get(name) ?? []));
  for (const { sections } of facts) {
    const text = sections.get(name);
    if (text?.startsWith(beginning) && text !== beginning) sections.set(name, text.slice(beginning.length));
  }
}

/**
 * Build the table of `documents`, or nothing when they share no layout.
 *
 * @param nameOf - What to cite a document as.
 */
export function buildFactTable(documents: readonly SearchableDocument[], nameOf: (document: SearchableDocument) => string): FactTable | undefined {
  const hasOwnNumbers = new Set(documents.map(({ number }) => number)).size === documents.length;
  if (documents.length < MIN_DOCUMENTS || !hasOwnNumbers) return undefined;
  const facts = documents.map(({ text }) => readFacts(text));
  const labelled = facts.map(({ labels }) => labels);
  const shared = Math.max(MIN_COLUMN_DOCUMENTS, documents.length * SHARED_SHARE);
  if (sharedNames(labelled, shared, MIN_SHARED_LABELS).length < MIN_SHARED_LABELS) return undefined;

  const labels = sharedNames(labelled, Math.max(MIN_COLUMN_DOCUMENTS, documents.length * COLUMN_SHARE), MAX_LABELS);
  const taken = new Set(labels.map((name) => name.toLowerCase()));
  const sections = sharedNames(facts.map((fact) => fact.prose), shared, MAX_SECTIONS).filter((name) => !taken.has(name.toLowerCase()));
  for (const name of sections) dropSharedBeginning(name, facts);
  const common = labels.filter((name) => labelled.filter((values) => values.has(name)).length >= documents.length * COMMON_SHARE);
  const isOther = (_: unknown, index: number): boolean => common.filter((name) => labelled[index].has(name)).length < common.length * OTHER_KIND_SHARE;
  const rows = documents.map((document, index): FactRow => ({
    number: document.number,
    name: nameOf(document),
    values: new Map([
      ...labels.flatMap((name) => entryOf(name, facts[index].labels)),
      ...sections.flatMap((name) => entryOf(name, facts[index].sections)),
    ]),
  }));
  const others = documents.filter(isOther).map(({ number, title }) => `${number}. ${title.slice(0, OTHER_TITLE_CHARS)}`);
  return { rows, others: others.length <= MAX_OTHERS ? others : [], columns: [...labels.map((name) => describeColumnKind(rows, name)), ...sections.map((name): FactColumn => ({ name, kind: "passage", filled: valuesOf(rows, name).length }))] };
}

/** Order two values of a column: numbers by size, dates by day, the rest as text. */
export function compareValues(kind: ColumnKind, a: string, b: string): number {
  if (kind === "number") return (leadingNumber(a) ?? 0) - (leadingNumber(b) ?? 0);
  const [first, second] = kind === "date" ? [sortableDate(a) ?? a, sortableDate(b) ?? b] : [a, b];
  return first.localeCompare(second, "en", { numeric: true });
}

/** One value as a map entry under its name in lower case, if there is one. */
function entryOf(name: string, values: Map<string, string>): [string, string][] {
  const value = values.get(name);
  return value === undefined ? [] : [[name.toLowerCase(), value]];
}

/** The values of one column. */
function valuesOf(rows: readonly FactRow[], name: string): string[] {
  return rows.flatMap(({ values }) => values.get(name.toLowerCase()) ?? []);
}

/** A column by what the rows hold under its name. */
export function describeColumnKind(rows: readonly FactRow[], name: string): FactColumn {
  const values = valuesOf(rows, name);
  return { name, kind: kindOf(values), filled: values.length };
}

/** Says which values a typed column cannot compare, and whether its numbers are in different units, so that no result is trusted too far. */
function describeOddities(kind: ColumnKind, values: string[]): string {
  const read = kind === "date" ? sortableDate : leadingNumber;
  const unread = [...new Set(values.filter((value) => read(value) === undefined))];
  const units = kind === "number" ? countValues(values.filter((value) => read(value) !== undefined).map(unitOf)) : new Map<string, number>();
  const notes = [
    ...(unread.length > 0 ? [`not comparable: ${unread.slice(0, LISTED_ODDITIES).join(", ")}${unread.length > LISTED_ODDITIES ? ", …" : ""}`] : []),
    ...(units.size > 1 ? [`MIXED UNITS, so do not add up or compare: ${[...units].map(([unit, count]) => `${unit || "none"} ${count}`).join(", ")}`] : []),
  ];
  return notes.length > 0 ? ` (${notes.join("; ")})` : "";
}

/** How often each value occurs. */
function countValues(values: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

/** What a labelled column holds: its range, all its values or an example. */
function describeValues(kind: ColumnKind, values: string[]): string {
  if (kind === "date" || kind === "number") {
    const sorted = values.filter((value) => (kind === "date" ? sortableDate(value) : leadingNumber(value)) !== undefined).sort((a, b) => compareValues(kind, a, b));
    return `${kind}, ${sorted[0]} to ${sorted[sorted.length - 1]}${describeOddities(kind, values)}`;
  }
  const counts = countValues(values);
  const isListable = counts.size <= LISTED_VALUES && [...counts.keys()].every((value) => value.length <= LISTED_VALUE_CHARS);
  if (isListable) return [...counts].sort((a, b) => b[1] - a[1]).map(([value, count]) => `${value} ${count}`).join(", ");
  return `such as ${values[0].slice(0, LISTED_VALUE_CHARS)}`;
}

/** The names of many documents in short: those that differ only in a number or date are given once, with a star for it. */
function describeNames(names: string[]): string {
  const patterns = countValues([...new Set(names)].map((name) => name.replace(NAME_VARIATION, "*").replace(/\*(?:[\s._-]*\*)+/g, "*")));
  const shown = [...patterns].sort((a, b) => b[1] - a[1]).slice(0, LISTED_NAMES).map(([pattern, count]) => (count > 1 ? `${pattern} (${count})` : pattern));
  return `${shown.join(", ")}${patterns.size > shown.length ? ", …" : ""}`;
}

/** One column of a table of records: a name says more here than a count, since the same thing can go by several. */
function describeRecordColumn({ name, kind }: FactColumn, values: string[]): string {
  if (name === DOCUMENT_COLUMN) return describeNames(values);
  const different = [...new Set(values)];
  const isListable = kind === "short text" && different.length <= LISTED_RECORD_VALUES && different.join().length <= LISTED_RECORD_CHARS;
  return isListable ? different.sort((a, b) => a.localeCompare(b, "en")).join(", ") : describeValues(kind, values);
}

/** Describe the columns for the model, one per line. */
export function describeTable({ columns, rows, others, isOfRecords, versions = [] }: FactTable): string {
  const heading = ({ name, filled, aliases = [] }: FactColumn): string =>
    `${name}${aliases.length > 0 ? ` (also headed ${aliases.join(", ")})` : ""}${filled < rows.length ? ` [in ${filled}]` : ""}`;
  const describe = (column: FactColumn): string => (isOfRecords ? describeRecordColumn(column, valuesOf(rows, column.name)) : describeValues(column.kind, valuesOf(rows, column.name)));
  const labelled = columns.filter(({ kind }) => kind !== "passage").map((column) => `${heading(column)}: ${describe(column)}`);
  const passages = columns.filter(({ kind }) => kind === "passage").map(heading);
  return [
    ...labelled,
    ...(passages.length > 0 ? [`Passages: ${passages.join("; ")}`] : []),
    ...(versions.length > 0 ? [`Versions of one document, with mostly the same rows. Count only the one in force, and leave the other out with a condition such as Document != its name: ${versions.join("; ")}`] : []),
    ...(others.length > 0 ? [`Documents of another kind, whose facts are not in the table. Read one before you answer if it could correct or explain what the table says:\n${others.join("\n")}`] : []),
  ].join("\n");
}
