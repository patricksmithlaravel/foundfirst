/** What the model is shown of a collection before it is asked. */
import { describe, expect, it } from "vitest";
import { buildDocumentOverview, readDocuments } from "../src/search/document-overview.js";
import { searchText } from "../src/search/text-search.js";

const report = (index: number, body: string): { file: string; text: string } =>
  ({ file: `r${index}.md`, text: `# Final report\nNumber: AB-${index}\nPlace: Town ${index}\n\n## Cause\n${body}` });
const many = [...Array.from({ length: 60 }, (_, index) => report(index, "hay ".repeat(300))), report(60, "The needle broke.")];

describe("buildDocumentOverview", () => {
  it("shows a small collection whole", () => {
    const { whole, overview } = buildDocumentOverview("Which needle?", [report(1, "One."), report(2, "Two.")]);
    expect(whole).toContain("--- 2. r2.md ---\n# Final report\nNumber: AB-2");
    expect(overview).toBeUndefined();
  });

  it("searches a large one at once, and names documents by what sets them apart", () => {
    const { whole, overview, passages, files } = buildDocumentOverview("Which needle broke?", many);
    expect(whole).toBeUndefined();
    expect(overview?.listing.split("\n")[0]).toBe("61. r60.md — AB-60 · Town 60 · The needle broke.");
    expect(overview?.search.first).toContain('"needle broke": 1 of 61 documents');
    expect(passages).toContain("[Cause] The needle broke.");
    expect(files[0]).toBe("r60.md");
  });
});

describe("readDocuments", () => {
  it("shows short documents in full however many are asked for", () => {
    const logs = Array.from({ length: 8 }, (_, index) => ({ file: `log-${index}.md`, text: `# Log\n${"| 1 May | 20 |\n".repeat(400)}| last line ${index} |` }));
    const shown = readDocuments("How much in May?", logs, logs.map(({ file }) => file));
    expect(shown).not.toContain("only the parts closest");
    for (const index of logs.keys()) expect(shown).toContain(`| last line ${index} |`);
  });

  it("shows a long document as the parts closest to the question, and says so", () => {
    const long = { file: "log.md", text: `${"## Day\nQuiet watch.\n".repeat(3_000)}## Storm\nThe needle broke.` };
    const shown = readDocuments("When did the needle break?", [long, report(1, "One.")], ["log.md"]);
    expect(shown).toContain("(only the parts closest to the question, ");
    expect(shown).toContain("[Storm] The needle broke.");
    expect(shown.length).toBeLessThan(60_000);
    expect(readDocuments("x", [long], [])).toBe("[No document matches those numbers.]");
  });
});

describe("the name of an option", () => {
  it("is matched with its hyphens, while those between words stay optional", () => {
    const documents = ["Run it with --force.", "They used force.", "A stern-line snapped."].map((text, index) => ({ number: index + 1, title: `d${index + 1}.md`, text }));
    expect(searchText(["--force"], documents)).toContain("1 of 3 documents");
    expect(searchText(["force"], documents)).toContain("2 of 3 documents");
    expect(searchText(["stern line"], documents)).toContain("1 of 3 documents");
  });
});
