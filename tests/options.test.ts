// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const sync: Record<string, unknown> = {};
vi.stubGlobal("chrome", {
  runtime: {
    id: "test",
    getManifest: () => ({}),
    sendMessage: async () => ({ ok: true, data: { googleConfigured: false, googleConnected: false, googleDisabled: false, timeZone: null } }),
  },
  storage: {
    sync: { get: async (defaults: Record<string, unknown>) => ({ ...defaults, ...sync }), set: async (values: Record<string, unknown>) => void Object.assign(sync, values) },
    local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
  },
  tabs: { create: vi.fn() },
});

const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const type = (id: string, value: string) => {
  field(id).value = value;
  field(id).dispatchEvent(new Event("input", { bubbles: true }));
};
const leave = (id: string) => field(id).dispatchEvent(new Event("blur"));

beforeAll(async () => {
  vi.useFakeTimers();
  const html = readFileSync(resolve(import.meta.dirname, "../src/options/options.html"), "utf8");
  document.body.innerHTML = /<body>([\s\S]*)<script/.exec(html)![1]!;
  await import("../src/options/options");
  await vi.advanceTimersByTimeAsync(0); // let the boot code fill the form
});
afterAll(() => {
  vi.useRealTimers();
});

it("keeps what is typed in the next field after leaving another one", async () => {
  type("defaultTitle", "Plan");
  leave("defaultTitle");
  await vi.advanceTimersByTimeAsync(100);
  type("defaultDuration", "45"); // typed before anything was saved
  await vi.advanceTimersByTimeAsync(260); // past the old 350 ms refill
  expect(field("defaultDuration").value).toBe("45");
  expect(field("defaultTitle").value).toBe("Plan");
  await vi.advanceTimersByTimeAsync(400);
  expect(sync).toMatchObject({ defaultTitle: "Plan", defaultDuration: 45 });
  expect(field("defaultDuration").value).toBe("45");
});

it("shows the sanitized value of the field being left, and only that field", async () => {
  type("defaultDuration", "47");
  type("topLinkText", "  My   board ");
  type("topLinkUrl", "example.com/a b");
  leave("defaultDuration");
  expect(field("defaultDuration").value).toBe("45");
  expect(field("topLinkText").value).toBe("  My   board "); // still being edited
  expect(field("topLinkUrl").value).toBe("example.com/a b");
  leave("topLinkText");
  expect(field("topLinkText").value).toBe("My board");

  type("defaultTitle", "   ");
  leave("defaultTitle");
  expect(field("defaultTitle").value).toBe("Todoist");
  await vi.advanceTimersByTimeAsync(400);
  expect(sync).toMatchObject({ defaultDuration: 45, defaultTitle: "Todoist", topLinkText: "My board" });
});

it("shows the state of both connections, and only the buttons that can do something", () => {
  expect(document.getElementById("token-state")!.textContent).toBe("Not connected");
  expect(document.getElementById("test-token")!.hidden).toBe(true);
  expect(document.getElementById("remove-token")!.hidden).toBe(true);
  // This build has no OAuth client ID.
  expect(document.getElementById("g-conn")!.textContent).toBe("Needs setup");
  expect(document.getElementById("g-disconnect")!.hidden).toBe(true);
  expect((document.getElementById("setup") as HTMLDetailsElement).open).toBe(true);
});
