/**
 * Catch an answer that says something is not recorded before anything was
 * searched for. The first message holds only a sample of a large collection, so
 * such an answer says nothing about the documents.
 */

/** How answers say that something is not there. */
const DENIAL = new RegExp(
  [
    "\\b(?:do|does|did)(?:n[\u2019']t| not) (?:\\w+ )?(?:say|state|give|record|mention|contain|include|specify|name|show|document|answer|list|provide|cover|explain|have)",
    "\\b(?:is|are|was)(?:n[\u2019']t| not) (?:\\w+ )?(?:recorded|stated|given|mentioned|documented|specified|listed|covered|in the documents)",
    "\\bno (?:information|record|mention|document|answer)",
    "\\bnot enough information",
    "\\bnothing in the documents",
    "\\bcan(?:n[o\u2019']t|not) (?:be determined|tell|say|determine|give|find)",
  ].join("|"),
  "i",
);

/** How much of an answer is looked at: what it says first is what it answers. */
export const DENIAL_CHARS = 260;

/** Whether an answer opens by saying that something is not recorded. */
export function opensWithDenial(answer: string): boolean {
  return DENIAL.test(answer.slice(0, DENIAL_CHARS));
}

/** Sent back once instead of accepting such an answer. */
export const SEARCH_BEFORE_DENIAL =
  "You have not searched yet, and what you were shown is only a sample. Before you say that something is not recorded, look for it under the other names, wordings and spellings the documents may use. Reply with the lines for that now, and nothing else.";
