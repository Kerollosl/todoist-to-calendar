// @vitest-environment happy-dom
// The content script as a whole (src/content/index.ts): how a drag, Schedule… and
// the confirm popover are wired together. The page is empty (no Calendar), the
// worker is a stub, and the drag gesture and the grid geometry are replaced, so
// the handlers can be called directly.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DragHandlers } from "../src/content/drag";
import type { Api, Result } from "../src/shared/messages";
import type { ImportEvent, TodoistTask } from "../src/shared/types";

type Reply<K extends keyof Api> = Result<Api[K]["res"]>;

const stubs = vi.hoisted(() => ({
  drag: null as unknown as DragHandlers,
  // Where the stand-in drag session says the pointer was released (null: not on the calendar).
  target: { kind: "timed", date: "2026-11-19", minutes: 14 * 60 } as { kind: "timed"; date: string; minutes: number } | null,
}));
vi.mock("../src/content/drag", () => ({ attachDrag: (_list: HTMLElement, handlers: DragHandlers) => void (stubs.drag = handlers) }));
vi.mock("../src/content/dragSession", () => ({
  DragSession: class {
    start() {}
    move() {}
    cancel() {}
    finish() {
      return stubs.target;
    }
  },
  targetLabel: () => "Thu, Nov 19 · 2:00 – 2:30 PM",
}));

const task = (id: string): TodoistTask => ({ id, content: `Task ${id}`, description: "", project_id: "inbox", priority: 1, due: null, duration: null, child_order: Number(id.slice(1)) });
const list = (...ids: string[]): Reply<"tasks/list"> => ({ ok: true, data: { tasks: ids.map(task), projects: [{ id: "inbox", name: "Inbox", child_order: 0, inbox_project: true }], sections: [] } });
const CONTEXT: Reply<"calendar/context"> = { ok: true, data: { googleConfigured: true, googleConnected: true, googleDisabled: false, timeZone: "America/New_York", allCalendars: true } };

// The worker. Each kind of request is answered by the function a test puts here.
const worker = {
  list: (): Reply<"tasks/list"> | Promise<Reply<"tasks/list">> => list("t1", "t2", "t3"),
  context: (): Reply<"calendar/context"> | Promise<Reply<"calendar/context">> => CONTEXT,
  create: (message: Api["event/create"]["req"]): Reply<"event/create"> | Promise<Reply<"event/create">> => ({
    ok: true,
    data: { mode: "api", event: { id: "e1", timeZone: "America/New_York" }, closed: message.complete ? message.draft.tasks : [], failed: [], notAttempted: [] },
  }),
};
const event = (title: string): ImportEvent => ({ key: title, title, description: "", location: "", allDay: false, start: "2026-12-01T09:00", startZone: "UTC", end: "2026-12-01T10:00", endZone: "UTC", recurrence: [], free: false, when: "Tue, Dec 1", repeat: "", startsAt: 0 });
const files = {
  freeSlot: (): Reply<"calendar/freeSlot"> => ({ ok: false, error: { kind: "network", message: "offline" } }),
  read: (): Reply<"ics/read"> => ({ ok: true, data: { events: ["A", "B", "C"].map(event), notes: [], calendars: [{ id: "me@x", name: "Mine", primary: true }, { id: "church", name: "Church", primary: false }] } }),
  add: (message: Api["ics/add"]["req"]): Reply<"ics/add"> => ({ ok: true, data: { added: message.events.map((e) => `ttci${e.key}`), existed: 0, failed: [], stopped: null } }),
};
const sent: { type: string; [key: string]: unknown }[] = [];
const sendMessage = async (message: { type: string }) => {
  sent.push(message);
  if (message.type === "tasks/list") return worker.list();
  if (message.type === "calendar/context") return worker.context();
  if (message.type === "event/create") return worker.create(message as unknown as Api["event/create"]["req"]);
  if (message.type === "calendar/freeSlot") return files.freeSlot();
  if (message.type === "ics/read") return files.read();
  if (message.type === "ics/add") return files.add(message as unknown as Api["ics/add"]["req"]);
  if (message.type === "ics/remove") return { ok: true, data: { removed: (message as unknown as Api["ics/remove"]["req"]).ids.length, failed: 0, reason: null } };
  if (message.type === "undo") return { ok: true, data: { reopened: [], failed: [], skippedRecurring: [], eventDeleted: true } };
  return { ok: true, data: null };
};
const count = (type: string) => sent.filter((message) => message.type === type).length;
/** An answer the test gives by hand, to act while the request is still out. */
function later<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

vi.stubGlobal("__TTC_BUILD__", "test");
vi.stubGlobal("__TTC_DEV__", false);
vi.stubGlobal("chrome", {
  runtime: { id: "test", sendMessage },
  storage: { sync: { get: async (defaults: unknown) => (typeof defaults === "string" ? {} : defaults), set: async () => {} }, onChanged: { addListener: () => {} } },
});
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {} }));
// happy-dom has no Web Animations; the UI only waits for them to finish.
Element.prototype.animate = (() => ({ finished: Promise.resolve() })) as unknown as Element["animate"];
// The UI lives in closed shadow roots. Open them here so the test can look inside.
const attachShadow = Element.prototype.attachShadow;
Element.prototype.attachShadow = function (init) {
  return attachShadow.call(this, { ...init, mode: "open" });
};
// happy-dom's `:focus` only knows the document's active element (the shadow host), not the one inside.
const matches = Element.prototype.matches;
Element.prototype.matches = function (this: Element, selector: string) {
  return selector === ":focus" ? (this.getRootNode() as ShadowRoot | Document).activeElement === this : matches.call(this, selector);
} as Element["matches"];

await import("../src/content/index");

const ui = document.querySelector("ttc-root")!.shadowRoot!;
const one = <T extends HTMLElement = HTMLElement>(selector: string) => ui.querySelector<T>(selector);
const rows = () => [...ui.querySelectorAll<HTMLElement>(".row")];
const ids = () => rows().map((row) => row.dataset.id);
const row = (id: string) => rows().find((r) => r.dataset.id === id)!;
const button = (label: string) => [...ui.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label)!;
const popoverTasks = () => [...ui.querySelectorAll(".popover ol.preview > li")].map((li) => li.textContent);
const press = (target: Element, init: KeyboardEventInit) => target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, composed: true, cancelable: true, ...init }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const panelOpen = () => !one(".panel")!.hidden;

beforeEach(async () => {
  // Back to an open panel showing t1-t3, nothing selected, no popover, default worker.
  worker.list = () => list("t1", "t2", "t3");
  worker.context = () => CONTEXT;
  if (one(".popover")) press(one(".popover")!, { key: "Escape" });
  if (!panelOpen()) one(".fab")!.click();
  one<HTMLButtonElement>('[aria-label="Refresh tasks"]')!.click();
  await vi.waitFor(() => expect(ids()).toEqual(["t1", "t2", "t3"]));
  await vi.waitFor(() => expect(one<HTMLButtonElement>('[aria-label="Refresh tasks"]')!.disabled).toBe(false));
  if (!button("Clear").hidden) button("Clear").click();
  await settle();
  sent.length = 0;
  stubs.target = { kind: "timed", date: "2026-11-19", minutes: 14 * 60 };
});

describe("a drag", () => {
  it("holds the list still from its first move to its end", async () => {
    row("t2").click();
    expect(stubs.drag.begin("t2")).toBe(1);
    worker.list = () => list("t1", "t3"); // t2 was completed somewhere else meanwhile
    one<HTMLButtonElement>('[aria-label="Refresh tasks"]')!.click();
    await vi.waitFor(() => expect(count("tasks/list")).toBe(1));
    await settle();
    expect(ids()).toEqual(["t1", "t2", "t3"]); // the row under the pointer has not been pulled away
    stubs.drag.cancel();
    expect(ids()).toEqual(["t1", "t3"]);
  });

  it("creates the event from the tasks it picked up, whatever the list has become by the drop", async () => {
    row("t1").click();
    row("t2").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    expect(stubs.drag.begin("t1")).toBe(2);
    worker.list = () => list("t3");
    one<HTMLButtonElement>('[aria-label="Refresh tasks"]')!.click();
    await vi.waitFor(() => expect(count("tasks/list")).toBe(1));
    await settle();
    await stubs.drag.drop(400, 300);
    expect(popoverTasks()).toEqual(["Task t1", "Task t2"]);
    expect(count("calendar/context")).toBe(1); // asked once, when the drag began
  });

  it("opens nothing when dropped off the calendar", async () => {
    row("t1").click();
    stubs.drag.begin("t1");
    stubs.target = null;
    await stubs.drag.drop(10, 10);
    expect(one(".popover")).toBeNull();
  });

  it("does not replace a popover that came up while its own answer was on the way", async () => {
    // Two drops in a row, the first answered last.
    const slow = later<Reply<"calendar/context">>();
    worker.context = () => slow.promise;
    row("t1").click();
    stubs.drag.begin("t1");
    const first = stubs.drag.drop(400, 300);
    worker.context = () => CONTEXT;
    button("Clear").click();
    row("t3").click();
    stubs.drag.begin("t3");
    await stubs.drag.drop(420, 320);
    expect(popoverTasks()).toEqual(["Task t3"]);
    const card = one(".popover");
    slow.resolve(CONTEXT);
    await first;
    expect(one(".popover")).toBe(card);
    expect(popoverTasks()).toEqual(["Task t3"]);
  });
});

describe("Schedule…", () => {
  it("asks once however often it is pressed before the popover is up, and not again while it is", async () => {
    const answer = later<Reply<"calendar/context">>();
    worker.context = () => answer.promise;
    row("t2").click();
    button("Schedule…").click();
    button("Schedule…").click();
    press(one(".track")!, { key: "Enter", ctrlKey: true });
    await settle();
    expect(count("calendar/context")).toBe(1);
    answer.resolve(CONTEXT);
    await vi.waitFor(() => expect(popoverTasks()).toEqual(["Task t2"]));
    const card = one(".popover");
    button("Schedule…").click();
    await settle();
    expect(count("calendar/context")).toBe(1);
    expect(one(".popover")).toBe(card);
  });

  it("schedules the cursor's task without selecting it, then the next one by itself", async () => {
    one(".track")!.focus();
    press(one(".track")!, { key: "Home" });
    press(one(".track")!, { key: "Enter", metaKey: true });
    await vi.waitFor(() => expect(popoverTasks()).toEqual(["Task t1"]));
    press(one(".popover")!, { key: "Escape" });
    expect(rows().filter((r) => r.getAttribute("aria-selected") === "true")).toEqual([]);
    press(one(".track")!, { key: "ArrowDown" });
    press(one(".track")!, { key: "Enter", metaKey: true });
    await vi.waitFor(() => expect(popoverTasks()).toEqual(["Task t2"]));
  });

  it("gives way to a drag that begins before its answer arrives", async () => {
    const slow = later<Reply<"calendar/context">>();
    worker.context = () => slow.promise;
    row("t1").click();
    button("Schedule…").click();
    await settle();
    worker.context = () => CONTEXT;
    stubs.drag.begin("t1"); // the same task, now dragged instead
    slow.resolve(CONTEXT);
    await settle();
    expect(one(".popover")).toBeNull(); // nothing pops up under the drag
    stubs.drag.cancel();
    await settle();
    expect(one(".popover")).toBeNull();
  });

  it("never replaces the popover of a drop, least of all one that is creating its event", async () => {
    const slow = later<Reply<"calendar/context">>();
    worker.context = () => slow.promise;
    row("t1").click();
    button("Schedule…").click();
    await settle();
    // Meanwhile t3 is dragged onto the calendar and confirmed; the worker takes its time.
    worker.context = () => CONTEXT;
    button("Clear").click();
    row("t3").click();
    stubs.drag.begin("t3");
    await stubs.drag.drop(400, 300);
    expect(popoverTasks()).toEqual(["Task t3"]);
    const creating = later<Reply<"event/create">>();
    worker.create = () => creating.promise;
    const card = one(".popover")!;
    card.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(count("event/create")).toBe(1));
    slow.resolve(CONTEXT); // the answer Schedule… was waiting for
    await settle();
    expect(one(".popover")).toBe(card);
    expect(popoverTasks()).toEqual(["Task t3"]);
    expect(button("Creating…").disabled).toBe(true);
    creating.resolve({ ok: true, data: { mode: "api", event: { id: "e9", timeZone: "America/New_York" }, closed: [], failed: [], notAttempted: [] } });
    await vi.waitFor(() => expect(one(".popover")).toBeNull());
    expect(count("event/create")).toBe(1);
  });

  it("opens nothing once the panel it was asked from has been closed", async () => {
    const slow = later<Reply<"calendar/context">>();
    worker.context = () => slow.promise;
    row("t1").click();
    button("Schedule…").click();
    await settle();
    one<HTMLButtonElement>('[aria-label="Close Todoist panel"]')!.click();
    expect(panelOpen()).toBe(false);
    slow.resolve(CONTEXT);
    await settle();
    expect(one(".popover")).toBeNull();
  });

  it("does not start in the middle of a drag", async () => {
    row("t1").click();
    stubs.drag.begin("t1");
    one(".track")!.focus();
    press(one(".track")!, { key: "Enter", ctrlKey: true });
    await settle();
    expect(count("calendar/context")).toBe(1); // the drag's own
    expect(one(".popover")).toBeNull();
    await stubs.drag.drop(400, 300);
    expect(popoverTasks()).toEqual(["Task t1"]);
  });

  it("does not start while a drop is still waiting for its own answer", async () => {
    const slow = later<Reply<"calendar/context">>();
    worker.context = () => slow.promise;
    row("t1").click();
    stubs.drag.begin("t1");
    const dropped = stubs.drag.drop(400, 300);
    button("Schedule…").click();
    await settle();
    expect(count("calendar/context")).toBe(1);
    slow.resolve(CONTEXT);
    await dropped;
    expect(popoverTasks()).toEqual(["Task t1"]);
  });
});

describe("where Schedule… starts", () => {
  const open = async () => {
    await vi.waitFor(() => expect(one(".popover")).toBeNull()); // the one before has faded out
    if (row("t1").getAttribute("aria-selected") !== "true") row("t1").click();
    button("Schedule…").click();
    await vi.waitFor(() => expect(one(".popover")).not.toBeNull());
  };
  const start = () => `${one<HTMLInputElement>('[aria-label="Start date"]')!.value} ${one<HTMLInputElement>('[aria-label="Start time"]')!.value}`;
  const notes = () => [...ui.querySelectorAll(".popover .warn")].map((el) => el.textContent);
  const initial = files.freeSlot;
  afterEach(() => void (files.freeSlot = initial));

  it("is the free slot the worker found for the tasks' length, and says so until it is changed", async () => {
    files.freeSlot = () => ({ ok: true, data: { slot: { date: "2026-11-20", minutes: 9 * 60 + 15 }, complete: true } });
    await open();
    expect(sent.find((m) => m.type === "calendar/freeSlot")).toMatchObject({ minutes: 30 });
    expect(start()).toBe("2026-11-20 09:15");
    expect(notes()).toEqual([]);
    expect(one(".popover .hint")!.textContent).toBe("30m · next free time");
    const time = one<HTMLInputElement>('[aria-label="Start time"]')!;
    time.value = "10:00";
    time.dispatchEvent(new Event("change"));
    expect(one(".popover .hint")!.textContent).toBe("30m");
  });

  it("warns when only some calendars were checked, when none could be, and when the week is full", async () => {
    files.freeSlot = () => ({ ok: true, data: { slot: { date: "2026-11-20", minutes: 540 }, complete: false } });
    await open();
    expect(notes()).toEqual([expect.stringMatching(/^Not all of your calendars were checked/)]);
    press(one(".popover")!, { key: "Escape" });
    files.freeSlot = initial;
    await open();
    expect(notes()).toEqual([expect.stringMatching(/couldn't be checked for free time/)]);
    press(one(".popover")!, { key: "Escape" });
    files.freeSlot = () => ({ ok: true, data: { slot: null, complete: true } });
    await open();
    expect(notes()).toEqual([expect.stringMatching(/no gap this long in the next 7 days/)]);
  });
});

describe("calendar files", () => {
  /** A file drag over the page, as Chrome reports it: types while it hovers, names only on the drop. */
  const drag = (type: "dragover" | "drop", ...items: { name: string; type: string }[]) => {
    const dropped = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(dropped, {
      dataTransfer: { items: items.map((i) => ({ kind: "file", type: i.type })), files: items.map((i) => new File(["x"], i.name, { type: i.type })), dropEffect: "none" },
    });
    document.body.dispatchEvent(dropped);
    return dropped;
  };
  const calendarFile = { name: "trip.ics", type: "text/calendar" };
  const dialog = () => one(".popover.import");
  const openDialog = async () => {
    drag("drop", calendarFile);
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
  };
  beforeEach(() => {
    if (dialog()) press(dialog()!, { key: "Escape" });
  });

  it("are taken from anywhere on the page, other files are left to Calendar", async () => {
    expect(drag("dragover", { name: "a.png", type: "image/png" }).defaultPrevented).toBe(false);
    expect(drag("drop", { name: "a.png", type: "image/png" }).defaultPrevented).toBe(false);
    expect(one(".drop-veil")!.hidden).toBe(true);
    expect(drag("dragover", calendarFile).defaultPrevented).toBe(true);
    expect(one(".drop-veil")!.hidden).toBe(false);
    await openDialog();
    expect(one(".drop-veil")!.hidden).toBe(true);
    expect(sent.find((m) => m.type === "ics/read")).toMatchObject({ files: [{ name: "trip.ics", text: "x" }] });
  });

  it("are listed first; Add all adds them to the chosen calendar, and Undo removes them", async () => {
    await openDialog();
    expect(count("ics/add")).toBe(0);
    const calendar = dialog()!.querySelector("select")!;
    calendar.value = "church";
    button("Add all 3").click();
    await vi.waitFor(() => expect(one(".toast-message")!.textContent).toBe("Added 3 events"));
    expect(dialog()).toBeNull();
    expect(sent.find((m) => m.type === "ics/add")).toMatchObject({ calendarId: "church" });
    button("Undo").click();
    await vi.waitFor(() => expect(sent.find((m) => m.type === "ics/remove")).toMatchObject({ ids: ["ttciA", "ttciB", "ttciC"], calendarId: "church" }));
  });

  it("leave out what is unticked", async () => {
    await openDialog();
    dialog()!.querySelectorAll<HTMLInputElement>("input")[1]!.click();
    button("Add 2 events").click();
    await vi.waitFor(() => expect(count("ics/add")).toBe(1));
    expect((sent.find((m) => m.type === "ics/add")!.events as ImportEvent[]).map((e) => e.title)).toEqual(["A", "C"]);
  });

  it("keep the list open when nothing could be added", async () => {
    const { add } = files;
    files.add = () => ({ ok: false, error: { kind: "google-auth", message: "Not connected." } });
    await openDialog();
    button("Add all 3").click();
    await vi.waitFor(() => expect(dialog()!.querySelector(".error")!.textContent).toBe("Not connected."));
    expect(button("Add all 3").disabled).toBe(false);
    files.add = add;
  });

  it("go over in batches, and stop with what was added when the rest can't be", async () => {
    const { add, read } = files;
    files.read = () => ({ ok: true, data: { events: Array.from({ length: 25 }, (_, i) => event(`E${i}`)), notes: [], calendars: [] } });
    files.add = (message) => (count("ics/add") < 3 ? add(message) : { ok: true, data: { added: ["ttcilast"], existed: 0, failed: [], stopped: "Rate limit reached." } });
    await openDialog();
    button("Add all 25").click();
    await vi.waitFor(() => expect(one(".toast.error .toast-message")?.textContent).toBe("Added 21 of 25 events"));
    expect(count("ics/add")).toBe(3);
    Object.assign(files, { add, read });
  });
});

describe("the Undo shortcut", () => {
  const createOne = async () => {
    row("t1").click();
    button("Schedule…").click();
    await vi.waitFor(() => expect(one(".popover")).not.toBeNull());
    button("Create event only").click();
    await vi.waitFor(() => expect(one(".toast")).not.toBeNull());
    await vi.waitFor(() => expect(one(".popover")).toBeNull());
  };

  it("is left alone while a popover is open, and works from the list once it is closed", async () => {
    await createOne();
    expect(button("Undo")).toBeDefined();
    button("Schedule…").click(); // a second event, for the same selection
    await vi.waitFor(() => expect(one(".popover")).not.toBeNull());
    press(button("Cancel"), { key: "z", ctrlKey: true });
    await settle();
    expect(count("undo")).toBe(0); // the first event is still there
    button("Cancel").click();
    press(one(".track")!, { key: "z", ctrlKey: true });
    await vi.waitFor(() => expect(count("undo")).toBe(1));
  });
});
