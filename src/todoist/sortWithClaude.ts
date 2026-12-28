// "Sort with Claude" in Todoist's sidebar: makes sure the board has the sections
// Group 1 to 3, copies the sorting prompt and opens it in Claude. Nothing is sent there.
import { GROUPS, boardUrl, buildPrompt } from "../core/claudePrompt";
import { h, svg } from "../content/dom";
import { send } from "../shared/messages";
import { copyToClipboard } from "./copyText";
import { scrollParent, sleep } from "./selection";
import { TODOIST } from "./selectors";

const LABEL = "Sort with Claude";
const ITEM_CLASS = "ttc-sort-item"; // styled in page.css
const BOARD_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v5h-4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const sections = () => [...document.querySelectorAll<HTMLElement>(TODOIST.boardSection)];
const noSection = () => sections().find((el) => el.getAttribute("data-column-navigation-element") === "null");
/** "Group 2 — errands" counts as Group 2. */
function groupOf(section: Element): string | null {
  const title = section.querySelector(TODOIST.boardSectionTitle)?.textContent?.trim() ?? "";
  const match = /^Group ([123])(?:$|\s|[—–:|-])/i.exec(title);
  return match ? `Group ${match[1]}` : null;
}
const boardScroller = () => scrollParent((noSection() ?? sections()[0])?.parentElement, "x");

function assertStill(url: string): void {
  if (boardUrl(location.href) !== url) throw new Error("The project changed. Go back to the board and try again.");
}

async function waitFor<T>(find: () => T | null | undefined | false): Promise<T> {
  for (const deadline = Date.now() + 8000; Date.now() < deadline; await sleep(100)) {
    const found = find();
    if (found) return found;
  }
  throw new Error("Todoist did not confirm the change. Check your sections before trying again.");
}

/** Which groups the board has. Todoist draws only the columns near the screen, so look at all of them. */
async function findGroups(url: string): Promise<Set<string>> {
  const found = new Map<string, string | null>();
  const scroller = boardScroller();
  const original = scroller?.scrollLeft ?? 0;
  try {
    if (scroller) scroller.scrollLeft = 0;
    for (let page = 0; page < 100; page++) {
      await sleep(120);
      assertStill(url);
      for (const section of sections()) {
        const name = groupOf(section);
        if (!name) continue;
        const id = section.getAttribute("data-column-navigation-element");
        if (found.has(name) && found.get(name) !== id) throw new Error(`There are several ${name} sections. Rename the extra ones first.`);
        found.set(name, id);
      }
      if (!scroller || scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 2) return new Set(found.keys());
      scroller.scrollLeft += Math.max(100, scroller.clientWidth / 2);
    }
    throw new Error("This board is too wide to check. No groups were created.");
  } finally {
    if (scroller?.isConnected) scroller.scrollLeft = original;
    await sleep(120);
  }
}

/** Add a section with Todoist's own form, right after `after` (undefined: after No Section). */
async function createGroup(name: string, after: string | undefined, url: string): Promise<void> {
  assertStill(url);
  if (document.querySelector(TODOIST.sectionForm)) throw new Error("Finish or cancel the open section form first.");
  const column = () => (after ? sections().find((el) => groupOf(el) === after) : noSection());
  const scroller = boardScroller();
  if (!column() && scroller) {
    scroller.scrollLeft = 0;
    await sleep(120);
    for (let page = 0; !column() && page < 100; page++) {
      assertStill(url);
      scroller.scrollLeft += Math.max(100, scroller.clientWidth / 2);
      await sleep(120);
    }
  }
  const trigger = column()?.closest(TODOIST.dragScrollTarget)?.querySelector<HTMLElement>(TODOIST.addSectionButton);
  if (!trigger) throw new Error(`Couldn't find Add section after ${after ?? "No Section"}. Reload Todoist and try again.`);
  trigger.click();
  const input = await waitFor(() => document.querySelector<HTMLInputElement>(TODOIST.sectionNameInput));
  assertStill(url);
  // Past React's own value tracking, or the form would think nothing was typed.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, name);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  const submit = await waitFor(() => {
    const button = input.closest("form")?.querySelector<HTMLButtonElement>('button[type="submit"]');
    return button && !button.disabled && button.getAttribute("aria-disabled") !== "true" && button;
  });
  assertStill(url);
  submit.click();
  // Never submitted twice: one that timed out may still have worked.
  await waitFor(() => sections().some((el) => groupOf(el) === name));
  await waitFor(() => !document.querySelector(TODOIST.sectionForm));
}

async function prepareAndOpen(): Promise<string> {
  const url = boardUrl(location.href);
  if (!url) throw new Error("Open the Inbox or a project first.");
  const existing = await findGroups(url);
  for (const [i, name] of GROUPS.entries()) if (!existing.has(name)) await createGroup(name, GROUPS[i - 1], url);
  if (existing.size < GROUPS.length) {
    const now = await findGroups(url);
    if (!GROUPS.every((name) => now.has(name))) throw new Error("Couldn't confirm all three groups, so Claude was not opened.");
  }
  assertStill(url);
  // Copy first: the new tab takes the focus away from this page.
  const copied = await copyToClipboard(buildPrompt(url));
  const opened = await send("claude/open", { projectUrl: url });
  if (!opened.ok) throw new Error(opened.error.message);
  return copied ? "Prompt opened in Claude and copied. Review it, then press Send." : "Claude opened, but the prompt could not be copied.";
}

export class SortWithClaude {
  private enabled = false;
  private busy = false;
  private timer = 0;
  private readonly label = h("span", {}, LABEL);
  private readonly button = h("button", { type: "button", title: "Adds the sections Group 1, 2 and 3, then opens the sorting prompt in Claude" }, this.label);
  private readonly item = h("li", { class: ITEM_CLASS }, this.button);
  private readonly observer = new MutationObserver((records) => {
    if (this.timer || records.every((r) => this.item.contains(r.target))) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      this.mount();
    }, 250);
  });

  constructor(private readonly notify: (message: string, failed: boolean) => void) {
    this.button.prepend(svg(BOARD_ICON));
    this.button.addEventListener("mousedown", (event) => event.stopPropagation());
    this.button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void this.run();
    });
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (enabled) this.observer.observe(document.body, { childList: true, subtree: true });
    else this.observer.disconnect();
    this.mount();
  }

  /** In the sidebar while a board is showing; nowhere otherwise. */
  private mount(): void {
    const menu = document.querySelector(TODOIST.sidebarMenu);
    if (!this.enabled || !menu || !boardUrl(location.href) || sections().length === 0) {
      if (!this.busy) this.item.remove();
    } else if (this.item.parentElement !== menu) {
      menu.append(this.item);
    }
  }

  private async run(): Promise<void> {
    if (this.busy) return;
    this.busy = this.button.disabled = true;
    this.label.textContent = "Preparing groups…";
    try {
      this.notify(await prepareAndOpen(), false);
    } catch (error) {
      this.notify(error instanceof Error ? error.message : String(error), true);
    } finally {
      this.busy = this.button.disabled = false;
      this.label.textContent = LABEL;
      this.mount();
    }
  }
}
