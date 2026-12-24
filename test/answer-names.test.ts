/** Names of documents in answers, and answers that deny too early. */
import { describe, expect, it } from "vitest";
import { applyCorrections, correctionNote, readCorrections, unknownNames } from "../src/answer/answer-names.js";
import { opensWithDenial } from "../src/answer/unsearched-denial.js";

const known = { files: ["anc25la076.md", "anc24la003.md", "gate notes.md"], texts: ["Seat plan B12. See also ANC19LA001."] };

describe("unknownNames", () => {
  it.each([
    ["Two: [[anc24la003.md]] and [[anc25la084.md]].", ["anc25la084.md"]],
    ["ANC25LA084 was the second.", ["ANC25LA084"]],
    ["[[anc25la076]], ANC25LA076, ANC19LA001, seat B12, [[1. gate notes.md]], [[Gate notes.md|notes]]", []],
    ["[[gate log.md]]", ["gate log.md"]],
  ])("finds what does not exist in %j", (answer, names) => expect(unknownNames(answer, "", known)).toEqual(names));

  it("accepts what the question names", () => {
    expect(unknownNames("There is no ANC25LA099.", "What is anc25la099?", known)).toEqual([]);
  });
});

describe("corrections", () => {
  const corrections = readCorrections("anc25la084.md = anc25la076.md\n`gate log.md` = none\nanc24la003 = anc25la076", ["anc25la084.md", "gate log.md"], known.files);

  it("are taken only for the names asked about, and only to real files", () => {
    expect([...corrections]).toEqual([["anc25la084", "anc25la076"]]);
  });

  it("are put in the answer, and noted for one already shown", () => {
    expect(applyCorrections("ANC25LA084 [[anc25la084.md]] xanc25la084", corrections)).toBe("ANC25LA076 [[anc25la076.md]] xanc25la084");
    expect(correctionNote(["anc25la084.md", "gate log.md"], corrections)).toBe("\n\nCorrection: anc25la084.md should read anc25la076; there is no document gate log.md.");
  });
});

describe("opensWithDenial", () => {
  it.each([["The documents don't say when.", true], ["That is not recorded.", true], ["No information on this.", true], ["It failed in May [[pump.md]].", false], [`It failed in May. ${"It was wet. ".repeat(30)}They do not say why.`, false]])("reads %j", (answer, isDenial) => {
    expect(opensWithDenial(answer)).toBe(isDenial);
  });
});
