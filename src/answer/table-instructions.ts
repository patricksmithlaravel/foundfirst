/**
 * What the model is told about the tables of facts: how to query them, how to
 * put a list in its answer, and what the columns hold.
 */

import { describeTable, type FactTable } from "../search/fact-table.js";
import { ROWS_MARKER, tableLetter } from "./answer-rows.js";

/** Opens a query. */
export const TABLE_MARKER = "TABLE:";

/** What the one table of a collection is, when each of its rows is a document. */
const DOCUMENTS_INTRODUCTION = "The documents share a layout, so their facts are also in a table with a row for each document.";

/** What the tables are, when some hold the lines of tables inside the documents. */
const RECORDS_INTRODUCTION =
  "Many documents hold tables of the same kind. Their lines are also put together in the tables below, one row per line, each with the document it is from and that document's date.";

/** How to use the tables. It is the same for every question, so it is part of the cached prompt. */
const TABLE_RULES =
  " Its results are complete and exact, so prefer it to a search whenever its columns fit. To use it, reply with just one or more lines such as:\n" +
  `${TABLE_MARKER} Category = Glider or Balloon; Date >= 2024-05; Cause has wind or gust | show Place, Hours | sort Hours desc\n${TABLE_MARKER} Date = 2024 | count by Category\n` +
  "All conditions must hold. They compare with =, !=, >, <, >=, <=, has, has not or missing, and \"or\" separates alternatives, which can also be on different columns, as in Fatal > 0 or Serious > 0. A date can be given in part. In \"has\", a word also matches inside longer words, so check the quoted text; # and * work as in a search, and a + between words asks for all of them in any order. When the question asks for a word in any form, list what contains that word, also inside a compound, as snowbank for snow, but not inside an unrelated word, as soil for oil; if some only use a related word, as frozen for freezing, add a sentence that says so and leave them out of the list. Number columns that are shown are also totalled, with \"count by\" for each group too. A date is counted by year, or with \"count by month Date\" by month.\n" +
  `Never write out a list of more than five documents or rows in an answer, not even as their numbers. Put this line where the list belongs, and it is replaced by the list, numbered, with the columns you name and its total:\n${ROWS_MARKER} result 1 | Date, Place\n` +
  `You can also give the numbers that documents or rows have in the results, such as ${ROWS_MARKER} 63, 108-112 | Date. Write "total" before a number column to have its sum added, as in | Place, total Hours. Leave out rows that do not fit the question by their numbers, as in result 1 except 63, and give borderline cases a line of their own with the reason. Do not state how many a list holds, or its sums, yourself.\n`;

/** Added when there is more than one table. */
const SEVERAL_TABLES = `Name the table first in a query, as in ${TABLE_MARKER} B; Category = Glider, and in a list by numbers, as in ${ROWS_MARKER} B; 63, 108-112 | Date. Without a name it is table A.\n`;

/** Added when rows are lines of tables. */
const RECORD_RULES =
  "The same thing can stand under several names or spellings, so give every one that fits, taken from the values listed below. One document can have several rows for it: add them up when the question asks how much there was. When a row's document stands for a place, a person or a period, say which in words, not only by the name of the file. What a document says outside its tables is not in these rows; search for that.\n";

/** Sent with the question, before the rules for searching. */
export const TABLE_REMINDER =
  `If a ${TABLE_MARKER} line can answer the question or list what it asks for, use that before a search, and end with a ${ROWS_MARKER} line for a list of more than five documents or rows. `;

/** What a table's rows are. */
function rowsAre(table: FactTable): string {
  if (!table.isOfRecords) return "one row per document";
  return `${table.rows.length} rows, from the tables in ${new Set(table.rows.map(({ name }) => name)).size} documents`;
}

/** The rules and columns of `tables`, or nothing when there are none. */
export function describeFacts(tables: readonly FactTable[] | undefined): string {
  if (!tables) return "";
  const hasRecords = tables.some(({ isOfRecords }) => isOfRecords);
  const isSingle = tables.length === 1;
  const described = tables.map((table, index) => `${isSingle && !hasRecords ? "Columns" : `${isSingle ? "The table" : `Table ${tableLetter(index)}`}, ${rowsAre(table)}. Columns`}:\n${describeTable(table)}`);
  return `\n\n${hasRecords ? RECORDS_INTRODUCTION : DOCUMENTS_INTRODUCTION}${TABLE_RULES}${isSingle ? "" : SEVERAL_TABLES}${hasRecords ? RECORD_RULES : ""}${described.join("\n\n")}`;
}
