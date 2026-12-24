// Loaded with `node --import` before the unchanged command, to write each model call's token use to BENCH_LOG.
import { appendFileSync } from "node:fs";
import { registerHooks } from "node:module";

const SDK = "@anthropic-ai/claude-agent-sdk";
const PREFIX = "bench:";

globalThis.logModelCall = (message) => appendFileSync(process.env.BENCH_LOG, `${JSON.stringify(message.modelUsage)}\n`);

/** Stands in for the SDK and passes everything on, noting the token use of each result. */
const wrapperOf = (url) => `import * as sdk from ${JSON.stringify(url)};
export const SYSTEM_PROMPT_DYNAMIC_BOUNDARY = sdk.SYSTEM_PROMPT_DYNAMIC_BOUNDARY;
export async function* query(request) {
  for await (const message of sdk.query(request)) {
    if (message.type === "result") globalThis.logModelCall(message);
    yield message;
  }
}`;

registerHooks({
  resolve(specifier, context, next) {
    // The wrapper itself imports the SDK by its file URL, so only the command's own import gets here.
    if (specifier !== SDK) return next(specifier, context);
    return { url: PREFIX + next(specifier, context).url, shortCircuit: true };
  },
  load(url, context, next) {
    if (!url.startsWith(PREFIX)) return next(url, context);
    return { format: "module", shortCircuit: true, source: wrapperOf(url.slice(PREFIX.length)) };
  },
});
