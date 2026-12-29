// The Copy button above Todoist's selection toolbar.
import { h, icon } from "../content/dom";
import { TODOIST } from "./selectors";

/** Below this the toolbar is Todoist's compact one: icons without names. */
const COMPACT_TOOLBAR = 500;
const BESIDE_WIDTH = 100;
const GAP = 8;
/** On <html> while Copy sits beside the toolbar: page.css moves the toolbar over, so the pair is centered. */
const BESIDE_ATTRIBUTE = "data-ttc-copy-beside";

export const DOCK_CSS = `
.dock {
  position: fixed; left: var(--dock-left, 50%); bottom: max(84px, var(--dock-bottom, 84px)); z-index: 1; translate: -50% 0;
  display: flex; padding: 4px; border-radius: 26px; background: var(--menu); box-shadow: var(--shadow); pointer-events: auto;
  animation: ttc-dock-in .16s var(--ease-out);
}
@keyframes ttc-dock-in { from { opacity: 0; transform: translateY(8px); } }
.dock button {
  display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 18px 0 14px; border: 0; border-radius: 22px; background: #c43a2e;
  color: #fff; font: 500 14px/20px var(--font-display); font-variant-numeric: tabular-nums; white-space: nowrap; cursor: pointer;
}
.dock button:hover { background: #a93025; }
.dock button:disabled { cursor: progress; opacity: .85; }
.toast { left: 0; right: 0; margin-inline: auto; width: fit-content; bottom: 32px; }
/* A card in the page's own colors, like the Copy button, instead of Calendar's dark snackbar. */
.ttc[data-theme] .toast.toast {
  display: flex; gap: 12px; min-width: 0; padding: 8px 8px 8px 14px; border-radius: 14px;
  background: var(--menu); color: var(--text); --inverse-primary: var(--primary);
  box-shadow: 0 0 0 1px var(--divider), 0 6px 24px rgba(0, 0, 0, .18);
}
.toast-icon {
  display: grid; place-items: center; flex: none; width: 28px; height: 28px; margin: 6px 0; border-radius: 50%;
  background: var(--accent-soft); color: var(--accent-strong);
}
.toast.success .toast-icon { background: color-mix(in srgb, var(--today) 16%, transparent); color: var(--today); }
.toast.success .toast-icon svg { width: 16px; height: 16px; }
.toast-message { font-weight: 500; }
.toast-actions { margin-left: 12px; }
.toast-actions:empty { display: none; }
.ttc .toast .btn.primary { border-color: transparent; background: #c43a2e; color: #fff; }
.ttc .toast .btn.primary:hover { background: #a93025; }
@media (max-width: 440px) {
  .ttc[data-theme] .toast.toast { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; max-width: calc(100vw - 16px); }
  .toast-actions { margin-left: 0; justify-self: stretch; }
  .toast-actions .btn { flex: 1; }
}
/* Half-width windows: next to the toolbar, where it covers no task. The toolbar already says how many are selected. */
.dock.beside {
  left: var(--dock-left); bottom: var(--dock-bottom); translate: none; padding: 0; border-radius: 22px;
  min-width: ${BESIDE_WIDTH}px; max-width: calc(100vw - var(--dock-left) - 8px);
}
.dock.beside button { flex: 1; justify-content: center; min-width: 0; padding: 0 16px 0 14px; }
.dock.beside button > span { overflow: hidden; text-overflow: ellipsis; }
.dock.beside .count { display: none; }
/* No room beside it either: a smaller button above. */
.dock.small { padding: 3px; }
.dock.small button { height: 36px; padding: 0 14px 0 12px; }
@media (pointer: coarse) { .dock.small button { height: 44px; } }
`;

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

export class Dock {
  readonly el: HTMLElement;
  private readonly label = h("span", {});
  private readonly button: HTMLButtonElement;
  private count = 0;

  constructor(onCopy: () => void) {
    this.button = h(
      "button",
      { type: "button", title: `Copy as a numbered list (${isMac ? "⌘⇧C" : "Ctrl+Shift+C"})`, "aria-keyshortcuts": isMac ? "Meta+Shift+C" : "Control+Shift+C" },
      icon("copy"),
      this.label,
    );
    this.el = h("div", { class: "dock", role: "group", "aria-label": "Selected tasks", hidden: true }, this.button);
    // Keep the focus where it is in Todoist.
    this.el.addEventListener("mousedown", (event) => event.preventDefault());
    this.button.addEventListener("click", onCopy);
  }

  /** Centered above Todoist's toolbar, or beside the compact one when the page has room for both. */
  show(count: number): void {
    const toolbar = document.querySelector(TODOIST.selectionToolbar);
    const bar = toolbar?.getBoundingClientRect();
    if (bar?.width && bar.top > window.innerHeight / 2) {
      const page = toolbar!.parentElement!.getBoundingClientRect();
      const both = bar.width + GAP + BESIDE_WIDTH;
      const compact = bar.width < COMPACT_TOOLBAR;
      const beside = compact && page.width >= both + 2 * GAP;
      this.el.classList.toggle("beside", beside);
      this.el.classList.toggle("small", compact && !beside);
      document.documentElement.toggleAttribute(BESIDE_ATTRIBUTE, beside);
      // Measured from the page, not the toolbar, which may not have moved over yet.
      const left = beside
        ? page.left + (page.width + both) / 2 - BESIDE_WIDTH
        : Math.min(Math.max(bar.left + bar.width / 2, 160), window.innerWidth - 160);
      const bottom = beside ? window.innerHeight - bar.bottom + (bar.height - 44) / 2 : window.innerHeight - bar.top + (compact ? 6 : 10);
      this.el.style.setProperty("--dock-bottom", `${Math.round(bottom)}px`);
      this.el.style.setProperty("--dock-left", `${Math.round(left)}px`);
    }
    this.count = count;
    if (!this.button.disabled) this.relabel();
    this.el.hidden = false;
  }

  hide(): void {
    document.documentElement.removeAttribute(BESIDE_ATTRIBUTE);
    this.el.hidden = true;
  }

  /** What is happening, or null when it is over. */
  setBusy(text: string | null): void {
    this.button.disabled = text !== null;
    if (text === null) this.relabel();
    else {
      this.label.textContent = text;
      this.button.setAttribute("aria-label", text);
    }
  }

  private relabel(): void {
    const count = ` ${this.count} task${this.count === 1 ? "" : "s"}`;
    this.label.replaceChildren("Copy", h("span", { class: "count" }, count));
    this.button.setAttribute("aria-label", `Copy${count}`);
  }
}
