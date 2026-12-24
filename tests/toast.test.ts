// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn() }));
// happy-dom has no Web Animations; the toast only waits for its exit animation to end.
Element.prototype.animate = (() => ({ finished: Promise.resolve() })) as unknown as Element["animate"];
const { Toasts } = await import("../src/content/toast");

const undoKey = (init: KeyboardEventInit = {}, target: EventTarget = document.body) => {
  const event = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, composed: true, ...init });
  target.dispatchEvent(event); // gives the event its path
  return event;
};

describe("Toasts undo shortcut", () => {
  let toasts: InstanceType<typeof Toasts>;
  const run = vi.fn();
  const showUndo = () =>
    toasts.show({ message: "Created", tone: "success", timeoutMs: null, actions: [{ label: "Undo", undo: true, run }, { label: "Reopen tasks only", run: vi.fn() }] });
  const undoButton = () => [...toasts.el.querySelectorAll("button")].find((b) => b.textContent === "Undo" || b.textContent === "Working…")!;

  beforeEach(() => {
    run.mockClear();
    toasts = new Toasts();
    document.body.replaceChildren(toasts.el);
  });

  it("runs the undo action on Ctrl+Z or ⌘+Z from our own UI, once", () => {
    showUndo();
    expect(toasts.handleKey(undoKey(), true)).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(undoButton().disabled).toBe(true);
    expect(toasts.handleKey(undoKey({ ctrlKey: false, metaKey: true }), true)).toBe(false); // already working
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("names the shortcut on the button", () => {
    showUndo();
    expect(undoButton().title).toMatch(/^Undo \((Ctrl\+|⌘)Z\)$/);
    expect(undoButton().getAttribute("aria-keyshortcuts")).toBe("Control+Z Meta+Z");
  });

  it("leaves the key to Calendar when it did not come from our UI", () => {
    showUndo();
    expect(toasts.handleKey(undoKey(), false)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it("leaves the key to a text field, where it undoes typing", () => {
    showUndo();
    const input = document.createElement("input");
    document.body.append(input);
    expect(toasts.handleKey(undoKey({}, input), true)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it("ignores other keys and redo", () => {
    showUndo();
    expect(toasts.handleKey(undoKey({ shiftKey: true }), true)).toBe(false);
    expect(toasts.handleKey(undoKey({ key: "y" }), true)).toBe(false);
    expect(toasts.handleKey(undoKey({ ctrlKey: false }), true)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it("does nothing for a toast without an undo action, or once it is dismissed", () => {
    toasts.show({ message: "Undone", tone: "info", timeoutMs: null });
    expect(toasts.handleKey(undoKey(), true)).toBe(false);
    showUndo();
    toasts.dismiss();
    expect(toasts.handleKey(undoKey(), true)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
});
