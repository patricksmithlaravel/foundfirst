/**
 * Lets the model answer with a list it does not write out.
 *
 * Copying dozens of rows is slow, costs the most expensive tokens, and is where
 * counts go wrong. The model names the rows instead, on a line such as
 * `ROWS: result 1 except 14 | Date, Place`, and the list and its count are
 * written here from the fact table.
 */

import type { FactRow, FactTable } from "../search/fact-table.js";
import { parseListedColumn, queryTable, TableQueryError, totalsOf, valueIn, type ListedColumn } from "../search/table-query.js";

/** Opens a line that stands for a list. */
export const ROWS_MARKER = "ROWS:";
const ROWS_LINE = /^[\s*`-]*ROWS[*`]*:(.*)$/;

/** Names an earlier result inside a list line. */
const RESULT_NAME = /\bresults? (\d+)/gi;

/** Names the table a query or list line is about, before anything else. */
const TABLE_NAME = /^\s*(?:from\s+)?(?:[Tt]able\s+)?\*{0,2}([A-Z])\*{0,2}\s*(?:[;:]|(?=\|)|$)|^\s*from\s+([A-Z])\b[\s;:,]*/;

/** Begins a line about one row or document. */
const SHOWN_NUMBER = /^(?:--- )?(\d+)\. (.*)$/gm;

/** A condition, where the numbers of rows are expected. */
const WRITTEN_QUERY = /[=<>]|\s(?:has|missing)\b/i;

/** A result, named anywhere. */
const RESULT_NAME_WITHIN = /\bresult \d/i;

/** Stands for a list that cannot be worked out: "0 in total" would be false. */
const UNREADABLE_LIST = "(This list could not be written out.)";

/** One number or range of rows. */
const ROW_RANGE = /(\d+)(?:\s*[–-]\s*(\d+))?/g;

/** What a query found, and in which table. */
interface NumberedResult {
  table: FactTable;
  rows: FactRow[];
  /** False for a query that could not be read. */
  hasRun: boolean;
}

/** What one question has had back so far. */
interface SessionState {
  results: NumberedResult[];
  /** Every row or document number the model has been shown. */
  shown: Set<number>;
  /** The names of all documents, in the order of their numbers. */
  documents: readonly string[];
  /** The numbers of the documents that the model has been shown by name. */
  shownDocuments: Set<number>;
}

/** The letter a table goes by, from its position. */
export function tableLetter(index: number): string {
  return String.fromCharCode("A".charCodeAt(0) + index);
}

/** Take the table named at the start of `text` off it. Without a name it is the first table. */
function splitTable(tables: readonly FactTable[], text: string): { table: FactTable; isNamed: boolean; rest: string } {
  const match = TABLE_NAME.exec(text);
  const letter = match?.[1] ?? match?.[2];
  const table = tables.find((_, index) => tableLetter(index) === letter);
  return table && match ? { table, isNamed: true, rest: text.slice(match[0].length) } : { table: tables[0], isNamed: false, rest: text };
}

/** The fact tables as one question uses them: its results are numbered so that the answer can refer to them. */
export interface TableSession {
  /** Run queries and render their results for the model. */
  lookUp(queries: string[]): string;
  /** Take note of the rows and documents in a text the model is sent. */
  notice(text: string): void;
  /** Replace every list line in finished text. */
  expand(text: string): string;
  /** The same for text that arrives in pieces: a line that may be a list line is held until it is whole. */
  stream(onToken: (text: string) => void): { onToken: (text: string) => void; flush: () => void };
}

/** The numbers and ranges written in `text`. */
function writtenNumbers(text: string): number[] {
  return [...text.matchAll(ROW_RANGE)].flatMap(([, first, last = first]) =>
    Array.from({ length: Math.max(0, Number(last) - Number(first) + 1) }, (_, index) => Number(first) + index));
}

/** The rows of the result with this number. The model may count one too many, so a number past the end is the last. */
function resultRows(results: readonly NumberedResult[], number: number): FactRow[] {
  return (results[number - 1] ?? results.at(-1))?.rows ?? [];
}

/** The rows of each result that `text` names. */
function namedResults(text: string, results: readonly NumberedResult[]): FactRow[][] {
  return [...text.matchAll(RESULT_NAME)].map(([, number]) => resultRows(results, Number(number)));
}

/** The row numbers `text` gives, by themselves or as a result. */
function literalNumbers(text: string, results: readonly NumberedResult[]): number[] {
  return [...namedResults(text, results).flat().map(({ number }) => number), ...writtenNumbers(text.replace(RESULT_NAME, " "))];
}

/**
 * The row numbers `text` stands for, with ranges and the names of earlier
 * results filled in. "The first ten" of a result is sometimes written as 1-10.
 * Numbers that were mostly never shown, but fit as places in a result, are read
 * as places: a list of rows the model has not seen cannot be what it meant.
 */
function numbersIn(text: string, { results, shown }: SessionState): number[] {
  const written = writtenNumbers(text.replace(RESULT_NAME, " "));
  const listed = namedResults(text, results).at(-1) ?? results.filter(({ rows }) => rows.length > 0).at(-1)?.rows ?? [];
  const areUnseen = written.filter((number) => !shown.has(number)).length > written.length / 2;
  const arePlaces = written.length > 0 && areUnseen && written.every((number) => number >= 1 && number <= listed.length);
  if (arePlaces) return written.map((place) => listed[place - 1].number);
  return literalNumbers(text, results);
}

/** The rows a list line names, in its order. */
function namedRows(table: FactTable, text: string, state: SessionState): FactRow[] {
  const [wanted, ...exceptions] = text.split(/\bexcept\b/i);
  // An exception that is not in the list leaves nothing out, so it is never taken for a place.
  const left = new Set(exceptions.flatMap((part) => literalNumbers(part, state.results)));
  const byNumber = new Map(table.rows.map((row) => [row.number, row]));
  return [...new Set(numbersIn(wanted, state))].filter((number) => !left.has(number)).flatMap((number) => byNumber.get(number) ?? []);
}

/** The rows a list line stands for: the ones it names, or what it finds when it is written as a query. */
function listedRows(table: FactTable, text: string, state: SessionState): FactRow[] {
  if (!WRITTEN_QUERY.test(text)) return namedRows(table, text, state);
  try {
    return queryTable(table, text).rows;
  } catch (error) {
    if (error instanceof TableQueryError) return [];
    throw error;
  }
}

/** The columns a list line names. An unknown one is left out: the list itself is still right. */
function namedColumns(table: FactTable, names: string): ListedColumn[] {
  return names.replace(/^show\s+/i, "").split(",").flatMap((name) => {
    try {
      return name.trim() === "" ? [] : [parseListedColumn(table, name)];
    } catch (error) {
      if (error instanceof TableQueryError) return [];
      throw error;
    }
  }).filter(({ column }) => column.kind !== "passage");
}

/** Write rows out as a numbered list with its count, and the sums asked for. */
function writeList(rows: FactRow[], columns: ListedColumn[]): string {
  const heading = columns.length > 0 ? ` (${columns.map(({ column }) => column.name).join(" — ")})` : "";
  const items = rows.map((row, index) => `${index + 1}. ${[...columns.map(({ column }) => valueIn(row, column) ?? `${column.name} not given`), `[[${row.name}]]`].join(" — ")}`);
  const totals = totalsOf(rows, columns.filter(({ isTotalled }) => isTotalled).map(({ column }) => column)).map(({ column, total }) => `**${column.name}: ${total} in total**`);
  return [`**${rows.length} in total${heading}:**`, "", ...items, ...(totals.length > 0 ? ["", ...totals] : [])].join("\n");
}

/**
 * The documents that the numbers in `text` stand for, when the model was shown
 * those documents and not the table rows with the same numbers.
 */
function namedDocuments({ isOfRecords }: FactTable, text: string, { documents, shownDocuments, results }: SessionState): FactRow[] {
  if (!isOfRecords || RESULT_NAME_WITHIN.test(text) || WRITTEN_QUERY.test(text) || /\bexcept\b/i.test(text)) return [];
  const numbers = writtenNumbers(text);
  const rows = new Set(results.flatMap((result) => result.rows.map(({ number }) => number)));
  return numbers.every((number) => shownDocuments.has(number) && !rows.has(number)) ? numbers.map((number) => ({ number, name: documents[number - 1], values: new Map() })) : [];
}

/** The result a list line is about: the one it names, or else the last one that showed all the rows it gives by number. */
function resultMeant(text: string, { results }: SessionState): NumberedResult | undefined {
  const [named] = text.matchAll(RESULT_NAME);
  if (named) return results[Number(named[1]) - 1];
  const numbers = writtenNumbers(text);
  const shows = ({ rows }: NumberedResult): boolean => numbers.every((number) => rows.some((row) => row.number === number));
  return numbers.length > 0 && !WRITTEN_QUERY.test(text) ? results.filter(shows).at(-1) : undefined;
}

/** The list that a list line stands for. */
function renderRows(tables: readonly FactTable[], line: string, state: SessionState): string {
  const [named, columnNames = ""] = line.split("|").map((part) => part.trim());
  const { table: byLetter, isNamed, rest: wanted } = splitTable(tables, named.replace(/^TABLE:\s*/i, ""));
  const documents = isNamed ? [] : namedDocuments(byLetter, wanted, state);
  if (documents.length > 0) return writeList(documents, []);
  const result = resultMeant(wanted, state);
  const table = isNamed ? byLetter : (result?.table ?? byLetter);
  const rows = listedRows(table, wanted, state);
  if (rows.length === 0 && !result?.hasRun) return UNREADABLE_LIST;
  return writeList(rows, namedColumns(table, columnNames));
}

/** Start using `tables` for one question. `documents` names all documents in the order of their numbers. */
export function openTableSession(tables: readonly FactTable[], documents: readonly string[] = []): TableSession {
  const state: SessionState = { results: [], shown: new Set(), documents, shownDocuments: new Set() };
  const { results, shown } = state;
  const expandLine = (line: string): string => {
    const match = ROWS_LINE.exec(line);
    return match ? renderRows(tables, match[1].replace(/[*`]+\s*$/, ""), state) : line;
  };
  const run = (query: string): string => {
    const { table, rest } = splitTable(tables, query);
    try {
      const result = queryTable(table, rest);
      results.push({ table, rows: result.rows, hasRun: true });
      for (const { number } of result.rows) shown.add(number);
      return `Result ${results.length}, for ${query}:\n${result.text}`;
    } catch (error) {
      if (!(error instanceof TableQueryError)) throw error;
      // It keeps its number, since the model counts it too.
      results.push({ table, rows: [], hasRun: false });
      return `Result ${results.length}, for ${query}: not run. ${error.message}`;
    }
  };
  return {
    notice: (text) => {
      for (const [, figures, title] of text.matchAll(SHOWN_NUMBER)) {
        const number = Number(figures);
        shown.add(number);
        if (documents[number - 1] && title.startsWith(documents[number - 1])) state.shownDocuments.add(number);
      }
    },
    lookUp: (queries) => queries.map(run).join("\n\n"),
    expand: (text) => text.split("\n").map(expandLine).join("\n"),
    stream: (onToken) => streamLines(onToken, expandLine),
  };
}

/** Pass text on as it arrives, but hold back a line that begins like a list line until it can be replaced. */
function streamLines(onToken: (text: string) => void, expandLine: (line: string) => string): { onToken: (text: string) => void; flush: () => void } {
  let line = "";
  let isPassing = false;
  const release = (end: string): void => {
    onToken((isPassing ? "" : expandLine(line)) + end);
    line = "";
    isPassing = false;
  };
  const add = (text: string): void => {
    if (text === "") return;
    if (isPassing) return onToken(text);
    line += text;
    const start = line.replace(/^[\s*`-]+/, "").slice(0, ROWS_MARKER.length);
    if (ROWS_MARKER.startsWith(start) || /^ROWS[*`]*:?/.test(start)) return;
    onToken(line);
    isPassing = true;
  };
  return {
    onToken: (text) => {
      const pieces = text.split("\n");
      pieces.forEach((piece, index) => {
        add(piece);
        if (index < pieces.length - 1) release("\n");
      });
    },
    flush: () => {
      if (!isPassing && line !== "") release("");
    },
  };
}
