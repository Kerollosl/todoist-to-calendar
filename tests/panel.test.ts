// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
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

async function openPanel(initial: ListData) {
  ok(initial);
  const panel = new Panel({ onOpenChange: vi.fn() });
  document.body.replaceChildren(panel.el);
  await panel.show();
  // show() starts the first load without awaiting it; the refresh button is disabled while it runs.
  await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled());
  await vi.waitFor(() => expect(panel.el.querySelector<HTMLButtonElement>('[aria-label="Refresh tasks"]')!.disabled).toBe(false));
  const rows = () => [...panel.listElement.querySelectorAll<HTMLElement>(".row")];
  return { panel, rows, ids: () => rows().map((row) => row.dataset.id) };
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
    const panel = new Panel({ onOpenChange: vi.fn() });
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
