// Result toasts with actions (Undo, Open event). Success toasts auto-dismiss;
// anything that needs attention stays until dismissed.
import { EASE_OUT, reducedMotion } from "./dialog";
import { h, icon } from "./dom";

const MOD_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";

export interface ToastAction {
  label: string;
  primary?: boolean;
  /** Also runs on Ctrl/⌘+Z from our own UI: the toast sits far from the panel in the tab order. */
  undo?: boolean;
  run: () => void | Promise<void>;
}

export interface ToastOptions {
  message: string;
  tone: "success" | "info" | "error";
  details?: string[];
  actions?: ToastAction[];
  link?: { label: string; href: string };
  /** Asked for from the keyboard: put the focus on Dismiss (the choice that changes nothing), and back when it closes. */
  focus?: boolean;
  /** Auto-dismiss after this many ms; null keeps it until dismissed. */
  timeoutMs: number | null;
}

export class Toasts {
  readonly el: HTMLElement;
  private current: { node: HTMLElement; timer: number | undefined; undo: HTMLButtonElement | null; returnFocus: HTMLElement | null } | null = null;

  /** `icons`: lead each message with a mark for its tone. */
  constructor(private readonly icons = false) {
    this.el = h("div", { class: "toast-layer" });
  }

  show(options: ToastOptions): void {
    this.dismiss();
    const close = h("button", { class: "icon-btn", type: "button", "aria-label": "Dismiss" }, icon("close"));
    const actions = h("div", { class: "toast-actions" });
    const node = h(
      "div",
      { class: `toast ${options.tone}`, role: options.tone === "error" ? "alert" : "status", "aria-live": options.tone === "error" ? "assertive" : "polite" },
      this.icons && h("span", { class: "toast-icon" }, icon(options.tone === "success" ? "check" : "warning")),
      h(
        "div",
        { class: "toast-body" },
        h("div", { class: "toast-message" }, options.message),
        options.details?.length ? h("ul", { class: "toast-details" }, ...options.details.map((d) => h("li", {}, d))) : null,
      ),
      actions,
      close,
    );
    let undo: HTMLButtonElement | null = null;
    for (const action of options.actions ?? []) {
      const button = h("button", { class: `btn ${action.primary ? "primary" : "text"}`, type: "button" }, action.label);
      if (action.undo && !undo) {
        undo = button;
        button.title = `${action.label} (${MOD_KEY}Z)`;
        button.setAttribute("aria-keyshortcuts", "Control+Z Meta+Z");
      }
      button.addEventListener("click", async () => {
        for (const b of actions.querySelectorAll("button")) b.disabled = true;
        button.textContent = "Working…";
        this.pause();
        await action.run();
      });
      actions.append(button);
    }
    if (options.link) {
      const a = h("a", { class: "btn text", href: options.link.href, target: "_blank", rel: "noopener noreferrer" }, options.link.label);
      actions.append(a);
    }
    close.addEventListener("click", () => this.dismiss());

    const returnFocus = options.focus ? (document.activeElement as HTMLElement | null) : null;
    const entry = { node, timer: undefined as number | undefined, undo, returnFocus };
    this.current = entry;
    const arm = () => {
      clearTimeout(entry.timer);
      if (options.timeoutMs !== null) entry.timer = window.setTimeout(() => this.current === entry && this.dismiss(), options.timeoutMs);
    };
    // Don't vanish while the user is reading or about to click.
    node.addEventListener("pointerenter", () => this.pause());
    node.addEventListener("focusin", () => this.pause());
    node.addEventListener("pointerleave", () => {
      if (this.current === entry && !this.hasFocus()) arm();
    });
    this.el.append(node);
    // Snackbar enters from below (ease-out), exits faster.
    node.animate(
      reducedMotion() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateY(12px)" }, { opacity: 1, transform: "none" }],
      { duration: 200, easing: EASE_OUT },
    );
    arm();
    if (options.focus) close.focus({ preventScroll: true }); // also holds the timer (focusin)
  }

  dismiss(): void {
    if (!this.current) return;
    clearTimeout(this.current.timer);
    const { node, returnFocus } = this.current;
    if (returnFocus?.isConnected && this.hasFocus()) returnFocus.focus({ preventScroll: true });
    this.current = null;
    node.style.pointerEvents = "none";
    const exit = node.animate(
      reducedMotion() ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(8px)" }],
      { duration: 150, easing: EASE_OUT, fill: "forwards" },
    );
    exit.finished.then(() => node.remove(), () => node.remove());
  }

  private hasFocus(): boolean {
    const node = this.current?.node;
    return Boolean(node?.contains((node.getRootNode() as ShadowRoot).activeElement));
  }

  /**
   * Esc closes the toast while the focus is on it. Ctrl/⌘+Z runs its undo action. Only for keys from our own UI
   * (Calendar has its own undo) and never from a text field, where it undoes typing.
   */
  handleKey(event: KeyboardEvent, fromUi: boolean): boolean {
    if (event.key === "Escape" && this.hasFocus()) {
      this.dismiss();
      return true;
    }
    const undo = this.current?.undo;
    if (!undo || undo.disabled || !fromUi) return false;
    if (event.key.toLowerCase() !== "z" || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return false;
    const target = event.composedPath()[0];
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return false;
    undo.click();
    return true;
  }

  private pause(): void {
    if (this.current) clearTimeout(this.current.timer);
  }
}
