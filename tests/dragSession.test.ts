// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Layout } from "../src/content/calendarGeometry";
import type { DragOverlay } from "../src/content/overlay";

// One week column, 00:00-24:00 over 1,440 px, seen through a 600 px window on it.
const scroller = { scrollTop: 300 } as HTMLElement;
const weekLayout = (): Layout => ({
  view: "timed",
  columns: [{ date: "2026-12-23", box: { left: 100, right: 300, top: 100 - scroller.scrollTop, bottom: 1540 - scroller.scrollTop } }],
  viewport: { left: 100, right: 300, top: 100, bottom: 700 },
  allDay: null,
  cells: [],
});
const readLayout = vi.fn(() => ({ layout: weekLayout(), scroller }));
vi.mock("../src/content/calendarGeometry", async (original) => ({
  ...(await original<typeof import("../src/content/calendarGeometry")>()),
  readLayout,
}));
const { DragSession } = await import("../src/content/dragSession");

// The frame loop, run by hand.
let frames: FrameRequestCallback[] = [];
vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
vi.stubGlobal("cancelAnimationFrame", (id: number) => void (frames[id - 1] = () => {}));
const frame = () => {
  const due = frames;
  frames = [];
  for (const callback of due) callback(0);
};

const overlay = { start: vi.fn(), end: vi.fn(), moveChip: vi.fn(), showGhost: vi.fn(), announce: vi.fn() };
const session = () => new DragSession(overlay as unknown as DragOverlay, () => []);

beforeEach(() => {
  frames = [];
  scroller.scrollTop = 300;
  vi.clearAllMocks();
});

describe("DragSession", () => {
  it("reads the layout once per frame, however many moves arrived in it", () => {
    const drag = session();
    drag.start(1, 30);
    for (let x = 110; x < 160; x += 10) drag.move(x, 400);
    expect(readLayout).not.toHaveBeenCalled();
    frame();
    expect(readLayout).toHaveBeenCalledTimes(1);
    expect(overlay.moveChip).toHaveBeenCalledTimes(1);
    expect(overlay.moveChip).toHaveBeenLastCalledWith(150, 400, expect.stringContaining("10:00"));
  });

  it("does nothing in a frame without a move", () => {
    const drag = session();
    drag.start(1, 30);
    drag.move(150, 400);
    frame();
    frame();
    frame();
    expect(readLayout).toHaveBeenCalledTimes(1);
  });

  it("reads once in a frame that both moves and auto-scrolls", () => {
    const drag = session();
    drag.start(1, 30);
    drag.move(150, 400);
    frame();
    readLayout.mockClear();
    drag.move(150, 695); // in the bottom edge band: the grid scrolls on
    frame();
    expect(scroller.scrollTop).toBeGreaterThan(300);
    expect(readLayout).toHaveBeenCalledTimes(1);
    // and keeps following the scroll while the cursor rests there
    const scrolled = scroller.scrollTop;
    frame();
    expect(scroller.scrollTop).toBeGreaterThan(scrolled);
    expect(readLayout).toHaveBeenCalledTimes(2);
  });

  it("drops on the slot under the last move even when no frame ran since", () => {
    const drag = session();
    drag.start(1, 30);
    drag.move(150, 400);
    frame();
    drag.move(150, 460); // 60 px = one hour further down
    expect(drag.finish()).toEqual({ kind: "timed", date: "2026-12-23", minutes: 11 * 60 });
    expect(overlay.end).toHaveBeenCalledTimes(1);
    readLayout.mockClear();
    frame();
    expect(readLayout).not.toHaveBeenCalled();
  });

  it("does not auto-scroll a new drag by where the last one ended", () => {
    const drag = session();
    drag.start(1, 30);
    drag.move(150, 695);
    frame();
    drag.cancel();
    scroller.scrollTop = 300;
    drag.start(1, 30);
    frame(); // no move yet: the old layout must not drive a scroll
    expect(scroller.scrollTop).toBe(300);
    expect(readLayout).toHaveBeenCalledTimes(1);
  });

  it("stops reading once cancelled", () => {
    const drag = session();
    drag.start(1, 30);
    drag.move(150, 400);
    drag.cancel();
    frame();
    expect(readLayout).not.toHaveBeenCalled();
    expect(drag.finish()).toBeNull();
  });
});
