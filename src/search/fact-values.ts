/**
 * Read the numbers and dates in a document's labelled facts, however they are
 * written, so that they can be compared, sorted and added up.
 */

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** A month by name or by its first letters, as in `Sept.` */
const MONTH_NAME = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";

const DAY_FIRST = new RegExp(`^(?:[a-z]+,? )?(\\d{1,2})(?:st|nd|rd|th)?[ -]${MONTH_NAME}(?:,? (?=\\d{4})|-)(\\d{4}|\\d{2})(?!\\d)`, "i");
const MONTH_FIRST = new RegExp(`^(?:[a-z]+,? )?${MONTH_NAME} (?:(\\d{1,2})(?:st|nd|rd|th)?,? )?(\\d{4})(?!\\d)`, "i");
const YEAR_FIRST = /^\d{4}-\d{2}(?:-\d{2})?(?!\d)/;

/** A date in figures, such as `07.02.25` or `07/02/2025`. */
const IN_FIGURES = /^(\d{1,2})([./])(\d{1,2})\2(\d{4}|\d{2})(?![\d./]*\d)/;

/** Anything within a text that could be a date. */
const POSSIBLE_DATE = new RegExp(`(?<![\\d./-])(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[./]\\d{1,2}[./]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)? ${MONTH_NAME},? \\d{4}|${MONTH_NAME} \\d{1,2}(?:st|nd|rd|th)?,? \\d{4})(?!\\d)`, "gi");

/** A month with its year, such as `April 2025`, `Apr25` or `2025-04`. */
const MONTH_AND_YEAR = new RegExp(`(?<![a-z])(${MONTHS.map((name) => `${name.slice(0, 3)}(?:${name.slice(3)})?`).join("|")}|sept)(?:(?: \\d{1,2},)?[ _-]?(\\d{4})|[_-]?(\\d{2}))(?!\\d)|(?<!\\d)(\\d{4}-(?:0[1-9]|1[0-2]))(?!\\d)`, "gi");

/** Which comes first in dates such as `07/02/2025`, when that is known. */
export type DateOrder = "day" | "month" | undefined;

const MONTHS_IN_YEAR = 12;
const DAYS_IN_MONTH = 31;

/** The number a value starts with, such as 1200.5 for `1,200.5 hours`. */
export function leadingNumber(value: string): number | undefined {
  const match = /^[$€£]?(-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?)(?![\d\-/:.]*[\d/:])/.exec(value);
  return match ? Number(match[1].replaceAll(",", "")) : undefined;
}

/** What follows the number a value starts with, such as `hours`. */
export function unitOf(value: string): string {
  return /^[$€£]?-?[\d,.]*\d\s*([^\d\s(;,]*)/.exec(value)?.[1].toLowerCase().replace(/(?<=\p{L}{2})s$/u, "") ?? "";
}

/**
 * Work out from all the dates in `texts` whether the day or the month comes first
 * in those with slashes: a figure above 12 can only be a day.
 */
export function dayMonthOrder(texts: readonly string[]): DateOrder {
  let [dayFirst, monthFirst] = [false, false];
  for (const text of texts) {
    for (const [, first, second] of text.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})\/(?:\d{4}|\d{2})(?![\d/])/g)) {
      if (Number(first) > MONTHS_IN_YEAR) dayFirst = true;
      if (Number(second) > MONTHS_IN_YEAR) monthFirst = true;
    }
  }
  if (dayFirst === monthFirst) return undefined;
  return dayFirst ? "day" : "month";
}

/** Whether `figures` is a number from 1 to `last`. */
function isUpTo(last: number, figures: string): boolean {
  return Number(figures) >= 1 && Number(figures) <= last;
}

/** Read a date in figures. With dots the day comes first; with slashes that depends on `order`. */
function dateInFigures(value: string, order: DateOrder): string | undefined {
  const match = IN_FIGURES.exec(value);
  if (!match || (match[2] === "/" && !order)) return undefined;
  const [day, month] = match[2] === "/" && order === "month" ? [match[3], match[1]] : [match[1], match[3]];
  if (!isUpTo(MONTHS_IN_YEAR, month) || !isUpTo(DAYS_IN_MONTH, day)) return undefined;
  return [match[4].padStart(4, "20"), month.padStart(2, "0"), day.padStart(2, "0")].join("-");
}

/**
 * A date as `2024-05-07`, followed by whatever stood after it if it was already
 * written that way. `05/07/2024` is read only when `order` says which part is the
 * day, since it means different days to different writers.
 */
export function sortableDate(value: string, order?: DateOrder): string | undefined {
  if (YEAR_FIRST.test(value)) return value;
  const dayFirst = DAY_FIRST.exec(value);
  const monthFirst = dayFirst ? null : MONTH_FIRST.exec(value);
  const [day, month, year] = dayFirst ? dayFirst.slice(1) : [monthFirst?.[2], monthFirst?.[1], monthFirst?.[3]];
  if (month === undefined) return dateInFigures(value, order);
  const monthNumber = MONTHS.findIndex((name) => name.startsWith(month.toLowerCase())) + 1;
  return [year!.padStart(4, "20"), String(monthNumber).padStart(2, "0"), ...(day ? [day.padStart(2, "0")] : [])].join("-");
}

/** The month that `text` is about, as `2024-05`, when it names just one. */
export function monthWithin(text: string): string | undefined {
  const months = new Set([...text.matchAll(MONTH_AND_YEAR)].map(([, name, year, shortYear, figures]) =>
    figures ?? `${year ?? `20${shortYear}`}-${String(MONTHS.findIndex((month) => month.startsWith(name.slice(0, 3).toLowerCase())) + 1).padStart(2, "0")}`));
  return months.size === 1 ? [...months][0] : undefined;
}

/** The first full date anywhere in `text`. */
export function dateWithin(text: string, order?: DateOrder): string | undefined {
  for (const [date] of text.matchAll(POSSIBLE_DATE)) {
    const sortable = sortableDate(date, order);
    if (sortable !== undefined) return sortable;
  }
  return undefined;
}
