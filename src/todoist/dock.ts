// The two buttons above Todoist's selection toolbar: Schedule and Copy.
import { h, icon } from "../content/dom";
import { TODOIST } from "./selectors";

export const DOCK_CSS = `
.dock {
  position: fixed; left: var(--dock-left, 50%); bottom: max(84px, var(--dock-bottom, 84px)); z-index: 1; translate: -50% 0;
  display: flex; gap: 4px; padding: 4px; border-radius: 26px; background: var(--menu); box-shadow: var(--shadow); pointer-events: auto;
  animation: ttc-dock-in .16s var(--ease-out);
}
@keyframes ttc-dock-in { from { opacity: 0; transform: translateY(8px); } }
.dock button {
  display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 18px 0 14px; border: 0; border-radius: 22px; background: transparent;
  color: var(--text); font: 500 14px/20px var(--font-display); font-variant-numeric: tabular-nums; white-space: nowrap; cursor: pointer;
}
.dock button:hover { background: var(--hover); }
.dock .dock-main { background: #c43a2e; color: #fff; }
.dock .dock-main:hover { background: #a93025; }
.dock button:disabled { cursor: progress; }
.dock .dock-main:disabled { opacity: .85; }
.dock button:not(.dock-main):disabled { opacity: .5; }
.toast { left: 0; right: 0; margin-inline: auto; width: fit-content; bottom: 32px; }
@media (max-width: 760px) { .dock { left: 50%; } }
`;

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

export class Dock {
  readonly el: HTMLElement;
  private readonly main = h("span", {});
  private readonly buttons: HTMLButtonElement[];
  private count = 0;

  constructor(actions: { onSchedule: () => void; onCopy: () => void }) {
    const schedule = h("button", { class: "dock-main", type: "button", title: "Turn the selected tasks into one calendar event" }, icon("schedule"), this.main);
    const copy = h(
      "button",
      { type: "button", title: `Copy as a numbered list (${isMac ? "⌘⇧C" : "Ctrl+Shift+C"})`, "aria-keyshortcuts": isMac ? "Meta+Shift+C" : "Control+Shift+C" },
      icon("copy"),
      "Copy",
    );
    this.buttons = [schedule, copy];
    this.el = h("div", { class: "dock", role: "group", "aria-label": "Selected tasks", hidden: true }, schedule, copy);
    // Keep the focus where it is in Todoist.
    this.el.addEventListener("mousedown", (event) => event.preventDefault());
    schedule.addEventListener("click", actions.onSchedule);
    copy.addEventListener("click", actions.onCopy);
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
    if (!this.buttons[0]!.disabled) this.relabel();
    this.el.hidden = false;
  }

  hide(): void {
    this.el.hidden = true;
  }

  /** What is happening, or null when it is over. */
  setBusy(text: string | null): void {
    for (const button of this.buttons) button.disabled = text !== null;
    if (text === null) this.relabel();
    else this.main.textContent = text;
  }

  private relabel(): void {
    this.main.textContent = `Schedule ${this.count} task${this.count === 1 ? "" : "s"}`;
  }
}
