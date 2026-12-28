// The next free slot, from the user's real calendars.
import { LOOKAHEAD_DAYS, nextFreeSlot, type Busy } from "../core/freeSlot";
import type { FreeSlot } from "../shared/types";
import { ApiError } from "./errors";
import * as gcal from "./gcal";

/**
 * Events in every calendar the user can edit and has ticked in Calendar count as
 * busy. Without permission to see the calendar list, only the main one is checked
 * and the answer says so.
 */
export async function freeSlot(minutes: unknown): Promise<FreeSlot> {
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes <= 0) throw new ApiError({ kind: "bad-request", message: "Invalid duration." });
  if (await gcal.isDisabled()) throw new ApiError({ kind: "google-auth", service: "google", message: "Google Calendar is disconnected." });
  const now = Date.now();
  // Past the last possible start, so an event that begins during a late slot is seen too.
  const until = now + (LOOKAHEAD_DAYS + 1) * 24 * 3600_000 + minutes * 60_000;
  const [zone, listed] = await Promise.all([
    gcal.withToken(false, (token) => gcal.calendarTimeZone(token)),
    gcal.withToken(false, (token) => gcal.writableCalendars(token), gcal.ALL_SCOPES).catch(() => null),
  ]);
  const others = (listed ?? []).filter((c) => c.shown && !c.primary);
  const read = (id: string) => gcal.withToken(false, (token) => gcal.busyTimes(token, id, now, until));
  const [main, ...rest] = await Promise.all([read("primary"), ...others.map((c) => read(c.id).catch(() => null))]);
  const busy: Busy[] = [main!, ...rest].flatMap((times) => times ?? []);
  return { slot: nextFreeSlot(now, zone, minutes, busy), complete: listed !== null && !rest.includes(null) };
}
