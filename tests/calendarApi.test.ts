// The worker's Calendar features against a small stand-in for Google's API:
// finding a free slot across calendars, and adding a calendar file's events.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportEvent } from "../src/shared/types";

type Item = Record<string, unknown>;
const google = {
  /** Whether the user allowed the calendar list. */
  listAllowed: true,
  calendars: [] as Item[],
  busy: {} as Record<string, Item[]>,
  /** What is on the calendars, by "calendar/id". */
  events: new Map<string, Item & { status: string }>(),
  /** Answers to give instead, for the next event inserts. */
  insertAnswers: [] as (Response | null | undefined)[],
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const requests: string[] = [];
vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
  const url = new URL(input);
  const path = url.pathname.replace("/calendar/v3", "");
  const method = init.method ?? "GET";
  requests.push(`${method} ${decodeURIComponent(path)}`);
  if (path === "/users/me/calendarList") return json({ items: google.calendars });
  const [, calendar, id] = /^\/calendars\/([^/]+)\/events(?:\/(.+))?$/.exec(decodeURIComponent(path))!;
  if (method === "DELETE") {
    const event = google.events.get(`${calendar}/${id}`);
    if (event) event.status = "cancelled";
    return new Response(null, { status: 204 });
  }
  if (method === "POST") {
    const answer = google.insertAnswers.shift();
    if (answer) return answer;
    const body = JSON.parse(String(init.body)) as Item;
    const key = `${calendar}/${String(body.id)}`;
    if (google.events.has(key)) return json({ error: { message: "The requested identifier already exists." } }, 409);
    google.events.set(key, { ...body, status: "confirmed" });
    return json({ id: body.id });
  }
  if (id) {
    const event = google.events.get(`${calendar}/${id}`);
    return event ? json({ id, status: event.status }) : json({}, 404);
  }
  if (url.searchParams.get("fields") === "timeZone") return json({ timeZone: "America/New_York" });
  const items = google.busy[calendar!];
  return items ? json({ items }) : json({ error: { message: "Not Found" } }, 404);
});
let local: Item = {};
vi.stubGlobal("chrome", {
  runtime: { getManifest: () => ({ oauth2: { client_id: "client" } }) },
  identity: {
    getAuthToken: async ({ scopes }: { scopes: string[] }) => {
      if (scopes.length > 1 && !google.listAllowed) throw new Error("OAuth2 not granted or revoked.");
      return { token: "tok" };
    },
    removeCachedAuthToken: async () => {},
  },
  storage: { local: { get: async () => local }, session: { get: async () => ({}), set: async () => {} } },
});

const { freeSlot } = await import("../src/background/freeTime");
const { addEvents, readFiles, removeEvents } = await import("../src/background/icsImport");

beforeEach(() => {
  Object.assign(google, { listAllowed: true, calendars: [], busy: { primary: [] }, events: new Map(), insertAnswers: [] });
  local = {};
  requests.length = 0;
  vi.useFakeTimers({ now: Date.parse("2026-11-19T10:07:00-05:00"), toFake: ["Date"] });
});

const event = (from: string, to: string, extra: Item = {}): Item => ({ start: { dateTime: `2026-11-19T${from}:00-05:00` }, end: { dateTime: `2026-11-19T${to}:00-05:00` }, ...extra });
const calendar = (id: string, extra: Item = {}): Item => ({ id, summary: id, selected: true, ...extra });

describe("freeSlot", () => {
  it("counts every shown calendar the user can edit, not just the main one", async () => {
    google.calendars = [calendar("me@x", { primary: true }), calendar("church"), calendar("hidden", { selected: false })];
    google.busy = { primary: [event("10:00", "11:00")], church: [event("11:00", "12:30")], hidden: [event("12:30", "15:00")] };
    await expect(freeSlot(30)).resolves.toEqual({ slot: { date: "2026-11-19", minutes: 12 * 60 + 30 }, complete: true });
    expect(requests.filter((r) => r.includes("hidden"))).toEqual([]);
  });

  it("ignores what doesn't take up the time", async () => {
    google.calendars = [calendar("me@x", { primary: true })];
    google.busy.primary = [
      { start: { date: "2026-11-19" }, end: { date: "2026-11-20" } },
      event("10:00", "11:00", { transparency: "transparent" }),
      event("10:00", "17:00", { eventType: "workingLocation" }),
      event("10:00", "12:00", { attendees: [{ self: true, responseStatus: "declined" }] }),
      event("10:00", "10:30", { attendees: [{ self: true, responseStatus: "tentative" }] }),
    ];
    await expect(freeSlot(30)).resolves.toMatchObject({ slot: { minutes: 10 * 60 + 30 } });
  });

  it("falls back to the main calendar, and says so, without the list or when one can't be read", async () => {
    google.busy.primary = [event("10:00", "11:00")];
    google.listAllowed = false;
    await expect(freeSlot(30)).resolves.toEqual({ slot: { date: "2026-11-19", minutes: 11 * 60 }, complete: false });
    google.listAllowed = true;
    google.calendars = [calendar("me@x", { primary: true }), calendar("gone")];
    await expect(freeSlot(30)).resolves.toEqual({ slot: { date: "2026-11-19", minutes: 11 * 60 }, complete: false });
  });

  it("fails rather than guess when the main calendar can't be read", async () => {
    google.busy = {};
    await expect(freeSlot(30)).rejects.toMatchObject({ info: { status: 404 } });
    local = { googleDisabled: true };
    await expect(freeSlot(30)).rejects.toMatchObject({ info: { kind: "google-auth" } });
    await expect(freeSlot(NaN)).rejects.toMatchObject({ info: { kind: "bad-request" } });
  });
});

const ics = (...titles: string[]) =>
  ["BEGIN:VCALENDAR", ...titles.flatMap((t, i) => ["BEGIN:VEVENT", `UID:${t}`, `SUMMARY:${t}`, `DTSTART:202612${String(20 - i)}T120000Z`, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const readEvents = async (...titles: string[]): Promise<ImportEvent[]> => (await readFiles([{ name: "a.ics", text: ics(...titles) }])).events;
const onCalendar = (id = "primary") => [...google.events].filter(([key, e]) => key.startsWith(`${id}/`) && e.status === "confirmed").map(([, e]) => e.summary);

describe("reading files", () => {
  it("merges them in date order, once each, and lists where they can go", async () => {
    google.calendars = [calendar("church", { summary: "Church" }), calendar("me@x", { primary: true, summaryOverride: "Mine" })];
    const read = await readFiles([{ name: "a.ics", text: ics("A", "B") }, { name: "b.ics", text: ics("A") }, { name: "c.ics", text: "nope" }]);
    expect(read.events.map((e) => e.title)).toEqual(["B", "A"]);
    expect(read.notes).toEqual([{ file: "c.ics", text: "This isn't a valid calendar file." }]);
    expect(read.calendars).toEqual([{ id: "me@x", name: "Mine", primary: true }, { id: "church", name: "Church", primary: false }]);
  });

  it("works without any Google connection", async () => {
    local = { googleDisabled: true };
    await expect(readFiles([{ name: "a.ics", text: ics("A") }])).resolves.toMatchObject({ events: [{ title: "A" }], calendars: [] });
    expect(requests).toEqual([]);
  });
});

describe("adding events", () => {
  it("adds them to the chosen calendar, and Undo takes away exactly those", async () => {
    const events = await readEvents("A", "B");
    const { added } = await addEvents(events.slice(0, 1), "church");
    expect(onCalendar("church")).toEqual(["B"]);
    const second = await addEvents(events, "church");
    expect(second).toMatchObject({ existed: 1, failed: [], stopped: null });
    expect(second.added).toHaveLength(1);
    expect(onCalendar("church")).toEqual(["B", "A"]);
    await expect(removeEvents(second.added, "church")).resolves.toEqual({ removed: 1, failed: 0, reason: null });
    expect(onCalendar("church")).toEqual(["B"]); // the one from before stays
    expect(added).not.toEqual(second.added);
  });

  it("can add an event again after it was undone, any number of times, and still notices doubles", async () => {
    const events = await readEvents("A");
    for (let round = 0; round < 3; round++) {
      const { added } = await addEvents(events, "primary");
      expect(added).toHaveLength(1);
      await expect(addEvents(events, "primary")).resolves.toMatchObject({ added: [], existed: 1 });
      await removeEvents(added, "primary");
      expect(onCalendar()).toEqual([]);
    }
  });

  it("carries on past an event Google refuses", async () => {
    google.insertAnswers = [json({ error: { message: "Invalid recurrence rule." } }, 400)];
    const result = await addEvents(await readEvents("A", "B"), "primary");
    expect(result.failed).toEqual([{ title: "B", reason: expect.stringContaining("Invalid recurrence rule") }]);
    expect(onCalendar()).toEqual(["A"]);
  });

  it("stops at an error the rest would meet too", async () => {
    google.insertAnswers = [undefined, json({}, 429)];
    const result = await addEvents(await readEvents("A", "B", "C"), "primary");
    expect(result).toMatchObject({ existed: 0, failed: [], stopped: expect.stringContaining("rate limit") });
    expect(onCalendar()).toEqual(["C"]);
  });

  it("refuses malformed requests, and to delete anything it didn't import", async () => {
    await expect(addEvents([{ title: "x" }], "primary")).rejects.toMatchObject({ info: { kind: "bad-request" } });
    await expect(addEvents(await readEvents("A"), "")).rejects.toMatchObject({ info: { kind: "bad-request" } });
    await expect(removeEvents(["somebodyelses1"], "primary")).rejects.toMatchObject({ info: { kind: "bad-request" } });
    expect(requests.filter((r) => /POST|DELETE/.test(r))).toEqual([]);
  });
});
