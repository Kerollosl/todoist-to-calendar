// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { attachDrag, type DragHandlers } from "../src/content/drag";
import { installKeyFirewall } from "../src/content/keys";

installKeyFirewall(() => true);

function setup() {
  const list = document.createElement("div");
  const row = (id: string) => {
    const el = document.createElement("div");
    el.className = "row";
    el.dataset.id = id;
    el.append(document.createElement("span")); // events usually start on a child of the row
    return el;
  };
  list.append(row("a"), row("b"));
  document.body.replaceChildren(list);
  // happy-dom has no real pointer capture; record the calls instead.
  const captured = new Set<number>();
  list.setPointerCapture = vi.fn((id: number) => void captured.add(id));
  list.releasePointerCapture = vi.fn((id: number) => void captured.delete(id));
  list.hasPointerCapture = (id: number) => captured.has(id);
  const handlers = { begin: vi.fn(() => 1), move: vi.fn(), drop: vi.fn(), cancel: vi.fn() } satisfies DragHandlers;
  attachDrag(list, handlers);
  const fire = (target: EventTarget, type: string, x = 0, y = 0, init: PointerEventInit = {}) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 7, isPrimary: true, button: 0, clientX: x, clientY: y, ...init }));
  return { list, row, handlers, fire, rowEl: (id: string) => list.querySelector<HTMLElement>(`[data-id="${id}"]`)! };
}

beforeEach(() => {
  vi.useRealTimers();
});

describe("attachDrag", () => {
  it("begins after the threshold, reports moves and drops where the pointer is released", () => {
    const { list, handlers, fire, rowEl } = setup();
    fire(rowEl("b").firstElementChild!, "pointerdown", 10, 10);
    fire(rowEl("b"), "pointermove", 12, 11); // under 4px: still a click
    expect(handlers.begin).not.toHaveBeenCalled();
    fire(rowEl("b"), "pointermove", 20, 10);
    expect(handlers.begin).toHaveBeenCalledWith("b");
    expect(handlers.move).toHaveBeenLastCalledWith(20, 10);
    expect(list.classList.contains("dragging")).toBe(true);
    fire(list, "pointerup", 300, 200);
    expect(handlers.drop).toHaveBeenCalledWith(300, 200);
    expect(handlers.cancel).not.toHaveBeenCalled();
    expect(list.classList.contains("dragging")).toBe(false);
  });

  it("captures the pointer on the list, and only once the press becomes a drag", () => {
    const { list, handlers, fire, rowEl } = setup();
    fire(rowEl("a"), "pointerdown", 10, 10);
    expect(list.setPointerCapture).not.toHaveBeenCalled();
    fire(rowEl("a"), "pointermove", 30, 10);
    expect(list.setPointerCapture).toHaveBeenCalledWith(7);
    fire(list, "pointerup", 30, 10);
    expect(list.hasPointerCapture(7)).toBe(false);
    expect(handlers.drop).toHaveBeenCalledTimes(1);
  });

  it("keeps the drag alive when the rows are replaced under it", () => {
    const { list, row, handlers, fire, rowEl } = setup();
    fire(rowEl("a"), "pointerdown", 10, 10);
    fire(rowEl("a"), "pointermove", 30, 10);
    list.replaceChildren(row("a"), row("b"), row("c")); // a refresh landed mid-drag
    fire(list, "pointermove", 400, 300);
    expect(handlers.move).toHaveBeenLastCalledWith(400, 300);
    fire(list, "pointerup", 410, 310);
    expect(handlers.drop).toHaveBeenCalledWith(410, 310);
  });

  it("still ends the gesture when the events land outside the list", () => {
    const { handlers, fire, rowEl } = setup();
    fire(rowEl("a"), "pointerdown", 10, 10);
    fire(document.body, "pointermove", 60, 10);
    fire(document.body, "pointerup", 60, 10);
    expect(handlers.begin).toHaveBeenCalledWith("a");
    expect(handlers.drop).toHaveBeenCalledWith(60, 10);
  });

  it("leaves a press without movement as a normal click", () => {
    const { list, handlers, fire, rowEl } = setup();
    const clicks = vi.fn();
    list.addEventListener("click", clicks);
    fire(rowEl("a"), "pointerdown", 10, 10);
    fire(rowEl("a"), "pointerup", 11, 10);
    rowEl("a").click();
    expect(handlers.begin).not.toHaveBeenCalled();
    expect(handlers.drop).not.toHaveBeenCalled();
    expect(clicks).toHaveBeenCalledTimes(1);
    // The gesture is over: later movement must not start a drag.
    fire(document.body, "pointermove", 200, 200);
    expect(handlers.begin).not.toHaveBeenCalled();
  });

  it("swallows the click that ends a drag", () => {
    const { list, fire, rowEl } = setup();
    const clicks = vi.fn();
    list.addEventListener("click", clicks);
    fire(rowEl("a"), "pointerdown", 10, 10);
    fire(rowEl("a"), "pointermove", 30, 10);
    fire(list, "pointerup", 30, 10);
    list.click(); // Chrome sends this click to the capturing element
    expect(clicks).not.toHaveBeenCalled();
    list.click();
    expect(clicks).toHaveBeenCalledTimes(1);
  });

  it("cancels on Escape, pointercancel and lost capture", () => {
    for (const end of ["Escape", "pointercancel", "lostpointercapture"]) {
      const { list, handlers, fire, rowEl } = setup();
      fire(rowEl("a"), "pointerdown", 10, 10);
      fire(rowEl("a"), "pointermove", 30, 10);
      if (end === "Escape") window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      else fire(list, end);
      expect(handlers.cancel, end).toHaveBeenCalledTimes(1);
      fire(list, "pointerup", 30, 10);
      expect(handlers.drop, end).not.toHaveBeenCalled();
      expect(list.classList.contains("dragging"), end).toBe(false);
    }
  });

  it("aborts when nothing can be dragged, and ignores other pointers and buttons", () => {
    const { handlers, fire, rowEl } = setup();
    handlers.begin.mockReturnValueOnce(0);
    fire(rowEl("a"), "pointerdown", 10, 10);
    fire(rowEl("a"), "pointermove", 30, 10);
    fire(rowEl("a"), "pointermove", 50, 10);
    expect(handlers.begin).toHaveBeenCalledTimes(1);
    expect(handlers.move).not.toHaveBeenCalled();

    fire(rowEl("a"), "pointerdown", 10, 10, { button: 2 });
    fire(rowEl("a"), "pointermove", 50, 10);
    expect(handlers.begin).toHaveBeenCalledTimes(1);

    fire(rowEl("a"), "pointerdown", 10, 10);
    fire(rowEl("a"), "pointermove", 50, 10, { pointerId: 9 });
    expect(handlers.begin).toHaveBeenCalledTimes(1);
  });

  it("cancels an unfinished drag when a new press starts", () => {
    const { handlers, fire, rowEl } = setup();
    fire(rowEl("a"), "pointerdown", 10, 10);
    fire(rowEl("a"), "pointermove", 30, 10);
    fire(rowEl("b"), "pointerdown", 10, 40);
    expect(handlers.cancel).toHaveBeenCalledTimes(1);
    fire(rowEl("b"), "pointermove", 40, 40);
    expect(handlers.begin).toHaveBeenLastCalledWith("b");
  });

  it("leaves a press on a link inside a row to the link", () => {
    const { list, handlers, fire, rowEl } = setup();
    const link = document.createElement("a");
    link.append(document.createElement("span"));
    rowEl("a").append(link);
    const down = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, composed: true, pointerId: 7, isPrimary: true, button: 0, clientX: 10, clientY: 10 });
    link.firstElementChild!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(false); // or the click that follows would never reach the link
    fire(list, "pointermove", 60, 60);
    fire(list, "pointerup", 60, 60);
    expect(handlers.begin).not.toHaveBeenCalled();
    expect(handlers.drop).not.toHaveBeenCalled();
  });

  it("leaves a finger to scrolling and swiping in a narrow window, but not the mouse, and not in a wide one", () => {
    let narrow = true;
    vi.stubGlobal("matchMedia", () => ({ matches: narrow }));
    const { list, handlers, fire, rowEl } = setup();
    const swipe = (pointerType: string) => {
      fire(rowEl("a"), "pointerdown", 100, 10, { pointerType });
      fire(rowEl("a"), "pointermove", 60, 10, { pointerType });
      fire(list, "pointerup", 60, 10, { pointerType });
    };
    swipe("touch");
    expect(handlers.begin).not.toHaveBeenCalled();
    swipe("mouse");
    expect(handlers.begin).toHaveBeenCalledTimes(1);
    narrow = false;
    swipe("touch");
    expect(handlers.begin).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
});
