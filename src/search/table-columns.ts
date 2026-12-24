/**
 * Match the columns of tables that hold the same kind of record under different
 * headings, such as `Qty` and `Quantity`, or `Expiry` and `Best before`.
 *
 * Names are compared first. What is left over is matched by what it holds: the
 * same values, or the only date or number on both sides.
 */

import { kindOf, type ColumnKind } from "./fact-table.js";

/** Tables hold the same kind of record when this share of all their columns match, and this share by name. */
const MATCHING_SHARE = 0.5;
const NAMED_SHARE = 1 / 3;

/** Text columns with the same values are as good a sign as names when there are this many. */
const TELLING_TEXT_COLUMNS = 3;

/** Two number columns are the same when this share of all their different values are in both, and in no other pair nearly as many. */
const COMMON_NUMBERS_SHARE = 0.5;
const CLEAR_LEAD = 0.15;

/** Two text columns hold the same thing when this share of the shorter one's different values are in both. */
const COMMON_VALUES_SHARE = 0.3;

/** Values are compared by their beginnings only in columns with few different ones. */
const SHORT_LIST_VALUES = 12;

/** A heading this short can abbreviate a longer one. */
const ABBREVIATION_CHARS = 4;

/** One column of a table, or of several put together: what it is headed, and its values. */
export interface TableColumn {
  headings: string[];
  values: string[];
}

/** Which of `columns` stands for which of `others`, by position, and whether the two tables are of one kind. */
export interface ColumnMatch {
  pairs: Map<number, number>;
  isSameKind: boolean;
}

/** A heading as compared: letters and digits in lower case. */
function headingKey(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Whether `short` shortens `long`: its beginning, as in `Exp.`, or some of its letters in order, as in `Qty`. */
function abbreviates(short: string, long: string): boolean {
  if (short === "" || short.length >= long.length) return false;
  if (long.startsWith(short)) return true;
  if (short.length > ABBREVIATION_CHARS || short[0] !== long[0] || short.at(-1) !== long.at(-1)) return false;
  let at = 0;
  for (const letter of long) if (letter === short[at]) at++;
  return at === short.length;
}

/** Whether any heading of one column passes `isSame` with any of the other. */
function someHeadings(isSame: (a: string, b: string) => boolean): (a: TableColumn, b: TableColumn) => boolean {
  return (a, b) => a.headings.map(headingKey).some((first) => b.headings.map(headingKey).some((second) => isSame(first, second)));
}

/** Whether one value says the same as the other and a little more, as `Main` and `Main pool` do. */
function isLonger(a: string, b: string): boolean {
  return a.startsWith(`${b} `) || b.startsWith(`${a} `);
}

/** Whether two text columns share enough of their values. */
export function sharesValues(a: TableColumn, b: TableColumn): boolean {
  if ([a, b].some(({ values }) => kindOf(values) === "number" || kindOf(values) === "date")) return false;
  const [first, second] = [new Set(a.values), new Set(b.values)].sort((x, y) => x.size - y.size);
  const isShort = second.size <= SHORT_LIST_VALUES;
  const common = [...first].filter((value) => second.has(value) || (isShort && [...second].some((other) => isLonger(value, other)))).length;
  return common > 1 && common >= first.size * COMMON_VALUES_SHARE;
}

/** How alike the values of two number columns are: the share of their different values that are in both. */
function likeness(a: TableColumn, b: TableColumn): number {
  if (kindOf(a.values) !== "number" || kindOf(b.values) !== "number") return 0;
  const [first, second] = [new Set(a.values), new Set(b.values)];
  const common = [...first].filter((value) => second.has(value)).length;
  return common / (first.size + second.size - common);
}

/** Whether column `index` and column `other` are clearly more alike than either is to any other open column. */
function isClearlyAlike(likenesses: ReadonlyMap<number, ReadonlyMap<number, number>>, index: number, other: number): boolean {
  const here = likenesses.get(index)!.get(other)!;
  const rivals = [...likenesses].flatMap(([row, values]) => [...values].filter(([column]) => (row === index) !== (column === other)).map(([, value]) => value));
  return here >= COMMON_NUMBERS_SHARE && rivals.every((rival) => rival <= here - CLEAR_LEAD);
}

/** Match `columns` to `others`, each at most once. */
export function matchColumns(columns: readonly TableColumn[], others: readonly TableColumn[]): ColumnMatch {
  const pairs = new Map<number, number>();
  const openIn = (list: readonly TableColumn[], taken: Iterable<number>): number[] => {
    const used = new Set(taken);
    return list.flatMap((_, index) => (used.has(index) ? [] : [index]));
  };
  const pairUp = (isPair: (a: TableColumn, b: TableColumn) => boolean): void => {
    for (const index of openIn(columns, pairs.keys())) {
      const other = openIn(others, pairs.values()).find((position) => isPair(columns[index], others[position]));
      if (other !== undefined) pairs.set(index, other);
    }
  };
  pairUp(someHeadings((a, b) => a === b));
  pairUp(someHeadings((a, b) => abbreviates(a, b) || abbreviates(b, a)));
  const named = pairs.size;
  pairUp(sharesValues);
  const isToldByText = pairs.size - named >= TELLING_TEXT_COLUMNS;
  const [openHere, openThere] = [openIn(columns, pairs.keys()), openIn(others, pairs.values())];
  const likenesses = new Map(openHere.map((index) => [index, new Map(openThere.map((other) => [other, likeness(columns[index], others[other])]))]));
  for (const index of openHere) {
    const other = openThere.find((position) => isClearlyAlike(likenesses, index, position));
    if (other !== undefined) pairs.set(index, other);
  }
  for (const kind of ["date", "number", "short text"] satisfies ColumnKind[]) {
    const [left, right] = [openIn(columns, pairs.keys()), openIn(others, pairs.values())];
    const ofKind = left.filter((index) => kindOf(columns[index].values) === kind);
    const othersOfKind = right.filter((index) => kindOf(others[index].values) === kind);
    if (ofKind.length === 1 && othersOfKind.length === 1) pairs.set(ofKind[0], othersOfKind[0]);
  }
  const all = columns.length + others.length - pairs.size;
  const allByName = columns.length + others.length - named;
  return { pairs, isSameKind: pairs.size >= all * MATCHING_SHARE && (isToldByText || named >= allByName * NAMED_SHARE) };
}
