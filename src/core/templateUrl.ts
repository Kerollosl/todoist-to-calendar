// Fallback when the Calendar API isn't available: a prefilled "create event"
// page (https://calendar.google.com/calendar/render?action=TEMPLATE…). Pure.
import { addDays } from "./time";

export interface TemplateInput {
  title: string;
  details: string;
  allDay: boolean;
  /** "YYYY-MM-DDTHH:MM" wall time, or "YYYY-MM-DD" when allDay. */
  start: string;
  /** Same format as start; inclusive for all-day. */
  end: string;
  /**
   * Zone of the wall times. Leave undefined to let Calendar read them in the
   * user's own Calendar time zone, which matches the grid they dropped onto.
   */
  timeZone?: string;
}

const compact = (value: string) => value.replace(/[-:]/g, "");

/**
 * Longest URL we hand to Calendar. The whole description travels in the query
 * string, and a long task list can outgrow what Google's servers accept in a
 * request line. Google publishes no figure; this stays well under the 8 KB that
 * web servers commonly allow (a cautious bound, not a measured one).
 */
export const MAX_TEMPLATE_URL = 6000;

/** Length of `text` once it is in a query string (a space is 1, a newline 3, "é" 6). */
const encodedLength = (text: string) => new URLSearchParams({ d: text }).toString().length - 2;

const leftOut = (lines: number) => `… ${lines} more line${lines === 1 ? "" : "s"} left out: too long for a prefilled event.`;

/** The longest start of `line` that fits `budget`, never ending inside a link or half a character. */
function cutLine(line: string, budget: number): string {
  let end = 0;
  let used = 0;
  for (const char of line) { // by code point, so a surrogate pair stays whole
    used += encodedLength(char);
    if (used > budget) break;
    end += char.length;
  }
  if (end === line.length) return line;
  // A link cut short points somewhere else: drop the whole word it sits in.
  const wordStart = line.slice(0, end).search(/\S+$/);
  if (wordStart >= 0 && /\S/.test(line[end] ?? "") && line.slice(wordStart).split(/\s/, 1)[0]!.includes("://")) end = wordStart;
  return line.slice(0, end).trimEnd();
}

/**
 * `details` cut to fit `budget` encoded characters. Whole lines are kept from the
 * top and the text says how many were left out, so nothing is cut silently and no
 * link or %-escape is cut in half. Only a first line that is too long by itself
 * is cut inside, at a word.
 */
export function fitDetails(details: string, budget: number): string {
  if (encodedLength(details) <= budget) return details;
  const lines = details.split("\n");
  for (let keep = lines.length - 1; keep >= 1; keep--) {
    const cut = [...lines.slice(0, keep), leftOut(lines.length - keep)].join("\n");
    if (encodedLength(cut) <= budget) return cut;
  }
  const tail = lines.length > 1 ? `\n${leftOut(lines.length - 1)}` : "";
  const head = cutLine(lines[0]!, budget - encodedLength(`…${tail}`));
  return `${head}…${tail}`;
}

export function buildTemplateUrl(input: TemplateInput): string {
  const dates = input.allDay
    ? `${compact(input.start)}/${compact(addDays(input.end, 1))}`
    : `${compact(input.start)}00/${compact(input.end)}00`;
  const params = new URLSearchParams({ action: "TEMPLATE", text: input.title, details: "", dates });
  if (!input.allDay && input.timeZone) params.set("ctz", input.timeZone);
  const base = "https://calendar.google.com/calendar/render?";
  params.set("details", fitDetails(input.details, MAX_TEMPLATE_URL - base.length - params.toString().length));
  return `${base}${params}`;
}
