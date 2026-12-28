// Calendar files (.ics) → events for the Calendar API. Pure: no DOM, no chrome.*.
// Runs in the service worker, so the parser is not loaded into every Calendar tab.
import ICAL from "ical.js";
import type { ImportEvent } from "../shared/types";
import { addDays, addMinutes, formatDayLabel, formatSlotLabel, isValidZone, toRfc3339, toWall, wallDiffMinutes, wallToUtcMs, zoneOffsetMinutes } from "./time";

/** Google's limit for a description is 8,192 characters. */
const MAX_DESCRIPTION = 8000;
const clip = (text: string) => (text.length > MAX_DESCRIPTION ? `${text.slice(0, MAX_DESCRIPTION - 1).trimEnd()}…` : text);

const pad = (n: number, width = 2) => String(n).padStart(width, "0");
const dateOf = (t: ICAL.Time) => `${pad(t.year, 4)}-${pad(t.month)}-${pad(t.day)}`;
const wallOf = (t: ICAL.Time) => `${dateOf(t)}T${pad(t.hour)}:${pad(t.minute)}`;
const compact = (value: string) => value.replace(/[-:]/g, "");

/** A wall time and the IANA zone it is in. `shifted`: only this one moment is right, not a repeat of it. */
interface Zoned {
  wall: string;
  zone: string;
  shifted?: boolean;
}

/** Why an event is left out; the text finishes "… left out: ". */
class LeftOut extends Error {}

/** "America/New_York", also from "/mozilla.org/20050126_1/America/New_York". */
function ianaName(tzid: string): string | null {
  const parts = tzid.split("/");
  for (let i = 0; i < parts.length; i++) {
    const name = parts.slice(i).join("/");
    if (/^[A-Za-z]/.test(name) && isValidZone(name)) return name;
  }
  return null;
}

/** Turns a file's times into IANA zones, which is all the Calendar API takes. */
class Zones {
  private readonly defined = new Map<string, ICAL.Timezone>();
  private readonly matched = new Map<string, string | null>();

  constructor(
    roots: readonly ICAL.Component[],
    private readonly home: string,
  ) {
    for (const root of roots) {
      for (const component of root.getAllSubcomponents("vtimezone")) {
        const tzid = component.getFirstPropertyValue("tzid");
        if (typeof tzid === "string") this.defined.set(tzid, new ICAL.Timezone(component));
      }
    }
  }

  resolve(time: ICAL.Time, tzid: string | undefined): Zoned {
    const wall = wallOf(time);
    if (time.zone === ICAL.Timezone.utcTimezone) return { wall, zone: "UTC" };
    if (!tzid) return { wall, zone: this.home }; // no zone in the file: the clock of the reader
    const name = ianaName(tzid);
    if (name) return { wall, zone: name };
    const zone = this.defined.get(tzid);
    if (!zone) throw new LeftOut(`the file doesn't define its time zone, ${tzid}`);
    const match = this.match(tzid, zone, time.year);
    if (match) return { wall, zone: match };
    return { wall: addMinutes(wall, -zone.utcOffset(time) / 60), zone: "UTC", shifted: true };
  }

  /** The real zone behind a made-up name ("Eastern Standard Time"): one with the same offsets all year. */
  private match(tzid: string, zone: ICAL.Timezone, year: number): string | null {
    const key = `${tzid} ${year}`;
    let found = this.matched.get(key);
    if (found === undefined) {
      const samples = Array.from({ length: 12 }, (_, month) => {
        const noon = new ICAL.Time({ year, month: month + 1, day: 15, hour: 12, minute: 0, second: 0, isDate: false }, ICAL.Timezone.localTimezone);
        const offset = zone.utcOffset(noon) / 60;
        return { offset, at: Date.UTC(year, month, 15, 12) - offset * 60_000 };
      });
      const fits = (name: string) => samples.every(({ offset, at }) => zoneOffsetMinutes(name, at) === offset);
      found = [this.home, ...Intl.supportedValuesOf("timeZone")].find(fits) ?? null;
      this.matched.set(key, found);
    }
    return found;
  }
}

const tzidOf = (property: ICAL.Property) => property.getParameter("tzid") as string | undefined;

/** RRULE, RDATE and EXDATE lines, with the zones Google knows. */
function recurrenceLines(component: ICAL.Component, allDay: boolean, start: Zoned, zones: Zones): string[] {
  const lines = component.getAllProperties("rrule").map((p) => `RRULE:${String(p.getFirstValue())}`);
  for (const name of ["rdate", "exdate"]) {
    for (const property of component.getAllProperties(name)) {
      for (const value of property.getValues()) {
        if (!(value instanceof ICAL.Time)) throw new LeftOut("it repeats in a way that can't be copied");
        const head = name.toUpperCase();
        if (allDay || value.isDate) {
          lines.push(`${head};VALUE=DATE:${compact(dateOf(value))}`);
          continue;
        }
        const tzid = tzidOf(property);
        const at = !tzid && value.zone !== ICAL.Timezone.utcTimezone ? { wall: wallOf(value), zone: start.zone } : zones.resolve(value, tzid);
        const stamp = `${compact(at.wall)}00`;
        lines.push(at.zone === "UTC" ? `${head}:${stamp}Z` : `${head};TZID=${at.zone}:${stamp}`);
      }
    }
  }
  return lines;
}

const UNITS: Record<string, string> = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" };

function describeRepeat(component: ICAL.Component): string {
  const rule = component.getFirstPropertyValue("rrule") as ICAL.Recur | null;
  if (!rule) return component.hasProperty("rdate") ? "Repeats" : "";
  const unit = UNITS[rule.freq];
  if (!unit) return "Repeats";
  return rule.interval > 1 ? `Repeats every ${rule.interval} ${unit}s` : `Repeats every ${unit}`;
}

/** The year is worth its room only outside this year and the next six months. */
function withYear(label: string, date: string, nowMs: number): string {
  const at = Date.parse(date);
  const soon = at > nowMs && at - nowMs < 183 * 86_400_000;
  if (soon || date.slice(0, 4) === new Date(nowMs).toISOString().slice(0, 4)) return label;
  return `${label} (${date.slice(0, 4)})`;
}

function describeWhen(event: Pick<ImportEvent, "allDay" | "start" | "startZone" | "end" | "endZone">, home: string, nowMs: number): string {
  if (event.allDay) {
    const last = addDays(event.end, -1);
    const first = formatDayLabel(event.start);
    return withYear(last > event.start ? `${first} – ${formatDayLabel(last)}` : `${first} · All day`, event.start, nowMs);
  }
  const atHome = (wall: string, zone: string) => {
    const at = wallToUtcMs(wall, zone);
    return new Date(at + zoneOffsetMinutes(home, at) * 60_000).toISOString().slice(0, 16);
  };
  const start = atHome(event.start, event.startZone);
  const minutes = Number(start.slice(11, 13)) * 60 + Number(start.slice(14, 16));
  const label = formatSlotLabel(start.slice(0, 10), minutes, wallDiffMinutes(start, atHome(event.end, event.endZone)));
  return withYear(label, start.slice(0, 10), nowMs);
}

function readEvent(component: ICAL.Component, zones: Zones, home: string, nowMs: number): ImportEvent {
  const startProperty = component.getFirstProperty("dtstart");
  const startTime = startProperty?.getFirstValue();
  if (!startProperty || !(startTime instanceof ICAL.Time)) throw new LeftOut("it has no start date");
  const endProperty = component.getFirstProperty("dtend");
  const endTime = endProperty?.getFirstValue();
  const duration = component.getFirstPropertyValue("duration");
  const minutes = duration instanceof ICAL.Duration ? Math.round(duration.toSeconds() / 60) : null;

  const text = (name: string) => String(component.getFirstPropertyValue(name) ?? "").trim();
  const allDay = startTime.isDate;
  let start: Zoned;
  let end: Zoned;
  if (allDay) {
    start = { wall: dateOf(startTime), zone: home };
    const last = endTime instanceof ICAL.Time ? dateOf(endTime) : addDays(start.wall, Math.max(1, Math.round((minutes ?? 0) / 1440)));
    end = { wall: last > start.wall ? last : addDays(start.wall, 1), zone: home };
  } else {
    start = zones.resolve(startTime, tzidOf(startProperty));
    end =
      endProperty && endTime instanceof ICAL.Time
        ? zones.resolve(endTime, tzidOf(endProperty))
        : { wall: addMinutes(start.wall, minutes ?? 60), zone: start.zone };
    if (wallToUtcMs(end.wall, end.zone) < wallToUtcMs(start.wall, start.zone)) end = start;
  }
  const recurrence = recurrenceLines(component, allDay, start, zones);
  if (recurrence.length && start.shifted) throw new LeftOut("it repeats in a time zone that isn't a standard one");

  const title = text("summary") || "Untitled event";
  const times = { allDay, start: start.wall, startZone: start.zone, end: end.wall, endZone: end.zone };
  return {
    ...times,
    key: `${text("uid") || title}|${startProperty.toICALString()}`,
    title,
    description: clip(text("description")),
    location: text("location"),
    recurrence,
    free: text("transp").toUpperCase() === "TRANSPARENT",
    when: describeWhen(times, home, nowMs),
    repeat: describeRepeat(component),
    startsAt: wallToUtcMs(allDay ? toWall(start.wall, 0) : start.wall, start.zone),
  };
}

export interface CalendarFile {
  events: ImportEvent[];
  /** What was left out and why, one line each. */
  notes: string[];
}

/** Every event of one file. `home` is the calendar's zone: for times without one, and for the labels. */
export function readCalendarFile(source: string, home: string, nowMs = Date.now()): CalendarFile {
  let roots: ICAL.Component[];
  try {
    const parsed = ICAL.parse(source) as unknown[];
    if (parsed.length === 0) throw new Error("empty");
    // One VCALENDAR is a component; several in a file are a list of them.
    roots = (Array.isArray(parsed[0]) ? parsed : [parsed]).map((jcal) => new ICAL.Component(jcal as ConstructorParameters<typeof ICAL.Component>[0]));
  } catch {
    return { events: [], notes: ["This isn't a valid calendar file."] };
  }
  const zones = new Zones(roots, home);
  const events = new Map<string, ImportEvent>();
  const notes: string[] = [];
  let changed = 0;
  let found = 0;
  for (const component of roots.flatMap((root) => root.getAllSubcomponents("vevent"))) {
    found++;
    if (String(component.getFirstPropertyValue("status")).toUpperCase() === "CANCELLED") continue;
    // One changed date of a series: only the series itself is added.
    if (component.hasProperty("recurrence-id")) {
      changed++;
      continue;
    }
    try {
      const event = readEvent(component, zones, home, nowMs);
      if (!events.has(event.key)) events.set(event.key, event);
    } catch (error) {
      const reason = error instanceof LeftOut ? error.message : "it couldn't be read";
      notes.push(`“${String(component.getFirstPropertyValue("summary") ?? "Untitled event")}” is left out: ${reason}.`);
    }
  }
  if (changed) notes.push(`${changed} changed date${changed === 1 ? "" : "s"} of a repeating event left out.`);
  if (found === 0) notes.push("There are no events in this file.");
  return { events: [...events.values()], notes };
}

export interface ImportBody {
  id: string;
  summary: string;
  description: string;
  location: string;
  start: { date: string } | { dateTime: string; timeZone: string };
  end: { date: string } | { dateTime: string; timeZone: string };
  recurrence?: string[];
  transparency?: "transparent";
}

/** The events.insert body. All-day `end` is already exclusive, as in the file. */
export function importBody(event: ImportEvent, id: string): ImportBody {
  const time = (wall: string, zone: string) => (event.allDay ? { date: wall } : { dateTime: toRfc3339(wall, zone), timeZone: zone });
  return {
    id,
    summary: event.title,
    description: event.description,
    location: event.location,
    start: time(event.start, event.startZone),
    end: time(event.end, event.endZone),
    ...(event.recurrence.length ? { recurrence: event.recurrence } : {}),
    ...(event.free ? { transparency: "transparent" as const } : {}),
  };
}
