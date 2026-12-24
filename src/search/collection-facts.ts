/**
 * Every table of facts a collection has: one with a row per document when the
 * documents share a layout, and one for each kind of table they hold.
 */

import { buildFactTable, type FactTable } from "./fact-table.js";
import { questionQuery, type QuestionQuery } from "./question-query.js";
import { recordQuery } from "./record-query.js";
import { buildRecordTables } from "./record-tables.js";
import type { SearchableDocument } from "./text-search.js";

/**
 * The tables of `documents`, or nothing when there are none. The table of
 * documents, if there is one, comes first.
 *
 * @param nameOf - What to cite a document as.
 */
export function collectFacts(documents: readonly SearchableDocument[], nameOf: (document: SearchableDocument) => string): FactTable[] | undefined {
  const table = buildFactTable(documents, nameOf);
  const tables = [...(table ? [table] : []), ...buildRecordTables(documents, nameOf)];
  return tables.length > 0 ? tables : undefined;
}

/** A query for one of a collection's tables, by its position. */
export type FirstQuery = QuestionQuery & { tableIndex: number };

/** The query `question` amounts to: in the table of documents if it can answer to it, or else in one of records. */
export function firstQueryFor(question: string, tables: readonly FactTable[], texts: readonly string[]): FirstQuery | undefined {
  const [first] = tables;
  const query = first.isOfRecords ? undefined : questionQuery(question, first, texts);
  if (query) return { ...query, tableIndex: 0 };
  const records = recordQuery(question, tables.filter(({ isOfRecords }) => isOfRecords));
  return records && { query: records.query, isAboutPassage: false, tableIndex: tables.indexOf(records.table) };
}
