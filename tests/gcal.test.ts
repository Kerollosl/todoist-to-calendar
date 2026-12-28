import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CalendarEventBody } from "../src/core/draft";

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
vi.stubGlobal("fetch", fetchMock);

// chrome.identity hands out the tokens in `tokens`, one per call; `clientId` is what the build baked in.
let clientId: string | undefined = "client.apps.googleusercontent.com";
let tokens: (string | Error | undefined)[] = [];
const getAuthToken = vi.fn(async (_details: { interactive: boolean; scopes: string[] }) => {
  const next = tokens.shift();
  if (next instanceof Error) throw next;
  return { token: next };
});
const removeCachedAuthToken = vi.fn(async (_details: { token: string }) => {});
vi.stubGlobal("chrome", {
  runtime: { getManifest: () => ({ oauth2: clientId ? { client_id: clientId } : undefined }) },
  identity: { getAuthToken, removeCachedAuthToken },
});

const { CALENDAR_SCOPE, deleteEvent, getToken, insertEvent, withToken } = await import("../src/background/gcal");

const body: CalendarEventBody = {
  id: "ttc0123456789abcdef",
  summary: "Todoist",
  description: "1. Task A",
  start: { dateTime: "2026-11-19T14:00:00-05:00", timeZone: "America/New_York" },
  end: { dateTime: "2026-11-19T14:45:00-05:00", timeZone: "America/New_York" },
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const calls = () => fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${url.replace("https://www.googleapis.com/calendar/v3", "")}`);

const failure = (promise: Promise<unknown>) => promise.then(() => null, (error: { info?: unknown }) => error.info ?? error);
const POST = "POST /calendars/primary/events?fields=id,htmlLink";
const GET = `GET /calendars/primary/events/${body.id}?fields=id,status,htmlLink`;

beforeEach(() => {
  fetchMock.mockReset();
  getAuthToken.mockClear();
  removeCachedAuthToken.mockClear();
  clientId = "client.apps.googleusercontent.com";
  tokens = [];
  vi.stubGlobal("navigator", { onLine: true });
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
    await expect(insertEvent("tok", body)).resolves.toEqual({ id: body.id, htmlLink: "https://www.google.com/calendar/event?eid=y", lookedUp: true });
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

  it("reports a refusal that created nothing as it is, without looking the event up", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { message: "Invalid start time." } }, 400));
    expect(await failure(insertEvent("tok", body))).toEqual({ kind: "http", service: "google", status: 400, message: "Google Calendar error 400: Invalid start time.. Nothing was created." });
    fetchMock.mockResolvedValueOnce(json({ error: { message: "Insufficient Permission" } }, 403));
    expect(await failure(insertEvent("tok", body))).toMatchObject({ kind: "google-auth", status: 403, message: "Google Calendar denied access (Insufficient Permission). Reconnect in the extension options." });
    fetchMock.mockResolvedValueOnce(json({ error: { message: "Rate Limit Exceeded", errors: [{ reason: "userRateLimitExceeded" }] } }, 403));
    expect(await failure(insertEvent("tok", body))).toMatchObject({ kind: "rate-limit", status: 403 });
    fetchMock.mockResolvedValueOnce(new Response("Too many", { status: 429 }));
    expect(await failure(insertEvent("tok", body))).toMatchObject({ kind: "rate-limit", status: 429 });
    expect(calls()).toEqual([POST, POST, POST, POST]);
  });

  it("looks the event up after an answer that leaves it open: no answer, a 5xx or a 409", async () => {
    const found = json({ id: body.id, status: "confirmed", htmlLink: "https://www.google.com/calendar/event?eid=w" });
    for (const first of [() => Promise.reject(new TypeError("Failed to fetch")), () => Promise.resolve(json({}, 503)), () => Promise.resolve(json({}, 409))]) {
      fetchMock.mockReset();
      fetchMock.mockImplementationOnce(first);
      fetchMock.mockResolvedValueOnce(found.clone());
      await expect(insertEvent("tok", body)).resolves.toEqual({ id: body.id, htmlLink: "https://www.google.com/calendar/event?eid=w", lookedUp: true });
      expect(calls()).toEqual([POST, GET]);
    }
  });

  it("says nothing was created once the lookup shows no such event", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fetchMock.mockResolvedValueOnce(json({}, 404));
    expect(await failure(insertEvent("tok", body))).toEqual({ kind: "network", service: "google", message: "Couldn't reach Google Calendar. Nothing was created." });

    vi.stubGlobal("navigator", { onLine: false });
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    fetchMock.mockResolvedValueOnce(json({}, 404));
    expect(await failure(insertEvent("tok", body))).toMatchObject({ kind: "offline", service: "google" });

    fetchMock.mockResolvedValueOnce(json({ error: { message: "Backend Error" } }, 503));
    fetchMock.mockResolvedValueOnce(json({ id: body.id, status: "cancelled" })); // deleted since: as good as absent
    expect(await failure(insertEvent("tok", body))).toMatchObject({ kind: "http", status: 503, message: "Google Calendar error 503: Backend Error. Nothing was created." });

    fetchMock.mockResolvedValueOnce(json({ error: { message: "The requested identifier already exists." } }, 409));
    fetchMock.mockResolvedValueOnce(json({}, 410));
    expect(await failure(insertEvent("tok", body))).toMatchObject({ kind: "http", status: 409 });
  });

  it("stays uncertain when neither the insert nor the lookup gave an answer", async () => {
    for (const first of [() => Promise.reject(new TypeError("Failed to fetch")), () => Promise.resolve(json({}, 500))]) {
      fetchMock.mockReset();
      fetchMock.mockImplementationOnce(first);
      fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      expect(await failure(insertEvent("tok", body))).toMatchObject({ kind: "uncertain", service: "google" });
    }
  });
});

describe("getToken", () => {
  it("asks Chrome for the calendar.events scope only", async () => {
    tokens = ["tok"];
    await expect(getToken(true)).resolves.toBe("tok");
    expect(getAuthToken).toHaveBeenCalledExactlyOnceWith({ interactive: true, scopes: [CALENDAR_SCOPE] });
    expect(CALENDAR_SCOPE).toBe("https://www.googleapis.com/auth/calendar.events");
  });

  it("does not ask at all without an OAuth client ID in the build", async () => {
    clientId = undefined;
    expect(await failure(getToken(true))).toMatchObject({ kind: "google-not-configured", service: "google" });
    expect(getAuthToken).not.toHaveBeenCalled();
  });

  it("explains a missing token with Chrome's own reason", async () => {
    tokens = [new Error("The user did not approve access."), undefined, new Error("x".repeat(400))];
    expect(await failure(getToken(true))).toEqual({ kind: "google-auth", service: "google", message: "Google sign-in didn't complete: The user did not approve access." });
    expect(await failure(getToken(false))).toEqual({ kind: "google-auth", service: "google", message: "Not connected to Google Calendar." });
    expect(((await failure(getToken(false))) as { message: string }).message).toBe(`Not connected to Google Calendar: ${"x".repeat(240)}`);
  });
});

describe("withToken", () => {
  it("runs the work with the token and returns its answer", async () => {
    tokens = ["tok"];
    await expect(withToken(false, async (token) => `used ${token}`)).resolves.toBe("used tok");
    expect(getAuthToken).toHaveBeenCalledTimes(1);
    expect(removeCachedAuthToken).not.toHaveBeenCalled();
  });

  it("drops a token Google rejects and tries once more with a fresh one, never prompting again", async () => {
    tokens = ["stale", "fresh"];
    fetchMock.mockResolvedValueOnce(json({ error: { message: "Invalid Credentials" } }, 401));
    fetchMock.mockResolvedValueOnce(json({ id: body.id, htmlLink: "https://www.google.com/calendar/event?eid=x" }));
    await expect(withToken(true, (token) => insertEvent(token, body))).resolves.toMatchObject({ id: body.id });
    expect(removeCachedAuthToken).toHaveBeenCalledExactlyOnceWith({ token: "stale" });
    expect(getAuthToken.mock.calls.map(([details]) => details.interactive)).toEqual([true, false]);
    expect(fetchMock.mock.calls.map(([, init]) => (init!.headers as Record<string, string>).Authorization)).toEqual(["Bearer stale", "Bearer fresh"]);
    expect(calls()).toEqual([POST, POST]); // a 401 did nothing, so the retry cannot make a second event
  });

  it("gives up with a sign-in error when the fresh token is rejected too", async () => {
    tokens = ["stale", "fresh"];
    fetchMock.mockImplementation(async () => json({}, 401));
    expect(await failure(withToken(false, (token) => deleteEvent(token, "e1")))).toEqual({ kind: "google-auth", service: "google", status: 401, message: "Google rejected the sign-in. Reconnect in the extension options." });
    expect(fetchMock).toHaveBeenCalledTimes(2); // once per token, no loop
    expect(removeCachedAuthToken).toHaveBeenCalledTimes(1);
  });

  it("fails as not connected when no fresh token is to be had", async () => {
    tokens = ["stale", undefined];
    fetchMock.mockResolvedValueOnce(json({}, 401));
    expect(await failure(withToken(false, (token) => insertEvent(token, body)))).toMatchObject({ kind: "google-auth", message: "Not connected to Google Calendar." });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("passes any other failure straight through, token kept", async () => {
    tokens = ["tok", "tok2"];
    fetchMock.mockResolvedValueOnce(json({ error: { message: "Invalid start time." } }, 400));
    expect(await failure(withToken(false, (token) => insertEvent(token, body)))).toMatchObject({ kind: "http", status: 400 });
    const boom = new Error("boom");
    expect(await failure(withToken(false, () => Promise.reject(boom)))).toBe(boom);
    expect(removeCachedAuthToken).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not run the work at all without a token", async () => {
    tokens = [undefined];
    const work = vi.fn(async () => "done");
    expect(await failure(withToken(false, work))).toMatchObject({ kind: "google-auth" });
    expect(work).not.toHaveBeenCalled();
  });
});

describe("deleteEvent", () => {
  it("counts an event that is already gone as deleted", async () => {
    for (const status of [204, 404, 410]) {
      fetchMock.mockResolvedValueOnce(new Response(null, { status }));
      await expect(deleteEvent("tok", "e/1")).resolves.toBeUndefined();
    }
    expect(calls()[0]).toBe("DELETE /calendars/primary/events/e%2F1");
  });

  it("says the event was not deleted when Google refuses or cannot be reached", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { message: "Backend Error" } }, 500));
    expect(await failure(deleteEvent("tok", "e1"))).toMatchObject({ kind: "http", status: 500, message: "Google Calendar error 500: Backend Error. The event was not deleted." });
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await failure(deleteEvent("tok", "e1"))).toMatchObject({ kind: "network", message: "Couldn't reach Google Calendar to delete the event." });
  });
});
