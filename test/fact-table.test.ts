/** The table of facts that a collection of similar documents shares, and the queries it answers. */
import { describe, expect, it } from "vitest";
import { buildFactTable, describeTable, type FactTable } from "../src/search/fact-table.js";
import { leadingNumber, sortableDate, unitOf } from "../src/search/fact-values.js";
import { questionQuery } from "../src/search/question-query.js";
import { queryTable, TableQueryError } from "../src/search/table-query.js";
import { normalise, type SearchableDocument } from "../src/search/text-search.js";

const CAUSES = ["Strong crosswind on landing.", "The pump ran dry.", "A gust lifted the wing.", "Soiled filter."];
const record = (index: number): SearchableDocument => ({
  number: index + 1,
  file: `r${index + 1}.md`,
  title: `r${index + 1}.md`,
  text: [
    "# Record", `Number: AB-${index + 1}`, `Date of work: 20${index < 10 ? 23 : 24}-0${(index % 9) + 1}-15, 10:00`,
    `- **Kind:** ${index % 4 === 0 ? "Glider" : "Balloon"}`, `- Hours: ${(index + 1) * 1_000 === 12_000 ? "12,000.5" : (index + 1) * 1_000} h`,
    ...(index === 3 ? [] : [`- Place: Town ${index % 6}, North`]), "Hurt: 1 minor, 2 serious", "",
    "## Cause", `The board finds the cause to be: ${CAUSES[index % 4]}`,
  ].join("\n"),
});
const records = Array.from({ length: 20 }, (_, index) => record(index));
const nameOf = ({ file = "" }: SearchableDocument): string => file;
const table = buildFactTable(records, nameOf) as FactTable;
const found = (query: string): number[] => queryTable(table, query).rows.map(({ number }) => number);

describe("buildFactTable", () => {
  it("makes a column of every shared label and section, and describes what it holds", () => {
    const text = describeTable(table);
    expect(text).toContain("Kind: Balloon 15, Glider 5");
    expect(text).toContain("Hours: number, 1000 h to 20000 h");
    expect(text).toContain("Place [in 19]: Town ");
    expect(text).toContain("Hurt serious: number, 2 to 2");
    expect(text).toEndWith("Passages: Cause");
  });

  it("names the few documents of another kind", () => {
    const notice = { number: 21, file: "notice.md", title: "notice.md — Correction to AB-3", text: "Correction to AB-3: the hours were 300." };
    expect(describeTable(buildFactTable([...records, notice], nameOf)!)).toEndWith("what the table says:\n21. notice.md — Correction to AB-3");
    expect(table.others).toEqual([]);
  });

  it("leaves out how every section begins", () => {
    expect(table.rows[1]!.values.get("cause")).toBe("The pump ran dry.");
  });

  it("reads two labels on one line", () => {
    const joined = records.map((document) => ({ ...document, text: document.text.replace(/\n- Place: /, "   **Place:** ") }));
    expect(describeTable(buildFactTable(joined, nameOf)!)).toBe(describeTable(table));
  });

  it("keeps a section that is written like a labelled line", () => {
    const short = records.map((document) => ({ ...document, text: document.text.replace("The board finds the cause to be", "Finding") }));
    const values = buildFactTable([...short.slice(1), { ...record(0), text: `${record(0).text}\nMore was said.` }].map((document, index) => ({ ...document, number: index })), nameOf);
    expect(values?.rows[0]!.values.get("finding")).toBe("The pump ran dry.");
  });

  it("makes no table of a few documents, of unlike ones, or of ones that share a page number", () => {
    expect(buildFactTable(records.slice(0, 5), nameOf)).toBeUndefined();
    expect(buildFactTable(records.map((document) => ({ ...document, text: "Prose about a pump." })), nameOf)).toBeUndefined();
    expect(buildFactTable(records.map((document) => ({ ...document, number: 1 })), nameOf)).toBeUndefined();
  });

  it.each([["1,200.5 hours", 1200.5], ["$3,000", 3000], ["-4 C", -4], ["2024-05-01", undefined], ["12/05", undefined], ["none", undefined]])("reads the number in %j", (value, number) => {
    expect(leadingNumber(value)).toBe(number);
  });
});

describe("dates and units", () => {
  it.each([["7 May 2024", "2024-05-07"], ["Tuesday, 3rd Sept. 2024", "2024-09-03"], ["May 7, 2024", "2024-05-07"], ["May 2024", "2024-05"], ["2024-05-07, 10:00", "2024-05-07, 10:00"], ["05/07/2024", undefined], ["pending", undefined]])("reads the date in %j", (value, date) => {
    expect(sortableDate(value)).toBe(date);
  });

  it.each([["12 hours", "hour"], ["1 hour", "hour"], ["1,250.00 EUR", "eur"], ["30%", "%"], ["1987", ""]])("reads the unit in %j", (value, unit) => {
    expect(unitOf(value)).toBe(unit);
  });

  it("compares dates however they are written, and says what it cannot compare", () => {
    const rewrite = (text: string): string => text.replace("2023-02-15, 10:00", "15 February 2023").replace("2023-03-15, 10:00", "last week").replace("5000 h", "50 min");
    const mixed = buildFactTable(records.map((document) => ({ ...document, text: rewrite(document.text) })), nameOf)!;
    expect(queryTable(mixed, "Date = 2023-02").rows.map(({ number }) => number)).toEqual([2]);
    expect(queryTable(mixed, "Date < 15 February 2023").rows.map(({ number }) => number)).toEqual([1, 10]);
    expect(describeTable(mixed)).toContain("Date of work: date, 2023-01-15, 10:00 to 2024-09-15, 10:00 (not comparable: last week)");
    expect(describeTable(mixed)).toContain("(MIXED UNITS, so do not add up or compare: h 18, min 2)");
  });
});

describe("queryTable", () => {
  it.each([
    ["Kind = glider", [1, 5, 9, 13, 17]],
    ["Kind = Glider; Date of work = 2024", [13, 17]],
    ["Date >= 2024-08", [17, 18]],
    ["Date of work <= 2023-02", [1, 2, 10]],
    ["Hours > 18,000", [19, 20]],
    ["Hours = 12000.5", [12]],
    ["Cause has wind or Cause has gust; Hours < 4000", [1, 3]],
    ["Cause has not wind or gust or pump; Kind != Glider; Hours < 9000", [4, 8]],
    ["Place missing", [4]],
    ["Number = AB-1*; Kind = Glider", [1, 13, 17]],
    ["Hours < 3000 or Hours > 19000", [1, 2, 20]],
    ["Hours <= 5000; Kind = Glider or Cause has gust", [1, 3, 5]],
    ["Hours > 2000 and Hours < 5000", [3, 4]],
    ["Kind = Glider | Hours < 6000 | show Place", [1, 5]],
    ["Cause has pump + dry; Hours < 7000", [2, 6]],
  ])("answers %j", (query, numbers) => expect(found(query)).toEqual(numbers));

  it("sorts, totals and counts", () => {
    expect(found("Hours > 17000 | sort Hours desc")).toEqual([20, 19, 18]);
    expect(queryTable(table, "Hours > 18000 | show Hours").text).toContain("Hours: total 39000, average 19500, lowest 19000, highest 20000, given in 2 of 2");
    expect(queryTable(table, "Hours <= 3000 | count by Kind, total Hours").text).toBe(queryTable(table, "Hours <= 3000 | show Hours | count by Kind").text);
    expect(queryTable(table, "Hours <= 3000 | count by Kind, total Hours").text).toContain("By Kind:\nBalloon: 2, Hours total 5000\nGlider: 1, Hours total 1000");
    expect(queryTable(table, "Hours <= 3000 | total Hours").text).toContain("Hours: total 6000");
    expect(queryTable(table, "all | count by Date").text).toBe("20 of 20 documents\nBy Date of work:\n2023: 10\n2024: 10");
    expect(queryTable(table, "Hours <= 11000 | count by month of Date").text).toStartWith("11 of 20 documents\nBy month of Date of work:\nJanuary: 2\nFebruary: 2\nMarch: 1");
  });

  it("says which rows were passed over because they lack the value", () => {
    const partial: FactTable = { others: [], columns: [{ name: "Place", kind: "short text", filled: 2 }, { name: "Hours", kind: "number", filled: 1 }], rows: [{ number: 1, name: "a.md", values: new Map([["place", "Nome"], ["hours", "7"]]) }, { number: 2, name: "b.md", values: new Map([["place", "Nome"]]) }, { number: 3, name: "c.md", values: new Map([["place", "Nome"], ["hours", "not taken"]]) }] };
    expect(queryTable(partial, "Place = Nome; Hours > 5").text).toContain("Not among them: 2 that meet the other conditions but give no usable Hours (b.md, c.md)");
    expect(queryTable(partial, "Place = Nome").text).not.toContain("Not among them");
  });

  it("tells a column called total from a sum that is asked for", () => {
    const priced: FactTable = { others: [], columns: [{ name: "Parts cost", kind: "number", filled: 1 }, { name: "Total cost", kind: "number", filled: 1 }], rows: [{ number: 1, name: "a.md", values: new Map([["parts cost", "2 EUR"], ["total cost", "9 EUR"]]) }] };
    expect(queryTable(priced, "all | show Total cost").text).toContain("Total cost: total 9,");
    expect(queryTable(priced, "all | show total Total cost").text).toContain("Total cost: total 9,");
    expect(queryTable(priced, "all | show total Parts cost").text).toContain("Parts cost: total 2,");
  });

  it("quotes a passage around the words searched for", () => {
    expect(queryTable(table, "Cause has gust; Hours < 4000 | show Place").text).toBe('1 of 20 documents\nDocument | Place | Cause\n3. r3.md | Town 2, North | "A gust lifted the wing."');
  });

  it.each(["Colour = red", "Kind > 3", "Hours > many", "Kind", "Kind =", "Kind = Glider | paint it", "Hours > 0 or many", "Hours > 1 and 2"])("says what is wrong with %j", (query) => {
    expect(() => queryTable(table, query)).toThrow(TableQueryError);
  });
});

describe("questionQuery", () => {
  const texts = records.map(({ text }) => normalise(text));
  it.each([
    ["Which gliders were worked on in 2024?", "Date of work = 2024; Kind = Glider | show Date of work"],
    ['Whose cause contains "gust"?', "Cause has gust | show Date of work"],
    ["Which records have Town 2 as their place?", "Place has town 2 | show Date of work"],
    ["What happened in March 2024?", "Date of work = 2024-03 | show Date of work"],
    ["Who wrote the records?", undefined],
  ])("reads %j", (question, query) => expect(questionQuery(question, table, texts)?.query).toBe(query));
});
