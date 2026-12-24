/**
 * Check that every document an answer names exists.
 *
 * A model that copies a number such as `anc25la076` can get it wrong, and a
 * reader cannot see that. The files are known, so a name that is none of them,
 * and stands nowhere in the documents, is a slip that can be put right.
 */

/** A name in double brackets. */
const CITED = /\[\[([^\]|#\n]+)[^\]\n]*\]\]/g;

/** A run of letters, digits, hyphens and underscores that has both letters and digits. */
const CODE = /(?<![\p{L}\p{N}_-])(?=[\p{N}_-]*\p{L})(?=[\p{L}_-]*\p{N})[\p{L}\p{N}_-]+/gu;

/** A line with a correction, as in `anc25la084 = anc25la076`. */
const CORRECTION = /^[\s*`-]*(.+?)[\s*`]*=[\s*`]*(.+?)[\s*`]*$/;

/** The files an answer can name, and all the text it can take a code from. */
export interface KnownNames {
  files: readonly string[];
  texts: readonly string[];
}

/** A file name without its extension, or the number it is listed under, in lower case. */
function stemOf(name: string): string {
  return name.trim().replace(/^\d+\. /, "").toLowerCase().replace(/\.\w{1,5}$/, "");
}

/** How a code is built: `anc25la084` and `ANC24FA001` are both `aaa00aa000`. */
function shapeOf(code: string): string {
  return code.toLowerCase().replace(/\p{L}/gu, "a").replace(/\p{N}/gu, "0");
}

/** Names in `answer` that look like one of the files but are none, as they are written. */
export function unknownNames(answer: string, question: string, { files, texts }: KnownNames): string[] {
  // A file in a subfolder may be cited by its name alone.
  const stems = new Set(files.flatMap((file) => [stemOf(file), stemOf(file.slice(file.lastIndexOf("/") + 1))]));
  const shapes = new Set([...stems].filter((stem) => stem.match(CODE)?.[0] === stem).map(shapeOf));
  const cited = [...answer.matchAll(CITED)].map(([, name]) => name.trim());
  const coded = (answer.match(CODE) ?? []).filter((code) => shapes.has(shapeOf(code)));
  const isKnown = (name: string): boolean => {
    const stem = stemOf(name);
    return stems.has(stem) || question.toLowerCase().includes(stem) || texts.some((text) => text.toLowerCase().includes(stem));
  };
  const unknown = new Map([...coded, ...cited].filter((name) => !isKnown(name)).map((name) => [stemOf(name), name]));
  return [...unknown.values()];
}

/** Ask for the right name of each unknown one. */
export function correctionRequest(names: readonly string[]): string {
  return `Your answer names documents that do not exist: ${names.join(", ")}. For each, reply with one line such as "wrong name = right name", with the file name you meant, or "wrong name = none" if there is no such document. Write nothing else.`;
}

/** The corrections in a reply that name a real file, from wrong stem to right stem. */
export function readCorrections(reply: string, names: readonly string[], files: readonly string[]): Map<string, string> {
  const stems = new Map(files.map((file) => [stemOf(file), file.replace(/\.\w{1,5}$/, "")]));
  const wrong = new Set(names.map(stemOf));
  return new Map(reply.split("\n").flatMap((line): [string, string][] => {
    const match = CORRECTION.exec(line);
    const right = match && stems.get(stemOf(match[2].replace(/[[\]]/g, "")));
    const name = match && stemOf(match[1].replace(/[[\]]/g, ""));
    return name && right && wrong.has(name) ? [[name, right]] : [];
  }));
}

/** Put the right names in `answer`, in capitals where the wrong ones were. */
export function applyCorrections(answer: string, corrections: ReadonlyMap<string, string>): string {
  return [...corrections].reduce((text, [wrong, right]) => {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}_-])${wrong.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_-])`, "giu");
    return text.replace(pattern, (found) => (found === found.toUpperCase() ? right.toUpperCase() : right));
  }, answer);
}

/** What to add to an answer that was already shown with a wrong name in it. */
export function correctionNote(names: readonly string[], corrections: ReadonlyMap<string, string>): string {
  const parts = names.map((name) => {
    const right = corrections.get(stemOf(name));
    return right ? `${name} should read ${right}` : `there is no document ${name}`;
  });
  return `\n\nCorrection: ${parts.join("; ")}.`;
}
