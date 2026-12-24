// @vitest-environment happy-dom
// When the top-bar link is placed in full and when a scroll frame may skip it.
// Where it lands is tested in topLinkPlacement.test.ts; boxes are stubbed here too.
import { beforeEach, describe, expect, it, vi } from "vitest";

(window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL("https://calendar.google.com/calendar/u/0/r/week");
vi.stubGlobal("chrome", {
  runtime: { id: "test" },
  storage: {
    sync: { get: async (defaults: object) => ({ ...defaults, topLinkUrl: "https://example.com/board", topLinkText: "Board" }) },
    onChanged: { addListener: vi.fn() },
  },
});
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn() }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });

document.body.innerHTML = `<header role="banner"><button>Today</button><div id="strip"><button>Week</button></div></header><div id="grid"></div>`;
const bar = document.querySelector("header")!;
const grid = document.querySelector("#grid")!;
const strip = document.querySelector("#strip")!;

// The header's box, and the link's in its middle; every other element reports an empty one.
const HOME = { left: 0, top: 0, width: 1200, height: 64 };
let barBox = HOME;
const rect = (box: { left: number; top: number; width: number; height: number }) =>
  ({ ...box, right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top }) as DOMRect;
Element.prototype.getBoundingClientRect = function () {
  if (this === bar) return rect(barBox);
  if (this.localName === "ttc-toplink") return rect({ left: barBox.left + 560, top: barBox.top + 14, width: 80, height: 36 });
  return rect({ left: 0, top: 0, width: 0, height: 0 });
};
Object.defineProperty(HTMLElement.prototype, "offsetWidth", { get: () => 80 });
Object.defineProperty(HTMLElement.prototype, "offsetHeight", { get: () => 36 });
Object.defineProperty(document.documentElement, "clientWidth", { get: () => 1200 });
Element.prototype.checkVisibility = () => true;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

// A full placement looks at every control in the header; a skipped one does not.
const controlScans = vi.spyOn(bar, "querySelectorAll");

vi.useFakeTimers();
await import("../src/content/topLink");
await vi.advanceTimersByTimeAsync(50); // settings read, first placement

const frame = () => vi.advanceTimersToNextFrame();
const scroll = (target: Element) => target.dispatchEvent(new Event("scroll"));

beforeEach(() => {
  barBox = HOME;
  window.dispatchEvent(new Event("resize")); // a full placement at the home box
  frame();
  vi.advanceTimersByTime(1000);
  controlScans.mockClear();
});

describe("top-bar link while the page scrolls", () => {
  it("places the link once the settings are read", () => {
    expect(bar.querySelector("ttc-toplink")).not.toBeNull();
  });

  it("skips the full placement on scroll frames while the header has not moved", () => {
    for (let i = 0; i < 30; i++) {
      scroll(grid);
      frame();
    }
    expect(controlScans).not.toHaveBeenCalled();
  });

  it("checks once more when the scrolling has stopped", () => {
    scroll(grid);
    frame();
    vi.advanceTimersByTime(190);
    scroll(grid); // still scrolling: the wait starts over
    frame();
    vi.advanceTimersByTime(190);
    expect(controlScans).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60);
    expect(controlScans).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(controlScans).toHaveBeenCalledTimes(1);
  });

  it("places in full when the scroll moved the header", () => {
    barBox = { ...HOME, top: -5 };
    scroll(grid);
    frame();
    expect(controlScans).toHaveBeenCalledTimes(1);
    // and from there on it is the new box that has to hold still
    scroll(grid);
    frame();
    expect(controlScans).toHaveBeenCalledTimes(1);
  });

  it("places in full when something inside the header scrolled", () => {
    scroll(strip);
    frame();
    expect(controlScans).toHaveBeenCalledTimes(1);
  });

  it("places in full when the window is resized in the same frame as a scroll", () => {
    scroll(grid);
    window.dispatchEvent(new Event("resize"));
    frame();
    expect(controlScans).toHaveBeenCalledTimes(1);
  });

  it("places in full when the header's contents change", async () => {
    bar.append(document.createElement("button"));
    await vi.advanceTimersByTimeAsync(0); // mutation observers report in a microtask
    frame();
    expect(controlScans).toHaveBeenCalledTimes(1);
  });
});
