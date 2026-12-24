/** Lists that an answer names and the program writes out. */
import { describe, expect, it } from "vitest";
import { openTableSession, type TableSession } from "../src/answer/answer-rows.js";
import type { FactTable } from "../src/search/fact-table.js";

const table: FactTable = {
  others: [],
  columns: [{ name: "Place", kind: "short text", filled: 3 }, { name: "Hours", kind: "number", filled: 4 }, { name: "Cause", kind: "passage", filled: 4 }],
  rows: [1, 2, 3, 4].map((number) => ({
    number,
    name: `r${number}.md`,
    values: new Map([...(number === 4 ? [] : [["place", `Town ${number}`] as const]), ["hours", `${number}0 h`], ["cause", "Rust."]]),
  })),
};

/** A session in which rows 2 to 4 are result 1. */
function sessionWithResult(): TableSession {
  const session = openTableSession([table]);
  expect(session.lookUp(["Hours > 10", "Colour = red"])).toMatch(/^Result 1, for Hours > 10:\n3 of 4 documents[\s\S]*Result 2, for Colour = red: not run\. There is no column "Colour"\. The columns are Place, Hours, Cause\.$/);
  return session;
}

/** What is shown when `text` arrives in pieces of `size` characters. */
function streamed(session: TableSession, text: string, size: number): string {
  let shown = "";
  const lines = session.stream((piece) => (shown += piece));
  for (let at = 0; at < text.length; at += size) lines.onToken(text.slice(at, at + size));
  lines.flush();
  return shown;
}

describe("a list line", () => {
  it("becomes the rows of an earlier result, counted, without the exceptions", () => {
    expect(sessionWithResult().expand("Rusty ones:\n\nROWS: result 1 except 3 | Place, total Hours, Cause, Colour\n\nDone."))
      .toBe("Rusty ones:\n\n**2 in total (Place — Hours):**\n\n1. Town 2 — 20 h — [[r2.md]]\n2. Place not given — 40 h — [[r4.md]]\n\n**Hours: 60 in total**\n\nDone.");
  });

  it("takes numbers and ranges, each once, and ignores unknown ones", () => {
    expect(openTableSession([table]).expand("**ROWS:** 3, 1-2, 2, 99")).toBe("**3 in total:**\n\n1. [[r3.md]]\n2. [[r1.md]]\n3. [[r2.md]]");
  });

  it("counts a query that did not run, as the model does", () => {
    const session = sessionWithResult();
    session.lookUp(["Hours = 40"]);
    expect(session.expand("ROWS: result 3")).toBe("**1 in total:**\n\n1. [[r4.md]]");
    expect(session.expand("ROWS: result 1 except result 3")).toBe("**2 in total:**\n\n1. [[r2.md]]\n2. [[r3.md]]");
    expect(session.expand("ROWS: result 2")).toBe("(This list could not be written out.)");
    expect(session.expand("ROWS: result 4")).toBe("**1 in total:**\n\n1. [[r4.md]]");
  });

  it("names documents when their numbers were shown and those of rows were not", () => {
    const session = openTableSession([{ ...table, isOfRecords: true }], ["a.md", "b.md", "c.md"]);
    session.notice("1. a.md: first\n--- 3. c.md ---");
    expect(session.expand("ROWS: 1, 3 | Place")).toBe("**2 in total:**\n\n1. [[a.md]]\n2. [[c.md]]");
    session.lookUp(["Place = Town 1"]);
    expect(session.expand("ROWS: 1 | Place")).toBe("**1 in total (Place):**\n\n1. Town 1 — [[r1.md]]");
  });

  it("takes numbers without a table's name from the table that showed them", () => {
    const other: FactTable = { ...table, rows: table.rows.map((row) => ({ ...row, name: `other-${row.name}` })) };
    const session = openTableSession([table, other]);
    session.lookUp(["B; Place = Town 1"]);
    expect(session.expand("ROWS: 1 | Place")).toBe("**1 in total (Place):**\n\n1. Town 1 — [[other-r1.md]]");
  });

  it("runs a query written in place of a list, and does not call an unreadable one empty", () => {
    const session = openTableSession([table]);
    expect(session.expand("ROWS: TABLE: Place = Town 1 | show Place")).toBe("**1 in total (Place):**\n\n1. Town 1 — [[r1.md]]");
    expect(session.expand("ROWS: Nonsense = 1 | Place")).toBe("(This list could not be written out.)");
    expect(session.expand("ROWS: 999 | Place")).toBe("(This list could not be written out.)");
  });

  it("reads numbers that were never shown as places in the last result, and others as rows", () => {
    const session = sessionWithResult();
    expect(session.expand("ROWS: 1")).toBe("**1 in total:**\n\n1. [[r2.md]]");
    expect(session.expand("ROWS: result 1, 1")).toBe("**1 in total:**\n\n1. [[r2.md]]");
    expect(session.expand("ROWS: 2, 4")).toBe("**2 in total:**\n\n1. [[r2.md]]\n2. [[r4.md]]");
    session.notice("3 documents\n1. r1.md begins: x");
    expect(session.expand("ROWS: 1")).toBe("**1 in total:**\n\n1. [[r1.md]]");
  });

  it.each(["B; Hours = 5", "from B; Hours = 5", "Table B: Hours = 5"])("takes the table that %j names, also for the list", (query) => {
    const other: FactTable = { ...table, isOfRecords: true, rows: [{ number: 1, name: "s.md", values: new Map([["hours", "5 h"]]) }] };
    const session = openTableSession([table, other]);
    expect(session.lookUp([query])).toContain("1 of 1 rows");
    expect(session.expand("ROWS: result 1 | Hours")).toContain("1. 5 h — [[s.md]]");
    expect(session.expand("ROWS: B; 1")).toContain("[[s.md]]");
    // Only this row 1 was shown, so it is the one meant.
    expect(session.expand("ROWS: 1")).toContain("[[s.md]]");
    expect(openTableSession([table, other]).expand("ROWS: 1")).toContain("[[r1.md]]");
  });

  it.each([1, 3, 7, 1_000])("is replaced in text that arrives %d characters at a time", (size) => {
    const answer = "- Two:\nROWS: 1, 2 | Place\nRow by row, ROWS: 1 stays.\n\nROWS: 3";
    const session = openTableSession([table]);
    expect(streamed(session, answer, size)).toBe(session.expand(answer));
  });
});
