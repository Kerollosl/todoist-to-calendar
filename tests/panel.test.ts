// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Api, Result } from "../src/shared/messages";
import type { ErrorInfo, TodoistTask } from "../src/shared/types";

type ListData = Api["tasks/list"]["res"];

const task = (id: string, over: Partial<TodoistTask> = {}): TodoistTask => ({
  id,
  content: `Task ${id}`,
  description: "",
  project_id: "inbox",
  priority: 1,
  due: null,
  duration: null,
  child_order: Number(id.replace(/\D/g, "")) || 0,
  ...over,
});
const data = (tasks: TodoistTask[], over: Partial<ListData> = {}): ListData => ({
  tasks,
  projects: [{ id: "inbox", name: "Inbox", child_order: 0, inbox_project: true }],
  sections: [],
  ...over,
});

let reply: () => Promise<Result<ListData>> | Result<ListData>;
const ok = (value: ListData) => (reply = () => ({ ok: true, data: structuredClone(value) }));
const fail = (error: ErrorInfo) => (reply = () => ({ ok: false, error }));
const sendMessage = vi.fn(async (message: { type: string }) => (message.type === "tasks/list" ? reply() : { ok: true, data: null }));

vi.stubGlobal("chrome", {
  runtime: { id: "test", sendMessage },
  storage: { sync: { get: async (defaults: unknown) => defaults }, onChanged: { addListener: vi.fn() } },
});
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn() }));

const { Panel } = await import("../src/content/panel");

const hooks = () => ({ onOpenChange: vi.fn<(open: boolean, hadFocus: boolean) => void>(), onSchedule: vi.fn<(anchor: DOMRect) => void>() });

async function openPanel(initial: ListData) {
  ok(initial);
  const on = hooks();
  const panel = new Panel(on);
  document.body.replaceChildren(panel.el);
  await panel.show();
  // show() starts the first load without awaiting it; the refresh button is disabled while it runs.
  await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled());
  await vi.waitFor(() => expect(panel.el.querySelector<HTMLButtonElement>('[aria-label="Refresh tasks"]')!.disabled).toBe(false));
  const rows = () => [...panel.listElement.querySelectorAll<HTMLElement>(".row")];
  return { panel, on, rows, ids: () => rows().map((row) => row.dataset.id) };
}

beforeEach(() => {
  sendMessage.mockClear();
});

/** A reply the test resolves by hand, to look at the panel while a load is in flight. */
function deferred() {
  let resolve!: (value: Result<ListData>) => void;
  const promise = new Promise<Result<ListData>>((r) => (resolve = r));
  reply = () => promise;
  return { answer: (value: ListData) => resolve({ ok: true, data: value }), fail: (error: ErrorInfo) => resolve({ ok: false, error }) };
}
const view = (panel: InstanceType<typeof Panel>) => ({
  skeleton: panel.el.querySelector(".status.skeleton:not([hidden])") !== null,
  empty: panel.listElement.querySelector(".empty")?.textContent ?? null,
  listHidden: panel.listElement.hidden,
  footer: panel.el.querySelector(".foot .count")!.textContent,
});
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("Panel loading states", () => {
  it("shows only the skeleton until the first load answers", async () => {
    const load = deferred();
    const panel = new Panel(hooks());
    document.body.replaceChildren(panel.el);
    await panel.show();
    expect(view(panel)).toEqual({ skeleton: true, empty: null, listHidden: true, footer: "" });
    load.answer(data([]));
    await settle();
    expect(view(panel)).toMatchObject({ skeleton: false, empty: "All clear. No tasks here.", listHidden: false });
  });

  it("keeps an empty view's message while it refreshes", async () => {
    const { panel } = await openPanel(data([]));
    const load = deferred();
    const refreshing = panel.refresh();
    expect(view(panel)).toMatchObject({ skeleton: false, empty: "All clear. No tasks here.", listHidden: false });
    load.answer(data([]));
    await refreshing;
    expect(view(panel)).toMatchObject({ skeleton: false, empty: "All clear. No tasks here.", listHidden: false });
  });

  it("goes back to the skeleton when another view is picked", async () => {
    const { panel, ids } = await openPanel(data([task("t1")]));
    const load = deferred();
    panel.el.querySelector<HTMLElement>(".switcher")!.click();
    panel.el.querySelector<HTMLElement>('.menu [data-value="preset:today"]')!.click();
    expect(view(panel)).toEqual({ skeleton: true, empty: null, listHidden: true, footer: "" });
    load.answer(data([task("t9")]));
    await settle();
    expect(ids()).toEqual(["t9"]);
    expect(view(panel).skeleton).toBe(false);
  });
});

describe("Panel when a refresh fails", () => {
  const network: ErrorInfo = { kind: "network", service: "todoist", message: "Couldn't reach Todoist. Check your connection and try again." };
  const status = (panel: InstanceType<typeof Panel>) => {
    const el = panel.el.querySelector<HTMLElement>(".status")!;
    return el.hidden ? null : { text: el.querySelector("p")?.textContent, button: el.querySelector("button")?.textContent, notice: el.classList.contains("notice") };
  };

  it("keeps the loaded list and the selection, with a one-line notice and a retry", async () => {
    const { panel, rows, ids } = await openPanel(data([task("t1"), task("t2"), task("t3")]));
    rows()[1]!.click();
    const before = rows();
    fail(network);
    await panel.refresh();
    expect(rows()[0]).toBe(before[0]); // not rebuilt
    expect(panel.selectedTasks().map((t) => t.id)).toEqual(["t2"]);
    expect(status(panel)).toEqual({ text: "Couldn't reach Todoist. Showing the last loaded tasks.", button: "Try again", notice: true });
    expect(view(panel).footer).toBe("1 selected · drag onto the calendar");

    ok(data([task("t1"), task("t2"), task("t3")]));
    panel.el.querySelector<HTMLElement>(".status button")!.click();
    await vi.waitFor(() => expect(status(panel)).toBeNull());
    expect(ids()).toEqual(["t1", "t2", "t3"]);
    expect(rows()[0]).toBe(before[0]);
    expect(panel.selectedTasks().map((t) => t.id)).toEqual(["t2"]);
  });

  it("shows the full error when nothing was loaded yet", async () => {
    fail(network);
    const panel = new Panel(hooks());
    document.body.replaceChildren(panel.el);
    await panel.show();
    await vi.waitFor(() => expect(status(panel)).toEqual({ text: network.message, button: "Try again", notice: false }));
    expect(view(panel)).toMatchObject({ skeleton: false, listHidden: true, footer: "" });
  });

  it("replaces the list when the token has to be fixed first", async () => {
    const { panel, rows } = await openPanel(data([task("t1"), task("t2")]));
    rows()[0]!.click();
    fail({ kind: "auth", service: "todoist", message: "Todoist rejected the API token. Fix it in the extension options." });
    await panel.refresh();
    expect(rows()).toEqual([]);
    expect(panel.selectedTasks()).toEqual([]);
    expect(status(panel)).toMatchObject({ button: "Fix token", notice: false });
    expect(view(panel).footer).toBe("");
  });
});

describe("Panel scroll position", () => {
  const pageEl = (panel: InstanceType<typeof Panel>) => panel.listElement.querySelector<HTMLElement>(".page")!;

  it("survives a refresh that rebuilds the rows", async () => {
    const { panel, rows } = await openPanel(data([task("t1"), task("t2")]));
    pageEl(panel).scrollTop = 120;
    const before = rows()[0];
    ok(data([task("t1"), task("t2"), task("t3")]));
    await panel.refresh();
    expect(rows()[0]).not.toBe(before);
    expect(pageEl(panel).scrollTop).toBe(120);

    panel.removeTasks(["t3"]);
    expect(pageEl(panel).scrollTop).toBe(120);
  });

  it("is not pulled back to the keyboard cursor by a re-render", async () => {
    const { panel, rows } = await openPanel(data([task("t1"), task("t2")]));
    rows()[0]!.click(); // puts the cursor on t1
    const reveal = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    ok(data([task("t1"), task("t2"), task("t3")]));
    await panel.refresh();
    expect(reveal).not.toHaveBeenCalled();
    rows()[2]!.click();
    expect(reveal).toHaveBeenCalledTimes(1);
    reveal.mockRestore();
  });

  it("starts at the top again for a search", async () => {
    const { panel } = await openPanel(data([task("t1"), task("t2")]));
    pageEl(panel).scrollTop = 120;
    const search = panel.el.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = "task";
    search.dispatchEvent(new Event("input"));
    expect(pageEl(panel).scrollTop).toBe(0);
  });
});

describe("Panel refresh", () => {
  it("lists the loaded tasks", async () => {
    const { ids } = await openPanel(data([task("t1"), task("t2")]));
    expect(ids()).toEqual(["t1", "t2"]);
  });

  it("leaves the rows alone when a refresh returns what is already shown", async () => {
    const { panel, rows } = await openPanel(data([task("t1"), task("t2")]));
    const before = rows();
    await panel.refresh();
    expect(rows()).toEqual(before);
    expect(rows()[0]).toBe(before[0]); // the same elements, not equal copies

    ok(data([task("t1"), task("t2"), task("t3")]));
    await panel.refresh();
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).not.toBe(before[0]);
  });

  it("shows a task again when it was dropped locally but the next refresh still returns it", async () => {
    const { panel, ids } = await openPanel(data([task("t1"), task("t2")]));
    panel.removeTasks(["t1"]);
    expect(ids()).toEqual(["t2"]);
    await panel.refresh(); // same payload as the first load
    expect(ids()).toEqual(["t1", "t2"]);
  });

  it("holds re-renders while a drag is in flight, then renders once", async () => {
    const { panel, rows, ids } = await openPanel(data([task("t1"), task("t2")]));
    const before = rows();
    panel.holdRenders(true);
    ok(data([task("t2"), task("t3")]));
    await panel.refresh();
    panel.removeTasks(["t2"]);
    expect(rows()).toEqual(before);
    expect(rows()[0]).toBe(before[0]);
    panel.holdRenders(false);
    expect(ids()).toEqual(["t3"]);
  });
});

describe("Panel search", () => {
  const many = (count: number) => Array.from({ length: count }, (_, i) => task(`t${i + 1}`));
  const searchBox = (panel: InstanceType<typeof Panel>) => panel.el.querySelector<HTMLInputElement>('input[type="search"]')!;
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input"));
  };
  const key = (panel: InstanceType<typeof Panel>, name: string) => panel.handleKey(new KeyboardEvent("keydown", { key: name }), true);

  afterEach(() => {
    vi.useRealTimers();
  });

  it("filters a short list on every keystroke", async () => {
    const { panel, ids } = await openPanel(data(many(150)));
    type(searchBox(panel), "t15");
    expect(ids()).toEqual(["t15", "t150"]);
    type(searchBox(panel), "t150");
    expect(ids()).toEqual(["t150"]);
  });

  it("waits for a pause in the typing before filtering a long list", async () => {
    const { panel, rows, ids } = await openPanel(data(many(151)));
    vi.useFakeTimers();
    const first = rows()[0];
    for (const typed of ["t", "t1", "t15"]) {
      type(searchBox(panel), typed);
      vi.advanceTimersByTime(100); // still typing
      expect(rows()).toHaveLength(151);
      expect(rows()[0]).toBe(first); // not rebuilt once per key
    }
    vi.advanceTimersByTime(49);
    expect(rows()).toHaveLength(151);
    vi.advanceTimersByTime(1);
    expect(ids()).toEqual(["t15", "t150", "t151"]);
  });

  it("filters at once when a key moves from the search box into the list", async () => {
    const { panel, ids } = await openPanel(data(many(151)));
    vi.useFakeTimers();
    searchBox(panel).focus();
    type(searchBox(panel), "t15");
    expect(key(panel, "ArrowDown")).toBe(true);
    expect(ids()).toEqual(["t15", "t150", "t151"]);
    // The cursor lands on the first task of the filtered list, not of the one before it.
    expect(panel.listElement.querySelector<HTMLElement>(".row.active")?.dataset.id).toBe("t15");
    const shown = panel.listElement.querySelector(".row");
    vi.advanceTimersByTime(1000);
    expect(panel.listElement.querySelector(".row")).toBe(shown); // and the pause does not rebuild it again
  });

  it("acts on the filtered list when a list key arrives during the pause", async () => {
    const { panel, ids } = await openPanel(data(many(151)));
    vi.useFakeTimers();
    type(searchBox(panel), "t15");
    panel.listElement.focus();
    expect(key(panel, "End")).toBe(true);
    expect(ids()).toEqual(["t15", "t150", "t151"]);
    expect(panel.listElement.querySelector<HTMLElement>(".row.active")?.dataset.id).toBe("t151");
  });

  it("clears a long list's search at once on Escape", async () => {
    const { panel, rows } = await openPanel(data(many(151)));
    vi.useFakeTimers();
    searchBox(panel).focus();
    type(searchBox(panel), "t15");
    vi.advanceTimersByTime(150);
    expect(rows()).toHaveLength(3);
    type(searchBox(panel), "t15x");
    expect(key(panel, "Escape")).toBe(true);
    expect(searchBox(panel).value).toBe("");
    expect(rows()).toHaveLength(151);
    const first = rows()[0];
    vi.advanceTimersByTime(1000);
    expect(rows()[0]).toBe(first);
  });
});

describe("Panel scheduling without a drag", () => {
  const scheduleBtn = (panel: InstanceType<typeof Panel>) => [...panel.el.querySelectorAll<HTMLButtonElement>(".foot button")].find((b) => b.textContent === "Schedule…")!;
  const key = (panel: InstanceType<typeof Panel>, name: string, init: KeyboardEventInit = {}) => panel.handleKey(new KeyboardEvent("keydown", { key: name, ...init }), true);

  it("offers Schedule… only while something is selected", async () => {
    const { panel, on, rows } = await openPanel(data([task("t1"), task("t2")]));
    expect(scheduleBtn(panel).hidden).toBe(true);
    rows()[1]!.click();
    expect(scheduleBtn(panel).hidden).toBe(false);
    scheduleBtn(panel).click();
    expect(on.onSchedule).toHaveBeenCalledTimes(1);
    expect(panel.selectedTasks().map((t) => t.id)).toEqual(["t2"]);
    panel.dispatch({ type: "clear" });
    expect(scheduleBtn(panel).hidden).toBe(true);
  });

  it("schedules the selection on Ctrl+Enter or ⌘+Enter from the list", async () => {
    const { panel, on, rows } = await openPanel(data([task("t1"), task("t2"), task("t3")]));
    rows()[0]!.click();
    rows()[2]!.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    panel.listElement.focus();
    expect(key(panel, "Enter", { ctrlKey: true })).toBe(true);
    expect(key(panel, "Enter", { metaKey: true })).toBe(true);
    expect(on.onSchedule).toHaveBeenCalledTimes(2);
    expect(panel.selectedTasks().map((t) => t.id)).toEqual(["t1", "t3"]); // Enter did not toggle anything
  });

  it("schedules the task under the keyboard cursor when nothing is selected", async () => {
    const { panel, on } = await openPanel(data([task("t1"), task("t2")]));
    panel.listElement.focus();
    key(panel, "ArrowDown");
    key(panel, "ArrowDown");
    expect(panel.selectedTasks()).toEqual([]);
    expect(key(panel, "Enter", { ctrlKey: true })).toBe(true);
    expect(panel.selectedTasks().map((t) => t.id)).toEqual(["t2"]);
    expect(on.onSchedule).toHaveBeenCalledTimes(1);
  });

  it("does nothing with an empty list", async () => {
    const { panel, on } = await openPanel(data([]));
    panel.listElement.focus();
    key(panel, "Enter", { ctrlKey: true });
    expect(on.onSchedule).not.toHaveBeenCalled();
  });
});

describe("Panel closing", () => {
  it("says the focus was inside when closed from the keyboard, so it can be given a home", async () => {
    const { panel, on } = await openPanel(data([task("t1")]));
    panel.listElement.focus();
    on.onOpenChange.mockClear();
    panel.handleKey(new KeyboardEvent("keydown", { key: "Escape" }), true);
    expect(panel.open).toBe(false);
    expect(on.onOpenChange).toHaveBeenCalledExactlyOnceWith(false, true);
  });

  it("leaves the focus alone when it was elsewhere", async () => {
    const { panel, on } = await openPanel(data([task("t1")]));
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    on.onOpenChange.mockClear();
    panel.close();
    expect(on.onOpenChange).toHaveBeenCalledExactlyOnceWith(false, false);
  });
});
