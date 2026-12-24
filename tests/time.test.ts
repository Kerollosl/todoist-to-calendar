import { describe, expect, it } from "vitest";
import {
  addDays,
  addMinutes,
  formatDayLabel,
  formatOffset,
  formatSlotLabel,
  isValidZone,
  nextQuarterHour,
  parseWall,
  toRfc3339,
  toWall,
  wallDiffMinutes,
  zoneOffsetMinutes,
} from "../src/core/time";

const norm = (s: string) => s.replace(/[  ]/g, " ");

describe("wall-time arithmetic", () => {
  it("builds wall times from a date and minutes, rolling over midnight", () => {
    expect(toWall("2026-11-19", 840)).toBe("2026-11-19T14:00");
    expect(toWall("2026-11-19", 1440 + 30)).toBe("2026-11-20T00:30");
  });
  it("adds minutes and days across month and year ends", () => {
    expect(addMinutes("2026-11-19T23:30", 45)).toBe("2026-11-20T00:15");
    expect(addMinutes("2026-12-31T23:45", 30)).toBe("2027-01-01T00:15");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });
  it("ignores DST because wall time has no zone", () => {
    expect(addMinutes("2026-03-08T01:30", 60)).toBe("2026-03-08T02:30");
    expect(wallDiffMinutes("2026-11-19T14:00", "2026-11-19T14:45")).toBe(45);
  });
  it("validates wall times", () => {
    expect(parseWall("2026-11-19T14:00")).toEqual({ y: 2026, m: 11, d: 19, h: 14, mi: 0 });
    expect(parseWall("2026-02-30T10:00")).toBeNull();
    expect(parseWall("2026-11-19T24:00")).toBeNull();
    expect(parseWall("nope")).toBeNull();
  });
});

describe("toRfc3339", () => {
  it("adds the zone's offset (New York, winter and summer)", () => {
    expect(toRfc3339("2026-11-19T14:00", "America/New_York")).toBe("2026-11-19T14:00:00-05:00");
    expect(toRfc3339("2026-07-01T09:30", "America/New_York")).toBe("2026-07-01T09:30:00-04:00");
  });
  it("moves a skipped spring-forward time to after the gap", () => {
    expect(toRfc3339("2026-03-08T02:30", "America/New_York")).toBe("2026-03-08T03:30:00-04:00");
  });
  it("picks the earlier instant for an ambiguous fall-back time", () => {
    expect(toRfc3339("2026-11-01T01:30", "America/New_York")).toBe("2026-11-01T01:30:00-04:00");
    expect(toRfc3339("2026-11-01T02:30", "America/New_York")).toBe("2026-11-01T02:30:00-05:00");
  });
  it("handles times just around a transition", () => {
    expect(toRfc3339("2026-03-08T01:59", "America/New_York")).toBe("2026-03-08T01:59:00-05:00");
    expect(toRfc3339("2026-03-08T03:00", "America/New_York")).toBe("2026-03-08T03:00:00-04:00");
  });
  it("supports half-hour zones and UTC", () => {
    expect(toRfc3339("2026-11-19T14:00", "Asia/Kolkata")).toBe("2026-11-19T14:00:00+05:30");
    expect(toRfc3339("2026-11-19T14:00", "UTC")).toBe("2026-11-19T14:00:00+00:00");
  });
});

describe("zone helpers", () => {
  it("reads offsets", () => {
    expect(zoneOffsetMinutes("America/New_York", Date.UTC(2026, 10, 19, 19))).toBe(-300);
    expect(zoneOffsetMinutes("Europe/London", Date.UTC(2026, 6, 1, 12))).toBe(60);
  });
  it("formats offsets", () => {
    expect(formatOffset(-300)).toBe("-05:00");
    expect(formatOffset(330)).toBe("+05:30");
    expect(formatOffset(0)).toBe("+00:00");
  });
  it("validates zones", () => {
    expect(isValidZone("America/New_York")).toBe(true);
    expect(isValidZone("Mars/Olympus")).toBe(false);
  });
});

describe("labels", () => {
  it("formats day and slot labels", () => {
    expect(formatDayLabel("2026-11-19", "en-US")).toBe("Thu, Nov 19");
    expect(norm(formatSlotLabel("2026-11-19", 840, 45, "en-US"))).toBe("Thu, Nov 19 · 2:00 – 2:45 PM");
    expect(norm(formatSlotLabel("2026-11-19", 690, 60, "en-US"))).toBe("Thu, Nov 19 · 11:30 AM – 12:30 PM");
  });
  it("shows both dates when the slot crosses midnight", () => {
    const label = norm(formatSlotLabel("2026-11-19", 1410, 60, "en-US"));
    expect(label).toContain("Nov 19");
    expect(label).toContain("Nov 20");
  });
});

describe("nextQuarterHour", () => {
  const at = (iso: string) => Date.parse(iso);
  it("rounds up to the next quarter on the calendar's clock", () => {
    expect(nextQuarterHour(at("2026-12-24T15:07:30Z"), "America/New_York")).toEqual({ date: "2026-12-24", minutes: 10 * 60 + 15 });
    expect(nextQuarterHour(at("2026-12-24T15:00:00Z"), "UTC")).toEqual({ date: "2026-12-24", minutes: 15 * 60 + 15 });
    expect(nextQuarterHour(at("2026-12-24T15:14:59Z"), "UTC")).toEqual({ date: "2026-12-24", minutes: 15 * 60 + 15 });
    expect(nextQuarterHour(at("2026-12-24T15:15:00Z"), "UTC")).toEqual({ date: "2026-12-24", minutes: 15 * 60 + 30 });
  });
  it("uses the zone's own date and its odd offsets", () => {
    // 20:40 UTC is already tomorrow, 02:10, in Kolkata (+05:30).
    expect(nextQuarterHour(at("2026-12-24T20:40:00Z"), "Asia/Kolkata")).toEqual({ date: "2026-12-25", minutes: 2 * 60 + 15 });
    expect(nextQuarterHour(at("2026-12-24T20:40:00Z"), "Asia/Kathmandu")).toEqual({ date: "2026-12-25", minutes: 2 * 60 + 30 }); // +05:45 → 02:25
  });
  it("rolls into the next day, month and year late in the evening", () => {
    expect(nextQuarterHour(at("2026-12-24T23:50:00Z"), "UTC")).toEqual({ date: "2026-12-25", minutes: 0 });
    expect(nextQuarterHour(at("2026-12-31T23:59:59Z"), "UTC")).toEqual({ date: "2027-01-01", minutes: 0 });
  });
  it("falls back to this browser's zone without one, or with one it does not know", () => {
    const now = new Date(2026, 11, 24, 9, 20, 0); // local wall time, whatever the zone
    expect(nextQuarterHour(now.getTime(), null)).toEqual({ date: "2026-12-24", minutes: 9 * 60 + 30 });
    expect(nextQuarterHour(now.getTime(), "")).toEqual({ date: "2026-12-24", minutes: 9 * 60 + 30 });
    expect(nextQuarterHour(now.getTime(), "Mars/Olympus_Mons")).toEqual({ date: "2026-12-24", minutes: 9 * 60 + 30 });
  });

  // What the event is created at: the slot read back in the zone, the way toRfc3339 does it.
  const created = (nowIso: string, zone: string) => {
    const slot = nextQuarterHour(at(nowIso), zone);
    const rfc = toRfc3339(toWall(slot.date, slot.minutes), zone);
    return { slot, rfc, minutesAhead: (Date.parse(rfc) - at(nowIso)) / 60_000 };
  };

  it("never proposes a time already past in the hour that repeats when summer time ends", () => {
    // New York, 1 Nov 2026: 1:00-2:00 happens twice, first on EDT (-04:00), then on EST (-05:00).
    // First time round, 1:15 reads back as the first 1:15, which is the one meant.
    expect(created("2026-11-01T05:05:00Z", "America/New_York")).toEqual({ slot: { date: "2026-11-01", minutes: 75 }, rfc: "2026-11-01T01:15:00-04:00", minutesAhead: 10 });
    // Second time round (1:05 EST), "1:15" would read back as the first one, 50 minutes ago: take 2:00.
    expect(created("2026-11-01T06:05:00Z", "America/New_York")).toEqual({ slot: { date: "2026-11-01", minutes: 120 }, rfc: "2026-11-01T02:00:00-05:00", minutesAhead: 55 });
    expect(created("2026-11-01T06:50:00Z", "America/New_York")).toEqual({ slot: { date: "2026-11-01", minutes: 120 }, rfc: "2026-11-01T02:00:00-05:00", minutesAhead: 10 });
    // 1:50 the first time: the next quarter on the clock is 1:00 again, which is just as ambiguous.
    expect(created("2026-11-01T05:50:00Z", "America/New_York")).toEqual({ slot: { date: "2026-11-01", minutes: 120 }, rfc: "2026-11-01T02:00:00-05:00", minutesAhead: 70 });
    // Lord Howe Island repeats only half an hour (2:00 back to 1:30 on 5 Apr 2026).
    expect(created("2026-04-04T15:05:00Z", "Australia/Lord_Howe")).toMatchObject({ slot: { date: "2026-04-05", minutes: 120 }, rfc: "2026-04-05T02:00:00+10:30", minutesAhead: 25 });
  });

  it("proposes a time that exists across the hour skipped when summer time starts", () => {
    // New York, 8 Mar 2026: 1:59 EST is followed by 3:00 EDT.
    expect(created("2026-03-08T06:50:00Z", "America/New_York")).toEqual({ slot: { date: "2026-03-08", minutes: 180 }, rfc: "2026-03-08T03:00:00-04:00", minutesAhead: 10 });
    expect(created("2026-03-08T06:40:00Z", "America/New_York")).toMatchObject({ slot: { date: "2026-03-08", minutes: 105 }, minutesAhead: 5 });
  });

  it("is always ahead of now, and by no more than a quarter hour outside a repeated hour", () => {
    for (const zone of ["America/New_York", "Europe/Berlin", "Asia/Kathmandu", "Australia/Lord_Howe", "Pacific/Chatham", "UTC"]) {
      // Every 7 minutes through the two New York change-over days and an ordinary one.
      for (const day of ["2026-03-08", "2026-11-01", "2026-12-24"]) {
        for (let now = at(`${day}T00:00:00Z`); now < at(`${day}T23:59:00Z`); now += 7 * 60_000) {
          const { minutesAhead, slot } = created(new Date(now).toISOString(), zone);
          expect(minutesAhead, `${zone} ${new Date(now).toISOString()}`).toBeGreaterThan(0);
          const repeated = zone === "America/New_York" && day === "2026-11-01" && now >= at("2026-11-01T05:45:00Z") && now < at("2026-11-01T07:00:00Z");
          if (!repeated) expect(minutesAhead, `${zone} ${new Date(now).toISOString()}`).toBeLessThanOrEqual(15);
          expect(slot.minutes % 15).toBe(0);
        }
      }
    }
  });
});

describe("label formatters kept between calls", () => {
  it("never serve one language or shape with another's", () => {
    const labels = () => [
      formatSlotLabel("2026-11-19", 14 * 60, 45, "en-US"),
      formatSlotLabel("2026-11-19", 14 * 60, 45, "de-DE"),
      formatDayLabel("2026-11-19", "en-US"),
      formatDayLabel("2026-11-19", "de-DE"),
      formatSlotLabel("2026-11-19", 23 * 60 + 30, 60, "en-US"),
    ].map(norm);
    const first = labels();
    expect(first[0]).toBe("Thu, Nov 19 · 2:00 – 2:45 PM");
    expect(first[1]).toMatch(/^Do\., 19\. Nov\. · 14:00.14:45/);
    expect(first[2]).toBe("Thu, Nov 19");
    expect(first[3]).toBe("Do., 19. Nov.");
    expect(first[4]).toContain("Nov 20");
    expect(labels()).toEqual(first);
    expect(labels().reverse()).toEqual([...first].reverse());
  });
});
