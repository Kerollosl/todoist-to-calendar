// Content script for app.todoist.com: Schedule and Copy for the selected tasks, the
// Priority button, and Sort with Claude. Our UI lives in one closed shadow root.
import { totalDurationMinutes } from "../core/tasks";
import { describeComplete } from "../core/results";
import { h } from "../content/dom";
import { EventFlow } from "../content/eventFlow";
import { installKeyFirewall, pushKeyHandler } from "../content/keys";
import { ConfirmPopover } from "../content/popover";
import { BASE_CSS, POPOVER_CSS, TOAST_CSS } from "../content/styles";
import { detectTheme } from "../content/theme";
import { Toasts } from "../content/toast";
import { STALE_MESSAGE, isContextAlive, send } from "../shared/messages";
import { DEFAULT_SETTINGS, getSettings, type Settings } from "../shared/settings";
import type { CompleteResult, ErrorInfo } from "../shared/types";
import { copyToClipboard, listText, type PageTask } from "./copyText";
import { DOCK_CSS, Dock } from "./dock";
import { PRIORITY_CLASS, addPriorityButton, removePriorityButton } from "./priorityButton";
import { clearSelection, collectSelection, renderedSelection, selectedCount } from "./selection";
import { KEEPS_SELECTION, TODOIST } from "./selectors";
import { SortWithClaude } from "./sortWithClaude";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function boot(): void {
  // A copy of this script from before an update may have left its UI behind.
  for (const stale of document.querySelectorAll("ttc-root")) stale.remove();
  const host = document.createElement("ttc-root");
  host.style.cssText = "all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483000;";
  host.setAttribute(KEEPS_SELECTION, "");
  for (const type of ["pointerdown", "mousedown", "click"]) host.addEventListener(type, (event) => event.stopPropagation());
  const root = h("div", { class: "ttc" });
  host.attachShadow({ mode: "closed" }).append(h("style", {}, BASE_CSS + POPOVER_CSS + TOAST_CSS + DOCK_CSS), root);
  document.body.append(host);

  let settings: Settings = DEFAULT_SETTINGS;
  let busy = false;
  /** The page the "Mark complete" offer is about, while it is up. A new selection or page ends it. */
  let offer: { url: string; cleared: boolean } | null = null;

  const popover = new ConfirmPopover();
  const toasts = new Toasts();
  const dock = new Dock({ onSchedule: () => void schedule(), onCopy: () => void copy(false) });
  root.append(dock.el, popover.el, toasts.el);
  const flow = new EventFlow({
    popover,
    toasts,
    gridOffset: () => null,
    onClosed: () => check(),
    onCreated: () => clearSelection(),
    onUndone: () => {},
  });
  const sort = new SortWithClaude((message, failed) => toasts.show({ tone: failed ? "error" : "success", message, timeoutMs: failed ? null : 8000 }));

  function showError(error: ErrorInfo): void {
    const fixable = error.kind === "no-token" || error.kind === "auth";
    toasts.show({
      tone: "error",
      message: error.message,
      actions: fixable ? [{ label: "Open options", run: async () => void (await send("options/open", {}), toasts.dismiss()) }] : [],
      timeoutMs: null,
    });
  }

  /** Run `work` on every selected task, with the dock showing what is going on. */
  async function withSelection(work: (tasks: PageTask[], expected: number) => Promise<void>): Promise<void> {
    if (busy || popover.isOpen) return;
    if (!isContextAlive()) return showError({ kind: "stale", message: STALE_MESSAGE });
    const before = renderedSelection();
    const expected = Math.max(selectedCount(), before.length);
    if (expected === 0) return;
    busy = true;
    offer = null;
    toasts.dismiss();
    dock.setBusy(expected > before.length ? `Reading ${plural(expected, "task")}…` : "One moment…");
    try {
      const tasks = await collectSelection(expected, (found) => dock.setBusy(`Reading ${found} of ${expected}…`));
      if (tasks.length === 0) toasts.show({ tone: "error", message: "The selected tasks couldn't be read. Reload Todoist and try again.", timeoutMs: null });
      else await work(tasks, expected);
    } finally {
      busy = false;
      dock.setBusy(null);
      check();
    }
  }

  const schedule = () =>
    withSelection(async (picked, expected) => {
      const url = location.href;
      dock.setBusy("Finding a free time…");
      const context = flow.askContext();
      const found = await send("tasks/get", { ids: picked.map((t) => t.id) });
      if (!found.ok) return showError(found.error);
      const { tasks } = found.data;
      if (tasks.length === 0) return showError({ kind: "http", message: "Todoist no longer lists these tasks as active." });
      const start = await flow.findStart(totalDurationMinutes(tasks, settings.defaultDuration), context);
      if (location.href !== url) return; // moved on to another page meanwhile
      const left = expected - tasks.length;
      if (left > 0) start.notes.unshift(`${plural(left, "selected task")} couldn't be read and ${left === 1 ? "is" : "are"} left out.`);
      const at = dock.el.getBoundingClientRect();
      flow.confirm(tasks, start, at.left, at.top, await context, settings);
    });

  const copy = (fromKeyboard: boolean) =>
    withSelection(async (tasks, expected) => {
      if (!(await copyToClipboard(listText(tasks)))) {
        toasts.show({ tone: "error", message: "Couldn't copy: the browser blocked the clipboard.", timeoutMs: 6000 });
        return;
      }
      clearSelection();
      const missed = expected - tasks.length;
      toasts.show({
        tone: missed > 0 ? "info" : "success",
        message: missed > 0 ? `Copied ${tasks.length} of ${plural(expected, "task")}. The rest couldn't be read.` : `Copied ${plural(tasks.length, "task")}`,
        actions: [{ label: "Mark complete", run: () => complete(tasks) }],
        timeoutMs: 12_000,
        focus: fromKeyboard,
      });
      offer = { url: location.href, cleared: false };
    });

  async function complete(tasks: PageTask[]): Promise<void> {
    offer = null;
    const result = await send("tasks/complete", { ids: tasks.map((t) => t.id) });
    if (!result.ok) return showError(result.error);
    showCompleted(result.data);
  }

  function showCompleted(result: CompleteResult): void {
    const summary = describeComplete(result);
    toasts.show({
      ...summary,
      actions: result.closed.length ? [{ label: "Undo", undo: true, run: () => flow.undo({ closed: result.closed }, false) }] : [],
      timeoutMs: summary.tone === "error" ? null : 12_000,
    });
  }

  // ------------------------------------------------------------ following the page

  function check(): void {
    const theme = detectTheme();
    if (root.dataset.theme !== theme) root.dataset.theme = theme;
    const count = Math.max(selectedCount(), document.querySelector(TODOIST.selectedTask) ? renderedSelection().length : 0);
    if (offer) {
      if (count === 0) offer.cleared = true;
      if (offer.url !== location.href || (offer.cleared && count > 0)) {
        offer = null;
        toasts.dismiss();
      }
    }
    if (settings.todoistBar && count > 0) addPriorityButton();
    if (busy) return; // reading the board changes what is drawn
    if (settings.todoistBar && count > 0 && !popover.isOpen) dock.show(count);
    else dock.hide();
  }

  // At most one check per 120 ms, the first one at once.
  let lastCheck = 0;
  let waiting = 0;
  function scheduleCheck(): void {
    if (waiting) return;
    waiting = window.setTimeout(
      () => {
        waiting = 0;
        lastCheck = performance.now();
        check();
      },
      Math.max(0, 120 - (performance.now() - lastCheck)),
    );
  }
  // Classes change all over the page on every hover; only those of tasks and the toolbar matter.
  const CLASS_TARGETS = `${TODOIST.task}, ${TODOIST.selectionToolbar}`;
  new MutationObserver((records) => {
    const news = (r: MutationRecord) => {
      const el = r.target instanceof Element ? r.target : r.target.parentElement;
      if (!el || el.closest(`ttc-root, .${PRIORITY_CLASS}`)) return false;
      return r.type !== "attributes" || r.attributeName !== "class" || el.matches(CLASS_TARGETS);
    };
    if (records.some(news)) scheduleCheck();
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-selected", "class"] });
  window.addEventListener("resize", scheduleCheck);

  async function loadSettings(): Promise<void> {
    settings = await getSettings();
    sort.setEnabled(settings.sortWithClaude);
    if (!settings.todoistBar) removePriorityButton();
    check();
  }
  chrome.storage.onChanged.addListener((_changes, area) => {
    if (area === "sync") void loadSettings().catch(() => {});
  });
  void loadSettings();

  // Todoist has single-key shortcuts: keys typed into our UI must not reach it.
  installKeyFirewall((event) => event.composedPath().includes(host));
  pushKeyHandler((event) => {
    const shortcut = (event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.code === "KeyC";
    if (!shortcut || !settings.todoistBar || popover.isOpen || dock.el.hidden) return false;
    if (!event.repeat) void copy(true);
    return true;
  });
  pushKeyHandler((event, fromUi) => !popover.isOpen && toasts.handleKey(event, fromUi));
  pushKeyHandler((event) => popover.handleKey(event));
}

boot();
