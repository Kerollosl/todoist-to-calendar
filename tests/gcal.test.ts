import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CalendarEventBody } from "../src/core/draft";

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
vi.stubGlobal("fetch", fetchMock);

const { insertEvent } = await import("../src/background/gcal");

const body: CalendarEventBody = {
  id: "ttc0123456789abcdef",
  summary: "Todoist",
  description: "1. Task A",
  start: { dateTime: "2026-11-19T14:00:00-05:00", timeZone: "America/New_York" },
  end: { dateTime: "2026-11-19T14:45:00-05:00", timeZone: "America/New_York" },
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const calls = () => fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${url.replace("https://www.googleapis.com/calendar/v3", "")}`);

beforeEach(() => {
  fetchMock.mockReset();
});

describe("insertEvent", () => {
  it("returns the created event", async () => {
    fetchMock.mockResolvedValueOnce(json({ id: body.id, htmlLink: "https://www.google.com/calendar/event?eid=x" }));
    await expect(insertEvent("tok", body)).resolves.toEqual({ id: body.id, htmlLink: "https://www.google.com/calendar/event?eid=x" });
    expect(calls()).toEqual(["POST /calendars/primary/events?fields=id,htmlLink"]);
    const init = fetchMock.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body as string)).toEqual(body);
  });

  it("looks the event up when a 2xx answer can't be read, instead of failing into a retry", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html>cut off", { status: 200 }));
    fetchMock.mockResolvedValueOnce(json({ id: body.id, status: "confirmed", htmlLink: "https://www.google.com/calendar/event?eid=y" }));
    await expect(insertEvent("tok", body)).resolves.toEqual({ id: body.id, htmlLink: "https://www.google.com/calendar/event?eid=y" });
    expect(calls()).toEqual(["POST /calendars/primary/events?fields=id,htmlLink", `GET /calendars/primary/events/${body.id}?fields=id,status,htmlLink`]);
  });

  it("reports an unreadable 2xx as uncertain when the lookup can't confirm the event", async () => {
    for (const lookup of [() => Promise.reject(new TypeError("Failed to fetch")), () => Promise.resolve(json({}, 500)), () => Promise.resolve(json({}, 404))]) {
      fetchMock.mockReset();
      fetchMock.mockResolvedValueOnce(new Response("", { status: 200 }));
      fetchMock.mockImplementationOnce(lookup);
      await expect(insertEvent("tok", body)).rejects.toMatchObject({ info: { kind: "uncertain", service: "google" } });
    }
  });

  it("falls back to the ID it chose when a 2xx answer leaves it out", async () => {
    fetchMock.mockResolvedValueOnce(json({ htmlLink: "https://www.google.com/calendar/event?eid=z" }));
    await expect(insertEvent("tok", body)).resolves.toEqual({ id: body.id, htmlLink: "https://www.google.com/calendar/event?eid=z" });
  });
});
