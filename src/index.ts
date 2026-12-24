/** Ask questions about a folder of documents, or about documents already in memory. */

import { answerFromDocuments } from "./answer/answer-documents.js";
import { readFolder } from "./files.js";
import { claude, type CallModel } from "./model.js";
import type { SourceDocument } from "./search/document-overview.js";

export { claude, readFolder };
export type { CallModel, Message, ModelRequest } from "./model.js";
export type { Folder } from "./files.js";
export type { SourceDocument };

/** The model used when none is given. */
export const DEFAULT_MODEL = "claude-sonnet-5-6";

/** Settings for {@link ask}. */
export interface AskOptions {
  /** A Claude model ID, or a function that calls any other model. */
  model?: string | CallModel;
  /** Receives the answer in pieces as it is written. */
  onToken?: (text: string) => void;
  /** Called once with the files the answer is drawn from, before any of it is streamed. */
  onReady?: (files: string[]) => void;
}

/**
 * Answer `question` from documents.
 *
 * @param from - A folder, or the documents themselves.
 */
export async function ask(question: string, from: string | readonly SourceDocument[], { model = DEFAULT_MODEL, onToken, onReady }: AskOptions = {}): Promise<string> {
  const documents = typeof from === "string" ? (await readFolder(from)).documents : from;
  if (documents.length === 0) throw new Error("There are no documents to answer from.");
  return answerFromDocuments(question, documents, { callModel: typeof model === "string" ? claude(model) : model, onToken, onReady });
}
