/** Answer a question from documents: shown whole when they are few, searched otherwise. */

import { SHARED_PROMPT_END, type CallModel } from "../model.js";
import { buildDocumentOverview, readDocuments, type SourceDocument } from "../search/document-overview.js";
import { answerBySearching } from "./search-answer.js";

/** The answer instructions for source documents. */
const DOCUMENT_SYSTEM_PROMPT =
  "You are a knowledge assistant. Answer the question using ONLY the documents provided. " +
  "Cite documents by file name, as in [[report.md]]. " +
  "If the documents don't contain enough information, say so.";

/** Sent with a collection that is shown whole. */
const WHOLE_RULES =
  "All the documents follow. Check them all before answering: another document may hold a newer rule, a correction or a different figure for the same thing, possibly under another name. " +
  "When the answer is a count or total, write out the items first and the number after them. Answer briefly: give what was asked and the facts that show it.";

/** How an answer is made and streamed. */
export interface DocumentAnswerOptions {
  callModel: CallModel;
  onToken?: (text: string) => void;
  /** Called once, with the files shown, before any of the answer is streamed. */
  onReady?(files: string[]): void;
}

/** Answer `question` from `documents`. */
export async function answerFromDocuments(question: string, documents: readonly SourceDocument[], { callModel, onToken, onReady }: DocumentAnswerOptions): Promise<string> {
  const { whole, overview, passages, files } = buildDocumentOverview(question, documents);
  if (!overview) {
    onReady?.(files);
    return callModel({
      system: `${DOCUMENT_SYSTEM_PROMPT}\n\n${WHOLE_RULES}\n\n${whole}\n${SHARED_PROMPT_END}`,
      messages: [{ role: "user", content: `Question: ${question}` }],
      onToken,
    });
  }
  const shown = new Set(files);
  return answerBySearching(question, overview, {
    system: DOCUMENT_SYSTEM_PROMPT,
    passages,
    known: { files: documents.map(({ file }) => file), texts: documents.map(({ text }) => text) },
    callModel,
    onToken,
    onReady: () => onReady?.([...shown]),
    read: (requested) => {
      for (const file of requested) shown.add(file);
      return readDocuments(question, documents, requested);
    },
  });
}
