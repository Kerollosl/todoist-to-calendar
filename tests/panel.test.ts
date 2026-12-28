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

// chrome.storage.sync: empty unless a test fills `synced` (settings and the remembered view).
let synced: Record<string, unknown> = {};
const syncSet = vi.fn(async (items: Record<string, unknown>) => void Object.assign(synced, items));
vi.stubGlobal("chrome", {
  runtime: { id: "test", sendMessage },
  storage: {
    sync: {
      get: async (keys: string | Record<string, unknown>) => (typeof keys === "string" ? { [keys]: synced[keys] } : { ...keys, ...synced }),
      set: syncSet,
    },
    onChanged: { addListener: vi.fn() },
  },
});
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn() }));

const { Panel } = await import("../src/content/panel");

const hooks = () => ({ onOpenChange: vi.fn<(open: boolean, hadFocus: boolean) => void>(), onSchedule: vi.fn<(tasks: TodoistTask[], anchor: DOMRect) => void>(), onImport: vi.fn<() => void>() });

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
  syncSet.mockClear();
  synced = {};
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
    expect(view(panel).footer).toMatch(/^1 selected/);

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
  const scheduled = (on: ReturnType<typeof hooks>) => on.onSchedule.mock.calls.map(([tasks]) => tasks.map((t) => t.id));
  const key = (panel: InstanceType<typeof Panel>, name: string, init: KeyboardEventInit = {}) => panel.handleKey(new KeyboardEvent("keydown", { key: name, ...init }), true);

  it("offers Schedule… only while something is selected", async () => {
    const { panel, on, rows } = await openPanel(data([task("t1"), task("t2")]));
    expect(scheduleBtn(panel).hidden).toBe(true);
    rows()[1]!.click();
    expect(scheduleBtn(panel).hidden).toBe(false);
    scheduleBtn(panel).click();
    expect(scheduled(on)).toEqual([["t2"]]);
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
    expect(scheduled(on)).toEqual([["t1", "t3"], ["t1", "t3"]]);
    expect(panel.selectedTasks().map((t) => t.id)).toEqual(["t1", "t3"]); // Enter did not toggle anything
  });

  it("schedules the task under the keyboard cursor when nothing is selected, without selecting it", async () => {
    const { panel, on } = await openPanel(data([task("t1"), task("t2"), task("t3")]));
    panel.listElement.focus();
    key(panel, "ArrowDown");
    key(panel, "ArrowDown");
    expect(key(panel, "Enter", { ctrlKey: true })).toBe(true);
    expect(scheduled(on)).toEqual([["t2"]]);
    expect(panel.selectedTasks()).toEqual([]);
    expect(scheduleBtn(panel).hidden).toBe(true);
    // The next task the cursor moves to is scheduled by itself, not together with the one before.
    key(panel, "ArrowDown");
    key(panel, "Enter", { metaKey: true });
    expect(scheduled(on)).toEqual([["t2"], ["t3"]]);
    expect(panel.selectedTasks()).toEqual([]);
  });

  it("puts an explicit selection before the cursor", async () => {
    const { panel, on, rows } = await openPanel(data([task("t1"), task("t2"), task("t3")]));
    rows()[0]!.click();
    panel.listElement.focus();
    key(panel, "ArrowDown"); // the cursor is now on t2, the selection is still t1
    key(panel, "Enter", { ctrlKey: true });
    expect(scheduled(on)).toEqual([["t1"]]);
  });

  it("says where the request came from: the button, or the cursor's row", async () => {
    const { panel, on, rows } = await openPanel(data([task("t1"), task("t2")]));
    const rect = (top: number) => ({ top, left: 40, width: 100, height: 30 }) as DOMRect;
    scheduleBtn(panel).getBoundingClientRect = () => rect(700);
    rows()[1]!.getBoundingClientRect = () => rect(180);
    panel.listElement.focus();
    key(panel, "ArrowDown");
    key(panel, "ArrowDown");
    key(panel, "Enter", { ctrlKey: true }); // nothing selected: the button is hidden and has no place on screen
    rows()[0]!.click();
    key(panel, "Enter", { ctrlKey: true });
    expect(on.onSchedule.mock.calls.map(([, anchor]) => anchor.top)).toEqual([180, 700]);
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

describe("Panel open in Todoist", () => {
  const link = (row: HTMLElement) => row.querySelector<HTMLAnchorElement>("a.row-open");
  // happy-dom would try to load the page, and decides so as the click passes the
  // link: note the click and cancel it on the way down, before it gets there.
  const watchClicks = (panel: InstanceType<typeof Panel>) => {
    const opened: string[] = [];
    panel.el.addEventListener(
      "click",
      (event) => {
        const a = (event.target as Element).closest("a");
        if (!a) return;
        opened.push(a.href);
        event.preventDefault();
      },
      true,
    );
    return opened;
  };

  it("gives each row a link to its task that opens apart from this page", async () => {
    const { rows } = await openPanel(data([task("6X7rM8997g3RQmvh"), task("t2")]));
    const a = link(rows().find((row) => row.dataset.id === "6X7rM8997g3RQmvh")!)!;
    expect(a.href).toBe("https://app.todoist.com/app/task/6X7rM8997g3RQmvh");
    expect(a.target).toBe("_blank");
    expect(a.rel.split(" ").sort()).toEqual(["noopener", "noreferrer"]);
    expect(a.getAttribute("aria-label")).toBe("Open in Todoist");
    expect(a.tabIndex).toBe(-1); // one tab stop for the list, not one per task
  });

  it("keeps the link's label out of the task's accessible name", async () => {
    const { rows } = await openPanel(data([task("t1", { content: "Call **Sam**", description: "About the offer", labels: ["errand"] }), task("../odd")]));
    const row = rows().find((r) => r.dataset.id === "t1")!;
    expect(row.getAttribute("role")).toBe("option");
    const named = row.getAttribute("aria-labelledby")!.split(" ").map((id) => row.querySelector(`[id="${id}"]`));
    expect(named).toHaveLength(1);
    expect(named[0]!.textContent).toBe("Call SamAbout the offer@errand"); // title, description and chips: what it was named by before the link
    expect(named[0]!.contains(link(row))).toBe(false);
    // Without a link there is nothing to keep out, and an odd ID is not used as an ID reference.
    expect(rows().find((r) => r.dataset.id === "../odd")!.hasAttribute("aria-labelledby")).toBe(false);
  });

  it("leaves out the link when the ID is not one a Todoist URL can be built from", async () => {
    const { rows } = await openPanel(data([task("../settings"), task("t2")]));
    const [odd, fine] = ["../settings", "t2"].map((id) => rows().find((row) => row.dataset.id === id)!);
    expect(link(odd!)).toBeNull();
    expect(link(fine!)).not.toBeNull();
    expect(odd!.children.length).toBe(fine!.children.length); // the row keeps its columns
  });

  it("opens the task without selecting it", async () => {
    const { panel, rows } = await openPanel(data([task("t1"), task("t2")]));
    const opened = watchClicks(panel);
    link(rows()[1]!)!.firstElementChild!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(opened).toEqual(["https://app.todoist.com/app/task/t2"]);
    expect(panel.selectedTasks()).toEqual([]);
  });

  it("opens the task under the keyboard cursor on O", async () => {
    const { panel } = await openPanel(data([task("t1"), task("t2")]));
    const opened = watchClicks(panel);
    const key = (name: string, init: KeyboardEventInit = {}) => panel.handleKey(new KeyboardEvent("keydown", { key: name, ...init }), true);
    panel.listElement.focus();
    expect(key("o")).toBe(true); // no cursor yet: nothing to open
    expect(opened).toEqual([]);
    key("ArrowDown");
    key("ArrowDown");
    expect(key("o")).toBe(true);
    expect(opened).toEqual(["https://app.todoist.com/app/task/t2"]);
    expect(key("o", { ctrlKey: true })).toBe(false); // Ctrl+O stays the browser's
    expect(opened).toHaveLength(1);
    expect(panel.selectedTasks()).toEqual([]);
  });
});

describe("Panel starting view", () => {
  const inbox = { id: "inbox", name: "Inbox", child_order: 0, inbox_project: true };
  const work = { id: "p7", name: "Work", child_order: 1 };
  const filters = () => sendMessage.mock.calls.map(([message]) => (message as unknown as { filter: unknown }).filter);
  const pick = (panel: InstanceType<typeof Panel>, value: string) => {
    panel.el.querySelector<HTMLElement>(".switcher")!.click();
    panel.el.querySelector<HTMLElement>(`.menu [data-value="${value}"]`)!.click();
  };
  const label = (panel: InstanceType<typeof Panel>) => panel.el.querySelector(".switcher-label")!.textContent;

  it("opens on the default view and remembers nothing unless asked to", async () => {
    synced = { defaultFilter: "today", lastView: "preset:all" };
    const { panel } = await openPanel(data([task("t1")]));
    expect(filters()).toEqual([{ kind: "query", query: "today" }]);
    pick(panel, "preset:all");
    await settle();
    expect(syncSet).not.toHaveBeenCalled();
  });

  it("opens on the view it was last left on when the default view is Last used", async () => {
    synced = { defaultFilter: "last", lastView: "preset:upcoming" };
    const { panel } = await openPanel(data([task("t1")]));
    expect(filters()).toEqual([{ kind: "query", query: "7 days" }]);
    expect(label(panel)).toBe("Upcoming (7 days)");
    pick(panel, "preset:all");
    await settle();
    expect(syncSet).toHaveBeenCalledExactlyOnceWith({ lastView: "preset:all" });
  });

  it("opens the Inbox the first time, before anything was remembered", async () => {
    synced = { defaultFilter: "last" };
    await openPanel(data([task("t1")]));
    expect(filters()).toEqual([{ kind: "inbox" }]);
  });

  it("reopens a remembered project", async () => {
    synced = { defaultFilter: "last", lastView: "project:p7" };
    const { panel } = await openPanel(data([task("t1", { project_id: "p7" })], { projects: [inbox, work] }));
    expect(filters()).toEqual([{ kind: "project", projectId: "p7" }]);
    expect(label(panel)).toBe("Work");
    expect(syncSet).not.toHaveBeenCalled();
  });

  it("falls back to the Inbox when the remembered project is no longer listed", async () => {
    synced = { defaultFilter: "last", lastView: "project:gone" };
    const { panel, ids } = await openPanel(data([task("t1")], { projects: [inbox, work] }));
    await vi.waitFor(() => expect(filters()).toEqual([{ kind: "project", projectId: "gone" }, { kind: "inbox" }]));
    await vi.waitFor(() => expect(ids()).toEqual(["t1"]));
    expect(label(panel)).toBe("Inbox");
    expect(syncSet).toHaveBeenCalledExactlyOnceWith({ lastView: "preset:inbox" });
  });

  it("falls back to the Inbox when Todoist refuses the remembered project", async () => {
    synced = { defaultFilter: "last", lastView: "project:gone" };
    reply = () => ({ ok: false, error: { kind: "http", service: "todoist", status: 404, message: "Todoist error 404" } });
    const panel = new Panel(hooks());
    document.body.replaceChildren(panel.el);
    await panel.show();
    await vi.waitFor(() => expect(filters()).toEqual([{ kind: "project", projectId: "gone" }, { kind: "inbox" }]));
    expect(filters()).toHaveLength(2); // once, not a loop: the Inbox failing too is shown as the error it is
    expect(label(panel)).toBe("Inbox");
    expect(panel.el.querySelector(".status p")?.textContent).toContain("Todoist error 404");
  });

  it("keeps the remembered project through a Todoist outage, and still checks it once Todoist answers", async () => {
    for (const error of [
      { kind: "http", service: "todoist", status: 503, message: "Todoist error 503" },
      { kind: "http", service: "todoist", message: "Couldn't find your Todoist Inbox." }, // no status: not Todoist's verdict on the project
      { kind: "rate-limit", service: "todoist", status: 429, message: "Todoist rate limit reached." },
      { kind: "offline", service: "todoist", message: "You're offline." },
    ] satisfies ErrorInfo[]) {
      synced = { defaultFilter: "last", lastView: "project:p7" };
      sendMessage.mockClear();
      reply = () => ({ ok: false, error });
      const panel = new Panel(hooks());
      document.body.replaceChildren(panel.el);
      await panel.show();
      await vi.waitFor(() => expect(panel.el.querySelector(".status button")).not.toBeNull());
      expect(filters()).toEqual([{ kind: "project", projectId: "p7" }]);
      expect(syncSet).not.toHaveBeenCalled(); // the Inbox did not overwrite the remembered project
      expect(label(panel)).toBe("Project");

      // Todoist is back and the project turns out to be gone after all: now the Inbox opens.
      reply = () => ({ ok: false, error: { kind: "http", service: "todoist", status: 404, message: "Todoist error 404" } });
      await panel.refresh();
      await vi.waitFor(() => expect(filters()).toEqual([{ kind: "project", projectId: "p7" }, { kind: "project", projectId: "p7" }, { kind: "inbox" }]));
      expect(syncSet).toHaveBeenCalledExactlyOnceWith({ lastView: "preset:inbox" });
      syncSet.mockClear();
    }
  });

  it("stops checking once the remembered project has loaded", async () => {
    synced = { defaultFilter: "last", lastView: "project:p7" };
    const { panel } = await openPanel(data([task("t1", { project_id: "p7" })], { projects: [inbox, work] }));
    reply = () => ({ ok: false, error: { kind: "http", service: "todoist", status: 404, message: "Todoist error 404" } });
    await panel.refresh(); // a later 404 is an error to show, not a reason to leave the view
    expect(filters()).toEqual([{ kind: "project", projectId: "p7" }, { kind: "project", projectId: "p7" }]);
    expect(label(panel)).toBe("Work");
    expect(syncSet).not.toHaveBeenCalled();
  });

  it("keeps the remembered project when the load only failed for lack of a connection", async () => {
    synced = { defaultFilter: "last", lastView: "project:p7" };
    reply = () => ({ ok: false, error: { kind: "network", service: "todoist", message: "Couldn't reach Todoist." } });
    const panel = new Panel(hooks());
    document.body.replaceChildren(panel.el);
    await panel.show();
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled());
    await settle();
    expect(filters()).toEqual([{ kind: "project", projectId: "p7" }]);
    expect(syncSet).not.toHaveBeenCalled();
  });
});

describe("Panel focus while there is no list", () => {
  // The list is hidden while a view loads, and a hidden element cannot hold the focus.
  const status = (panel: InstanceType<typeof Panel>) => panel.el.querySelector<HTMLElement>(".status")!;
  const start = async () => {
    const load = deferred();
    const on = hooks();
    const panel = new Panel(on);
    document.body.replaceChildren(panel.el);
    await panel.show();
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled());
    return { panel, on, load };
  };
  const pick = (panel: InstanceType<typeof Panel>, value: string) => {
    panel.el.querySelector<HTMLElement>(".switcher")!.click();
    panel.el.querySelector<HTMLElement>(`.menu [data-value="${value}"]`)!.click();
  };

  it("parks the focus on the loading placeholder, then hands it to the list", async () => {
    const { panel, load } = await start();
    expect(panel.listElement.hidden).toBe(true);
    expect(document.activeElement).toBe(status(panel));
    expect(panel.el.contains(document.activeElement)).toBe(true); // so the key firewall keeps keys from Calendar
    load.answer(data([task("t1")]));
    await vi.waitFor(() => expect(panel.listElement.hidden).toBe(false));
    expect(document.activeElement).toBe(panel.listElement);
  });

  it("leaves the focus where the user put it while the view was loading", async () => {
    const { panel, load } = await start();
    const search = panel.el.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.focus();
    load.answer(data([task("t1")]));
    await vi.waitFor(() => expect(panel.listElement.hidden).toBe(false));
    expect(document.activeElement).toBe(search);
  });

  it("gives the focus to the button of an error shown in the list's place", async () => {
    const { panel, load } = await start();
    load.fail({ kind: "no-token", service: "todoist", message: "Add your Todoist API token in the extension options." });
    await vi.waitFor(() => expect(status(panel).querySelector("button")).not.toBeNull());
    expect(document.activeElement).toBe(status(panel).querySelector("button"));
    expect(document.activeElement!.textContent).toBe("Add token");
  });

  it("does the same when the view is switched", async () => {
    const { panel, rows } = await openPanel(data([task("t1")]));
    panel.listElement.focus();
    const load = deferred();
    pick(panel, "preset:all");
    expect(panel.listElement.hidden).toBe(true);
    expect(document.activeElement).toBe(status(panel));
    load.answer(data([task("t7")]));
    await vi.waitFor(() => expect(rows().map((row) => row.dataset.id)).toEqual(["t7"]));
    expect(document.activeElement).toBe(panel.listElement);
  });

  it("moves the focus off a list that an error replaces", async () => {
    const { panel } = await openPanel(data([task("t1")]));
    panel.listElement.focus();
    panel.markStale(); // the extension was reloaded: the list makes way for "Reload tab"
    expect(panel.listElement.hidden).toBe(true);
    expect(document.activeElement!.textContent).toBe("Reload tab");
  });

  it("closes on Esc from the placeholder, as it does from the list", async () => {
    const { panel, on } = await start();
    expect(panel.handleKey(new KeyboardEvent("keydown", { key: "ArrowDown" }), true)).toBe(false);
    expect(panel.open).toBe(true);
    on.onOpenChange.mockClear();
    expect(panel.handleKey(new KeyboardEvent("keydown", { key: "Escape" }), true)).toBe(true);
    expect(panel.open).toBe(false);
    expect(on.onOpenChange).toHaveBeenCalledExactlyOnceWith(false, true);
  });
});

describe("Panel refreshes that cross or repeat", () => {
  const pick = (panel: InstanceType<typeof Panel>, value: string) => {
    panel.el.querySelector<HTMLElement>(".switcher")!.click();
    panel.el.querySelector<HTMLElement>(`.menu [data-value="${value}"]`)!.click();
  };

  it("ignores the answer to a request that a newer one has overtaken", async () => {
    const { panel, ids } = await openPanel(data([task("t1")]));
    const slow = deferred(); // a refresh of the Inbox that takes its time
    void panel.refresh();
    const fast = deferred(); // meanwhile the user switches to All tasks
    pick(panel, "preset:all");
    fast.answer(data([task("t8"), task("t9")]));
    await vi.waitFor(() => expect(ids()).toEqual(["t8", "t9"]));
    slow.answer(data([task("t1"), task("t2")])); // the Inbox, arriving late
    await settle();
    expect(ids()).toEqual(["t8", "t9"]); // still All tasks, under the "All tasks" heading
    expect(panel.el.querySelector(".switcher-label")!.textContent).toBe("All tasks");
    expect(panel.el.querySelector<HTMLButtonElement>('[aria-label="Refresh tasks"]')!.disabled).toBe(false);
  });

  it("ignores a late failure the same way", async () => {
    const { panel, ids } = await openPanel(data([task("t1")]));
    const slow = deferred();
    void panel.refresh();
    const fast = deferred();
    pick(panel, "preset:all");
    fast.answer(data([task("t8")]));
    await vi.waitFor(() => expect(ids()).toEqual(["t8"]));
    slow.fail({ kind: "network", service: "todoist", message: "Couldn't reach Todoist." });
    await settle();
    expect(panel.el.querySelector<HTMLElement>(".status")!.hidden).toBe(true); // no notice about a request nobody is waiting for
  });

  it("redraws the same tasks on a new day, when their due labels have changed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 10, 18, 23, 50));
      const same = data([task("t1", { due: { date: "2026-11-18", is_recurring: false } })]);
      const { panel, rows } = await openPanel(same);
      const label = () => rows()[0]!.querySelector(".chip.due")!.textContent;
      expect(label()).toBe("Today");
      const row = rows()[0];
      await panel.refresh(); // the same answer on the same day: the rows are left alone
      expect(rows()[0]).toBe(row);
      vi.setSystemTime(new Date(2026, 10, 19, 0, 5));
      await panel.refresh(); // the same answer again, but it is now tomorrow
      expect(label()).toBe("Yesterday");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the focus in the panel when the button that was pressed is rebuilt", async () => {
    const { panel } = await openPanel(data([task("t1")]));
    fail({ kind: "network", service: "todoist", message: "Couldn't reach Todoist." });
    await panel.refresh();
    const retry = () => panel.el.querySelector<HTMLButtonElement>(".status.notice button");
    const pressed = retry()!;
    pressed.focus();
    const answer = deferred();
    pressed.click(); // "Try again": the status line is rebuilt for the new attempt
    expect(retry()).not.toBe(pressed);
    expect(document.activeElement).toBe(retry()); // not dropped on the page with the old button
    answer.answer(data([task("t1")]));
    await vi.waitFor(() => expect(retry()).toBeNull());
    expect(document.activeElement).toBe(panel.listElement); // the notice is gone: on to the list
  });
});
