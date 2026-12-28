import { describe, expect, it } from "vitest";
import { importBody, readCalendarFile } from "../src/core/ics";

const HOME = "America/New_York";
const NOW = Date.UTC(2026, 9, 1);
const file = (...blocks: string[][]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...blocks.flat(), "END:VCALENDAR"].join("\r\n");
const vevent = (...lines: string[]) => ["BEGIN:VEVENT", "UID:test", "SUMMARY:Dinner", ...lines, "END:VEVENT"];
const read = (...blocks: string[][]) => readCalendarFile(file(...blocks), HOME, NOW);
const only = (...lines: string[]) => {
  const { events, notes } = read(vevent(...lines));
  expect(notes).toEqual([]);
  expect(events).toHaveLength(1);
  return events[0]!;
};
const body = (...lines: string[]) => importBody(only(...lines), "id1");
/** US Central rules under any name. */
const central = (tzid: string) => [
  "BEGIN:VTIMEZONE", `TZID:${tzid}`,
  "BEGIN:DAYLIGHT", "DTSTART:20070311T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "TZOFFSETFROM:-0600", "TZOFFSETTO:-0500", "END:DAYLIGHT",
  "BEGIN:STANDARD", "DTSTART:20071104T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0600", "END:STANDARD",
  "END:VTIMEZONE",
];

describe("times", () => {
  it("keeps UTC at its moment and shows it on the calendar's clock", () => {
    const event = only("DTSTART:20261010T160000Z", "DTEND:20261010T173000Z");
    expect(event.when).toMatch(/^Sat, Oct 10 · 12:00\s–\s1:30\sPM$/);
    expect(importBody(event, "x")).toMatchObject({ start: { dateTime: "2026-10-10T16:00:00+00:00", timeZone: "UTC" }, end: { dateTime: "2026-10-10T17:30:00+00:00" } });
  });

  it("reads a time without a zone on the calendar's clock", () => {
    expect(body("DTSTART:20261010T120000", "DTEND:20261010T130000")).toMatchObject({ start: { dateTime: "2026-10-10T12:00:00-04:00", timeZone: HOME } });
  });

  it("keeps a named zone, defined in the file or not, and one at the end of a path", () => {
    for (const tzid of ["America/Chicago", "/mozilla.org/20050126_1/America/Chicago"]) {
      expect(body(`DTSTART;TZID=${tzid}:20261010T120000`, `DTEND;TZID=${tzid}:20261010T130000`)).toMatchObject({
        start: { dateTime: "2026-10-10T12:00:00-05:00", timeZone: "America/Chicago" },
        end: { dateTime: "2026-10-10T13:00:00-05:00", timeZone: "America/Chicago" },
      });
    }
  });

  it("keeps two zones apart, as for a flight", () => {
    expect(body("DTSTART;TZID=America/New_York:20261010T080000", "DTEND;TZID=America/Los_Angeles:20261010T110000")).toMatchObject({
      start: { dateTime: "2026-10-10T08:00:00-04:00", timeZone: "America/New_York" },
      end: { dateTime: "2026-10-10T11:00:00-07:00", timeZone: "America/Los_Angeles" },
    });
  });

  it("finds the real zone behind a made-up name, so repeats stay right when the clocks change", () => {
    const { events, notes } = read(central("Central Standard Time"), vevent("DTSTART;TZID=Central Standard Time:20270110T090000", "RRULE:FREQ=WEEKLY", "EXDATE;TZID=Central Standard Time:20270117T090000"));
    expect(notes).toEqual([]);
    const made = importBody(events[0]!, "x");
    expect(made.start).toMatchObject({ dateTime: "2027-01-10T09:00:00-06:00" });
    const { timeZone } = made.start as { timeZone: string };
    const summer = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(Date.UTC(2027, 6, 10, 14));
    expect(summer).toBe("09");
    expect(made.recurrence).toEqual(["RRULE:FREQ=WEEKLY", `EXDATE;TZID=${timeZone}:20270117T090000`]);
  });

  it("leaves out an event whose zone nobody knows, and only that one", () => {
    const { events, notes } = read(vevent("DTSTART;TZID=Nowhere:20261010T120000"), ["BEGIN:VEVENT", "UID:b", "SUMMARY:Fine", "DTSTART:20261010T120000Z", "END:VEVENT"]);
    expect(events.map((e) => e.title)).toEqual(["Fine"]);
    expect(notes).toEqual(["“Dinner” is left out: the file doesn't define its time zone, Nowhere."]);
  });
});

describe("length", () => {
  it("is an hour, or a day, when the file gives no end", () => {
    expect(body("DTSTART:20261010T120000Z")).toMatchObject({ end: { dateTime: "2026-10-10T13:00:00+00:00" } });
    expect(body("DTSTART;VALUE=DATE:20261010")).toMatchObject({ start: { date: "2026-10-10" }, end: { date: "2026-10-11" } });
  });

  it("follows DURATION", () => {
    expect(body("DTSTART:20261010T230000Z", "DURATION:PT2H30M")).toMatchObject({ end: { dateTime: "2026-10-11T01:30:00+00:00" } });
    expect(body("DTSTART;VALUE=DATE:20261010", "DURATION:P3D")).toMatchObject({ end: { date: "2026-10-13" } });
  });

  it("never ends before it starts", () => {
    expect(body("DTSTART:20261010T120000Z", "DTEND:20261010T110000Z")).toMatchObject({ end: { dateTime: "2026-10-10T12:00:00+00:00" } });
    expect(body("DTSTART;VALUE=DATE:20261010", "DTEND;VALUE=DATE:20261010")).toMatchObject({ end: { date: "2026-10-11" } });
  });
});

describe("labels", () => {
  it("name the last day of an all-day event, not the day after", () => {
    expect(only("DTSTART;VALUE=DATE:20261010", "DTEND;VALUE=DATE:20261011").when).toBe("Sat, Oct 10 · All day");
    expect(only("DTSTART;VALUE=DATE:20261010", "DTEND;VALUE=DATE:20261013").when).toBe("Sat, Oct 10 – Mon, Oct 12");
  });

  it("give the year only when it is not obvious", () => {
    expect(only("DTSTART;VALUE=DATE:20270105").when).toBe("Tue, Jan 5 · All day");
    expect(only("DTSTART;VALUE=DATE:20271010").when).toBe("Sun, Oct 10 · All day (2027)");
    expect(only("DTSTART;VALUE=DATE:20251010").when).toBe("Fri, Oct 10 · All day (2025)");
  });

  it("say how often it repeats", () => {
    expect(only("DTSTART:20261010T120000Z").repeat).toBe("");
    expect(only("DTSTART:20261010T120000Z", "RRULE:FREQ=WEEKLY").repeat).toBe("Repeats every week");
    expect(only("DTSTART:20261010T120000Z", "RRULE:FREQ=DAILY;INTERVAL=2").repeat).toBe("Repeats every 2 days");
  });
});

describe("repeats", () => {
  it("keep their rule, extra dates and skipped dates", () => {
    expect(body("DTSTART:20261010T120000Z", "RRULE:FREQ=DAILY;COUNT=5", "EXDATE:20261011T120000Z,20261012T120000Z", "RDATE:20261101T120000Z").recurrence).toEqual([
      "RRULE:FREQ=DAILY;COUNT=5",
      "RDATE:20261101T120000Z",
      "EXDATE:20261011T120000Z",
      "EXDATE:20261012T120000Z",
    ]);
    expect(body("DTSTART;VALUE=DATE:20261010", "RRULE:FREQ=YEARLY", "EXDATE;VALUE=DATE:20271010").recurrence).toEqual(["RRULE:FREQ=YEARLY", "EXDATE;VALUE=DATE:20271010"]);
  });

  it("read skipped dates without a zone on the event's own clock", () => {
    expect(body("DTSTART;TZID=America/Chicago:20261010T120000", "RRULE:FREQ=DAILY", "EXDATE:20261011T120000").recurrence).toContain("EXDATE;TZID=America/Chicago:20261011T120000");
  });

  it("leave changed dates out and say so", () => {
    const { events, notes } = read(vevent("DTSTART:20261010T120000Z", "RRULE:FREQ=DAILY"), vevent("DTSTART:20261012T150000Z", "RECURRENCE-ID:20261012T120000Z"));
    expect(events).toHaveLength(1);
    expect(notes).toEqual(["1 changed date of a repeating event left out."]);
  });
});

describe("a file", () => {
  it("loses cancelled and repeated copies of an event", () => {
    const { events } = read(vevent("DTSTART:20261010T120000Z"), vevent("DTSTART:20261010T120000Z"), vevent("DTSTART:20261011T120000Z", "STATUS:CANCELLED"));
    expect(events).toHaveLength(1);
  });

  it("keeps text, place and whether the time is free, and shortens a huge description", () => {
    const made = body("DTSTART:20261010T120000Z", "LOCATION:Main St\\, 5", "DESCRIPTION:Line one\\nLine two", "TRANSP:TRANSPARENT");
    expect(made).toMatchObject({ id: "id1", summary: "Dinner", location: "Main St, 5", description: "Line one\nLine two", transparency: "transparent" });
    expect(body("DTSTART:20261010T120000Z")).not.toHaveProperty("transparency");
    expect(body("DTSTART:20261010T120000Z", `DESCRIPTION:${"x".repeat(9000)}`).description).toMatch(/^x{7999}…$/);
  });

  it("may hold several calendars", () => {
    const { events } = readCalendarFile([file(vevent("DTSTART:20261010T120000Z")), file(vevent("DTSTART:20261011T120000Z"))].join("\r\n"), HOME, NOW);
    expect(events).toHaveLength(2);
  });

  it("that isn't a calendar, or has no events, says so", () => {
    expect(readCalendarFile("hello", HOME, NOW)).toEqual({ events: [], notes: ["This isn't a valid calendar file."] });
    expect(readCalendarFile("", HOME, NOW).notes).toEqual(["This isn't a valid calendar file."]);
    expect(read().notes).toEqual(["There are no events in this file."]);
  });
});
