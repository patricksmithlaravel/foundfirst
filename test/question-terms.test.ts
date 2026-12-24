/** The search made from the question's own words, before the first model call. */
import { describe, expect, it } from "vitest";
import { questionTerms } from "../src/search/question-terms.js";

/** Twelve lower-case reports that share a section name, with a few rarer words. */
const texts = Array.from({ length: 12 }, (_, index) => {
  const rare = ["wright air near nome on 2024-07-02", "a wind shear at take-off", "refuelling from cans"][index] ?? "";
  return `# report ${index}\nprobable cause\nthe pilot lost control ${rare}`;
});

describe("questionTerms", () => {
  it("keeps a name whole, without the ordinary words around it", () => {
    expect(questionTerms("How many accidents did Wright Air have?", texts)).toEqual(["wright air"]);
    expect(questionTerms("What crashed near Nome?", texts)).toEqual(["nome"]);
  });

  it("joins a rare word with a section the question names, and finds a compound written apart", () => {
    expect(questionTerms("Which probable cause names windshear?", texts)).toEqual(["wind shear + probable cause"]);
  });

  it("shortens a word that occurs only in another form", () => {
    expect(questionTerms("Which airplane was refuelled?", texts)).toEqual(["refuell"]);
  });

  it("looks for a named month in dates too, but not for the verb may", () => {
    expect(questionTerms("What happened in July 2024?", texts)).toEqual(["2024-07-##"]);
    expect(questionTerms("What may the pilot do?", texts)).toEqual([]);
  });

  it("returns nothing for words that most documents share", () => {
    expect(questionTerms("How often did a pilot lose control?", texts)).toEqual([]);
  });
});
