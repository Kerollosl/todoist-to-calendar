// The Copy button above Todoist's selection toolbar.
import { h, icon } from "../content/dom";
import { TODOIST } from "./selectors";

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
@media (max-width: 760px) { .dock { left: 50%; } }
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

  /** Centered above Todoist's toolbar. */
  show(count: number): void {
    const bar = document.querySelector(TODOIST.selectionToolbar)?.getBoundingClientRect();
    if (bar?.width && bar.top > window.innerHeight / 2) {
      const center = Math.min(Math.max(bar.left + bar.width / 2, 160), window.innerWidth - 160);
      this.el.style.setProperty("--dock-bottom", `${Math.round(window.innerHeight - bar.top + 10)}px`);
      this.el.style.setProperty("--dock-left", `${Math.round(center)}px`);
    }
    this.count = count;
    if (!this.button.disabled) this.relabel();
    this.el.hidden = false;
  }

  hide(): void {
    this.el.hidden = true;
  }

  /** What is happening, or null when it is over. */
  setBusy(text: string | null): void {
    this.button.disabled = text !== null;
    if (text === null) this.relabel();
    else this.label.textContent = text;
  }

  private relabel(): void {
    this.label.textContent = `Copy ${this.count} task${this.count === 1 ? "" : "s"}`;
  }
}
