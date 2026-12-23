// What the panel body shows for a given load state. Pure.
import type { ErrorInfo, ErrorKind } from "../shared/types";

export type PanelBody =
  /** Nothing has loaded for this view yet: placeholder rows, and no "All clear" (we don't know that yet). */
  | { kind: "skeleton" }
  /** The message and its fix-it button, in place of the list. */
  | { kind: "error"; error: ErrorInfo }
  /**
   * The loaded tasks, or the empty-state message when there are none. `notice`
   * is set when the last refresh failed and the tasks shown are the older ones.
   */
  | { kind: "list"; notice: ErrorInfo | null };

/**
 * Errors the user has to act on before anything works again (reload the tab,
 * add or fix the token). They replace the list; every other failure is
 * passing (offline, a network blip, a rate limit) and keeps it on screen.
 */
const NEEDS_FIXING: ReadonlySet<ErrorKind> = new Set<ErrorKind>(["stale", "no-token", "auth"]);

export function panelBody(state: { hasLoaded: boolean; error: ErrorInfo | null }): PanelBody {
  const { hasLoaded, error } = state;
  if (error && (!hasLoaded || NEEDS_FIXING.has(error.kind))) return { kind: "error", error };
  return hasLoaded ? { kind: "list", notice: error } : { kind: "skeleton" };
}

/** One short line for the notice above a list that could not be refreshed. */
export function noticeText(error: ErrorInfo): string {
  const what =
    error.kind === "offline" ? "You're offline."
    : error.kind === "network" ? "Couldn't reach Todoist."
    : error.kind === "rate-limit" ? "Todoist rate limit reached."
    : error.kind === "no-reply" ? "The extension didn't respond."
    : /[.!?]$/.test(error.message.trim()) ? error.message.trim()
    : `${error.message.trim()}.`;
  return `${what} Showing the last loaded tasks.`;
}
