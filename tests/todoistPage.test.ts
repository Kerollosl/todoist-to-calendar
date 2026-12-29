// @vitest-environment happy-dom
// The content script on app.todoist.com as a whole: a board with a few tasks, a
// stand-in worker, and the buttons that appear once tasks are selected.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Api, Result } from "../src/shared/messages";

type Reply<K extends keyof Api> = Result<Api[K]["res"]>;
const ref = (id: string) => ({ id, content: `Task ${id}`, isRecurring: false });

const answers = {
  complete: ({ ids }: { ids: string[] }): Reply<"tasks/complete"> => ({ ok: true, data: { closed: ids.map(ref), failed: [], notAttempted: [], missing: 0 } }),
};
const sent: { type: string; [key: string]: unknown }[] = [];
const sendMessage = async (message: { type: string }) => {
  sent.push(message);
  const data = message as never;
  if (message.type === "tasks/complete") return answers.complete(data);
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
  expect(ui.querySelectorAll(".dock button")).toHaveLength(1); // Copy only
  expect(one(".dock button")!.textContent).toBe(`Copy ${count} task${count === 1 ? "" : "s"}`);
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

  it("put Copy beside the compact toolbar when there is room, else above it", async () => {
    const box = (left: number, width: number) => ({ left, width, top: 700, height: 56, right: left + width, bottom: 756 }) as DOMRect;
    let page = box(280, 560);
    let bar = box(367, 386);
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      return this.matches('[data-testid="multi-select-toolbar"]') ? bar : page;
    };
    try {
      const at = async (pageWidth: number, barWidth: number) => {
        page = box(280, pageWidth);
        bar = box(280 + (pageWidth - barWidth) / 2, barWidth);
        select("a");
        window.dispatchEvent(new Event("resize"));
        await new Promise((done) => setTimeout(done, 200));
        return [one(".dock")!.className, document.documentElement.hasAttribute("data-ttc-copy-beside")];
      };
      expect(await at(560, 386)).toEqual(["dock beside", true]);
      expect(one(".dock")!.style.getPropertyValue("--dock-left")).toBe("707px"); // 8px right of the moved toolbar
      expect(one(".dock button")!.getAttribute("aria-label")).toBe("Copy 1 task");
      expect(await at(431, 386)).toEqual(["dock small", false]);
      expect(await at(1164, 692)).toEqual(["dock", false]);
      await at(560, 386);
      select();
      await vi.waitFor(() => expect(document.documentElement.hasAttribute("data-ttc-copy-beside")).toBe(false));
    } finally {
      Element.prototype.getBoundingClientRect = real;
    }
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

describe("Copy", () => {
  it("puts a numbered list with links on the clipboard, then completes through the API, with Undo", async () => {
    select("a", "b");
    await dockShown(2);
    one(".dock button")!.click();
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
    one(".dock button")!.click();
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
