/**
 * The connection to the model: one plain request at low effort, without tools.
 *
 * It goes through the Claude Agent SDK, which uses the Claude Code login on this
 * machine, or `ANTHROPIC_API_KEY` when that is set.
 */

import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";

/** One turn of the conversation. */
export interface Message {
  role: "user" | "assistant";
  content: string;
}

/** One request to the model. */
export interface ModelRequest {
  system: string;
  messages: Message[];
  /** Receives the reply in pieces as it is written. */
  onToken?: (text: string) => void;
}

/** Sends a request and returns the whole reply. Any model can be put behind this. */
export type CallModel = (request: ModelRequest) => Promise<string>;

/** Ends the part of the instructions that questions about one collection share, so that a provider can cache it. */
export const SHARED_PROMPT_END = "--- END OF SHARED PART ---";

/** Shortest shared part worth caching on its own, about 1,000 tokens. */
const MIN_CACHEABLE_CHARS = 4_000;

/** The SDK reports an error when this is reached, so it must be above the one turn a reply takes. */
const MAX_TURNS = 4;

/** Keeps an agent model from announcing what it is about to do. */
const OUTPUT_ONLY = "Respond with only the requested content — no preamble, explanation, or sign-off.";

/** The parts of an SDK message that are read here. */
interface StreamMessage {
  type: string;
  subtype?: string;
  result?: string;
  errors?: string[];
  event?: { type: string; delta?: { type: string; text?: string } };
}

/** The system prompt, cut after a shared part that is long enough to be cached across questions. */
export function systemPrompt(system: string, boundary: string): string | string[] {
  const at = system.lastIndexOf(SHARED_PROMPT_END);
  const end = at + SHARED_PROMPT_END.length;
  if (at < 0 || end < MIN_CACHEABLE_CHARS) return `${system}\n\n${OUTPUT_ONLY}`;
  return [system.slice(0, end), boundary, `${system.slice(end)}\n\n${OUTPUT_ONLY}`];
}

/** A conversation as one message with a block per turn, so that a follow-up reuses what was already sent from the cache. */
function promptOf(messages: Message[]): string | AsyncIterable<SDKUserMessage> {
  if (messages.length === 1) return messages[0].content;
  const content = messages.map(({ role, content: text }) => ({ type: "text" as const, text: role === "assistant" ? `[You replied]\n${text}` : text }));
  return (async function* () {
    yield { type: "user" as const, message: { role: "user" as const, content }, parent_tool_use_id: null, session_id: "" };
  })();
}

/** Ask a Claude model, by its model ID. */
export function claude(model: string): CallModel {
  return async ({ system, messages, onToken }) => {
    const { query, SYSTEM_PROMPT_DYNAMIC_BOUNDARY } = await import("@anthropic-ai/claude-agent-sdk");
    const response = query({
      prompt: promptOf(messages),
      options: {
        model,
        effort: "low",
        systemPrompt: systemPrompt(system, SYSTEM_PROMPT_DYNAMIC_BOUNDARY),
        maxTurns: MAX_TURNS,
        tools: [],
        allowedTools: [],
        // Personal and project instructions must not shape the answer, and nothing is kept.
        settingSources: [],
        persistSession: false,
        env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", ...process.env },
        includePartialMessages: onToken !== undefined,
      },
    });
    for await (const raw of response) {
      const message = raw as StreamMessage;
      const { event } = message;
      if (event?.type === "content_block_delta" && event.delta?.type === "text_delta") onToken?.(event.delta.text ?? "");
      if (message.type !== "result") continue;
      if (message.subtype === "success") return message.result ?? "";
      throw new Error(`The model call failed: ${message.errors?.join("; ") || message.subtype || "unknown error"}`);
    }
    throw new Error("The model call ended without a reply.");
  };
}
