// Where "Schedule…" starts: the first gap long enough for the tasks. Pure.
import { addDays, nextQuarterHour, toWall, wallToUtcMs } from "./time";

/** A stretch of time that is taken, as instants (ms). */
export interface Busy {
  start: number;
  end: number;
}

export interface Slot {
  date: string;
  minutes: number;
}

/** Nights are free on every calendar, and never what was meant: propose 6 AM to 11 PM only. */
export const DAY_START = 6 * 60;
export const DAY_END = 23 * 60;
export const LOOKAHEAD_DAYS = 7;

/**
 * The first quarter hour after `nowMs` with `duration` free minutes behind it, on
 * the clock of `zone`; null when the next week has none. A duration longer than a
 * whole day's window only needs a daytime start.
 */
export function nextFreeSlot(nowMs: number, zone: string, duration: number, busy: readonly Busy[]): Slot | null {
  const limit = nowMs + LOOKAHEAD_DAYS * 24 * 3600_000;
  const latestStart = duration <= DAY_END - DAY_START ? DAY_END - duration : DAY_END - 1;
  let slot: Slot = nextQuarterHour(nowMs, zone);
  // Every pass moves the slot forward, so this ends at the limit.
  for (;;) {
    if (slot.minutes < DAY_START) slot = { date: slot.date, minutes: DAY_START };
    else if (slot.minutes > latestStart) slot = { date: addDays(slot.date, 1), minutes: DAY_START };
    const start = wallToUtcMs(toWall(slot.date, slot.minutes), zone);
    if (start > limit) return null;
    const end = start + duration * 60_000;
    const clash = busy.find((b) => b.start < end && b.end > start);
    if (!clash) return slot;
    // The quarter hour at or after its end (nextQuarterHour alone skips one that starts exactly then).
    slot = nextQuarterHour(Math.ceil(clash.end / 60_000) * 60_000 - 60_000, zone);
  }
}
