import { describe, expect, it } from "vitest";
import { noticeText, panelBody } from "../src/core/panelState";
import type { ErrorInfo, ErrorKind } from "../src/shared/types";

const error = (kind: ErrorKind, message = kind as string): ErrorInfo => ({ kind, message });
const offline = error("offline", "You're offline. Reconnect and try again.");

describe("panelBody", () => {
  it("shows placeholder rows until a view has loaded once", () => {
    expect(panelBody({ hasLoaded: false, error: null })).toEqual({ kind: "skeleton" });
  });
  it("shows the list (or its empty state) once loaded, also while refreshing", () => {
    expect(panelBody({ hasLoaded: true, error: null })).toEqual({ kind: "list", notice: null });
  });
  it("shows the error instead of a list that never loaded", () => {
    expect(panelBody({ hasLoaded: false, error: offline })).toEqual({ kind: "error", error: offline });
  });
  it("keeps a loaded list on screen when a refresh fails for a passing reason", () => {
    for (const kind of ["offline", "network", "rate-limit", "http", "no-reply", "bad-request"] as const) {
      expect(panelBody({ hasLoaded: true, error: error(kind) }), kind).toEqual({ kind: "list", notice: error(kind) });
    }
  });
  it("replaces the list when the user has to fix something first", () => {
    for (const kind of ["stale", "no-token", "auth"] as const) {
      expect(panelBody({ hasLoaded: true, error: error(kind) }), kind).toEqual({ kind: "error", error: error(kind) });
    }
  });
});

describe("noticeText", () => {
  it("names the cause in a few words", () => {
    expect(noticeText(offline)).toBe("You're offline. Showing the last loaded tasks.");
    expect(noticeText(error("network", "Couldn't reach Todoist. Check your connection and try again."))).toBe("Couldn't reach Todoist. Showing the last loaded tasks.");
    expect(noticeText(error("rate-limit", "Todoist rate limit reached. Try again in 30s."))).toBe("Todoist rate limit reached. Showing the last loaded tasks.");
    expect(noticeText(error("no-reply", "The extension didn't respond. Try again."))).toBe("The extension didn't respond. Showing the last loaded tasks.");
  });
  it("falls back to the error's own message as a sentence", () => {
    expect(noticeText(error("http", "Todoist error 500"))).toBe("Todoist error 500. Showing the last loaded tasks.");
    expect(noticeText(error("http", "Couldn't find your Todoist Inbox. "))).toBe("Couldn't find your Todoist Inbox. Showing the last loaded tasks.");
  });
});
