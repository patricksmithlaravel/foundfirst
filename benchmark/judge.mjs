// Checks the answers against the documents and the answer key. The judge sees all answers to one question together, shuffled and without names.
//
//   node benchmark/judge.mjs [--docs <folder>] [--questions <file>] [--results <file>] [--out <file>] [--reference <file>]
//
// The judge reads every document. For a collection that is too large for that, --reference gives a file it reads instead;
// it then also gets the documents whose names appear in the question, the key or an answer.
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { query, SYSTEM_PROMPT_DYNAMIC_BOUNDARY } from "@anthropic-ai/claude-agent-sdk";

const here = import.meta.dirname;
const { values: options } = parseArgs({
  options: {
    docs: { type: "string", default: path.join(here, "documents") },
    questions: { type: "string", default: path.join(here, "questions.json") },
    results: { type: "string", default: path.join(here, "results.json") },
    out: { type: "string", default: path.join(here, "verdicts.json") },
    reference: { type: "string" },
    model: { type: "string", default: "claude-opus-5-6" },
    workers: { type: "string", default: "8" },
  },
});
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const documents = fs.readdirSync(options.docs).sort().map((name) => ({ name, text: fs.readFileSync(path.join(options.docs, name), "utf8") }));
const print = (list) => list.map(({ name, text }) => `--- ${name} ---\n${text}`).join("\n\n");
const truth = options.reference ? fs.readFileSync(options.reference, "utf8") : print(documents);
const CORPUS = `You check answers written by different assistants. They answered from the documents below, which are the only truth.\n\nDOCUMENTS\n${truth}\nEND OF DOCUMENTS`;
const RULES = `For each numbered answer, compare it with the known correct answer and the documents. Report only real errors:
- "main": the answer to the question itself is wrong, missing, or an incomplete list or count;
- "side": the question is answered correctly but another statement is plainly false.
A claim that something is not recorded is an error if the documents plainly record it ("main" if it is the answer). Do not report style, extra correct detail, wording that means the same, how documents are cited, honest notes about limits, a date one day earlier than the printed one in an accident report (printed times are UTC), or a statement you cannot check. An answer that says its list may be incomplete, and is, is still "main".
If the known correct answer itself is contradicted by the documents, judge by the documents and add "key":"what is wrong with the key".
Reply with only JSON: [{"n":1,"error":null},{"n":2,"error":"main"|"side","why":"short reason"}]`;

const questions = readJson(options.questions);
const results = readJson(options.results);
const verdicts = [];

/** Documents to add when the judge has not read them all: those named most often in the texts. */
function mentioned(texts) {
  const all = texts.join(" ").toLowerCase();
  return documents
    .map((document) => ({ ...document, count: all.split(path.parse(document.name).name.toLowerCase()).length - 1 }))
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)
    .map(({ name, text }) => ({ name, text: text.slice(0, 9000) }));
}

async function complete(prompt) {
  const systemPrompt = [CORPUS, SYSTEM_PROMPT_DYNAMIC_BOUNDARY, RULES];
  const env = { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
  for await (const message of query({ prompt, options: { systemPrompt, model: options.model, tools: [], maxTurns: 1, settingSources: [], persistSession: false, env } })) {
    if (message.type === "result") return message.result ?? "";
  }
  return "";
}

async function judge(question) {
  const key = question.key ?? question.truth;
  const answers = results.filter(({ id }) => id === question.id).map((result) => ({ result, order: Math.random() })).sort((a, b) => a.order - b.order).map(({ result }) => result);
  const extra = options.reference ? `FULL DOCUMENTS\n${print(mentioned([key, question.q, ...answers.map(({ answer }) => answer)]))}\n\n` : "";
  const prompt = `Question: ${question.q}\nKnown correct answer: ${key}\n\n${extra}${answers.map(({ answer }, index) => `ANSWER ${index + 1}\n${answer || "(empty)"}`).join("\n\n")}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const reply = await complete(prompt);
      const list = JSON.parse(reply.slice(reply.indexOf("["), reply.lastIndexOf("]") + 1));
      if (list.length !== answers.length) continue;
      verdicts.push(...list.map(({ n, error, why, key: wrongKey }) => ({ id: question.id, arm: answers[n - 1].arm, time: answers[n - 1].time, error: error ?? null, why, key: wrongKey })));
      return;
    } catch (error) {
      if (attempt === 3) console.log(question.id, String(error).slice(0, 200));
    }
  }
  console.log(`No verdict on ${question.id}`);
}

// The first question goes alone, so that the others can read the documents from the cache.
const queue = questions.filter(({ id }) => results.some((result) => result.id === id));
await judge(queue.shift());
await Promise.all(Array.from({ length: Number(options.workers) }, async () => {
  while (queue.length > 0) await judge(queue.shift());
}));
const keyOf = ({ id, arm, time }) => `${id} ${arm} ${time}`;
verdicts.sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
fs.writeFileSync(options.out, `${JSON.stringify(verdicts, null, 1)}\n`);

for (const arm of new Set(verdicts.map((verdict) => verdict.arm))) {
  const own = verdicts.filter((verdict) => verdict.arm === arm);
  console.log(`${arm}: ${own.filter(({ error }) => error !== "main").length} of ${own.length} right, ${own.filter(({ error }) => error === "side").length} with a wrong side remark`);
}
for (const { id, arm, error, why, key } of verdicts.filter((verdict) => verdict.error || verdict.key)) console.log(`${id} ${arm} ${error ?? "ok"}: ${why ?? ""}${key ? ` KEY: ${key}` : ""}`);
