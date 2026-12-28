// Which tasks are selected on Todoist's page. Todoist draws only the cards near the
// screen, so a large selection is read by scrolling through the board.
import { readTask, type PageTask } from "./copyText";
import { TODOIST } from "./selectors";

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The selected tasks that are on the page right now, in page order, each once. */
export function renderedSelection(root: ParentNode = document): PageTask[] {
  const tasks = new Map<string, PageTask>();
  for (const el of root.querySelectorAll<HTMLElement>(TODOIST.selectedTask)) {
    const task = readTask(el);
    if (task.id && !tasks.has(task.id)) tasks.set(task.id, task);
  }
  return [...tasks.values()];
}

/** Todoist's own "3 selected", which includes the cards that are not drawn. */
export function selectedCount(): number {
  return Number(/\d+/.exec(document.querySelector(TODOIST.selectionToolbar)?.textContent ?? "")?.[0] ?? 0);
}

export function clearSelection(): void {
  document.querySelector<HTMLElement>(TODOIST.clearSelection)?.click();
}

export function scrollParent(from: Element | null | undefined, axis: "x" | "y"): HTMLElement | null {
  for (let el = from as HTMLElement | null | undefined; el && el !== document.body; el = el.parentElement) {
    const style = getComputedStyle(el);
    const extra = axis === "x" ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
    if (extra > 1 && /auto|scroll/.test(axis === "x" ? style.overflowX : style.overflowY)) return el;
  }
  return null;
}

/** Scroll through every column, calling `visit` at each stop until it returns true, then put everything back. */
async function walkBoard(visit: (root: ParentNode) => boolean): Promise<void> {
  const url = location.href;
  const active = (el: Element) => el.isConnected && location.href === url;

  const walkDown = async (list: Element, root: ParentNode = list): Promise<boolean> => {
    const scroller = scrollParent(list, "y");
    if (!scroller) return visit(root);
    const original = scroller.scrollTop;
    try {
      scroller.scrollTop = 0;
      for (let page = 0; page < 300 && active(scroller); page++) {
        await sleep(120);
        if (visit(root)) return true;
        if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) return false;
        scroller.scrollTop += Math.max(100, scroller.clientHeight * 0.8);
      }
      return false;
    } finally {
      if (active(scroller)) scroller.scrollTop = original;
    }
  };

  const lists = () => [...document.querySelectorAll(TODOIST.taskList)];
  const first = lists()[0];
  if (!first) {
    const row = document.querySelector(TODOIST.task); // list view: one long page
    if (row) await walkDown(row, document);
    return;
  }
  const board = scrollParent(first.parentElement, "x");
  const original = board?.scrollLeft ?? 0;
  const seen = new Set<unknown>();
  try {
    if (board) board.scrollLeft = 0;
    for (let page = 0; page < 100; page++) {
      await sleep(120);
      for (const list of lists()) {
        const id = list.getAttribute("aria-labelledby") ?? list;
        if (seen.has(id) || !list.isConnected) continue;
        seen.add(id);
        if (await walkDown(list)) return;
      }
      if (!board || !active(board) || board.scrollLeft + board.clientWidth >= board.scrollWidth - 2) return;
      board.scrollLeft += Math.max(100, board.clientWidth / 2);
    }
  } finally {
    if (board && active(board)) board.scrollLeft = original;
  }
}

/** Every selected task in board order; scrolls only when some are not drawn. */
export async function collectSelection(expected: number, onProgress: (found: number) => void): Promise<PageTask[]> {
  const rendered = renderedSelection();
  if (rendered.length >= expected) return rendered;
  const found = new Map<string, PageTask>();
  // One column at a time, so the result keeps the board's order.
  await walkBoard((root) => {
    for (const task of renderedSelection(root)) if (!found.has(task.id)) found.set(task.id, task);
    onProgress(found.size);
    return found.size >= expected;
  });
  return found.size >= rendered.length ? [...found.values()] : rendered;
}
