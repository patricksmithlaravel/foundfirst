/**
 * Tables of the records that documents hold in tables of their own, read without
 * a model.
 *
 * A weekly stock sheet, a price list or a register keeps its facts in the lines
 * of a Markdown table, and the next one repeats the table with other values.
 * Tables of one kind are put together here, one row per line, with the document
 * each line came from and its date, so that code can filter, count and add up
 * across all of them.
 */

import { describeColumnKind, DOCUMENT_COLUMN, DOCUMENT_DATE_COLUMN, kindOf, type FactColumn, type FactRow, type FactTable } from "./fact-table.js";
import { dateWithin, dayMonthOrder, type DateOrder } from "./fact-values.js";
import { completeDates, DAY_HEADING, weekdayOf } from "./table-dates.js";
import { matchColumns, sharesValues, type TableColumn } from "./table-columns.js";
import type { SearchableDocument } from "./text-search.js";

/** Tables of one kind are put together when at least this many documents, this share of them, and this many lines have them. */
const MIN_DOCUMENTS = 5;
const MIN_DOCUMENT_SHARE = 0.1;
const MIN_ROWS = 40;
const MIN_COLUMNS = 3;

/** Kinds of table offered at most, those with the most lines first. */
const MAX_TABLES = 3;

/** Two documents with this share of their lines in common are versions of each other. */
const SAME_LINES_SHARE = 0.8;
const MIN_SAME_LINES = 5;

const TABLE_LINE = /^\s*\|.*\|\s*$/;
const SEPARATOR_LINE = /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/;

const HEADING_LINE = /^\s*#+\s+(.*?)\s*#*\s*$/;

/** The heading of the column that holds the heading above each table, where a document has a table under several. */
const SECTION_COLUMN = "Section";

/** The day of the week of each date, which people ask for and few logs give. */
const WEEKDAY_COLUMN = "Weekday";
const DATED_SHARE = 0.9;
const FULL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A cell that says there is nothing in it. */
const EMPTY_CELL = /^[\s–—-]*$/;

/** One table as a document has it. */
interface DocumentTable {
  document: SearchableDocument;
  headings: string[];
  lines: string[][];
}

/** Tables of one kind, with the column of the whole that each of a table's columns belongs to. */
interface TableFamily {
  columns: TableColumn[];
  tables: { table: DocumentTable; places: number[] }[];
}

/** The cells of a table line. */
function cellsOf(line: string): string[] {
  return line.trim().slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, "|").replace(/\*\*|`/g, "").trim());
}

/** What a document says before its first table. */
function introductionOf(text: string): string {
  const table = text.search(/^\s*\|/m);
  return text.slice(0, table < 0 ? undefined : table);
}

/** A table while it is read, with the heading above it. */
interface ReadTable {
  section: string;
  headings: string[];
  lines: string[][];
}

/** The tables in a text as they are written, except that an empty cell is always written the same way. */
function readTables(text: string): ReadTable[] {
  const tables: ReadTable[] = [];
  const lines = text.split("\n");
  let section = "";
  let open: ReadTable | undefined;
  lines.forEach((line, index) => {
    section = HEADING_LINE.exec(line)?.[1] ?? section;
    if (!TABLE_LINE.test(line)) open = undefined;
    else if (open && !SEPARATOR_LINE.test(line)) open.lines.push(cellsOf(line).map((cell) => (EMPTY_CELL.test(cell) ? "" : cell)));
    else if (!open && SEPARATOR_LINE.test(lines[index + 1] ?? "")) {
      open = { section, headings: cellsOf(line), lines: [] };
      tables.push(open);
    }
  });
  return tables.filter(({ headings, lines: records }) => records.length > 0 && headings.length >= MIN_COLUMNS);
}

/** The tables in one document, with their dates in full, and the heading above each where that tells them apart. */
function tablesOf(document: SearchableDocument, order: DateOrder): DocumentTable[] {
  const introduction = introductionOf(document.text);
  const titles = [introduction.split("\n").filter((line) => HEADING_LINE.test(line)).join("\n"), document.file ?? "", introduction];
  const tables = readTables(document.text);
  return tables.map(({ section, headings, lines }) => {
    const completed = completeDates(headings, lines, { section, titles, order });
    const alike = tables.filter((table) => table.headings.join("|") === headings.join("|"));
    // The headings of a log by week say no more than its dates.
    const isDivided = new Set(alike.map((table) => table.section)).size > 1 && !alike.every((table) => dateWithin(table.section, order));
    if (!isDivided) return { document, headings, lines: completed };
    return { document, headings: [...headings, SECTION_COLUMN], lines: completed.map((line) => [...headings.map((_, index) => line[index] ?? ""), section]) };
  });
}

/** A table's columns with the values they hold. */
function columnsOf(tables: readonly DocumentTable[]): TableColumn[] {
  return tables[0].headings.map((name, index) => ({ headings: [name], values: [...new Set(tables.flatMap(({ lines }) => lines.map((line) => line[index] ?? "")).filter(Boolean))] }));
}

/** Tables with exactly the same headings, the most common headings first. */
function sameHeadings(tables: readonly DocumentTable[]): DocumentTable[][] {
  const groups = new Map<string, DocumentTable[]>();
  for (const table of tables) {
    const key = table.headings.join("|").toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), table]);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length);
}

/** Add the tables of `other` to `family`, with a new column for each of its columns that matches none. */
function join(family: TableFamily, other: TableFamily, pairs: ReadonlyMap<number, number>): void {
  const positions = other.columns.map((column, index) => {
    const position = pairs.get(index) ?? family.columns.push({ headings: [], values: [] }) - 1;
    const whole = family.columns[position];
    whole.values = [...new Set([...whole.values, ...column.values])];
    whole.headings = [...new Set([...whole.headings, ...column.headings])];
    return position;
  });
  family.tables.push(...other.tables.map(({ table, places }) => ({ table, places: places.map((place) => positions[place]) })));
}

/** Join `added` to the family among `families` that it fits best, or keep it as one of its own. */
function addFamily(families: TableFamily[], added: TableFamily): void {
  const matches = families.map((family) => ({ family, ...matchColumns(added.columns, family.columns) }));
  const best = matches.filter(({ isSameKind }) => isSameKind).sort((a, b) => b.pairs.size - a.pairs.size)[0];
  if (best) join(best.family, added, best.pairs);
  else families.push(added);
}

/** Put tables of one kind together. */
function familiesOf(tables: readonly DocumentTable[]): TableFamily[] {
  let families = sameHeadings(tables).map((group): TableFamily => ({ columns: columnsOf(group), tables: group.map((table) => ({ table, places: table.headings.map((_, index) => index) })) }));
  // Two tables can be too different to match until a third, joined to one of them, shows what they share.
  for (let before = families.length + 1; families.length < before;) {
    before = families.length;
    const joined: TableFamily[] = [];
    for (const family of families) addFamily(joined, family);
    families = joined;
  }
  return families;
}

/** Make one column of those at `positions`. The ones left behind hold nothing, and are dropped with the other empty columns. */
function mergeColumns({ columns, tables }: TableFamily, positions: readonly number[]): TableFamily {
  const [kept] = positions;
  const merged = positions.map((position) => columns[position]);
  const whole: TableColumn = { headings: [...new Set(merged.flatMap(({ headings }) => headings))], values: [...new Set(merged.flatMap(({ values }) => values))] };
  const left: TableColumn = { headings: [], values: [] };
  return {
    columns: columns.map((column, position) => (position === kept ? whole : positions.includes(position) ? left : column)),
    tables: tables.map(({ table, places }) => ({ table, places: places.map((place) => (positions.includes(place) ? kept : place)) })),
  };
}

/** The text columns that only some tables of a family have. */
function partialColumns({ columns, tables }: TableFamily): number[] {
  return columns.flatMap(({ values }, position) => (kindOf(values) === "short text" && !tables.every(({ places }) => places.includes(position)) ? [position] : []));
}

/** Two partial columns that no table has both of, and that share values. */
function findComplements(family: TableFamily): number[] | undefined {
  const partial = partialColumns(family);
  const areApart = (a: number, b: number): boolean => family.tables.every(({ places }) => !(places.includes(a) && places.includes(b)));
  for (const first of partial) {
    const second = partial.find((other) => other > first && areApart(first, other) && sharesValues(family.columns[first], family.columns[other]));
    if (second !== undefined) return [first, second];
  }
  return undefined;
}

/**
 * Put together the text columns that only some tables have and that belong
 * together: those that share values, and then those of which every table has
 * exactly one. `Operator`, `Tested by` and `Who` on the sheets of three sites
 * hold the same thing, though no name appears at two of them.
 */
function joinPartialColumns(family: TableFamily): TableFamily {
  let joined = family;
  for (let pair = findComplements(joined); pair; pair = findComplements(joined)) joined = mergeColumns(joined, pair);
  const partial = partialColumns(joined);
  const isOneEach = partial.length > 1 && joined.tables.every(({ places }) => places.filter((place) => partial.includes(place)).length === 1);
  return isOneEach ? mergeColumns(joined, partial) : joined;
}

/** The date a document gives before its first table, or else in its name. */
function dateOf({ text, file = "" }: SearchableDocument, order: DateOrder): string | undefined {
  return dateWithin(introductionOf(text), order) ?? dateWithin(file.replace(/_/g, " "), order);
}

/** The column that says on which day each line was, if there is one and nearly all rows have it. */
function dayColumn(rows: readonly FactRow[], columns: readonly TableColumn[], names: readonly string[]): string | undefined {
  const isDated = (name: string): boolean => rows.filter(({ values }) => FULL_DATE.test(values.get(name.toLowerCase()) ?? "")).length >= rows.length * DATED_SHARE;
  const days = names.filter((name, index) => columns[index].headings.some((heading) => DAY_HEADING.test(heading)) && isDated(name));
  return days.length === 1 ? days[0] : undefined;
}

/** Give each row the weekday of its date. */
function addWeekdays(rows: readonly FactRow[], day: string): void {
  for (const { values } of rows) {
    const date = values.get(day.toLowerCase()) ?? "";
    if (FULL_DATE.test(date)) values.set(WEEKDAY_COLUMN.toLowerCase(), weekdayOf(date));
  }
}

/** Names the groups of documents whose lines are mostly the same, such as a sheet and its corrected version. */
function versionsAmong(rows: readonly FactRow[]): string[] {
  const linesOf = new Map<string, Set<string>>();
  for (const { name, values } of rows) {
    const line = [...values].filter(([column]) => column !== DOCUMENT_COLUMN.toLowerCase() && column !== DOCUMENT_DATE_COLUMN.toLowerCase()).map(([, value]) => value).join("|");
    linesOf.set(name, (linesOf.get(name) ?? new Set()).add(line));
  }
  const names = [...linesOf.keys()];
  return names.flatMap((name, index) => names.slice(index + 1).flatMap((other) => {
    const [few, many] = [linesOf.get(name)!, linesOf.get(other)!].sort((a, b) => a.size - b.size);
    const common = [...few].filter((line) => many.has(line)).length;
    return common >= MIN_SAME_LINES && common >= many.size * SAME_LINES_SHARE ? [`${name} and ${other}`] : [];
  }));
}

/** The rows of a family, each with the document it is from. */
function rowsOf({ tables }: TableFamily, names: string[], nameOf: (document: SearchableDocument) => string, order: DateOrder): FactRow[] {
  const rows = tables.flatMap(({ table, places }) => {
    const name = nameOf(table.document);
    const date = dateOf(table.document, order);
    const shared: [string, string][] = [[DOCUMENT_COLUMN.toLowerCase(), name], ...(date ? [[DOCUMENT_DATE_COLUMN.toLowerCase(), date] satisfies [string, string]] : [])];
    return table.lines.map((line) => ({
      name,
      values: new Map([...shared, ...line.flatMap((value, index): [string, string][] => (value && places[index] !== undefined ? [[names[places[index]].toLowerCase(), value]] : []))]),
    }));
  });
  return rows.map((row, index) => ({ ...row, number: index + 1 }));
}

/** What to call each column: its first heading, which most tables use, told apart from the added columns. */
function distinctNames(columns: TableFamily["columns"]): string[] {
  const used = new Set([DOCUMENT_COLUMN, DOCUMENT_DATE_COLUMN, WEEKDAY_COLUMN].map((name) => name.toLowerCase()));
  return columns.map(({ headings }, index) => {
    const common = headings[0] || `Column ${index + 1}`;
    const name = used.has(common.toLowerCase()) ? `${common} in table` : common;
    used.add(name.toLowerCase());
    return name;
  });
}

/** One family as a table of facts. */
function toFactTable(family: TableFamily, nameOf: (document: SearchableDocument) => string, order: DateOrder): FactTable {
  const names = distinctNames(family.columns);
  const rows = rowsOf(family, names, nameOf, order);
  const versions = versionsAmong(rows);
  const day = dayColumn(rows, family.columns, names);
  if (day) addWeekdays(rows, day);
  // Beside the day of each line, a date that only some documents have would be mistaken for it.
  const isMisleading = day !== undefined && rows.some(({ values }) => !values.has(DOCUMENT_DATE_COLUMN.toLowerCase()));
  return {
    rows,
    isOfRecords: true,
    others: [],
    versions,
    columns: [DOCUMENT_COLUMN, DOCUMENT_DATE_COLUMN, ...names, ...(day ? [WEEKDAY_COLUMN] : [])].map((name, index): FactColumn => ({
      ...describeColumnKind(rows, name),
      aliases: (family.columns[index - 2]?.headings ?? []).filter((alias) => alias !== name),
    })).filter(({ name, filled }) => filled > 0 && !(isMisleading && name === DOCUMENT_DATE_COLUMN)),
  };
}

/** Put together the tables that several of `documents` have, one result per kind of table. */
export function buildRecordTables(documents: readonly SearchableDocument[], nameOf: (document: SearchableDocument) => string): FactTable[] {
  const order = dayMonthOrder(documents.map(({ text }) => text));
  const tables = documents.flatMap((document) => tablesOf(document, order));
  const isWorthwhile = ({ tables: members }: TableFamily): boolean => {
    const holders = new Set(members.map(({ table }) => table.document)).size;
    return holders >= Math.max(MIN_DOCUMENTS, documents.length * MIN_DOCUMENT_SHARE) && members.reduce((sum, { table }) => sum + table.lines.length, 0) >= MIN_ROWS;
  };
  return familiesOf(tables).filter(isWorthwhile).map((family) => toFactTable(joinPartialColumns(family), nameOf, order)).sort((a, b) => b.rows.length - a.rows.length).slice(0, MAX_TABLES);
}
