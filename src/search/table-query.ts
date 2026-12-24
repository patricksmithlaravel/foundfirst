/**
 * Questions to the fact table: filter, sort, count and list its rows.
 *
 * A query is one line, such as
 * `Category = Helicopter; Date = 2024; Cause has wind or gust | show Place, Date | sort Date`.
 * The conditions must all hold. Everything it returns is computed here, so a
 * count or a list built on it is exact.
 */

import { compareValues, type FactColumn, type FactRow, type FactTable, valueParts } from "./fact-table.js";
import { leadingNumber, sortableDate } from "./fact-values.js";
import { closeSpellings } from "./close-spelling.js";
import { excerpt, normalise, termExpression } from "./text-search.js";

/** Largest result, in characters. */
const RESULT_CHARS = 14_000;

/** Room for the passages quoted in one result, shared by its rows, and the most and least each row gets. */
const PASSAGES_CHARS = 7_000;
const PASSAGE_MAX_CHARS = 420;
const PASSAGE_MIN_CHARS = 110;

/** Documents named in a note at most. */
const NAMED_DOCUMENTS = 6;

/** A condition: a column, how to compare, and with what. The longer comparisons come first. */
const CONDITION = /^(.+?)\s*(!=|>=|<=|=|>|<|\s(?:has not|has|missing)(?=\s|$))\s*(.*)$/i;

/** Between alternatives. */
const ALTERNATIVE = /\s+or\s+/i;

/** What a date is counted by, before the name of its column. */
const PERIOD = /^(?:month|year)\s+(?:of\s+)?/i;

/** One condition, ready to test. */
interface Condition {
  /** The columns it compares. */
  columns: FactColumn[];
  test(row: FactRow): boolean;
  /** For a condition on what a value contains: the column, and what to quote it around. */
  searched: { column: FactColumn; terms: RegExp[] }[];
}

/** A query, ready to run. */
interface TableQuery {
  conditions: Condition[];
  show: FactColumn[];
  sort?: { column: FactColumn; isDescending: boolean };
  countBy?: { column: FactColumn; isByMonth: boolean };
}

/** What a query found. */
export interface TableResult {
  /** The result as text for the model. */
  text: string;
  /** The rows that met the conditions, in order. */
  rows: FactRow[];
}

/** A query that cannot be run, with the reason to give the model. */
export class TableQueryError extends Error {}

/** Find a column by name, ignoring case. The beginning or end of a name will do when only one column has it, as with `Date` for `Date and time`. */
function findColumn({ columns }: FactTable, name: string): FactColumn {
  const wanted = unquoted(name).toLowerCase();
  const having = (isPart: (own: string) => boolean): FactColumn[] => (wanted === "" ? [] : columns.filter((column) => isPart(column.name.toLowerCase())));
  const beginning = having((own) => own.startsWith(`${wanted} `));
  const partly = beginning.length > 0 ? beginning : having((own) => own.endsWith(` ${wanted}`));
  const found = columns.find(({ name: own, aliases = [] }) => [own, ...aliases].some((heading) => heading.toLowerCase() === wanted)) ?? (partly.length === 1 ? partly[0] : undefined);
  if (!found) throw new TableQueryError(`There is no column "${name.trim()}". The columns are ${columns.map((column) => column.name).join(", ")}.`);
  return found;
}

/** The value of `row` in `column`. */
export function valueIn(row: FactRow, column: FactColumn): string | undefined {
  return row.values.get(column.name.toLowerCase());
}

/** Whether a value equals what was asked: a date or number may be given in part or without its unit. */
function equals(column: FactColumn, value: string, wanted: string): boolean {
  if (column.kind === "date") return (sortableDate(value) ?? value).startsWith(sortableDate(wanted) ?? wanted);
  if (column.kind === "number" && leadingNumber(wanted) !== undefined) return leadingNumber(value) === leadingNumber(wanted);
  if (wanted.includes("*")) return new RegExp(`^(?:${termExpression(normalise(wanted)).source})$`, "u").test(normalise(value));
  return normalise(value) === normalise(wanted);
}

/** The test for `>`, `<`, `>=` and `<=`. A date is compared as far as it was given, so `<= 2024-05` takes in all of May. */
function ordered(column: FactColumn, operator: string, wanted: string): (value: string) => boolean {
  if (column.kind !== "number" && column.kind !== "date") throw new TableQueryError(`"${column.name}" is text; ${operator} needs a number or date.`);
  if (column.kind === "number" && leadingNumber(wanted) === undefined) throw new TableQueryError(`"${wanted}" is not a number.`);
  const read = column.kind === "date" ? sortableDate : leadingNumber;
  // A year alone is no date by itself, but every date can be compared with it.
  const bound = (column.kind === "date" ? sortableDate(wanted) : undefined) ?? wanted;
  return (value) => {
    if (read(value) === undefined) return false;
    const order = compareValues(column.kind, column.kind === "date" ? String(read(value)).slice(0, bound.length) : value, bound);
    return (order > 0 && operator.startsWith(">")) || (order < 0 && operator.startsWith("<")) || (order === 0 && operator.endsWith("="));
  };
}

/** Text without the quotes around it. */
function unquoted(text: string): string {
  return text.trim().replace(/^["'`]+|["'`]+$/g, "");
}

/** The test for `has`: any of `options`, where the parts of `sugar + 1kg` must all be there, in any order. Also returns what to quote around. */
function containing(table: FactTable, column: FactColumn, options: string[]): { isIn: (value: string | undefined) => boolean; terms: RegExp[] } {
  const values = table.rows.map((row) => normalise(valueIn(row, column) ?? ""));
  const wanted = options.map((option) => option.split(/\s\+\s/).map((part) => normalise(unquoted(part))).filter(Boolean));
  const single = wanted.filter((parts) => parts.length === 1).flat();
  const choices = [...wanted, ...closeSpellings(single, values).map((spelling) => [spelling])].map((parts) => parts.map(termExpression));
  return { terms: choices.flat(), isIn: (value) => value !== undefined && choices.some((parts) => parts.every((part) => normalise(value).search(part) >= 0)) };
}

/** Whether a value, or one of several under a repeated label, equals any of `options`. */
function equalsAny(column: FactColumn, options: string[]): (value: string | undefined) => boolean {
  return (value) => value !== undefined && options.some((option) => [value, ...valueParts(value)].some((part) => equals(column, part, option)));
}

/** Read one condition on one column. */
function parseComparison(table: FactTable, text: string): Condition {
  const match = CONDITION.exec(text);
  if (!match) throw new TableQueryError(`"${text}" is not a condition.`);
  const column = findColumn(table, match[1]);
  const operator = match[2].trim().toLowerCase();
  const wanted = unquoted(match[3]);
  const on = (test: (value: string | undefined) => boolean, terms: RegExp[] = []): Condition => ({ columns: [column], test: (row) => test(valueIn(row, column)), searched: terms.length > 0 ? [{ column, terms }] : [] });
  if (operator === "missing") return on((value) => value === undefined);
  if (wanted === "") throw new TableQueryError(`"${text}" does not say what to compare with.`);
  const options = wanted.split(ALTERNATIVE).map(unquoted).filter(Boolean);
  if (operator.startsWith("has")) {
    const { isIn, terms } = containing(table, column, options);
    return operator === "has" ? on(isIn, terms) : on((value) => !isIn(value));
  }
  const isOne = equalsAny(column, options);
  if (operator === "=") return on(isOne);
  if (operator === "!=") return on((value) => !isOne(value));
  if (/\s(?:or|and)\s/i.test(wanted)) throw new TableQueryError(`"${text}": ${operator} compares with one value. Repeat the column for each one.`);
  const isInOrder = ordered(column, operator, wanted);
  return on((value) => value !== undefined && isInOrder(value));
}

/** Whether `text` is a condition of its own and not one more value for the condition before it. */
function isComparison(table: FactTable, text: string): boolean {
  const name = CONDITION.exec(text)?.[1];
  try {
    return name !== undefined && findColumn(table, name) !== undefined;
  } catch (error) {
    if (error instanceof TableQueryError) return false;
    throw error;
  }
}

/** Split `text` at `word` wherever a new condition follows; elsewhere the word is part of a value. */
function splitConditions(table: FactTable, text: string, word: "and" | "or"): string[] {
  const conditions: string[] = [];
  for (const part of text.split(new RegExp(`\\s+${word}\\s+`, "i"))) {
    if (conditions.length === 0 || isComparison(table, part)) conditions.push(part);
    else conditions.push(`${conditions.pop()} ${word} ${part}`);
  }
  return conditions;
}

/** Read one condition, or several joined by "or" as in `Serious > 0 or Minor > 0`, of which one must hold. */
function parseCondition(table: FactTable, text: string): Condition {
  const comparisons = splitConditions(table, text, "or").map((part) => parseComparison(table, part));
  return { columns: comparisons.flatMap(({ columns }) => columns), test: (row) => comparisons.some(({ test }) => test(row)), searched: comparisons.flatMap(({ searched }) => searched) };
}

/** Asks for the sum of a column, before its name. */
const TOTALLED = /^\s*(?:total|sum)(?: of)?\s+/i;

/** A column named in a list, and whether its sum is asked for. */
export interface ListedColumn {
  column: FactColumn;
  isTotalled: boolean;
}

/** Find the column that `name` stands for in a list such as `Place, total Hours`. A column can itself be called `Total cost`. */
export function parseListedColumn(table: FactTable, name: string): ListedColumn {
  const isTotalled = TOTALLED.test(name) && !table.columns.some((column) => column.name.toLowerCase() === unquoted(name).toLowerCase());
  return { column: findColumn(table, isTotalled ? name.replace(TOTALLED, "") : name), isTotalled };
}

/** The columns in a list of names. Sums need no asking for here: every number column shown is added up. */
function parseColumns(table: FactTable, text: string): FactColumn[] {
  return text.split(",").filter((name) => name.trim() !== "").map((name) => parseListedColumn(table, name).column);
}

/** Read "count by Place, total Hours": what to count by, and more columns to show. */
function parseCountBy(table: FactTable, text: string): Pick<TableQuery, "countBy" | "show"> {
  const [by, ...others] = text.split(",");
  return { countBy: { column: findColumn(table, by.replace(PERIOD, "")), isByMonth: /^month/i.test(by) }, show: parseColumns(table, others.join(",")) };
}

/** An option after the conditions, such as `sort Date desc`. */
const OPTION = /^(show|sort(?: by)?|count by)\s+(.+)$/i;

/** Read a query. */
function parseQuery(table: FactTable, text: string): TableQuery {
  const [first, ...others] = text.split("|").map((part) => part.trim());
  // Some put a "|" between conditions too.
  const isCondition = (part: string): boolean => !OPTION.test(part) && isComparison(table, part);
  const options = others.filter((part) => !isCondition(part));
  const query: TableQuery = {
    conditions: [first, ...others.filter(isCondition)].join(";").split(";").map((part) => part.trim()).filter((part) => part !== "" && !/^(?:all|\*)$/i.test(part)).flatMap((part) => splitConditions(table, part, "and")).map((part) => parseCondition(table, part)),
    show: [],
  };
  for (const option of options.filter(Boolean)) {
    // Columns are often named without "show" before them.
    const match = OPTION.exec(option) ?? ["", "show", option];
    const kind = match[1].toLowerCase();
    if (kind === "show") query.show.push(...parseColumns(table, match[2]));
    else if (kind === "count by") {
      const { countBy, show } = parseCountBy(table, match[2]);
      query.countBy = countBy;
      query.show.push(...show);
    } else query.sort = { column: findColumn(table, match[2].replace(/\s+(?:asc|desc)$/i, "")), isDescending: /\sdesc$/i.test(match[2]) };
  }
  return query;
}

/** The rows that meet the conditions, in the order asked for; rows without the value to sort by come last. */
function selectRows(table: FactTable, { conditions, sort }: TableQuery): FactRow[] {
  const rows = table.rows.filter((row) => conditions.every(({ test }) => test(row)));
  if (!sort) return rows;
  const direction = sort.isDescending ? -1 : 1;
  return rows.sort((a, b) => {
    const [first, second] = [valueIn(a, sort.column), valueIn(b, sort.column)];
    if (first === undefined || second === undefined) return Number(first === undefined) - Number(second === undefined);
    return direction * compareValues(sort.column.kind, first, second);
  });
}

/** A value for a list: a passage is cut to the part around what was searched for. */
function renderValue(row: FactRow, column: FactColumn, quoted: RegExp[], chars: number): string {
  const value = valueIn(row, column) ?? "not given";
  if (column.kind !== "passage") return value;
  const at = Math.min(...quoted.map((term) => normalise(value).search(term)).filter((position) => position >= 0));
  return `"${excerpt(value, Number.isFinite(at) ? at : 0, chars)}"`;
}

/** The year of a date, or its month whatever the year. */
function periodOf(date: string, isByMonth: boolean): string {
  const month = isByMonth ? Number(date.slice(5, 7)) : 0;
  return month > 0 ? new Date(Date.UTC(2000, month - 1)).toLocaleString("en", { month: "long", timeZone: "UTC" }) : date.slice(0, 4);
}

/** How many rows have each value of a column, most common first, and what the number columns among `summed` add up to in each. */
function renderCounts(rows: FactRow[], { column, isByMonth }: NonNullable<TableQuery["countBy"]>, summed: FactColumn[]): string {
  const groups = new Map<string, FactRow[]>();
  for (const row of rows) {
    const value = valueIn(row, column) ?? "not given";
    const key = column.kind === "date" ? periodOf(sortableDate(value) ?? value, isByMonth) : value;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const sums = (group: FactRow[]): string => totalsOf(group, summed.filter((other) => other !== column)).map((sum) => `, ${sum.column.name} total ${sum.total}`).join("");
  const lines = [...groups].sort((a, b) => b[1].length - a[1].length).map(([value, group]) => `${value}: ${group.length}${sums(group)}`);
  return `By ${isByMonth ? "month of " : ""}${column.name}:\n${lines.join("\n")}`;
}

/** What the values of a number column add up to. */
interface ColumnTotals {
  column: FactColumn;
  total: number;
  average: number;
  lowest: number;
  highest: number;
  filled: number;
}

/** Add up the number columns among `columns`; one without a value in any row is left out. */
export function totalsOf(rows: readonly FactRow[], columns: readonly FactColumn[]): ColumnTotals[] {
  const round = (value: number): number => Number(value.toFixed(2));
  return columns.filter(({ kind }) => kind === "number").flatMap((column) => {
    const values = rows.map((row) => leadingNumber(valueIn(row, column) ?? "")).filter((value) => value !== undefined);
    if (values.length === 0) return [];
    const total = values.reduce((sum, value) => sum + value, 0);
    return [{ column, total: round(total), average: round(total / values.length), lowest: round(Math.min(...values)), highest: round(Math.max(...values)), filled: values.length }];
  });
}

/** Total, average and extremes of the number columns shown. */
function renderTotals(rows: FactRow[], columns: FactColumn[]): string[] {
  return totalsOf(rows, columns).map(({ column, total, average, lowest, highest, filled }) =>
    `${column.name}: total ${total}, average ${average}, lowest ${lowest}, highest ${highest}, given in ${filled} of ${rows.length}`);
}

/** As many lines as fit, and how many rows are left out. */
function fitLines(lines: string[], maxChars: number): string[] {
  let used = 0;
  const kept = lines.filter((line) => (used += line.length + 1) <= maxChars);
  return kept.length === lines.length ? lines : [...kept, `[${lines.length - kept.length} more rows did not fit. They are counted above.]`];
}

/** Names documents in a note, the first few when there are many. */
function nameSome(names: readonly string[]): string {
  return names.length > NAMED_DOCUMENTS ? `${names.slice(0, NAMED_DOCUMENTS).join(", ")} and ${names.length - NAMED_DOCUMENTS} more` : names.join(", ");
}

/** Whether a row gives nothing to compare in a column: no value, or words such as `not taken` among numbers or dates. */
function lacksValue(row: FactRow, column: FactColumn): boolean {
  const value = valueIn(row, column);
  if (value === undefined) return true;
  if (column.kind === "number") return leadingNumber(value) === undefined;
  return column.kind === "date" && sortableDate(value) === undefined;
}

/**
 * Notes on rows that meet every condition but one, because they have no value
 * to compare: a list that passes over them must not be taken for complete.
 */
function renderPassedOver(table: FactTable, conditions: readonly Condition[]): string[] {
  return conditions.flatMap((condition) => {
    const others = conditions.filter((other) => other !== condition);
    const rows = table.rows.filter((row) => !condition.test(row) && condition.columns.every((column) => lacksValue(row, column)) && others.every(({ test }) => test(row)));
    if (rows.length === 0) return [];
    const names = [...new Set(rows.map(({ name }) => name))];
    return [`Not among them: ${rows.length} that meet the other conditions but give no usable ${condition.columns.map(({ name }) => name).join(" or ")} (${nameSome(names)})`];
  });
}

/** Run a query. Throws {@link TableQueryError} when it cannot be read. */
export function queryTable(table: FactTable, text: string): TableResult {
  const query = parseQuery(table, text);
  const rows = selectRows(table, query);
  const searched = query.conditions.flatMap((condition) => condition.searched);
  const columns = [...new Set([...query.show, ...(query.sort ? [query.sort.column] : []), ...searched.map(({ column }) => column)])];
  const chars = Math.max(PASSAGE_MIN_CHARS, Math.min(PASSAGE_MAX_CHARS, Math.floor(PASSAGES_CHARS / Math.max(1, rows.length))));
  const quotedIn = (column: FactColumn): RegExp[] => searched.filter((search) => search.column === column).flatMap(({ terms }) => terms);
  const lines = rows.map((row) => [`${row.number}. ${row.name}`, ...columns.map((column) => renderValue(row, column, quotedIn(column), chars))].join(" | "));
  const isListed = !query.countBy || query.show.length > 0;
  const result = [
    `${rows.length} of ${table.rows.length} ${table.isOfRecords ? "rows" : "documents"}`,
    ...renderPassedOver(table, query.conditions),
    ...renderTotals(rows, columns),
    ...(query.countBy ? [renderCounts(rows, query.countBy, query.show)] : []),
    ...(isListed && rows.length > 0 ? [[table.isOfRecords ? "Row" : "Document", ...columns.map(({ name }) => name)].join(" | "), ...fitLines(lines, RESULT_CHARS)] : []),
  ];
  return { rows, text: result.join("\n") };
}
