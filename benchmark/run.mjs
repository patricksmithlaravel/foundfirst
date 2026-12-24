// Asks every question of FoundFirst, and of Claude alone with tools to read and search the same files.
// All askings share one shuffled queue, so both work under the same conditions. This uses your Claude plan or API credit.
//
//   node benchmark/run.mjs [--docs <folder>] [--questions <file>] [--out <file>] [--model <id>]
//                          [--arms foundfirst,claude-alone] [--times 1] [--workers 6]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { query } from "@anthropic-ai/claude-agent-sdk";

const here = import.meta.dirname;
const { values: options } = parseArgs({
  options: {
    docs: { type: "string", default: path.join(here, "documents") },
    questions: { type: "string", default: path.join(here, "questions.json") },
    out: { type: "string", default: path.join(here, "results.json") },
    model: { type: "string", default: "claude-sonnet-5-6" },
    arms: { type: "string", default: "foundfirst,claude-alone" },
    times: { type: "string", default: "1" },
    workers: { type: "string", default: "6" },
  },
});
const docs = path.resolve(options.docs);
const logs = fs.mkdtempSync(path.join(os.tmpdir(), "foundfirst-bench-"));

/** Dollars per million tokens: input, cache write (5 minutes), cache read, output. */
const PRICES = {
  "claude-sonnet-5-6": [2, 2.5, 0.1, 10],
  "claude-sonnet-5-5": [2, 2.5, 0.1, 10],
  "claude-haiku-5-5": [0.1, 0.125, 0.01, 0.5],
};
if (!PRICES[options.model]) throw new Error(`Add the prices of ${options.model} to run.mjs first.`);

/** The cost of one asking. What its first call read from the cache counts as written, as if the question were asked alone. */
function costOf(usages, firstRead) {
  const [input, write, read, output] = PRICES[options.model];
  const sum = (key) => usages.reduce((total, usage) => total + (usage[key] ?? 0), 0);
  const tokens = sum("inputTokens") * input + sum("cacheCreationInputTokens") * write + sum("cacheReadInputTokens") * read + sum("outputTokens") * output;
  return (tokens + firstRead * (write - read)) / 1e6;
}

/** The unchanged command, timed from its start to its end. */
function foundfirst(question, key) {
  return new Promise((done) => {
    const log = path.join(logs, key);
    const started = Date.now();
    const command = ["--import", path.join(here, "log-usage.mjs"), path.join(here, "../dist/cli.js"), question, "--quiet", "--dir", docs, "--model", options.model];
    const child = spawn(process.execPath, command, { env: { ...process.env, BENCH_LOG: log } });
    let answer = "";
    let errors = "";
    child.stdout.on("data", (text) => (answer += text));
    child.stderr.on("data", (text) => (errors += text));
    child.on("close", (code) => {
      const ms = Date.now() - started;
      const usages = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").flatMap((line) => Object.values(JSON.parse(line))) : [];
      done({ answer: answer.trim(), ms, calls: usages.length, cost: costOf(usages, usages[0]?.cacheReadInputTokens ?? 0), error: code ? errors.slice(-300) : undefined });
    });
  });
}

const TOOLS = ["Read", "Grep", "Glob"];
const INSTRUCTIONS =
  "You are a knowledge assistant. Answer the question using ONLY the documents provided. Cite documents by filename. If the documents don't contain enough information, say so. " +
  "The documents are the files in the current directory. Search and read them with your tools before answering. Do not look outside this directory. " +
  "Answer briefly: give what was asked and the facts that show it.";

/** The same model at the same effort, with tools instead of FoundFirst's search. */
async function claudeAlone(question) {
  const started = Date.now();
  const requests = new Map();
  const response = query({
    prompt: question,
    options: {
      systemPrompt: INSTRUCTIONS, model: options.model, effort: "low", maxTurns: 40, tools: TOOLS, allowedTools: TOOLS, cwd: docs,
      settingSources: [], persistSession: false, env: { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" },
    },
  });
  for await (const message of response) {
    if (message.type === "assistant") requests.set(message.message.id, message.message.usage);
    if (message.type !== "result") continue;
    const firstRead = [...requests.values()][0]?.cache_read_input_tokens ?? 0;
    const error = message.subtype === "success" ? undefined : message.subtype;
    return { answer: message.result ?? "", ms: Date.now() - started, calls: requests.size, cost: costOf(Object.values(message.modelUsage), firstRead), error };
  }
  throw new Error("No result.");
}

const ARMS = { foundfirst, "claude-alone": claudeAlone };
const arms = options.arms.split(",");
const questions = JSON.parse(fs.readFileSync(options.questions, "utf8"));
const jobs = questions.flatMap(({ id, q }) => arms.flatMap((arm) => Array.from({ length: Number(options.times) }, (_, index) => ({ id, q, arm, time: index + 1 }))));
const queue = jobs.map((job) => ({ job, order: Math.random() })).sort((a, b) => a.order - b.order).map(({ job }) => job);

const results = [];
async function work() {
  while (queue.length > 0) {
    const { id, q, arm, time } = queue.shift();
    const result = await ARMS[arm](q, `${id}-${arm}-${time}`).catch((error) => ({ answer: "", ms: 0, calls: 0, cost: 0, error: String(error).slice(0, 300) }));
    results.push({ id, arm, time, ...result });
  }
}
await Promise.all(Array.from({ length: Number(options.workers) }, work));
const keyOf = ({ id, arm, time }) => `${id} ${arm} ${time}`;
results.sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
fs.writeFileSync(options.out, `${JSON.stringify(results, null, 1)}\n`);

const mean = (numbers) => numbers.reduce((sum, number) => sum + number, 0) / numbers.length;
for (const arm of arms) {
  const own = results.filter((result) => result.arm === arm);
  const failed = own.filter(({ error, answer }) => error || !answer).length;
  console.log(`${arm}: ${own.length} askings, ${failed} failed, $${mean(own.map(({ cost }) => cost)).toFixed(4)}, ${(mean(own.map(({ ms }) => ms)) / 1000).toFixed(1)} s, ${mean(own.map(({ calls }) => calls)).toFixed(2)} model calls`);
}
