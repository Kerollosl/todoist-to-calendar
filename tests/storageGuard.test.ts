import { beforeEach, describe, expect, it, vi } from "vitest";
import { TOKEN_KEY } from "../src/shared/settings";

type Listener = (changes: Record<string, unknown>, area: string) => void;
const listeners: Listener[] = [];
const setAccessLevel = vi.fn(async (_options: { accessLevel: string }) => {});
const removeSession = vi.fn(async (_key: string) => {});
const chromeStub = {
  storage: {
    local: { setAccessLevel } as { setAccessLevel?: typeof setAccessLevel },
    session: { remove: removeSession },
    onChanged: { addListener: (listener: Listener) => void listeners.push(listener) },
  },
};
vi.stubGlobal("chrome", chromeStub);
const { PROJECTS_CACHE_KEY, forgetProjectsWhenTokenChanges, keepLocalStorageFromContentScripts } = await import("../src/background/storageGuard");

beforeEach(() => {
  listeners.length = 0;
  vi.clearAllMocks();
  chromeStub.storage.local.setAccessLevel = setAccessLevel;
});

describe("keepLocalStorageFromContentScripts", () => {
  it("limits chrome.storage.local to extension contexts", () => {
    keepLocalStorageFromContentScripts();
    expect(setAccessLevel).toHaveBeenCalledExactlyOnceWith({ accessLevel: "TRUSTED_CONTEXTS" });
  });

  it("does nothing on a browser without setAccessLevel", () => {
    delete chromeStub.storage.local.setAccessLevel;
    expect(() => keepLocalStorageFromContentScripts()).not.toThrow();
  });

  it("survives the call throwing or rejecting", async () => {
    setAccessLevel.mockImplementationOnce(() => {
      throw new Error("not allowed here");
    });
    expect(() => keepLocalStorageFromContentScripts()).not.toThrow();
    setAccessLevel.mockRejectedValueOnce(new Error("nope"));
    expect(() => keepLocalStorageFromContentScripts()).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0)); // an unhandled rejection would fail the run
  });
});

describe("forgetProjectsWhenTokenChanges", () => {
  const change = (changes: Record<string, unknown>, area: string) => listeners.forEach((listener) => listener(changes, area));

  it("drops the cached projects when the token is replaced or removed", () => {
    forgetProjectsWhenTokenChanges();
    change({ [TOKEN_KEY]: { oldValue: "a", newValue: "b" } }, "local");
    expect(removeSession).toHaveBeenCalledExactlyOnceWith(PROJECTS_CACHE_KEY);
    change({ [TOKEN_KEY]: { oldValue: "b" } }, "local");
    expect(removeSession).toHaveBeenCalledTimes(2);
  });

  it("keeps them through every other storage change", () => {
    forgetProjectsWhenTokenChanges();
    change({ googleDisabled: { newValue: true } }, "local");
    change({ [TOKEN_KEY]: { newValue: "x" } }, "sync");
    change({ [PROJECTS_CACHE_KEY]: { newValue: {} } }, "session");
    expect(removeSession).not.toHaveBeenCalled();
  });
});
