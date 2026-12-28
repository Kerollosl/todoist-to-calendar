// The service worker's entry point (src/background/index.ts): what it sets up
// each time it starts, and whom it answers.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Result } from "../src/shared/messages";
import { TOKEN_KEY } from "../src/shared/settings";

type Sender = { id?: string; url?: string; tab?: object };
type OnMessage = (message: unknown, sender: Sender, respond: (r: Result<unknown>) => void) => boolean;
type OnChanged = (changes: Record<string, unknown>, area: string) => void;

const ID = "dbpjookphadmnhcajloppmfhifjglbhi";
const messageListeners: OnMessage[] = [];
const storageListeners: OnChanged[] = [];
// Plain records, not mocks: what happens while the script loads must still be there when a test looks.
const accessLevels: string[] = [];
const setAccessLevel = async (options: { accessLevel: string }) => void accessLevels.push(options.accessLevel);
const removeSession = vi.fn(async (_key: string) => {});
const openOptionsPage = vi.fn(async () => {});
const createTab = vi.fn(async (_options: { url: string }) => ({}));
const addListener = () => ({ addListener: vi.fn() });
vi.stubGlobal("__TTC_DEV__", false);
vi.stubGlobal("chrome", {
  runtime: {
    id: ID,
    getURL: (path: string) => `chrome-extension://${ID}/${path}`,
    onMessage: { addListener: (listener: OnMessage) => void messageListeners.push(listener) },
    onInstalled: addListener(),
    onStartup: addListener(),
    openOptionsPage,
  },
  tabs: { create: createTab },
  action: { onClicked: addListener() },
  storage: {
    local: { setAccessLevel, get: async () => ({}) },
    session: { remove: removeSession, get: async () => ({}), set: async () => {} },
    sync: { get: async () => ({}), set: async () => {} },
    onChanged: { addListener: (listener: OnChanged) => void storageListeners.push(listener) },
  },
});

await import("../src/background/index");

/** Send one message the way Chrome would; resolves with the answer, or null when the worker declines to answer. */
function ask(message: unknown, sender: Sender): Promise<Result<unknown> | null> {
  return new Promise((resolve) => {
    const willAnswer = messageListeners[0]!(message, sender, resolve);
    if (!willAnswer) setTimeout(() => resolve(null), 0);
  });
}
const calendarTab: Sender = { id: ID, url: "https://calendar.google.com/calendar/u/0/r/week", tab: {} };

beforeEach(() => {
  openOptionsPage.mockClear();
  removeSession.mockClear();
});

describe("the worker at startup", () => {
  it("closes chrome.storage.local to content scripts before anything else can ask", () => {
    // Done while the script loads, not in a handler: a worker is restarted often, and each start must do it.
    expect(accessLevels).toEqual(["TRUSTED_CONTEXTS"]);
  });

  it("drops the cached projects when the Todoist token changes", () => {
    expect(storageListeners).toHaveLength(1);
    storageListeners[0]!({ defaultFilter: { newValue: "all" } }, "sync");
    storageListeners[0]!({ googleDisabled: { newValue: true } }, "local");
    expect(removeSession).not.toHaveBeenCalled();
    storageListeners[0]!({ [TOKEN_KEY]: { newValue: "another-account" } }, "local");
    expect(removeSession).toHaveBeenCalledExactlyOnceWith("projectsCache");
  });

  it("listens for requests", () => {
    expect(messageListeners).toHaveLength(1);
  });
});

describe("the worker's callers", () => {
  it("answers its own content script on Calendar and its own pages", async () => {
    await expect(ask({ type: "options/open" }, calendarTab)).resolves.toEqual({ ok: true, data: null });
    await expect(ask({ type: "options/open" }, { id: ID, url: `chrome-extension://${ID}/options.html` })).resolves.toEqual({ ok: true, data: null });
    expect(openOptionsPage).toHaveBeenCalledTimes(2);
  });

  it("ignores everyone else", async () => {
    const strangers: Sender[] = [
      { id: "someotherextensionidsomeotherext", url: "https://calendar.google.com/calendar/u/0/r", tab: {} }, // another extension
      { id: ID, url: "https://app.todoist.com.evil.example/app/today", tab: {} },
      { id: ID, url: "https://calendar.google.com.evil.example/", tab: {} },
      { id: ID, url: "https://calendar.google.com/calendar/u/0/r" }, // claims Calendar, but is not a tab
      { id: ID, url: "not a url", tab: {} },
      { id: ID, tab: {} },
    ];
    for (const sender of strangers) await expect(ask({ type: "options/open" }, sender)).resolves.toBeNull();
    expect(openOptionsPage).not.toHaveBeenCalled();
  });

  it("answers the script on Todoist only for what its buttons need", async () => {
    const todoistTab: Sender = { id: ID, url: "https://app.todoist.com/app/inbox", tab: {} };
    await expect(ask({ type: "options/open" }, todoistTab)).resolves.toEqual({ ok: true, data: null });
    for (const type of ["tasks/list", "google/connect", "google/disconnect", "ics/add", "ics/remove", "todoist/test", "dev/reload"]) {
      await expect(ask({ type }, todoistTab)).resolves.toBeNull();
    }
  });

  it("opens Claude with the prompt for a board, and for nothing else", async () => {
    const todoistTab: Sender = { id: ID, url: "https://app.todoist.com/app/inbox", tab: {} };
    await expect(ask({ type: "claude/open", projectUrl: "https://app.todoist.com/app/project/home-6X7?x=1" }, todoistTab)).resolves.toEqual({ ok: true, data: null });
    const { url } = createTab.mock.calls[0]![0];
    expect(url).toMatch(/^https:\/\/claude\.ai\/new\?q=/);
    expect(new URL(url).searchParams.get("q")).toContain("Todoist project: https://app.todoist.com/app/project/home-6X7\n");
    for (const projectUrl of ["https://evil.example/app/inbox", "https://app.todoist.com/app/today", "nonsense", undefined]) {
      await expect(ask({ type: "claude/open", projectUrl }, todoistTab)).resolves.toMatchObject({ ok: false, error: { kind: "bad-request" } });
    }
    expect(createTab).toHaveBeenCalledTimes(1);
  });

  it("ignores messages that are not requests, and refuses the dev-only one in a normal build", async () => {
    await expect(ask({ type: "tokens/read" }, calendarTab)).resolves.toBeNull();
    await expect(ask("options/open", calendarTab)).resolves.toBeNull();
    await expect(ask({ type: "dev/reload" }, calendarTab)).resolves.toMatchObject({ ok: false, error: { kind: "bad-request" } });
  });

  it("answers a failure with what went wrong, never by throwing", async () => {
    // No Todoist token is stored in this stub.
    await expect(ask({ type: "tasks/list", filter: { kind: "all" } }, calendarTab)).resolves.toMatchObject({ ok: false, error: { kind: "no-token", service: "todoist" } });
  });
});
