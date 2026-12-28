import { describe, expect, it } from "vitest";
import { nextFreeSlot, type Busy } from "../src/core/freeSlot";
import { wallToUtcMs } from "../src/core/time";

const NY = "America/New_York";
const at = (wall: string, zone = NY) => wallToUtcMs(wall, zone);
const busy = (from: string, to: string): Busy => ({ start: at(from), end: at(to) });
const find = (now: string, minutes: number, taken: Busy[] = [], zone = NY) => {
  const slot = nextFreeSlot(at(now, zone), zone, minutes, taken);
  return slot && `${slot.date} ${String(Math.floor(slot.minutes / 60)).padStart(2, "0")}:${String(slot.minutes % 60).padStart(2, "0")}`;
};

describe("nextFreeSlot", () => {
  it("is the next quarter hour when nothing is in the way", () => {
    expect(find("2026-11-19T10:07", 30)).toBe("2026-11-19 10:15");
  });

  it("starts right when an event ends, or at the quarter hour after an odd end", () => {
    expect(find("2026-11-19T10:07", 30, [busy("2026-11-19T10:00", "2026-11-19T11:30")])).toBe("2026-11-19 11:30");
    expect(find("2026-11-19T10:07", 30, [busy("2026-11-19T10:00", "2026-11-19T11:35")])).toBe("2026-11-19 11:45");
  });

  it("skips gaps that are too short and fits one that is exactly long enough", () => {
    const day = [busy("2026-11-19T10:00", "2026-11-19T11:00"), busy("2026-11-19T11:30", "2026-11-19T12:00"), busy("2026-11-19T12:45", "2026-11-19T14:00")];
    expect(find("2026-11-19T10:07", 30, day)).toBe("2026-11-19 11:00");
    expect(find("2026-11-19T10:07", 45, day)).toBe("2026-11-19 12:00");
    expect(find("2026-11-19T10:07", 60, day)).toBe("2026-11-19 14:00");
  });

  it("looks past events that overlap or lie inside each other, in any order", () => {
    const day = [busy("2026-11-19T10:30", "2026-11-19T11:00"), busy("2026-11-19T10:00", "2026-11-19T13:00"), busy("2026-11-19T12:30", "2026-11-19T13:15")];
    expect(find("2026-11-19T10:07", 15, day)).toBe("2026-11-19 13:15");
  });

  it("keeps out of the night, at both ends", () => {
    expect(find("2026-11-19T22:20", 30)).toBe("2026-11-19 22:30");
    expect(find("2026-11-19T22:20", 45)).toBe("2026-11-20 06:00"); // would run past 11 PM
    expect(find("2026-11-20T02:00", 30)).toBe("2026-11-20 06:00");
    expect(find("2026-11-19T22:20", 45, [busy("2026-11-20T05:00", "2026-11-20T06:30")])).toBe("2026-11-20 06:30");
  });

  it("gives tasks longer than a day's window a daytime start", () => {
    expect(find("2026-11-19T10:07", 20 * 60)).toBe("2026-11-19 10:15");
    expect(find("2026-11-19T23:30", 20 * 60)).toBe("2026-11-20 06:00");
  });

  it("gives up after a week with no gap", () => {
    expect(find("2026-11-19T10:07", 30, [busy("2026-11-19T00:00", "2026-11-28T00:00")])).toBeNull();
    expect(find("2026-11-19T10:07", 30, [busy("2026-11-19T00:00", "2026-11-25T00:00")])).toBe("2026-11-25 06:00");
  });

  it("reads the clock of the calendar's zone, also when it changes", () => {
    expect(find("2026-11-19T10:07", 30, [], "Asia/Kathmandu")).toBe("2026-11-19 10:15");
    // Clocks go back at 2:00 on Nov 1, 2026.
    expect(find("2026-10-31T22:50", 30, [busy("2026-11-01T05:00", "2026-11-01T07:10")])).toBe("2026-11-01 07:15");
  });
});
