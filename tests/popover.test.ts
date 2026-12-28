// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { installKeyFirewall, pushKeyHandler } from "../src/content/keys";
import { ConfirmPopover, type PopoverRequest, type SubmitOutcome } from "../src/content/popover";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn() }));
// happy-dom has no Web Animations: the popover only needs one that has already finished.
Element.prototype.animate = (() => ({ finished: Promise.resolve() })) as unknown as Element["animate"];

const popover = new ConfirmPopover();
installKeyFirewall(() => true);
pushKeyHandler((event) => popover.handleKey(event));

const submit = vi.fn<PopoverRequest["submit"]>(async (): Promise<SubmitOutcome> => ({ ok: true }));
const request = (): PopoverRequest => ({
  x: 100,
  y: 100,
  title: "Todoist",
  times: { allDay: false, start: "2026-11-19T14:00", end: "2026-11-19T14:45" },
  tasks: [{ id: "t1", content: "Task one", description: "", isRecurring: false }],
  defaultDuration: 30,
  includeLinks: false,
  notes: [],
  submit,
});
const press = (target: Element, init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, composed: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};
const field = () => popover.el.querySelector<HTMLInputElement>(".title-input")!;
const button = (label: string) => [...popover.el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label)!;

beforeEach(() => {
  popover.close();
  submit.mockClear();
  document.body.replaceChildren(popover.el);
});

describe("ConfirmPopover keys", () => {
  it("swallows an Enter that is still held down from opening it, wherever the focus is", () => {
    popover.open(request(), () => {});
    for (const target of [field(), button("Create & check off tasks"), button("Create event only"), document.body]) {
      for (const modifier of [{}, { ctrlKey: true }, { metaKey: true }]) {
        const event = press(target, { key: "Enter", repeat: true, ...modifier });
        expect(event.defaultPrevented).toBe(true); // so neither the field nor the button submits by itself
      }
    }
    expect(popover.handleKey(new KeyboardEvent("keydown", { key: "Enter", repeat: true }))).toBe(true);
    expect(submit).not.toHaveBeenCalled();
    expect(popover.isOpen).toBe(true);
  });

  it("leaves a fresh Enter to the field or button it is pressed on", () => {
    popover.open(request(), () => {});
    expect(press(field(), { key: "Enter" }).defaultPrevented).toBe(false);
    expect(press(field(), { key: "Enter", ctrlKey: true }).defaultPrevented).toBe(false);
    expect(popover.handleKey(new KeyboardEvent("keydown", { key: "Enter" }))).toBe(false);
  });

  it("does not hold on to repeated keys once closed, or to other repeated keys while open", () => {
    expect(popover.handleKey(new KeyboardEvent("keydown", { key: "Enter", repeat: true }))).toBe(false);
    popover.open(request(), () => {});
    expect(press(field(), { key: "a", repeat: true }).defaultPrevented).toBe(false); // typing "aaaa" by holding the key
    expect(press(field(), { key: "Backspace", repeat: true }).defaultPrevented).toBe(false);
  });

  it("creates the event once on submit and closes", async () => {
    const closed = vi.fn();
    popover.open(request(), closed);
    popover.el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    popover.el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); // a second one while busy
    await vi.waitFor(() => expect(popover.isOpen).toBe(false));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![0]).toMatchObject({ title: "Todoist", tasks: [{ id: "t1" }], start: "2026-11-19T14:00" });
    expect(submit.mock.calls[0]![1]).toBe(true);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("keeps Esc and Tab working", () => {
    popover.open(request(), () => {});
    field().focus();
    expect(press(field(), { key: "Tab" }).defaultPrevented).toBe(true);
    expect(press(field(), { key: "Escape" }).defaultPrevented).toBe(true);
    expect(popover.isOpen).toBe(false);
  });
});

describe("ConfirmPopover times", () => {
  const input = (label: string) => popover.el.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
  const change = (el: HTMLInputElement, value: string) => {
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const showsEndDate = () => !input("End date").closest("[hidden]");
  const submitted = async () => {
    popover.el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(submit).toHaveBeenCalled());
    const { allDay, start, end } = submit.mock.calls[0]![0];
    return { allDay, start, end };
  };

  it("shows one date for an event within a day, and keeps the length when the start moves", async () => {
    popover.open(request(), () => {});
    expect(showsEndDate()).toBe(false);
    change(input("Start time"), "09:30");
    change(input("Start date"), "2026-11-20");
    expect(input("End time").value).toBe("10:15");
    expect(await submitted()).toEqual({ allDay: false, start: "2026-11-20T09:30", end: "2026-11-20T10:15" });
  });

  it("shows the end date once the event runs past midnight, and lets it be moved", async () => {
    popover.open(request(), () => {});
    change(input("End time"), "01:00");
    expect(showsEndDate()).toBe(true);
    expect(input("End date").value).toBe("2026-11-20");
    change(input("End date"), "2026-11-21");
    expect(await submitted()).toEqual({ allDay: false, start: "2026-11-19T14:00", end: "2026-11-21T01:00" });
  });

  it("offers a date range for all day", async () => {
    popover.open(request(), () => {});
    const allDay = popover.el.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    allDay.checked = true;
    allDay.dispatchEvent(new Event("change", { bubbles: true }));
    expect(input("Start time").closest("[hidden]")).not.toBeNull();
    expect(showsEndDate()).toBe(true);
    change(input("End date"), "2026-11-20");
    expect(await submitted()).toEqual({ allDay: true, start: "2026-11-19", end: "2026-11-20" });
  });
});
