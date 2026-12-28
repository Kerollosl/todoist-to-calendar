// @vitest-environment happy-dom
// The content script on app.todoist.com as a whole: a board with a few tasks, a
// stand-in worker, and the buttons that appear once tasks are selected.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Api, Result } from "../src/shared/messages";
import type { TodoistTask } from "../src/shared/types";

type Reply<K extends keyof Api> = Result<Api[K]["res"]>;
const task = (id: string): TodoistTask => ({ id, content: `Task ${id}`, description: "", project_id: "p", priority: 1, due: null, duration: { amount: 20, unit: "minute" }, child_order: 0 });
const ref = (id: string) => ({ id, content: `Task ${id}`, isRecurring: false });

const answers = {
  get: ({ ids }: { ids: string[] }): Reply<"tasks/get"> => ({ ok: true, data: { tasks: ids.map(task), missing: 0 } }),
  complete: ({ ids }: { ids: string[] }): Reply<"tasks/complete"> => ({ ok: true, data: { closed: ids.map(ref), failed: [], notAttempted: [], missing: 0 } }),
  freeSlot: (): Reply<"calendar/freeSlot"> => ({ ok: true, data: { slot: { date: "2026-11-19", minutes: 15 * 60 }, complete: true } }),
};
const sent: { type: string; [key: string]: unknown }[] = [];
const sendMessage = async (message: { type: string }) => {
  sent.push(message);
  const data = message as never;
  if (message.type === "tasks/get") return answers.get(data);
  if (message.type === "tasks/complete") return answers.complete(data);
  if (message.type === "calendar/freeSlot") return answers.freeSlot();
  if (message.type === "calendar/context") return { ok: true, data: { googleConfigured: true, googleConnected: true, googleDisabled: false, timeZone: "America/New_York", allCalendars: true } };
  if (message.type === "event/create") return { ok: true, data: { mode: "api", event: { id: "e1", timeZone: "America/New_York" }, closed: [ref("a")], failed: [], notAttempted: [] } };
  if (message.type === "undo") return { ok: true, data: { reopened: [ref("a")], failed: [], skippedRecurring: [], eventDeleted: false } };
  return { ok: true, data: null };
};
const types = () => sent.map((m) => m.type);
const last = (type: string) => sent.filter((m) => m.type === type).at(-1);

let sync: Record<string, unknown> = {};
const storageListeners: ((changes: object, area: string) => void)[] = [];
vi.stubGlobal("chrome", {
  runtime: { id: "test", sendMessage },
  storage: { sync: { get: async (defaults: object) => ({ ...defaults, ...sync }) }, onChanged: { addListener: (l: (typeof storageListeners)[number]) => void storageListeners.push(l) } },
});
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {} }));
const copied: string[] = [];
Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => void copied.push(text) }, configurable: true });
Element.prototype.animate = (() => ({ finished: Promise.resolve() })) as unknown as Element["animate"];
const attachShadow = Element.prototype.attachShadow;
Element.prototype.attachShadow = function (init) {
  return attachShadow.call(this, { ...init, mode: "open" });
};
(window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL("https://app.todoist.com/app/inbox");

const card = (id: string, description = "") =>
  `<div class="board_task" id="task-${id}" data-testid="task-card" data-item-id="${id}" data-selection-id="null/${id}" aria-selected="false">
    <div class="board_task_details__content__inner_content">Task <a href="https://example.com/${id}">${id}</a></div>
    ${description && `<div class="board_task_details__description">${description}</div>`}</div>`;
document.body.innerHTML = `
  <ul id="top-menu"><li>Inbox</li></ul>
  <main>${["No section", "Group 1", "Group 2", "Group 3"]
    .map((title, i) => `<section data-testid="board-section" data-column-navigation-element="${i || null}"><h3 class="board_section__title">${title}</h3>
      <div data-testid="board-task-list" aria-labelledby="s${i}">${i === 0 ? card("a", "one<br>two") + card("b") + card("c") : ""}</div></section>`)
    .join("")}</main>`;

/** What Todoist does: mark the cards, and show or drop its toolbar. */
function select(...ids: string[]): void {
  for (const el of document.querySelectorAll(".board_task")) el.setAttribute("aria-selected", String(ids.includes((el as HTMLElement).dataset.itemId!)));
  document.querySelector('[data-testid="multi-select-toolbar"]')?.remove();
  if (!ids.length) return;
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div data-testid="multi-select-toolbar"><button data-action-hint="multi-select-toolbar-close">${ids.length} selected</button>
     <button data-action-hint="multi-select-toolbar-label-picker"><svg></svg><span>Labels</span></button><button>Delete</button><button aria-label="More actions"></button></div>`,
  );
  document.querySelector('[data-action-hint="multi-select-toolbar-close"]')!.addEventListener("click", () => select());
}
const selected = () => document.querySelectorAll('[aria-selected="true"]').length;

await import("../src/todoist/index");
const ui = document.querySelector("ttc-root")!.shadowRoot!;
const one = <T extends HTMLElement = HTMLElement>(selector: string) => ui.querySelector<T>(selector);
const button = (label: string) => [...ui.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label)!;
const toast = () => [...ui.querySelectorAll(".toast-message")].at(-1)?.textContent;
const press = (init: KeyboardEventInit) => document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, composed: true, cancelable: true, ...init }));
const dockShown = async (count: number) => vi.waitFor(() => {
  expect(one(".dock")!.hidden).toBe(false);
  expect(one(".dock-main")!.textContent).toBe(`Schedule ${count} task${count === 1 ? "" : "s"}`);
});

beforeEach(async () => {
  one<HTMLButtonElement>('.toast [aria-label="Dismiss"]')?.click();
  select();
  await vi.waitFor(() => expect(one(".dock")!.hidden).toBe(true));
  sent.length = copied.length = 0;
});

describe("the buttons", () => {
  it("come with a selection, count it, and go with it", async () => {
    select("a", "c");
    await dockShown(2);
    select("a");
    await dockShown(1);
    select();
    await vi.waitFor(() => expect(one(".dock")!.hidden).toBe(true));
  });

  it("include one Priority button in Todoist's own toolbar, which opens its More actions", async () => {
    select("a");
    await vi.waitFor(() => expect(document.querySelectorAll(".ttc-priority-button")).toHaveLength(1));
    const opened = vi.fn();
    document.querySelector('[aria-label="More actions"]')!.addEventListener("click", opened);
    const priority = document.querySelector<HTMLElement>(".ttc-priority-button")!;
    expect(priority.textContent!.trim()).toBe("Priority");
    priority.click();
    expect(opened).toHaveBeenCalledOnce();
  });

  it("stay away when turned off in the options", async () => {
    sync = { todoistBar: false };
    storageListeners.forEach((l) => l({ todoistBar: {} }, "sync"));
    await vi.waitFor(() => {});
    select("a");
    await new Promise((r) => setTimeout(r, 200));
    expect(one(".dock")!.hidden).toBe(true);
    expect(document.querySelector(".ttc-priority-button")).toBeNull();
    press({ code: "KeyC", key: "C", ctrlKey: true, shiftKey: true });
    expect(copied).toEqual([]);
    sync = {};
    storageListeners.forEach((l) => l({ todoistBar: {} }, "sync"));
    await dockShown(1);
  });
});

describe("Schedule", () => {
  it("opens the popover at the free slot with the tasks as Todoist's API has them", async () => {
    select("a", "b");
    await dockShown(2);
    one(".dock-main")!.click();
    one(".dock-main")!.click(); // once is enough
    await vi.waitFor(() => expect(one(".popover")).not.toBeNull());
    expect(types().sort()).toEqual(["calendar/context", "calendar/freeSlot", "tasks/get"]);
    expect(last("tasks/get")).toMatchObject({ ids: ["a", "b"] });
    expect(last("calendar/freeSlot")).toMatchObject({ minutes: 40 });
    expect(one<HTMLInputElement>('[aria-label="Start time"]')!.value).toBe("15:00");
    expect(one(".popover .hint")!.textContent).toBe("40m · next free time");
    expect(one(".dock")!.hidden).toBe(true);

    one(".popover form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(toast()).toBe("Event created · 1 task checked off"));
    expect(selected()).toBe(0); // the selection is done with
    expect(button("Undo")).toBeDefined();
  });

  it("keeps the selection when cancelled", async () => {
    select("a");
    await dockShown(1);
    one(".dock-main")!.click();
    await vi.waitFor(() => expect(one(".popover")).not.toBeNull());
    button("Cancel").click();
    await dockShown(1);
    expect(selected()).toBe(1);
  });

  it("says what is missing: a token, or tasks Todoist no longer has", async () => {
    const { get } = answers;
    answers.get = () => ({ ok: false, error: { kind: "no-token", message: "Add your Todoist API token in the extension options." } });
    select("a", "b");
    await dockShown(2);
    one(".dock-main")!.click();
    await vi.waitFor(() => expect(toast()).toMatch(/Add your Todoist API token/));
    button("Open options").click();
    await vi.waitFor(() => expect(types()).toContain("options/open"));
    answers.get = ({ ids }) => ({ ok: true, data: { tasks: [task(ids[0]!)], missing: 1 } });
    one(".dock-main")!.click();
    await vi.waitFor(() => expect(one(".popover .warn")?.textContent).toBe("1 selected task couldn't be read and is left out."));
    button("Cancel").click();
    answers.get = get;
  });
});

describe("Copy", () => {
  it("puts a numbered list with links on the clipboard, then completes through the API, with Undo", async () => {
    select("a", "b");
    await dockShown(2);
    button("Copy").click();
    await vi.waitFor(() => expect(toast()).toBe("Copied 2 tasks"));
    expect(copied).toEqual(["1. Task [a](https://example.com/a)\n    - one\n    - two\n\n2. Task [b](https://example.com/b)"]);
    expect(selected()).toBe(0);
    expect(types()).toEqual([]); // nothing is completed until asked
    await new Promise((r) => setTimeout(r, 200));
    button("Mark complete").click();
    await vi.waitFor(() => expect(toast()).toBe("Completed 2 tasks"));
    expect(last("tasks/complete")).toMatchObject({ ids: ["a", "b"] });
    button("Undo").click();
    await vi.waitFor(() => expect(toast()).toBe("Undone: 1 task reopened"));
    expect(last("undo")).toMatchObject({ tasks: [ref("a"), ref("b")], deleteEvent: false });
  });

  it("from the keyboard rests the focus on the choice that changes nothing", async () => {
    select("b");
    await dockShown(1);
    press({ code: "KeyC", key: "C", ctrlKey: true, shiftKey: true });
    await vi.waitFor(() => expect(toast()).toBe("Copied 1 task"));
    expect(ui.activeElement?.getAttribute("aria-label")).toBe("Dismiss");
  });

  it("drops the offer once other tasks are selected", async () => {
    select("a");
    await dockShown(1);
    button("Copy").click();
    await vi.waitFor(() => expect(button("Mark complete")).toBeDefined());
    await new Promise((r) => setTimeout(r, 150));
    select("b");
    await vi.waitFor(() => expect(button("Mark complete")).toBeUndefined());
    expect(types()).toEqual([]);
  });
});

describe("Sort with Claude", () => {
  it("sits in the sidebar of a board, copies the prompt and opens Claude", async () => {
    const item = await vi.waitFor(() => {
      const el = document.querySelector<HTMLButtonElement>("#top-menu .ttc-sort-item button");
      expect(el).not.toBeNull();
      return el!;
    });
    item.click();
    await vi.waitFor(() => expect(last("claude/open")).toMatchObject({ projectUrl: "https://app.todoist.com/app/inbox" }));
    expect(copied[0]).toContain("Todoist project: https://app.todoist.com/app/inbox\n");
    await vi.waitFor(() => expect(toast()).toMatch(/^Prompt opened in Claude/));
  });
});
