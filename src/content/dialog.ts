// What our dialogs have in common: where they grow from and which keys they own.
export const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Esc cancels; Tab stays inside the dialog; a held-down Enter does nothing. Returns true when handled. */
export function handleDialogKey(event: KeyboardEvent, card: HTMLElement, cancel: () => void): boolean {
  // A key held down keeps repeating. The Enter that opened this dialog (on
  // "Schedule…", or ⌘/Ctrl+Enter in the list) would otherwise arrive here again
  // and create the event before anyone has seen it. Only a fresh press may
  // submit: swallowing the repeat also stops the field's or button's own
  // submission, with or without a modifier.
  if (event.key === "Enter" && event.repeat) return true;
  if (event.key === "Escape") {
    cancel();
    return true;
  }
  if (event.key === "Tab") {
    const focusables = [...card.querySelectorAll<HTMLElement>("input, select, button, a[href]")].filter((el) => !el.closest("[hidden]") && !(el as HTMLButtonElement).disabled);
    if (focusables.length === 0) return true;
    const root = card.getRootNode() as ShadowRoot;
    const index = focusables.indexOf(root.activeElement as HTMLElement);
    const next = event.shiftKey ? (index <= 0 ? focusables.length - 1 : index - 1) : index === focusables.length - 1 ? 0 : index + 1;
    focusables[next]?.focus();
    return true;
  }
  return false;
}

/** Fade a closed dialog out, then remove it. */
export function fadeOut(card: HTMLElement): void {
  const exit = card.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reducedMotion() ? 0 : 120, easing: EASE_OUT, fill: "forwards" });
  card.style.pointerEvents = "none";
  exit.finished.then(() => card.remove(), () => card.remove());
}

export function fadeIn(card: HTMLElement): void {
  card.animate(reducedMotion() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "scale(.96)" }, { opacity: 1, transform: "none" }], {
    duration: 180,
    easing: EASE_OUT,
  });
}
