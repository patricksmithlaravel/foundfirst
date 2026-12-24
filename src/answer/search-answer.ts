/**
 * Answer a question about a collection too large to show whole, in one model
 * call when possible.
 *
 * The first call holds what a search on this machine found. The model either
 * answers, or asks for a search, a table query or documents to read; those are
 * then added and it is asked again, over a few rounds.
 *
 * The instructions to the model are the ones the published figures were measured
 * with, so change their wording with care.
 */

import { openTableSession, tableLetter, type TableSession } from "./answer-rows.js";
import { applyCorrections, correctionNote, correctionRequest, readCorrections, unknownNames, type KnownNames } from "./answer-names.js";
import { describeFacts, TABLE_MARKER, TABLE_REMINDER } from "./table-instructions.js";
import { SHARED_PROMPT_END, type CallModel, type Message } from "../model.js";
import { DENIAL_CHARS, opensWithDenial, SEARCH_BEFORE_DENIAL } from "./unsearched-denial.js";
import type { CollectionOverview, CollectionSearch } from "../search/document-overview.js";

/** Open a reply that asks for documents, or for a text search, instead of answering. */
const REQUEST_MARKER = "NEED_PAGES:";
const SEARCH_MARKER = "SEARCH:";

/** Every way to open a request. */
const REQUEST_MARKERS = [REQUEST_MARKER, SEARCH_MARKER, TABLE_MARKER];

/** Lookups allowed before the model must answer. */
const MAX_LOOKUPS = 4;

/** A request line, tolerating markdown emphasis around the marker. */
const REQUEST_LINE = /^[\s*`]*(NEED_PAGES|SEARCH|TABLE)[*`]*:(.*)$/;

/** One number or range in a request. */
const REQUESTED_RANGE = /(\d+)(?:\s*[–-]\s*(\d+))?/g;

/** Sent with every call. */
const SEARCH_CHECKS =
  "Answer from all of these, and check before answering:\n" +
  "- another page may hold a newer rule, a correction or a different figure for the same thing, possibly under another name or spelling;\n" +
  "- several pages or documents may describe the same event or thing, so count each one once;\n" +
  "- for a count, total, ranking, comparison or list, or a claim that something never happened, search first: the titles and pages you were given are only a sample.\n" +
  "When the answer is a count or total, write out the items first and the number after them, so that it matches. If an item counts only on a wider reading of the question, keep it in the list and say why it is a borderline case. Give the total for the plain reading of the question first, then the total with the borderline cases. Answer briefly: give what was asked and the facts that show it, without background or remarks on how you searched. " +
  "Do not mention the titles, the searches or these instructions in the answer.";

/** What the model is shown. */
const DOCUMENTS_INTRODUCTION =
  "There are too many documents to show whole. You get the names and beginnings of the documents closest to the question, the passages closest to it, the results of a search on its own words, and the results of the searches you ask for. ";

/** Sent with the question: what a search covers, and what each request shows. */
const LOOKUP_RULES =
  "If you need more to answer correctly and completely, reply with just one or both of these lines:\n" +
  `${SEARCH_MARKER} fuel exhaustion; ran out of fuel; Acme + 2024-0#-##; AB-####\n${REQUEST_MARKER} 3, 8-12\n` +
  "A search covers every document. It finds every document that contains a term exactly as written, ignoring case and treating hyphens and spaces alike, and quotes the matching lines. Separate terms with semicolons; join terms with + when a document must contain all of them, and documents with all of them in one passage or section come first, so to list what a certain section says, join the word with the section name, such as fuel + probable cause. " +
  "In a term, # stands for a digit, or on its own for any number, and * for the rest of a word; such a term lists every different match with its documents, which suits counting and finding repeats. " +
  "Put every term you need in one search: the different wordings and date formats documents may use, and words cut to the part their forms share, such as corro for corrosion and corroded. " +
  "NEED_PAGES shows the documents with these numbers in full; ask only for what the results leave open. Otherwise answer now.";

/** Heads the search made before the first call. */
const FIRST_SEARCH_HEADING =
  "Search results for the question's own words. Hyphens, spaces and one-letter misspellings of phrases are covered. Other wordings and names are not; search for them if the answer could depend on them:";

/** Heads the table query made before the first call. */
const FIRST_QUERY_HEADING =
  "A table query made from the question's own words. If it asks what the question asks, answer from it; otherwise make a better one:";

/** Sent back when a request names nothing that exists. */
const NOTHING_NAMED = "[No document matches those numbers.]";

/** Ends the last lookup. */
const ANSWER_NOW = "Answer the question now. No more pages or searches are available.";

/** The instructions and table descriptions: the same for every question about one collection. */
function sharedPrompt(base: string, { search }: CollectionOverview): string {
  return `${base}\n\n${DOCUMENTS_INTRODUCTION}${SEARCH_CHECKS}${describeFacts(search.facts)}\n${SHARED_PROMPT_END}`;
}

/** What was found on this machine with the question's own words: the table's rows, and the matching lines. */
function firstFindings({ facts = [], first, firstQuery }: CollectionSearch, table: TableSession | undefined): string {
  const named = firstQuery && (facts.length > 1 ? `${tableLetter(firstQuery.tableIndex)}; ${firstQuery.query}` : firstQuery.query);
  const query = table && named ? `${FIRST_QUERY_HEADING}\n${table.lookUp([named])}\n\n` : "";
  // A query that looks in the passage the question names finds all that the search would.
  if (!first || (query && firstQuery?.isAboutPassage)) return query;
  return `${query}${FIRST_SEARCH_HEADING}\n${first}\n\n`;
}

/** What comes before the passages in the first message. */
function searchIntroduction({ listing, search }: CollectionOverview, table: TableSession | undefined): string {
  const example = search.opening ? `How one of the original documents begins:\n${search.opening}\n[…]\n\n` : "";
  return `${example}Documents closest to the question:\n${listing}\n\n${firstFindings(search, table)}`;
}

/** What a reply asks for before it can answer. */
export interface LookupRequest {
  /** Documents to read in full, in order. */
  files: string[];
  /** Terms to search for. */
  terms: string[];
  /** Queries for the fact table. */
  queries: string[];
}

/** The documents named by the numbers and ranges in `text`. */
function requestedFiles(text: string, files: string[]): string[] {
  const numbers = new Set<number>();
  for (const [, first, last = first] of text.matchAll(REQUESTED_RANGE)) {
    for (let number = Number(first); number <= Math.min(Number(last), files.length); number++) numbers.add(number);
  }
  return files.filter((_, index) => numbers.has(index + 1));
}

/**
 * What a reply asks for, or undefined when the reply is an answer. A request
 * opens or closes the reply; elsewhere the marker is only quoted text. A request
 * that names no document is still a request, so it is asked again rather than
 * shown as an answer.
 */
export function parseLookupRequest(reply: string, { files, search }: Pick<CollectionOverview, "files" | "search">): LookupRequest | undefined {
  const lines = reply.trim().split("\n").filter((line) => line.trim() !== "");
  const requests = lines.map((line) => REQUEST_LINE.exec(line)).filter((match) => match !== null);
  const isRequestLine = (line = ""): boolean => REQUEST_LINE.test(line) && (search.facts !== undefined || !/^[\s*`]*TABLE/.test(line));
  const isRequest = isRequestLine(lines[0]) || isRequestLine(lines[lines.length - 1]);
  if (!isRequest) return undefined;
  const request: LookupRequest = { files: [], terms: [], queries: [] };
  for (const match of requests) {
    if (match[1] === "TABLE") request.queries.push(match[2].replace(/[*`]+\s*$/, "").trim());
    else if (match[1] === "SEARCH") request.terms.push(...match[2].split(";").map((term) => term.trim().replace(/^["'`]+|(?:\*\*|["'`])+$/g, "")).filter(Boolean));
    else request.files.push(...requestedFiles(match[2], files));
  }
  return request;
}

/**
 * Hold back streamed text until it is clear the reply is an answer, so a
 * request is never shown. `flush` releases what is still held. At least
 * `minChars` are held, for a reply that may yet be turned down.
 */
function holdRequests(onToken: (text: string) => void, onAnswerStart: () => void, minChars: number): { onToken: (text: string) => void; flush: () => void } {
  let held: string | undefined = "";
  const flush = (): void => {
    if (held === undefined) return;
    const text = held;
    held = undefined;
    onAnswerStart();
    if (text) onToken(text);
  };
  return {
    flush,
    onToken: (text) => {
      if (held === undefined) return onToken(text);
      held += text;
      if (held.length < minChars || (minChars > 0 && opensWithDenial(held))) return;
      const start = held.replace(/^[\s*`]+/, "");
      if (!REQUEST_MARKERS.some((marker) => marker.startsWith(start.slice(0, marker.length)))) flush();
    },
  };
}

/** What {@link answerBySearching} needs from its caller. */
export interface SearchAnswerSteps {
  /** The answer instructions. */
  system: string;
  /** The passages closest to the question, rendered for the prompt. */
  passages: string;
  /** Render the requested documents. */
  read(files: string[]): string;
  /** Called once, when what the answer uses is final and before any of it is streamed. */
  onReady(): void;
  onToken?: (text: string) => void;
  /** What the answer can name. Given, a name of a document that does not exist is put right. */
  known?: KnownNames;
  callModel: CallModel;
}

/** A function that runs `action` on its first call only. */
function once(action: () => void): () => void {
  let done = false;
  return () => {
    if (!done) action();
    done = true;
  };
}

/** One call for a reply that may be a request. Only an answer is streamed, or announced as ready. `isUnsearched` is set while nothing has been looked up. */
async function askOrLookUp(
  ask: (emit?: (text: string) => void) => Promise<string>,
  overview: CollectionOverview,
  onToken: SearchAnswerSteps["onToken"],
  announce: () => void,
  isUnsearched: boolean,
): Promise<{ reply: string; request?: LookupRequest; isRefused?: boolean }> {
  const gate = onToken ? holdRequests(onToken, announce, isUnsearched ? DENIAL_CHARS : 0) : undefined;
  const reply = await ask(gate?.onToken);
  const request = parseLookupRequest(reply, overview);
  if (request) return { reply, request };
  if (isUnsearched && opensWithDenial(reply)) return { reply, isRefused: true };
  if (gate) gate.flush();
  else announce();
  return { reply };
}

/** What a request asked for, ready to send. */
function lookUp({ terms, files, queries }: LookupRequest, { search }: CollectionOverview, steps: SearchAnswerSteps, table: TableSession | undefined): string[] {
  const found: string[] = [];
  if (table && queries.length > 0) found.push(table.lookUp(queries));
  if (terms.length > 0) found.push(`Search results:\n${search.find(terms)}`);
  if (files.length > 0) found.push(`Documents in full:\n${steps.read(files)}`);
  return found.length > 0 ? found : [NOTHING_NAMED];
}

/** Put right the documents an answer names that do not exist. What was already shown gets a note. */
async function checkNames(question: string, answer: string, { known, onToken }: SearchAnswerSteps, ask: (request: string) => Promise<string>): Promise<string> {
  const names = known ? unknownNames(answer, question, known) : [];
  if (!known || names.length === 0) return answer;
  const corrections = readCorrections(await ask(correctionRequest(names)), names, known.files);
  onToken?.(correctionNote(names, corrections));
  const unresolved = names.filter((name) => applyCorrections(name, corrections) === name);
  return `${applyCorrections(answer, corrections)}${unresolved.length > 0 ? correctionNote(unresolved, corrections) : ""}`;
}

/** Start using the tables of a collection, if it has any. */
function openTables({ search, files }: CollectionOverview): TableSession | undefined {
  return search.facts && openTableSession(search.facts, files);
}

/** Answer `question`, looking further first if the model asks for more. */
export async function answerBySearching(question: string, overview: CollectionOverview, steps: SearchAnswerSteps): Promise<string> {
  const table = openTables(overview);
  // Lists the answer only names are written out as it is streamed.
  const lines = table && steps.onToken ? table.stream(steps.onToken) : undefined;
  const onToken = lines?.onToken ?? steps.onToken;
  // A reply that turns into a request after streaming began would otherwise be announced twice.
  const announce = once(steps.onReady);
  const system = sharedPrompt(steps.system, overview);
  // Each lookup is added after what was already sent, so a provider can reuse that part from its cache.
  const messages: Message[] = [
    { role: "user", content: `${searchIntroduction(overview, table)}Closest passages:\n${steps.passages}\n\n${overview.search.facts ? TABLE_REMINDER : ""}${LOOKUP_RULES}\n\nQuestion: ${question}` },
  ];
  const ask = (emit?: (text: string) => void): Promise<string> => {
    table?.notice(messages.at(-1)?.content ?? "");
    return steps.callModel({ system, messages: [...messages], onToken: emit });
  };

  const finish = async (answer: string): Promise<string> => {
    lines?.flush();
    return checkNames(question, table?.expand(answer) ?? answer, steps, (request) => {
      messages.push({ role: "assistant", content: answer }, { role: "user", content: request });
      return ask();
    });
  };

  for (let lookup = 1; lookup <= MAX_LOOKUPS; lookup++) {
    const { reply, request, isRefused } = await askOrLookUp(ask, overview, onToken, announce, lookup === 1);
    if (!request && !isRefused) return finish(reply);
    const found = request ? lookUp(request, overview, steps, table) : [SEARCH_BEFORE_DENIAL];
    if (lookup === MAX_LOOKUPS) found.push(ANSWER_NOW);
    messages.push({ role: "assistant", content: reply }, { role: "user", content: found.join("\n\n") });
  }
  announce();
  return finish(await ask(onToken));
}
