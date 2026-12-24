// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, icon } from "../src/content/dom";

afterEach(() => {
  vi.useRealTimers();
});

describe("icon", () => {
  it("builds a namespaced SVG element", () => {
    const el = icon("check");
    expect(el.localName).toBe("svg");
    expect(el.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(el.getAttribute("aria-hidden")).toBe("true");
    expect(el.querySelector("path")).not.toBeNull();
  });

  it("puts today's date in the Today icon each time it is made", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 30, 23, 59));
    expect(icon("today").querySelector("text")?.textContent).toBe("30");
    vi.setSystemTime(new Date(2026, 11, 1, 0, 1)); // the tab stayed open past midnight
    expect(icon("today").querySelector("text")?.textContent).toBe("1");
    vi.setSystemTime(new Date(2026, 11, 30, 9, 0)); // the same day number a month on
    expect(icon("today").querySelector("text")?.textContent).toBe("30");
  });

  it("hands every caller its own copy", () => {
    const first = icon("refresh");
    const second = icon("refresh");
    expect(second).not.toBe(first);
    expect(second.outerHTML).toBe(first.outerHTML);
    // The panel spins its refresh icon and rows keep theirs: neither may leak into the next one made.
    first.classList.add("spin");
    first.querySelector("path")?.remove();
    const third = icon("refresh");
    expect(third.classList.contains("spin")).toBe(false);
    expect(third.querySelector("path")).not.toBeNull();
    const row = h("div", {}, first, second, third);
    expect(row.querySelectorAll("svg")).toHaveLength(3);
  });
});

describe("h", () => {
  it("sets attributes and text without parsing HTML", () => {
    const el = h("div", { class: "row", "data-id": "t1", hidden: true, title: null }, "<b>bold</b>", null, h("span", {}, "child"));
    expect(el.className).toBe("row");
    expect(el.dataset.id).toBe("t1");
    expect(el.hasAttribute("hidden")).toBe(true);
    expect(el.hasAttribute("title")).toBe(false);
    expect(el.querySelector("b")).toBeNull();
    expect(el.textContent).toBe("<b>bold</b>child");
  });
});
