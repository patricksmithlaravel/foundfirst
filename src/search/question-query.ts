/**
 * Turn a question into a query for the fact table, without a model.
 *
 * "Which 2024 helicopter accidents have a probable cause that mentions wind?"
 * names a year, a value of one column and a passage to look in. Running that
 * query at once often gives the first model call everything it needs. The model
 * sees the query beside its result, so it can tell when it has to ask another.
 */

import type { FactColumn, FactTable } from "./fact-table.js";
import { leadingNumber } from "./fact-values.js";
import { questionTerms } from "./question-terms.js";
import { queryTable, valueIn } from "./table-query.js";
import { normalise } from "./text-search.js";

/** A result is shown with the question only up to this size; a larger one is seldom what was asked. */
const MAX_ROWS = 60;
const MAX_RESULT_CHARS = 9_000;

/**
 * Only a column with at most this many values is matched by value alone. A place
 * or a maker can be in several columns, and picking one would miss the others.
 */
const FEW_VALUES = 8;

/** A value that more rows than this share have singles out nothing, and a shorter one is likely an ordinary word. */
const COMMON_VALUE_SHARE = 0.5;
const MIN_VALUE_CHARS = 4;

/** A word in this share of the documents is what the whole collection is about. */
const EVERYWHERE_SHARE = 0.95;

const MONTHS = "january|february|march|april|may|june|july|august|september|october|november|december";
const YEAR = /\b(?:19|20)\d{2}\b/g;
const MONTH = new RegExp(`\\b(${MONTHS})\\s+((?:19|20)\\d{2})\\b`, "g");

/** A query for the question, and whether it looks in a passage the question names. */
export interface QuestionQuery {
  query: string;
  isAboutPassage: boolean;
}

/** The one date or month a question names, as the beginning of a date. */
function dateIn(question: string): string | undefined {
  const months = [...question.matchAll(MONTH)].map(([, month, year]) => `${year}-${String(MONTHS.split("|").indexOf(month) + 1).padStart(2, "0")}`);
  const years = question.match(YEAR) ?? [];
  if (years.length !== 1) return undefined;
  return months[0] ?? years[0];
}

/** What the question says a passage must contain: what it quotes, or else its own telling words. */
function subjectsOf(question: string, column: FactColumn, table: FactTable, texts: readonly string[]): string[] {
  const quoted = [...normalise(question).matchAll(/"([^"]+)"/g)].map(([, words]) => words);
  if (quoted.length > 0) return quoted;
  const passages = table.rows.map((row) => normalise(valueIn(row, column) ?? ""));
  // Letter case is kept, since it tells names from other words.
  const ignored = new RegExp(`\\b(?:${column.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|${MONTHS}|(?:19|20)\\d{2})\\b`, "gi");
  const rest = question.replace(ignored, " ");
  return questionTerms(rest, passages).filter((term) => !term.includes(" + ") && texts.filter((text) => text.includes(term)).length < texts.length * EVERYWHERE_SHARE);
}

/** Columns with a value the question names, such as `Category = Helicopter`. */
function valueConditions(question: string, { columns, rows }: FactTable, used: readonly string[]): string[] {
  const words = new Set((question.match(/[\p{L}\p{N}-]+/gu) ?? []).flatMap((word) => [word, word.replace(/s$/, "")]));
  return columns.filter(({ kind }) => kind === "short text").flatMap((column) => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const value = valueIn(row, column);
      if (value !== undefined) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    if (counts.size > FEW_VALUES) return [];
    const named = [...counts].filter(([value, count]) =>
      count > 1 && value.length >= MIN_VALUE_CHARS && leadingNumber(value) === undefined && count <= rows.length * COMMON_VALUE_SHARE
      && words.has(value.toLowerCase()) && !used.includes(value.toLowerCase()));
    return named.length > 0 ? [`${column.name} = ${named.map(([value]) => value).join(" or ")}`] : [];
  });
}

/**
 * The query `question` amounts to, when it names something the table can filter
 * on and the result is worth showing.
 *
 * @param texts - The documents in full, in lower case with uniform quotes and spacing.
 */
export function questionQuery(question: string, table: FactTable, texts: readonly string[]): QuestionQuery | undefined {
  const asked = normalise(question);
  const words = ` ${(asked.match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `;
  const isNamed = ({ name }: FactColumn): boolean => words.includes(` ${name.toLowerCase()} `);
  const named = table.columns.find((column) => column.kind === "passage" && isNamed(column)) ?? table.columns.find((column) => column.kind === "short text" && isNamed(column));
  const subjects = named ? subjectsOf(question, named, table, texts) : [];
  const values = valueConditions(asked, table, subjects);
  const dates = table.columns.filter(({ kind }) => kind === "date");
  const date = dates.length === 1 ? dateIn(asked) : undefined;
  if (subjects.length === 0 && values.length === 0 && !date?.includes("-")) return undefined;
  const conditions = [
    ...(date ? [`${dates[0].name} = ${date}`] : []),
    ...values,
    ...(named && subjects.length > 0 ? [`${named.name} has ${subjects.join(" or ")}`] : []),
  ];
  const query = `${conditions.join("; ")}${dates.length === 1 ? ` | show ${dates[0].name}` : ""}`;
  const { rows, text } = queryTable(table, query);
  const isWorthShowing = rows.length > 0 && rows.length <= MAX_ROWS && text.length <= MAX_RESULT_CHARS;
  return isWorthShowing ? { query, isAboutPassage: named?.kind === "passage" && subjects.length > 0 } : undefined;
}
