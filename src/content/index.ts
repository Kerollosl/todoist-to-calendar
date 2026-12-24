// Content script for calendar.google.com: mounts the launcher, the panel and
// the drag/drop + confirm UI inside one closed shadow root.
import { h, icon } from "./dom";
import { initialTimes } from "../core/draft";
import { describeCreate, describeSubmitFailure, describeUndo, safeEventLink } from "../core/results";
import { totalDurationMinutes } from "../core/tasks";
import { formatOffset, nextQuarterHour, wallToUtcMs, zoneOffsetMinutes } from "../core/time";
import { isContextAlive, send } from "../shared/messages";
import type { CalendarContext, CreateResult, EventDraft, TaskRef, TodoistTask } from "../shared/types";
import { readGridOffset, type DropTarget } from "./calendarGeometry";
import { attachDrag } from "./drag";
import { DragSession, targetLabel } from "./dragSession";
import { installKeyFirewall, pushKeyHandler } from "./keys";
import { DragOverlay } from "./overlay";
import { Panel } from "./panel";
import { ConfirmPopover, type SubmitOutcome } from "./popover";
import { startDevReload } from "./devReload";
import { createDock } from "./dock";
import { createLauncher, type Launcher } from "./railButton";
import { BASE_CSS, DRAG_CSS, PANEL_CSS, POPOVER_CSS, TOAST_CSS } from "./styles";
import { Toasts, type ToastAction } from "./toast";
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
  shadow.append(h("style", {}, BASE_CSS + PANEL_CSS + DRAG_CSS + POPOVER_CSS + TOAST_CSS), root);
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
  });
  const overlay = new DragOverlay();
  const popover = new ConfirmPopover();
  const toasts = new Toasts();
  root.append(panel.el, fab, overlay.el, popover.el, toasts.el);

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
  const askContext = () => send("calendar/context", {});
  let context: ReturnType<typeof askContext> | null = null;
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
      context = askContext();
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
      const asked = context ?? askContext();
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
      openConfirm(tasks, target, x, y, answer);
    },
    cancel() {
      session.cancel();
      context = null;
      dragging = false;
      panel.holdRenders(false);
      overlay.announce("Drag cancelled.");
    },
  });

  /** The confirm popover for these tasks at this slot, beside the point (x, y). */
  function openConfirm(tasks: TodoistTask[], target: DropTarget, x: number, y: number, answer: Awaited<ReturnType<typeof askContext>>): void {
    const settings = panel.currentSettings;
    const refs: TaskRef[] = tasks.map((t) => ({ id: t.id, content: t.content, description: t.description, isRecurring: Boolean(t.due?.is_recurring) }));
    const times = initialTimes(target, totalDurationMinutes(tasks, settings.defaultDuration));
    popover.open(
      {
        x,
        y,
        title: settings.defaultTitle,
        times,
        tasks: refs,
        defaultDuration: settings.defaultDuration,
        includeLinks: settings.includeLinks,
        notes: answer.ok ? contextNotes(answer.data, times) : [],
        submit: submitDraft,
      },
      () => panel.listElement.focus({ preventScroll: true }),
    );
  }

  /**
   * The way to an event without a drag (keyboard, or no slot in reach): the same
   * popover, starting at the next quarter hour on the calendar's own clock.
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
    const answer = await askContext();
    awaitingAnswer--;
    // The answer can be slow. Opening now would be wrong if a popover has come up
    // since (it would be replaced, even while creating its event), if a drag has
    // begun, or if the panel this was asked from has been closed.
    if (popover.isOpen || drags !== dragsBegun || !panel.open) return;
    const target: DropTarget = { kind: "timed", ...nextQuarterHour(Date.now(), answer.ok ? answer.data.timeZone : null) };
    overlay.announce(`${targetLabel(target, totalDurationMinutes(tasks, panel.currentSettings.defaultDuration))}. Confirm the event details.`);
    // Beside the panel rather than over it, level with the button or the row it was asked from.
    openConfirm(tasks, target, panel.rect()?.left ?? anchor.left, anchor.top, answer);
  }

  /** Heads-ups for the popover: fallback mode, sign-in prompt, time-zone mismatch. */
  function contextNotes(context: CalendarContext, times: { allDay: boolean; start: string }): string[] {
    if (!context.googleConfigured || context.googleDisabled) {
      return ["Google Calendar isn't connected, so this opens a prefilled event in a new tab for you to save. Tasks won't be checked off."];
    }
    if (!context.googleConnected) return ["You'll be asked to allow access to Google Calendar first."];
    const grid = readGridOffset();
    if (context.timeZone && grid !== null && !times.allDay) {
      const offset = zoneOffsetMinutes(context.timeZone, wallToUtcMs(times.start, context.timeZone));
      if (offset !== grid) {
        return [
          `The grid shows GMT${formatOffset(grid)}, but your calendar's time zone is ${context.timeZone} (GMT${formatOffset(offset)}). Times are created in ${context.timeZone}.`,
        ];
      }
    }
    return [];
  }

  async function submitDraft(draft: EventDraft, complete: boolean): Promise<SubmitOutcome> {
    const sent = isContextAlive(); // send() refuses up front once the extension has been reloaded
    const result = await send("event/create", { draft, complete });
    if (!result.ok) return { ok: false, ...describeSubmitFailure(result.error, sent) };
    showCreateResult(result.data, draft, complete);
    return { ok: true };
  }

  function showCreateResult(result: CreateResult, draft: EventDraft, complete: boolean): void {
    const summary = describeCreate(result, draft.tasks, complete);
    const actions: ToastAction[] = [];
    if (result.mode === "api" && result.event) {
      actions.push({ label: "Undo", undo: true, run: () => runUndo(result, true) });
      if (result.closed.length > 0) actions.push({ label: "Reopen tasks only", run: () => runUndo(result, false) });
    }
    const href = safeEventLink(result.event?.htmlLink);
    toasts.show({
      ...summary,
      actions,
      link: href ? { label: "Open event", href } : undefined,
      timeoutMs: summary.tone === "error" ? null : 12_000,
    });
    if (result.closed.length) panel.removeTasks(result.closed.map((t) => t.id));
    window.setTimeout(() => panel.open && void panel.refresh(), 1500);
  }

  async function runUndo(result: CreateResult, deleteEvent: boolean): Promise<void> {
    const response = await send("undo", { eventId: result.event?.id, tasks: result.closed, deleteEvent });
    if (!response.ok) {
      toasts.show({ tone: "error", message: "Undo failed", details: [response.error.message], timeoutMs: null });
    } else {
      const summary = describeUndo(response.data, deleteEvent);
      toasts.show({ ...summary, timeoutMs: summary.tone === "error" ? null : 6000 });
    }
    if (panel.open) void panel.refresh();
  }

  // Notice an extension reload/update and switch the panel to a "reload this tab" state.
  const watchdog = window.setInterval(() => {
    if (isContextAlive()) return;
    window.clearInterval(watchdog);
    popover.close();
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
  pushKeyHandler((event, fromUi) => !popover.isOpen && toasts.handleKey(event, fromUi));
  pushKeyHandler((event) => popover.handleKey(event));
  startDevReload();
}

boot();
