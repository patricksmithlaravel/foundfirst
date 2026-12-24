/**
 * The local search the model is offered: exact and wildcard terms, how much of
 * each document it quotes, and misspellings.
 */
import { describe, expect, it } from "vitest";
import { closeSpellings } from "../src/search/close-spelling.js";
import { searchText } from "../src/search/text-search.js";

const document = (number: number, title: string, text: string): { number: number; title: string; text: string } => ({ number, title, text });

describe("searchText", () => {
  const documents = [
    document(1, "Fenwick", "# Report\nSerial: AB-12\n## Cause\nThe pilot’s  fuel ran out."),
    document(2, "Gannet", "Serial: AB-7\nBuilt in 2032."),
    document(3, "Heron", "Serial: AB-12\nBuilt in 2027."),
  ];

  it("ignores case, quote style and spacing, and shows the section and the document's beginning", () => {
    expect(searchText(["PILOT'S FUEL"], documents)).toBe(
      "\"PILOT'S FUEL\": 1 of 3 documents\n1. Fenwick\n   begins: # Report / Serial: AB-12 / ## Cause / The pilot's fuel ran out.\n   [Cause] The pilot's fuel ran out.",
    );
    expect(searchText(["zebra"], documents)).toStartWith('"zebra": 0 of 3 documents');
  });

  it("needs every part of a joined term, wildcards included", () => {
    expect(searchText(["built + 20#7"], documents)).toStartWith('"built + 20#7": 1 of 3 documents\n3. Heron');
    expect(searchText(["built+ab-12"], documents)).toStartWith('"built+ab-12": 1 of 3 documents\n3. Heron');
    expect(searchText(["+", " "], documents)).not.toContain("Fenwick");
  });

  it("puts documents with all parts in one passage or section first, and still names the others", () => {
    const reports = [
      document(1, "A", "## Story\nFuel was fine.\n## Cause\nWind."),
      document(2, "B", "## Story\nCalm.\n## Cause\nThe fuel ran out."),
    ];
    const result = searchText(["fuel + cause"], reports);
    expect(result).toStartWith('"fuel + cause": 2 of 2 documents\nAll in one passage or section, 1:\n2. B');
    expect(result).toContain("In separate passages, 1:\n1. A");
  });

  it("lists the different matches of a wildcard term with their documents", () => {
    expect(searchText(["AB-#*"], documents)).toBe('"AB-#*": 2 different matches, each with the documents it is in\nAB-7: 2. Gannet\nAB-12: 1. Fenwick; 3. Heron');
  });

  it("matches a name with or without its apostrophe", () => {
    const documents = [document(1, "A", "Rust's Flying Service"), document(2, "B", "Rusts Flying Service"), document(3, "C", "Rust flying")];
    for (const term of ["rust's flying service", "Rusts flying service"]) expect(searchText([term], documents)).toStartWith(`"${term}": 2 of 3 documents`);
  });

  it("keeps the lowest and highest matches when a list is too long, and gives small results' room to it", () => {
    const readings = document(1, "A", Array.from({ length: 3_000 }, (_, index) => `Hours: ${index + 1}`).join("\n"));
    const result = searchText(["hours: #", "hours: #.#"], [readings]);
    expect(result).toStartWith('"hours: #.#": 0 different matches');
    expect(result).toContain("Hours: 1: 1");
    expect(result).toEndWith("Hours: 3000: 1");
    expect(result).toMatch(/\[\d+ more in between did not fit/);
    expect(result.length).toBeGreaterThan(14_000);
  });

  it("stays quick for a pattern with many wildcards", () => {
    const started = performance.now();
    expect(searchText(["a*a*a*a*a*b"], [document(1, "X", "a".repeat(100_000))])).toContain("0 different matches");
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("reads a # on its own as a number of any length", () => {
    const dated = [document(1, "A", "Date: 2023-04-03"), document(2, "B", "Date: April 22, 2023"), document(3, "C", "Date: 2023-04-7")];
    expect(searchText(["2023-04-#"], dated)).toStartWith('"2023-04-#": 2 different matches');
    expect(searchText(["april #, 2023"], dated)).toContain("April 22, 2023: 2. B");
    expect(searchText(["2023-0#-0#"], dated)).toStartWith('"2023-0#-0#": 1 different');
  });

  it("asks for other terms only when no term matched", () => {
    expect(searchText(["zebra", "qq-#"], documents)).toContain("Search again with shorter terms");
    expect(searchText(["zebra", "ab-#"], documents)).not.toContain("Search again");
  });

  it("treats other symbols as plain text", () => {
    expect(searchText(["(a.b) [c]"], [document(1, "X", "see (a.b) [c]"), document(2, "Y", "see (aXb) [c]")])).toStartWith('"(a.b) [c]": 1 of 2');
  });

  it("keeps both matches in a long line that is cut", () => {
    const long = Array.from({ length: 60 }, (_, index) => document(index, `D${index}`, `Probable cause: ${"x ".repeat(400)} flat light.`));
    expect(searchText(["probable cause + flat light"], long)).toMatch(/probable cause.*flat light/);
  });

  it("names every match when there are too many to quote", () => {
    const crowd = Array.from({ length: 4_000 }, (_, index) => document(index + 1, `Page ${index + 1}`, `fuel ${"x".repeat(500)}`));
    const some = searchText(["fuel"], crowd.slice(0, 200));
    expect(some.length).toBeLessThan(17_000);
    expect(some).toContain("200. Page 200");
    expect(searchText(["fuel"], crowd)).toContain("3999, 4000\nToo many to quote.");
    expect(searchText(["#*"], Array.from({ length: 4_000 }, (_, index) => document(index, "T", `${index}`)))).toContain("more in between did not fit");
  });

  it("does not repeat a quote for a second term", () => {
    expect(searchText(["fuel", "fuel ran"], documents)).toEndWith("Also, as quoted above: 1");
  });

  it("also searches for a misspelt form that occurs", () => {
    expect(searchText(["copper valley"], [document(1, "A", "Copper Valley Air"), document(2, "B", "Copper Calley Air")])).toContain('"copper calley": 1 of 2 documents');
  });
});

describe("closeSpellings", () => {
  const find = (term: string, text: string): string[] => closeSpellings([term], [text]);
  it.each(["copper calley air", "copper valey air", "copper vallley air", "copper vlaley air", "cooper valley air"])("finds %j", (text) => {
    expect(find("copper valley", text)).toEqual([text.replace(" air", "")]);
  });
  it("ignores other endings, numbers, short words and single words", () => {
    expect(find("copper valley", "copper valleys")).toEqual([]);
    expect(find("flight 123456", "flight 123457")).toEqual([]);
    expect(find("dry creek", "dry creak")).toEqual([]);
    expect(find("valley", "calley")).toEqual([]);
  });
});

describe("searchText in a long or wrapped document", () => {
  it("names every heading above a line, but not the document's title or a comment in code", () => {
    const log = document(1, "Log", "# Changelog\n## 1.2\n### Added\n```\n# a comment\n```\n- Quiet mode");
    expect(searchText(["quiet mode"], [log])).toEndWith("[1.2 > Added] - Quiet mode");
  });

  it("finds a phrase that was broken over two lines", () => {
    const manual = document(1, "Manual", "The tool keeps every one of its settings in a single project\nfile, which it reads at the start.");
    expect(searchText(["project file"], [manual])).toStartWith('"project file": 1 of 1 documents');
  });

  it("treats hyphens and spaces alike", () => {
    expect(searchText(["flat light"], [document(1, "A", "In flat-light conditions")])).toStartWith('"flat light": 1 of 1');
    expect(searchText(["R-44"], [document(1, "A", "An R44")])).toStartWith('"R-44": 1 of 1');
  });

  it("says how many matching lines it left out", () => {
    const repeated = document(1, "A", Array.from({ length: 10 }, (_, index) => `- pump ${index}`).join("\n"));
    expect(searchText(["pump"], [repeated])).toEndWith("(4 more matching lines in this document)");
  });
});
