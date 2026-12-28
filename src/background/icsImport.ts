// Calendar files: read them, add their events, take those back.
import { importBody, readCalendarFile } from "../core/ics";
import { isValidZone } from "../core/time";
import type { AddResult, FilesRead, ImportEvent, RemoveResult, WritableCalendar } from "../shared/types";
import { ApiError, toErrorInfo } from "./errors";
import * as gcal from "./gcal";

/** Errors after which the remaining events would fail too. */
const HARD_STOPS = new Set(["rate-limit", "google-auth", "google-not-configured", "offline"]);
/** How often the same event may have been added and deleted before we give up on finding it a fresh ID. */
const MAX_ID_TRIES = 20;

export async function readFiles(files: readonly { name: string; text: string }[]): Promise<FilesRead> {
  if (!Array.isArray(files) || !files.every((f) => typeof f?.name === "string" && typeof f.text === "string")) {
    throw new ApiError({ kind: "bad-request", message: "Invalid file." });
  }
  const signedIn = gcal.isConfigured() && !(await gcal.isDisabled());
  const [zone, calendars] = await Promise.all([
    signedIn ? gcal.withToken(false, (token) => gcal.calendarTimeZone(token)).catch(() => null) : null,
    signedIn ? gcal.withToken(false, (token) => gcal.writableCalendars(token), gcal.ALL_SCOPES).catch(() => []) : [],
  ]);
  const home = zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const events = new Map<string, ImportEvent>();
  const notes: FilesRead["notes"] = [];
  for (const file of files) {
    const read = readCalendarFile(file.text, home);
    for (const event of read.events) if (!events.has(event.key)) events.set(event.key, event);
    notes.push(...read.notes.map((text) => ({ file: file.name, text })));
  }
  return {
    events: [...events.values()].sort((a, b) => a.startsAt - b.startsAt),
    notes,
    calendars: calendars.map(({ id, name, primary }): WritableCalendar => ({ id, name, primary })),
  };
}

/** The event ID for a file's event: always the same one, so a second import finds the first. */
async function eventIdFor(key: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  return `ttci${[...hash.slice(0, 20)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** Adds one event. Returns its ID, or null when an earlier import already added it. */
async function addOne(event: ImportEvent, calendarId: string): Promise<string | null> {
  const base = await eventIdFor(event.key);
  for (let attempt = 0; ; attempt++) {
    // Google keeps the ID of a deleted event taken, so one that was undone needs the next.
    const id = attempt === 0 ? base : `${base}${attempt.toString(32)}`;
    try {
      const created = await gcal.withToken(false, (token) => gcal.insertEvent(token, importBody(event, id), calendarId));
      return created.lookedUp ? null : created.id;
    } catch (error) {
      if (!(error instanceof ApiError && error.info.status === 409) || attempt >= MAX_ID_TRIES) throw error;
    }
  }
}

function assertEvents(events: unknown, calendarId: unknown): asserts events is ImportEvent[] {
  const ok =
    typeof calendarId === "string" &&
    calendarId !== "" &&
    Array.isArray(events) &&
    events.every(
      (e) =>
        typeof e?.key === "string" && typeof e.title === "string" && typeof e.start === "string" && typeof e.end === "string" &&
        isValidZone(e.startZone) && isValidZone(e.endZone) && Array.isArray(e.recurrence),
    );
  if (!ok) throw new ApiError({ kind: "bad-request", message: "Invalid import request." });
}

export async function addEvents(events: unknown, calendarId: string): Promise<AddResult> {
  assertEvents(events, calendarId);
  if (await gcal.isDisabled()) throw new ApiError({ kind: "google-auth", service: "google", message: "Google Calendar is disconnected. Connect it in the extension options." });
  // The user just pressed Add, so a sign-in prompt is expected if one is needed.
  await gcal.getToken(false).catch(() => gcal.getToken(true));
  const result: AddResult = { added: [], existed: 0, failed: [], stopped: null };
  for (const event of events) {
    try {
      const id = await addOne(event, calendarId);
      if (id === null) result.existed++;
      else result.added.push(id);
    } catch (error) {
      const info = toErrorInfo(error);
      if (HARD_STOPS.has(info.kind)) {
        result.stopped = info.message;
        break;
      }
      result.failed.push({ title: event.title, reason: info.message });
    }
  }
  return result;
}

export async function removeEvents(ids: unknown, calendarId: string): Promise<RemoveResult> {
  // Only IDs of our own imports: this can delete nothing else.
  if (typeof calendarId !== "string" || !Array.isArray(ids) || !ids.every((id) => typeof id === "string" && /^ttci[0-9a-v]+$/.test(id))) {
    throw new ApiError({ kind: "bad-request", message: "Invalid undo request." });
  }
  const result: RemoveResult = { removed: 0, failed: 0, reason: null };
  for (const id of ids as string[]) {
    try {
      await gcal.withToken(false, (token) => gcal.deleteEvent(token, id, calendarId));
      result.removed++;
    } catch (error) {
      const info = toErrorInfo(error);
      result.failed++;
      result.reason = info.message;
      if (HARD_STOPS.has(info.kind)) {
        result.failed = ids.length - result.removed;
        break;
      }
    }
  }
  return result;
}
