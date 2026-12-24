/**
 * Complete the dates and times in a table's lines from what stands around it.
 *
 * Logs often give a day by its number, by its weekday or once for several lines,
 * because a reader sees the month in the title and the date further up. A filter
 * on dates would pass over all of those lines, so they are filled in here.
 */

import { dateWithin, monthWithin, sortableDate, type DateOrder } from "./fact-values.js";

/** A column of days, by its heading. */
export const DAY_HEADING = /\b(?:date|day)\b/i;

const DAY_NUMBER = /^\d{1,2}$/;
const DAY_AND_MONTH = /^(?:[a-z]+,? )?\d{1,2}(?:st|nd|rd|th)?[ -][a-z]{3,}\.?$/i;
const TWELVE_HOUR_TIME = /^(\d{1,2})(?:[.:](\d{2}))?\s*([ap])\.?m\.?$/i;

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const WEEKDAY = /^(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?$/i;
const DAYS_IN_WEEK = 7;
const HOURS_PER_HALF_DAY = 12;

/** What stands above a table. */
export interface TableSurroundings {
  /** The heading right above it. */
  section: string;
  /** Texts that may say which month the document is about, the likeliest first: its title, its name, its first lines. */
  titles: string[];
  order: DateOrder;
}

/** The day of the week of a full date, such as `Saturday`. */
export function weekdayOf(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleString("en", { weekday: "long", timeZone: "UTC" });
}

/** A time such as `6.30pm` as `18:30`; anything else as it is. */
function clockTime(value: string): string {
  const match = TWELVE_HOUR_TIME.exec(value);
  if (!match) return value;
  const hours = (Number(match[1]) % HOURS_PER_HALF_DAY) + (match[3].toLowerCase() === "p" ? HOURS_PER_HALF_DAY : 0);
  return `${String(hours).padStart(2, "0")}:${match[2] ?? "00"}`;
}

/** The first `weekday` on or after `start`. */
function dayInWeek(start: string, weekday: string): string {
  const day = new Date(`${start}T00:00:00Z`);
  const wanted = WEEKDAYS.indexOf(weekday.slice(0, 3).toLowerCase());
  day.setUTCDate(day.getUTCDate() + ((wanted - day.getUTCDay() + DAYS_IN_WEEK) % DAYS_IN_WEEK));
  return day.toISOString().slice(0, 10);
}

/** Reads one cell of a column of days as a full date, or gives nothing when the surroundings do not settle it. */
function dayReader({ section, titles, order }: TableSurroundings): (cell: string) => string | undefined {
  const month = [section, ...titles].map(monthWithin).find(Boolean);
  const week = /\bweek\b/i.test(section) ? dateWithin(section, order) : undefined;
  return (cell) => {
    if (WEEKDAY.test(cell)) return week && dayInWeek(week, cell);
    if (!month) return undefined;
    if (DAY_NUMBER.test(cell)) return sortableDate(`${month}-${cell.padStart(2, "0")}`);
    return DAY_AND_MONTH.test(cell) ? sortableDate(`${cell.replace(/-/g, " ")} ${month.slice(0, 4)}`) : undefined;
  };
}

/** Fill in one column of days, in place: every cell must become a date, or the column stays as it was. */
function completeDays(lines: string[][], column: number, surroundings: TableSurroundings): void {
  const read = dayReader(surroundings);
  let above = "";
  const days = lines.map((line) => {
    // A day written once stands for the lines below it too.
    above = line[column] || above;
    return sortableDate(above) ?? read(above);
  });
  if (days.every((day) => day !== undefined)) lines.forEach((line, index) => { line[column] = days[index]!; });
}

/** Write the times and dates in a table's `lines` in full, and all in the same way. */
export function completeDates(headings: readonly string[], lines: readonly string[][], surroundings: TableSurroundings): string[][] {
  const completed = lines.map((line) => line.map((cell) => sortableDate(cell, surroundings.order) ?? clockTime(cell)));
  headings.forEach((heading, column) => {
    if (DAY_HEADING.test(heading)) completeDays(completed, column, surroundings);
  });
  return completed;
}
