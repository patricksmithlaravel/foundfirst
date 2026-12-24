/** From the question to the answer that is shown, with a stand-in for the model. */
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { unknownNames } from "../src/answer/answer-names.js";
import { SEARCH_BEFORE_DENIAL } from "../src/answer/unsearched-denial.js";
import { ask, readFolder, type CallModel, type ModelRequest } from "../src/index.js";
import { SHARED_PROMPT_END, systemPrompt } from "../src/model.js";

const documents = Array.from({ length: 60 }, (_, index) => ({ file: `rep${100 + index}.md`, text: `# Report\n\nThe pump of ship ${index} failed. ${"It rained. ".repeat(100)}` }));

/** Ask with the model giving `replies` in turn, in small pieces. */
async function askWith(...replies: string[]): Promise<{ answer: string; shown: string; requests: ModelRequest[] }> {
  let shown = "";
  const requests: ModelRequest[] = [];
  const model: CallModel = async (request) => {
    const reply = replies[requests.length];
    requests.push(request);
    for (const piece of reply.match(/[\s\S]{1,9}/g) ?? []) request.onToken?.(piece);
    return reply;
  };
  const answer = await ask("Which pump failed first?", documents, { model, onToken: (text) => (shown += text) });
  return { answer, shown, requests };
}
const lastSent = ({ messages }: ModelRequest): string => messages[messages.length - 1].content;

describe("a question about a large collection", () => {
  it("is answered in one call when the model needs nothing more", async () => {
    const { answer, shown, requests } = await askWith("That of ship 3 [[rep103.md]].");
    expect(requests).toHaveLength(1);
    expect(lastSent(requests[0])).toContain("Closest passages:\n");
    expect(shown).toBe(answer);
  });

  it("goes on with what the model asks for, which is never shown", async () => {
    const { shown, requests } = await askWith("SEARCH: ship 7\nNEED_PAGES: 8", "That of ship 7.");
    expect(lastSent(requests[1])).toContain('"ship 7": 1 of 60 documents');
    expect(lastSent(requests[1])).toContain("--- 8. rep107.md ---");
    expect(shown).toBe("That of ship 7.");
  });

  it("must be answered after four lookups", async () => {
    const { answer, requests } = await askWith(...Array.from({ length: 4 }, () => "NEED_PAGES: 999"), "Unknown.");
    expect(lastSent(requests[1])).toBe("[No document matches those numbers.]");
    expect(lastSent(requests[4])).toContain("Answer the question now.");
    expect(answer).toBe("Unknown.");
  });
});

describe("an answer that something is not recorded", () => {
  it("is not shown or accepted before a search", async () => {
    const { answer, shown, requests } = await askWith("The documents don't say which.", "SEARCH: pump", "That of ship 3 [[rep103.md]].");
    expect(answer).toBe("That of ship 3 [[rep103.md]].");
    expect(shown).toBe(answer);
    expect(lastSent(requests[1])).toBe(SEARCH_BEFORE_DENIAL);
    expect(lastSent(requests[2])).toContain("Search results:");
  });

  it("is accepted after one", async () => {
    const { answer, shown } = await askWith("SEARCH: first", "The documents don't say which.");
    expect(answer).toBe("The documents don't say which.");
    expect(shown).toBe(answer);
  });
});

describe("an answer that names a document that does not exist", () => {
  it("is put right, with a note where it was already shown", async () => {
    const { answer, shown } = await askWith("That of ship 3 [[rep903.md]].", "rep903.md = rep103.md");
    expect(answer).toBe("That of ship 3 [[rep103.md]].");
    expect(shown).toBe("That of ship 3 [[rep903.md]].\n\nCorrection: rep903.md should read rep103.");
  });

  it("says so when no document was meant", async () => {
    const { answer } = await askWith("See [[rep903.md]].", "rep903.md = none");
    expect(answer).toBe("See [[rep903.md]].\n\nCorrection: there is no document rep903.md.");
  });

  it("does not object to a file in a subfolder cited by its name alone", () => {
    expect(unknownNames("See [[pump.md]] and [[logs/pump.md]].", "", { files: ["logs/pump.md"], texts: [] })).toEqual([]);
  });
});

describe("a folder", () => {
  let root = "";
  beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "foundfirst-")); });
  afterEach(() => rm(root, { recursive: true }));

  it("is read with its subfolders, without hidden files, links, packages and empty files", async () => {
    for (const folder of ["logs", ".hidden", "node_modules"]) await mkdir(path.join(root, folder));
    for (const file of ["b.txt", "logs/a.md", ".hidden/x.md", ".secret.md", "node_modules/y.md", "photo.png"]) await writeFile(path.join(root, file), "One.\r\nTwo.");
    await writeFile(path.join(root, "empty.md"), " \n");
    await symlink(path.join(root, "b.txt"), path.join(root, "link.txt"));
    expect(await readFolder(root)).toEqual({ documents: [{ file: "b.txt", text: "One.\nTwo." }, { file: "logs/a.md", text: "One.\nTwo." }], skipped: ["photo.png"] });
  });

  it("that is small is sent whole", async () => {
    await writeFile(path.join(root, "pump.md"), "The pump failed in May.");
    const requests: ModelRequest[] = [];
    const files: string[] = [];
    const answer = await ask("When did it fail?", root, { model: async (request) => (requests.push(request), "In May [[pump.md]]."), onReady: (shown) => files.push(...shown) });
    expect(answer).toBe("In May [[pump.md]].");
    expect(files).toEqual(["pump.md"]);
    expect(requests[0].system).toContain("--- 1. pump.md ---\nThe pump failed in May.");
  });

  it("without documents is refused", async () => {
    await expect(ask("When?", root, { model: async () => "" })).rejects.toThrow("no documents");
  });
});

describe("systemPrompt", () => {
  it("marks a shared part only when it is long enough to be cached", () => {
    expect(systemPrompt(`Short.\n${SHARED_PROMPT_END}`, "CUT")).toBeTypeOf("string");
    const long = `${"x".repeat(5_000)}\n${SHARED_PROMPT_END}`;
    expect(systemPrompt(long, "CUT").slice(0, 2)).toEqual([long, "CUT"]);
  });
});
