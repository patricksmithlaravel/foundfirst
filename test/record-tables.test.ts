/** Tables inside documents, put together so that their lines can be queried. */
import { describe, expect, it } from "vitest";
import { firstQueryFor, collectFacts } from "../src/search/collection-facts.js";
import { describeTable, type FactTable } from "../src/search/fact-table.js";
import { dateWithin, dayMonthOrder, sortableDate } from "../src/search/fact-values.js";
import { queryTable } from "../src/search/table-query.js";
import type { SearchableDocument } from "../src/search/text-search.js";

const LINES = [["Oak planks 2m", 5, "Hill & Son"], ["Planks oak 2m", 7, "Hill & Son"], ["Brass screws", 90, "Varne Metals"], ["Wood glue", 3, "Varne Metals"], ["Copper pipe", 11, "Varne Metals"], ["Paint tins", 2, "Hill & Son"]] as const;

/** A stock sheet of one yard; each yard has its own order, headings and way to write dates. */
function sheet(yard: "North" | "South", week: number, extra = ""): { file: string; text: string } {
  const isNorth = yard === "North";
  const day = String(week).padStart(2, "0");
  const lines = LINES.map(([item, count, supplier]) => (isNorth ? `| ${item} | ${count + week} | ${supplier} | ${day}/06/2031 |  |` : `| ${supplier} | **${item}** | ${count * 2} | 2031-07-${day} | ok |`));
  const heading = isNorth ? "| Item | Qty | Supplier | Expiry | Remarks |\n|---|---:|---|---|---|" : "| Supplier | Item | Quantity | Use by | Notes |\n|---|---|---|---|---|";
  const written = isNorth ? `Counted on ${day}/05/2031.` : `Counted on ${week} May 2031.`;
  return { file: `${yard} sheet ${week}${extra}.md`, text: `# ${yard} yard\n\n${written} A quiet week${extra}.\n\n${heading}\n${lines.join("\n")}\n\nThe gate sticks.` };
}

const number = (documents: { file: string; text: string }[]): SearchableDocument[] => documents.map((document, index) => ({ ...document, number: index + 1, title: document.file }));
const nameOf = ({ file = "" }: SearchableDocument): string => file;
const weeks = [11, 12, 13, 14, 15];
const sheets = number([...weeks.map((week) => sheet("North", week)), ...weeks.map((week) => sheet("South", week))]);
const [table] = collectFacts(sheets, nameOf) as [FactTable];

describe("tables of one kind", () => {
  it("become one, whatever their column order, headings and dates", () => {
    expect(table.rows).toHaveLength(60);
    const text = describeTable(table);
    expect(text).toContain("Document: North sheet *.md (5), South sheet *.md (5)");
    expect(text).toContain("Document date: date, 2031-05-11 to 2031-05-15");
    expect(text).toContain("Qty (also headed Quantity): number, 4 to 180");
    expect(text).toContain("Expiry (also headed Use by): date, 2031-06-11 to 2031-07-15");
    expect(text).toContain("Item: Brass screws, Copper pipe, Oak planks 2m, Paint tins, Planks oak 2m, Wood glue");
  });

  it("can be filtered, counted and added up by document", () => {
    const { text, rows } = queryTable(table, "Document date = 2031-05-12; Item has oak + planks | count by Document, total Qty");
    expect(rows).toHaveLength(4);
    expect(text).toContain("4 of 60 rows\nQty: total 60");
    expect(text).toContain("North sheet 12.md: 2, Qty total 36\nSouth sheet 12.md: 2, Qty total 24");
  });

  it("name the sheets that are versions of one another", () => {
    const [withCopy] = collectFacts(number([...sheets.map(({ file, text }) => ({ file: file ?? "", text })), sheet("North", 12, " CORRECTED")]), nameOf)!;
    expect(withCopy!.versions).toEqual(["North sheet 12.md and North sheet 12 CORRECTED.md"]);
    expect(table.versions).toEqual([]);
  });

  it("are left alone when few documents have them or their columns differ", () => {
    expect(collectFacts(sheets.slice(0, 4), nameOf)).toBeUndefined();
    const unlike = sheets.map((document, index) => ({ ...document, text: `| A${index}x | B${index}y | C${index}z |\n|---|---|---|\n${"| 1 | 2 | 3 |\n".repeat(9)}` }));
    expect(collectFacts(unlike, nameOf)).toBeUndefined();
  });
});

describe("logs that lean on what stands around them", () => {
  const WORKERS = ["Ada Lorne", "Bo Finch", "Cy Marl"];
  /** One month of one yard's log. Each yard writes its days in its own way. */
  const log = (yard: string, month: string, body: (worker: string, day: number) => string, above: string): { file: string; text: string } => ({
    file: `${yard}_${month}31.md`,
    text: `# ${yard} yard log ${month} 2031\n\n${above}${[1, 2, 3, 4, 5].map((day) => WORKERS.map((worker) => body(worker, day)).join("\n")).join("\n")}\n`,
  });
  const months = ["March", "April"];
  const logs = number([
    ...months.map((month) => log("Hill", month, (worker, day) => `| ${day} | ${worker} | 7.30am | ${day + 10} |`, "| Day | Worker | Start | Loads |\n|---|---|---|---|\n")),
    ...months.map((month) => log("Dock", month, (worker, day) => `| ${worker === WORKERS[0] ? `${day} ${month.slice(0, 3)}` : ""} | ${worker} | 07:30 | ${day + 10} |`, "| Date | Worker | Start | Loads |\n|---|---|---|---|\n")),
    ...months.map((month) => log("Mill", month, (worker, day) => `| ${["Mon", "Tue", "Wed", "Thu", "Fri"][day - 1]} | ${worker} | 07:30 | ${day + 10} |`, `## Week of ${month === "March" ? "3 March" : "7 April"} 2031\n\n| Day | Worker | Start | Loads |\n|---|---|---|---|\n`)),
  ]);
  const [joined] = collectFacts(logs, nameOf) as [FactTable];

  it("get the full date, weekday and time of each line", () => {
    expect(joined.rows).toHaveLength(90);
    expect(queryTable(joined, "Day = 2031-04-02").rows).toHaveLength(6);
    expect(queryTable(joined, "Weekday = Monday; Worker = Bo Finch").rows.map(({ name }) => name).sort()).toEqual(["Dock_March31.md", "Hill_March31.md", "Mill_April31.md", "Mill_March31.md"]);
    expect(queryTable(joined, "Start = 07:30").rows).toHaveLength(90);
  });
});

describe("the first query", () => {
  it.each([
    ["How many oak planks 2m were there on 12 May 2031?", "Document date = 2031-05-12; Item = Oak planks 2m or Planks oak 2m"],
    ["Who sells brass screws?", "Item = Brass screws"],
    ["Is the gate still sticking?", undefined],
  ])("reads %j", (question, query) => {
    expect(firstQueryFor(question, [table], [])?.query.split(" | ")[0]).toBe(query as string);
  });
});

describe("dates in figures", () => {
  it.each([["07.02.25", undefined, "2025-02-07"], ["07/02/2025", "day", "2025-02-07"], ["07/02/2025", "month", "2025-07-02"], ["07/02/2025", undefined, undefined], ["31.13.25", undefined, undefined], ["1.2.3.4", undefined, undefined]] as const)("reads %j with the %s first", (value, order, date) => {
    expect(sortableDate(value, order)).toBe(date);
  });

  it("finds which part is the day, unless the texts disagree", () => {
    expect(dayMonthOrder(["on 07/02/2025", "by 21/02/2025"])).toBe("day");
    expect(dayMonthOrder(["by 02/21/2025"])).toBe("month");
    expect(dayMonthOrder(["21/02/2025 and 02/21/2025"])).toBeUndefined();
  });

  it("finds the first full date in a text", () => {
    expect(dateWithin("Week 4, counted 3 March 2031 and again on 2031-03-05")).toBe("2031-03-03");
    expect(dateWithin("In March 2031, order 12-34-56")).toBeUndefined();
  });
});
