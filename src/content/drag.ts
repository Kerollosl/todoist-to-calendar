// Custom pointer-event dragging from the task list. Native HTML5 drag and drop
// is not used because Calendar swallows native drops on its grid.
//
// pointerdown on a row → (moved ≥ 4px) begin → move… → pointerup = drop
//                       (no movement)       → normal click (selection)
// Escape or pointercancel cancels.
//
// The gesture is tracked on the window and, once it becomes a drag, the pointer
// is captured by the LIST, never by the row: the panel replaces its rows when a
// refresh lands, and a captured element that leaves the DOM silently drops the
// capture and every listener on it (the drag chip then stays stuck on screen).
// The list is never replaced. Capture keeps every move/up event on our own
// element, so Calendar's grid handlers never see the gesture.
//
// Capture starts at the threshold, not at pointerdown, because Chrome sends the
// click that follows a captured pointerup to the capturing element (verified in
// Chromium 159, 2026-12-23): capturing earlier would turn every plain click on a
// row into a click on the list, and selection would stop working.
import { pushKeyHandler } from "./keys";
import { NARROW } from "./styles";

const THRESHOLD_PX = 4;

export interface DragHandlers {
  /** The pointer passed the threshold on the row for task `id`. Return how many tasks are dragged (0 aborts). */
  begin(id: string): number;
  move(x: number, y: number): void;
  drop(x: number, y: number): void;
  cancel(): void;
}

export function attachDrag(list: HTMLElement, handlers: DragHandlers): void {
  let suppressClick = false;
  /** Ends the gesture in flight, if any (a new pointerdown must not stack on an unfinished one). */
  let abort: (() => void) | null = null;

  // A drag ends with pointerup on the capturing list, which also fires a click.
  // Swallow that click so the drag doesn't change the selection.
  list.addEventListener(
    "click",
    (event) => {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );

  list.addEventListener("pointerdown", (down) => {
    if (down.button !== 0 || !down.isPrimary) return;
    if ((down.target as Element).closest("a")) return; // a link in a row is pressed, not dragged
    const id = (down.target as Element).closest<HTMLElement>(".row")?.dataset.id;
    if (!id) return;
    // In a bottom sheet a finger scrolls the list and swipes between sections (see styles.ts); a tap still selects.
    if (down.pointerType === "touch" && matchMedia(NARROW).matches) return;
    down.preventDefault(); // no text selection, no native drag, no compat mousedown for Calendar
    list.focus({ preventScroll: true });
    abort?.();

    const pointerId = down.pointerId;
    const startX = down.clientX;
    const startY = down.clientY;
    let dragging = false;
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      abort = null;
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      list.removeEventListener("lostpointercapture", onCancel);
      removeKey();
      if (list.hasPointerCapture(pointerId)) list.releasePointerCapture(pointerId);
      list.classList.remove("dragging");
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      if (!dragging) {
        if (Math.hypot(event.clientX - startX, event.clientY - startY) < THRESHOLD_PX) return;
        if (handlers.begin(id) === 0) {
          finish();
          return;
        }
        dragging = true;
        list.classList.add("dragging");
        try {
          list.setPointerCapture(pointerId);
        } catch {
          // The pointer is already gone; the window listeners still end the gesture.
        }
      }
      handlers.move(event.clientX, event.clientY);
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      const wasDragging = dragging;
      finish();
      if (wasDragging) {
        suppressClick = true;
        setTimeout(() => (suppressClick = false), 0);
        handlers.drop(event.clientX, event.clientY);
      }
    };
    const onCancel = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      const wasDragging = dragging;
      finish();
      if (wasDragging) handlers.cancel();
    };
    const removeKey = pushKeyHandler((event) => {
      if (!dragging || event.key !== "Escape") return false;
      finish();
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 0);
      handlers.cancel();
      return true;
    });
    abort = () => {
      const wasDragging = dragging;
      finish();
      if (wasDragging) handlers.cancel();
    };

    // Capture phase on the window: the events arrive whichever element they
    // target, before and after the list takes the capture.
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    list.addEventListener("lostpointercapture", onCancel);
  });
}
