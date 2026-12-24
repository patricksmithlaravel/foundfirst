/**
 * Follow the headings of a Markdown document line by line, so that a line taken
 * out of a long document still says where it was: under which version of a
 * changelog, or which command of a manual.
 */

/** Longest section name kept, since some documents make a heading of a sentence. */
const HEADING_CHARS = 80;

/** A line of this length may have been broken to fit a page; shorter ones end on purpose and longer ones are whole paragraphs. */
const WRAPPED_MIN_CHARS = 50;
const WRAPPED_MAX_CHARS = 120;

/** Lines that start something of their own: a heading, list item, table row, quote, tag or code fence. */
const STARTS_ANEW = /^\s*(?:#|[-*+] |\d+[.)] |\||>|<|```|~~~|---)/;

/** Lines that never continue on the next. */
const STANDS_ALONE = /^\s*(?:#|\||<|```|~~~|---)/;

/** Put sentences that were broken over several lines back on one, so that a phrase is found whole. */
export function unwrapLines(text: string): string[] {
  const lines: string[] = [];
  let isInCode = false;
  let lastPart = "";
  for (const line of text.split("\n")) {
    const continues = !isInCode && lastPart.length >= WRAPPED_MIN_CHARS && lastPart.length <= WRAPPED_MAX_CHARS
      && line.trim() !== "" && !STANDS_ALONE.test(lastPart) && !STARTS_ANEW.test(line);
    if (continues) lines[lines.length - 1] += ` ${line.trim()}`;
    else lines.push(line);
    if (/^\s*(?:```|~~~)/.test(line)) isInCode = !isInCode;
    lastPart = line;
  }
  return lines;
}

/** What a line is, and the section it belongs to. */
export interface PlacedLine {
  isHeading: boolean;
  /** The headings above the line, outermost first, without the document's own title when there is more. */
  section: string;
}

/** Returns a function to call with each line of one document in turn. */
export function sectionTracker(): (line: string) => PlacedLine {
  let headings: { level: number; name: string }[] = [];
  let section = "";
  let isInCode = false;
  return (line) => {
    if (/^\s*(?:```|~~~)/.test(line)) isInCode = !isInCode;
    const match = isInCode ? null : /^\s*(#{1,6}) +(.*)/.exec(line);
    if (match) {
      const level = match[1].length;
      headings = [...headings.filter((heading) => heading.level < level), { level, name: match[2].trim().slice(0, HEADING_CHARS) }];
      const below = headings.filter((heading) => heading.level > 1);
      section = (below.length > 0 ? below : headings).map(({ name }) => name).join(" > ");
    }
    return { isHeading: match !== null, section };
  };
}
