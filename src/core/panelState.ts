// What the panel body shows for a given load state. Pure.
import type { ErrorInfo } from "../shared/types";

export type PanelBody =
  /** Nothing has loaded for this view yet: placeholder rows, and no "All clear" (we don't know that yet). */
  | { kind: "skeleton" }
  /** The message and its fix-it button, in place of the list. */
  | { kind: "error"; error: ErrorInfo }
  /** The loaded tasks, or the empty-state message when there are none. */
  | { kind: "list" };

export function panelBody(state: { hasLoaded: boolean; error: ErrorInfo | null }): PanelBody {
  if (state.error) return { kind: "error", error: state.error };
  return state.hasLoaded ? { kind: "list" } : { kind: "skeleton" };
}
