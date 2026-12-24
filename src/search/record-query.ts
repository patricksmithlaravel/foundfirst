/**
 * Turn a question into a query for a table of records, without a model.
 *
 * "How much granulated sugar did we have on 17 January 2025?" names a thing the
 * table lists and a date. The rows for both are ready before the first model
 * call, whatever order or spelling the documents write the name in.
 */

import { DOCUMENT_COLUMN, DOCUMENT_DATE_COLUMN, type FactColumn, type FactTable } from "./fact-table.js";
import { dateWithin } from "./fact-values.js";
import { queryTable, valueIn } from "./table-query.js";

/** A result is shown with the question only up to this size. */
const MAX_ROWS = 60;
const MAX_RESULT_CHARS = 9_000;

/** A column with more different values than this does not name kinds of thing. */
const MAX_NAMES = 150;

/** Columns shown at most. */
const MAX_SHOWN = 8;

/** A shorter word tells too little. */
const MIN_WORD_CHARS = 3;

/** The words of a text by which a name is recognised, singular and in lower case, without sizes such as `400g`. */
function nameWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length >= MIN_WORD_CHARS && !/\d/.test(word)).map((word) => word.replace(/(?:(?<=o)es|(?<!s)s)$/, ""));
}

/** A single word such as `cartons` can be there by chance; a name of this many words, or a date with it, is not. */
const TELLING_WORDS = 2;

/** The values of `column` whose words are all in the question, and how many words that is; those named most fully win. */
function namedValues(column: FactColumn, { rows }: FactTable, asked: ReadonlySet<string>): { values: string[]; words: number } {
  const values = [...new Set(rows.flatMap((row) => valueIn(row, column) ?? []))];
  if (values.length > MAX_NAMES) return { values: [], words: 0 };
  const named = values.map((value) => ({ value, words: nameWords(value) })).filter(({ words }) => words.length > 0 && words.every((word) => asked.has(word)));
  const most = Math.max(0, ...named.map(({ words }) => words.length));
  return { words: most, values: named.filter(({ words }) => words.length === most).map(({ value }) => value) };
}

/** The query for `table` that `question` amounts to, when it names something the table lists, with the number of telling words. */
function queryFor(question: string, table: FactTable): { table: FactTable; query: string; words: number } | undefined {
  const asked = new Set(nameWords(question));
  let total = 0;
  const conditions = table.columns.filter(({ kind, name }) => kind === "short text" && name !== DOCUMENT_COLUMN).flatMap((column) => {
    const { values, words } = namedValues(column, table, asked);
    // A value with "or" in it would be read as two.
    if (values.length === 0 || values.some((value) => /\sor\s|[;|]/i.test(value))) return [];
    total += words;
    return [`${column.name} = ${values.join(" or ")}`];
  });
  const date = table.columns.some(({ name }) => name === DOCUMENT_DATE_COLUMN) ? dateWithin(question) : undefined;
  if (conditions.length === 0 || (total < TELLING_WORDS && !date)) return undefined;
  const shown = table.columns.filter(({ kind, name }) => kind !== "passage" && name !== DOCUMENT_COLUMN).slice(0, MAX_SHOWN).map(({ name }) => name);
  const query = `${[...(date ? [`${DOCUMENT_DATE_COLUMN} = ${date}`] : []), ...conditions].join("; ")} | show ${shown.join(", ")}`;
  return { table, query, words: total };
}

/** The query `question` amounts to in the one of `tables` whose values it names most fully, if few enough rows have them. */
export function recordQuery(question: string, tables: readonly FactTable[]): { table: FactTable; query: string } | undefined {
  const best = tables.flatMap((table) => queryFor(question, table) ?? []).sort((a, b) => b.words - a.words)[0];
  if (!best) return undefined;
  const { rows, text } = queryTable(best.table, best.query);
  return rows.length > 0 && rows.length <= MAX_ROWS && text.length <= MAX_RESULT_CHARS ? best : undefined;
}
