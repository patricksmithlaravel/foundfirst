/** The `foundfirst` command. The answer goes to standard output, everything else to standard error. */

import { parseArgs } from "node:util";
import { ask, DEFAULT_MODEL, readFolder } from "./index.js";

const USAGE = `Ask a question about the Markdown and text files in a folder.

Usage: foundfirst "<question>" [options]

Options:
  -d, --dir <folder>   Folder with the documents, subfolders included (default: this one)
  -m, --model <id>     Claude model ID (default: FOUNDFIRST_MODEL, or ${DEFAULT_MODEL})
  -q, --quiet          Print only the answer
  -h, --help           Show this help`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      dir: { type: "string", short: "d", default: "." },
      model: { type: "string", short: "m", default: process.env.FOUNDFIRST_MODEL || DEFAULT_MODEL },
      quiet: { type: "boolean", short: "q", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const question = positionals.join(" ").trim();
  if (values.help) return console.log(USAGE);
  if (!question) throw new Error(`Give a question.\n\n${USAGE}`);

  const note = (text: string): void => { if (!values.quiet) console.error(text); };
  const { documents, skipped } = await readFolder(values.dir);
  if (documents.length === 0) throw new Error(`No Markdown or text files in ${values.dir}.`);
  note(`Searching ${documents.length} document(s)${skipped.length > 0 ? `; ${skipped.length} file(s) of other kinds skipped` : ""}.\n`);
  await ask(question, documents, { model: values.model, onToken: (text) => process.stdout.write(text) });
  process.stdout.write("\n");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
