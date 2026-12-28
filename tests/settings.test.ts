import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, LAST_VIEW_KEY, getLastView, getSettings, sanitizeSettings, saveLastView } from "../src/shared/settings";

describe("sanitizeSettings", () => {
  it("gives the defaults for nothing at all", () => {
    expect(sanitizeSettings({})).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps a well-formed set of preferences as it is", () => {
    const good = { defaultFilter: "upcoming", customQuery: "#Work & today", defaultDuration: 45, includeLinks: true, defaultTitle: "Focus", topLinkUrl: "https://app.todoist.com/app/today", topLinkText: "Todoist", todoistBar: false, sortWithClaude: false } as const;
    expect(sanitizeSettings(good)).toEqual(good);
    expect(sanitizeSettings(sanitizeSettings(good))).toEqual(good); // stored values read back unchanged
  });

  it("accepts every default view the options page offers, and nothing else", () => {
    for (const view of ["default", "today", "overdue", "upcoming", "inbox", "all", "custom", "last"]) {
      expect(sanitizeSettings({ defaultFilter: view }).defaultFilter).toBe(view);
    }
    for (const bad of ["Today", "project:123", "", null, undefined, 3, ["today"]]) {
      expect(sanitizeSettings({ defaultFilter: bad }).defaultFilter).toBe("inbox");
    }
  });

  it("keeps the duration between 5 minutes and a day, in steps of 5", () => {
    const duration = (value: unknown) => sanitizeSettings({ defaultDuration: value }).defaultDuration;
    expect(duration(5)).toBe(5);
    expect(duration(1440)).toBe(1440);
    expect(duration("90")).toBe(90); // a form field hands over text
    expect(duration(47)).toBe(45);
    expect(duration(48)).toBe(50);
    expect(duration(1438)).toBe(1440);
    for (const bad of [4, 0, -30, 1441, "", "soon", null, undefined, NaN, Infinity]) expect(duration(bad)).toBe(30);
  });

  it("trims the title, caps it at 200 characters and never leaves it empty", () => {
    const title = (value: unknown) => sanitizeSettings({ defaultTitle: value }).defaultTitle;
    expect(title("  Deep work  ")).toBe("Deep work");
    expect(title("x".repeat(250))).toHaveLength(200);
    for (const empty of ["", "   ", null, 7]) expect(title(empty)).toBe("Todoist");
  });

  it("trims the custom filter and drops one that is not text", () => {
    expect(sanitizeSettings({ customQuery: "  p1 & today " }).customQuery).toBe("p1 & today");
    expect(sanitizeSettings({ customQuery: 12 }).customQuery).toBe("");
  });

  it("turns links on only for a real true", () => {
    expect(sanitizeSettings({ includeLinks: true }).includeLinks).toBe(true);
    for (const other of ["true", 1, "on", null, undefined]) expect(sanitizeSettings({ includeLinks: other }).includeLinks).toBe(false);
  });

  it("stores the top-bar link only as an http(s) URL", () => {
    const link = (value: unknown) => sanitizeSettings({ topLinkUrl: value }).topLinkUrl;
    expect(link("app.todoist.com/app/today")).toBe("https://app.todoist.com/app/today");
    expect(link("  https://example.com/a b ")).toBe("https://example.com/a%20b");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "chrome://extensions", "", 5, null]) expect(link(bad)).toBe("");
    expect(sanitizeSettings({ topLinkText: "  My \n  tasks " }).topLinkText).toBe("My tasks");
    expect(sanitizeSettings({ topLinkText: 5 }).topLinkText).toBe("");
  });
});

describe("settings storage", () => {
  let synced: Record<string, unknown> = {};
  const set = vi.fn(async (items: Record<string, unknown>) => void Object.assign(synced, items));
  beforeEach(() => {
    synced = {};
    set.mockClear();
    vi.stubGlobal("chrome", {
      storage: { sync: { get: async (keys: string | Record<string, unknown>) => (typeof keys === "string" ? { [keys]: synced[keys] } : { ...keys, ...synced }), set } },
    });
  });

  it("reads the stored preferences through the sanitizer", async () => {
    await expect(getSettings()).resolves.toEqual(DEFAULT_SETTINGS);
    synced = { defaultFilter: "nonsense", defaultDuration: 47, includeLinks: true, topLinkUrl: "javascript:alert(1)" };
    await expect(getSettings()).resolves.toEqual({ ...DEFAULT_SETTINGS, defaultDuration: 45, includeLinks: true });
  });

  it("remembers the last view beside the preferences, and reads only text back", async () => {
    await expect(getLastView()).resolves.toBe("");
    saveLastView("project:6X7");
    expect(set).toHaveBeenCalledExactlyOnceWith({ [LAST_VIEW_KEY]: "project:6X7" });
    await expect(getLastView()).resolves.toBe("project:6X7");
    synced[LAST_VIEW_KEY] = { preset: "all" };
    await expect(getLastView()).resolves.toBe("");
    expect(Object.keys(DEFAULT_SETTINGS)).not.toContain(LAST_VIEW_KEY); // state, not a preference
  });

  it("shrugs off a view that could not be saved", async () => {
    set.mockRejectedValueOnce(new Error("QUOTA_BYTES_PER_ITEM quota exceeded"));
    expect(() => saveLastView("preset:all")).not.toThrow();
    vi.stubGlobal("chrome", { storage: { sync: { set: () => { throw new Error("Extension context invalidated."); } } } });
    expect(() => saveLastView("preset:all")).not.toThrow();
    await Promise.resolve(); // an unhandled rejection here would fail the run
  });
});
