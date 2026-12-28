// The events found in dropped calendar files: untick what isn't wanted, then add the rest.
import type { FilesRead, ImportEvent } from "../shared/types";
import { fadeIn, fadeOut, handleDialogKey } from "./dialog";
import { h, icon } from "./dom";

/** Google Calendar's own file import, which also handles what we leave out. */
const GOOGLE_IMPORT = "https://calendar.google.com/calendar/r/settings/export";
const events = (n: number) => `${n} event${n === 1 ? "" : "s"}`;

/** Adds the events; `progress` is told how many are done. An error message, or null when finished. */
export type AddEvents = (events: ImportEvent[], calendarId: string, progress: (done: number) => void) => Promise<string | null>;

export class ImportDialog {
  readonly el: HTMLElement;
  private readonly backdrop: HTMLElement;
  private card: HTMLElement | null = null;
  private busy = false;

  constructor(private readonly add: AddEvents) {
    this.backdrop = h("div", { class: "backdrop dim", hidden: true });
    this.el = h("div", { class: "popover-layer" }, this.backdrop);
    this.backdrop.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      this.cancel();
    });
  }

  get isOpen(): boolean {
    return this.card !== null;
  }

  /** Adding is under way: the dialog must stay, and no other file may take its place. */
  get isBusy(): boolean {
    return this.busy;
  }

  open(read: FilesRead): void {
    this.close();
    const chosen = new Set(read.events);
    const all = read.events.length;
    const title = h("h3", { id: "ttc-import-title", class: "import-title", tabindex: "-1" }, all ? events(all) : "No events to add");
    const primary = h("button", { class: "btn primary", type: "button", hidden: all === 0 });
    const cancel = h("button", { class: "btn", type: "button" }, all ? "Cancel" : "Close");
    const error = h("div", { class: "error", role: "alert", hidden: true });

    const calendar = h("select", { class: "import-calendar", "aria-label": "Calendar" }, ...read.calendars.map((c) => h("option", { value: c.primary ? "primary" : c.id }, c.name)));
    const where = read.calendars.length > 1 && all > 0 ? h("label", { class: "import-where" }, h("span", {}, "Add to"), calendar) : null;

    const update = () => {
      primary.textContent = chosen.size === all && all > 1 ? `Add all ${all}` : `Add ${events(chosen.size)}`;
      primary.disabled = chosen.size === 0;
    };
    const boxes: HTMLInputElement[] = [];
    const list = h("ul", { class: "import-list", hidden: all === 0 });
    for (const event of read.events) {
      const box = h("input", { type: "checkbox", checked: true });
      box.addEventListener("change", () => {
        if (box.checked) chosen.add(event);
        else chosen.delete(event);
        update();
      });
      boxes.push(box);
      const facts = [event.when, event.repeat, event.location].filter(Boolean).join(" · ");
      list.append(h("li", {}, h("label", {}, box, h("span", {}, h("span", { class: "import-name" }, event.title), h("span", { class: "import-meta" }, facts)))));
    }

    const several = new Set(read.notes.map((n) => n.file)).size > 1;
    const notes = read.notes.length
      ? h(
          "div",
          { class: "warn" },
          icon("warning"),
          h(
            "div",
            {},
            ...read.notes.map((n) => h("p", {}, several ? `${n.file}: ${n.text}` : n.text)),
            h("a", { href: GOOGLE_IMPORT, target: "_blank", rel: "noopener noreferrer" }, "Try Google Calendar's own import"),
          ),
        )
      : null;

    const card = h(
      "div",
      { class: "popover import", role: "dialog", "aria-modal": "true", "aria-labelledby": "ttc-import-title", tabindex: "-1" },
      title,
      notes,
      list,
      where,
      error,
      h("div", { class: "actions" }, primary, cancel),
    );
    this.card = card;

    primary.addEventListener("click", async () => {
      if (this.busy || chosen.size === 0) return;
      const wanted = read.events.filter((event) => chosen.has(event));
      this.busy = true;
      error.hidden = true;
      for (const control of [primary, cancel, calendar, ...boxes]) control.disabled = true;
      const progress = (done: number) => (primary.textContent = wanted.length > 1 ? `Adding ${done} of ${wanted.length}…` : "Adding…");
      progress(0);
      const problem = await this.add(wanted, calendar.value || "primary", progress);
      this.busy = false;
      if (this.card !== card) return;
      if (problem === null) {
        this.close();
        return;
      }
      for (const control of [cancel, calendar, ...boxes]) control.disabled = false;
      update();
      error.textContent = problem;
      error.hidden = false;
    });
    cancel.addEventListener("click", () => this.cancel());

    update();
    this.backdrop.hidden = false;
    this.el.append(card);
    fadeIn(card);
    // The heading, not a button: a stray Enter must not add anything.
    title.focus({ preventScroll: true });
  }

  private cancel(): void {
    if (!this.busy) this.close();
  }

  close(): void {
    if (!this.card) return;
    fadeOut(this.card);
    this.card = null;
    this.busy = false;
    this.backdrop.hidden = true;
  }

  handleKey(event: KeyboardEvent): boolean {
    return this.card ? handleDialogKey(event, this.card, () => this.cancel()) : false;
  }
}
