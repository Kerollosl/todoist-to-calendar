// Content script for calendar.google.com: mounts the launcher, the panel and
// the drag/drop + confirm UI inside one closed shadow root.
import { h, icon } from "./dom";
import { totalDurationMinutes } from "../core/tasks";
import { isContextAlive } from "../shared/messages";
import type { TodoistTask } from "../shared/types";
import { readGridOffset } from "./calendarGeometry";
import { attachDrag } from "./drag";
import { DragSession, targetLabel } from "./dragSession";
import { EventFlow, type ContextAnswer } from "./eventFlow";
import { attachFileDrop } from "./fileDrop";
import { ImportFlow } from "./importFlow";
import { installKeyFirewall, pushKeyHandler } from "./keys";
import { DragOverlay } from "./overlay";
import { Panel } from "./panel";
import { ConfirmPopover } from "./popover";
import { startDevReload } from "./devReload";
import { createDock } from "./dock";
import { createLauncher, type Launcher } from "./railButton";
import { BASE_CSS, DRAG_CSS, IMPORT_CSS, PANEL_CSS, POPOVER_CSS, TOAST_CSS } from "./styles";
import { Toasts } from "./toast";
import { applyLook, readCalendarLook } from "./theme";

function boot(): void {
  // A previous copy of this script may have left UI behind (e.g. injected again
  // after an update). Keep our own build's UI; remove anything older.
  const existing = document.querySelector<HTMLElement>("ttc-root");
  if (existing?.dataset.build === __TTC_BUILD__) return;
  for (const stale of document.querySelectorAll("ttc-root, ttc-rail-button, ttc-dock")) stale.remove();

  const host = document.createElement("ttc-root");
  host.style.cssText = "all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483000;";
  host.dataset.build = __TTC_BUILD__;
  const shadow = host.attachShadow({ mode: "closed" });
  const root = h("div", { class: "ttc" });
  shadow.append(h("style", {}, BASE_CSS + PANEL_CSS + DRAG_CSS + POPOVER_CSS + IMPORT_CSS + TOAST_CSS), root);
  document.body.append(host);

  const fab = h(
    "button",
    { class: "fab", type: "button", hidden: true, title: "Todoist tasks", "aria-label": "Todoist tasks", "aria-pressed": "false" },
    icon("logo"),
  );
  // Declared up front: callbacks below may fire while later pieces are still being created.
  let launcher: Launcher | null = null;
  const panel = new Panel({
    onOpenChange: (open, hadFocus) => {
      launcher?.setPressed(open);
      dock.setOpen(open);
      layout();
      // Closed from the keyboard or its own Close button: go back to the button that opens it.
      if (!open && hadFocus) launcher?.focus();
    },
    onSchedule: (tasks, anchor) => void schedule(tasks, anchor),
    onImport: () => filePicker.click(),
  });
  const overlay = new DragOverlay();
  const popover = new ConfirmPopover();
  const toasts = new Toasts();
  const flow = new EventFlow({
    popover,
    toasts,
    gridOffset: readGridOffset,
    onClosed: () => panel.listElement.focus({ preventScroll: true }),
    onCreated: (result) => {
      if (result.closed.length) panel.removeTasks(result.closed.map((t) => t.id));
      window.setTimeout(() => panel.open && void panel.refresh(), 1500);
    },
    onUndone: () => panel.open && void panel.refresh(),
  });

  // Calendar files, dropped anywhere on the page or chosen from the panel.
  const imports = new ImportFlow(toasts);
  const openFiles = (files: File[]) => {
    if (!popover.isOpen) void imports.open(files); // the popover may be creating its event
  };
  const filePicker = h("input", { type: "file", accept: ".ics,text/calendar", multiple: true, hidden: true });
  filePicker.addEventListener("change", () => {
    const files = [...(filePicker.files ?? [])];
    filePicker.value = ""; // lets the same file be chosen again
    if (files.length) openFiles(files);
  });
  root.append(panel.el, fab, overlay.el, popover.el, imports.dialog.el, toasts.el, attachFileDrop(openFiles), filePicker);

  // Docked into Calendar's layout when possible; floating in `root` otherwise.
  const dock = createDock({ panel: panel.el, floatingRoot: root, css: BASE_CSS + PANEL_CSS, onChange: () => layout() });

  launcher = createLauncher({
    floatingButton: fab,
    onToggle: () => panel.toggle(),
    onLayoutChange: () => layout(),
  });

  /** Match Calendar's look; place the floating panel below the header, left of the rail. */
  function layout(): void {
    const look = readCalendarLook();
    applyLook(root, look);
    dock.setLook(look);
    launcher?.setTheme(look.theme);
    const railLeft = launcher?.railLeft() ?? null;
    const right = railLeft !== null ? Math.max(0, window.innerWidth - railLeft) + 4 : 8;
    const header = document.querySelector('header[role="banner"]') ?? document.querySelector("header");
    const top = header ? Math.round(header.getBoundingClientRect().bottom) + 4 : 68;
    root.style.setProperty("--ttc-right", `${right}px`);
    root.style.setProperty("--ttc-top", `${top}px`);
  }

  const session = new DragSession(overlay, () => {
    const rect = panel.rect();
    return rect ? [{ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }] : [];
  });
  // What the drag in flight carries: fixed when it begins, so the event gets
  // exactly the tasks the chip counted even if a refresh lands before the drop.
  let dragged: TodoistTask[] = [];
  // The popover's heads-ups need the worker's view of Google Calendar. Asking when
  // the drag begins lets the answer arrive during the drag instead of after the drop.
  let context: Promise<ContextAnswer> | null = null;
  // A popover is asked for by a drop or by Schedule…, and both wait for that answer
  // first. By the time it comes things may have moved on, so each looks again
  // before opening anything; these say what has happened in the meantime.
  let dragging = false;
  let dragsBegun = 0;
  let awaitingAnswer = 0;
  attachDrag(panel.listElement, {
    begin(id) {
      if (!isContextAlive()) {
        panel.markStale();
        return 0;
      }
      panel.dispatch({ type: "dragStart", id });
      dragged = panel.selectedTasks();
      if (dragged.length === 0) return 0;
      dragging = true;
      dragsBegun++;
      panel.holdRenders(true);
      context = flow.askContext();
      session.start(dragged.length, totalDurationMinutes(dragged, panel.currentSettings.defaultDuration));
      return dragged.length;
    },
    move(x, y) {
      session.move(x, y);
    },
    async drop(x, y) {
      session.move(x, y);
      const target = session.finish();
      const tasks = dragged;
      const asked = context ?? flow.askContext();
      context = null;
      dragging = false;
      panel.holdRenders(false);
      if (!target) {
        overlay.announce("Not on a calendar slot. Nothing was created.");
        return;
      }
      const duration = totalDurationMinutes(tasks, panel.currentSettings.defaultDuration);
      overlay.announce(`Dropped on ${targetLabel(target, duration)}. Confirm the event details.`);
      awaitingAnswer++;
      const answer = await asked;
      awaitingAnswer--;
      if (popover.isOpen) return; // never over one that is already up: it may be creating its event
      flow.confirm(tasks, { target, notes: [] }, x, y, answer, panel.currentSettings);
    },
    cancel() {
      session.cancel();
      context = null;
      dragging = false;
      panel.holdRenders(false);
      overlay.announce("Drag cancelled.");
    },
  });

  /**
   * The way to an event without a drag (keyboard, or no slot in reach): the same
   * popover, starting at the next free time long enough for them.
   */
  async function schedule(tasks: TodoistTask[], anchor: DOMRect): Promise<void> {
    // One request at a time: not on top of a popover, a drag, or an answer still awaited.
    if (popover.isOpen || dragging || awaitingAnswer > 0) return;
    if (!isContextAlive()) {
      panel.markStale();
      return;
    }
    if (tasks.length === 0) return;
    const drags = dragsBegun;
    awaitingAnswer++;
    const minutes = totalDurationMinutes(tasks, panel.currentSettings.defaultDuration);
    const asked = flow.askContext();
    const [answer, start] = await Promise.all([asked, flow.findStart(minutes, asked)]);
    awaitingAnswer--;
    // The answer can be slow. Opening now would be wrong if a popover has come up
    // since (it would be replaced, even while creating its event), if a drag has
    // begun, or if the panel this was asked from has been closed.
    if (popover.isOpen || imports.dialog.isOpen || drags !== dragsBegun || !panel.open) return;
    overlay.announce(`${targetLabel(start.target, minutes)}. Confirm the event details.`);
    // Beside the panel rather than over it, level with the button or the row it was asked from.
    flow.confirm(tasks, start, panel.rect()?.left ?? anchor.left, anchor.top, answer, panel.currentSettings);
  }

  // Notice an extension reload/update and switch the panel to a "reload this tab" state.
  const watchdog = window.setInterval(() => {
    if (isContextAlive()) return;
    window.clearInterval(watchdog);
    popover.close();
    imports.dialog.close();
    panel.markStale();
  }, 2000);

  layout();
  window.addEventListener("resize", layout);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", layout);
  // Calendar's theme setting changes body/html classes or styles; re-read its look.
  let themeFrame = 0;
  const themeObserver = new MutationObserver(() => {
    cancelAnimationFrame(themeFrame);
    themeFrame = requestAnimationFrame(layout);
  });
  for (const el of [document.documentElement, document.body]) themeObserver.observe(el, { attributes: true, attributeFilter: ["class", "style"] });
  installKeyFirewall((event) => {
    const path = event.composedPath();
    return path.includes(host) || path.includes(dock.host);
  });
  pushKeyHandler((event, fromUi) => panel.handleKey(event, fromUi));
  // The toast's Undo shortcut is for the panel. With the popover up, ⌘/Ctrl+Z on one of
  // its buttons would undo the previous event behind a dialog that is about something else.
  pushKeyHandler((event, fromUi) => !popover.isOpen && !imports.dialog.isOpen && toasts.handleKey(event, fromUi));
  pushKeyHandler((event) => popover.handleKey(event));
  pushKeyHandler((event) => imports.dialog.handleKey(event));
  startDevReload();
}

boot();
