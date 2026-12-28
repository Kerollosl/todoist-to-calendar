// User preferences (chrome.storage.sync). The Todoist token is NOT here: it lives
// in chrome.storage.local under TOKEN_KEY and is only read by the service worker.
import type { DefaultView, FilterPreset } from "../core/filters";
import { normalizeLinkText, normalizeLinkUrl } from "../core/topLink";

export interface Settings {
  defaultFilter: DefaultView;
  customQuery: string;
  defaultDuration: number; // minutes, used when no selected task has a duration
  includeLinks: boolean; // append each task's Todoist URL to its description line
  defaultTitle: string;
  topLinkUrl: string; // "" = no link in the top bar
  topLinkText: string; // "" = show the URL's host
  todoistBar: boolean; // Schedule and Copy above Todoist's selection toolbar
  sortWithClaude: boolean; // the "Sort with Claude" button in Todoist's sidebar
}

export const TOKEN_KEY = "todoistToken";
export const GOOGLE_DISABLED_KEY = "googleDisabled";

export const DEFAULT_SETTINGS: Settings = {
  defaultFilter: "inbox",
  customQuery: "",
  defaultDuration: 30,
  includeLinks: false,
  defaultTitle: "Todoist",
  topLinkUrl: "",
  topLinkText: "",
  todoistBar: true,
  sortWithClaude: true,
};

const PRESETS: readonly FilterPreset[] = ["default", "today", "overdue", "upcoming", "inbox", "all", "custom"];
const DEFAULT_VIEWS: readonly DefaultView[] = [...PRESETS, "last"];

export function sanitizeSettings(raw: Partial<Record<keyof Settings, unknown>>): Settings {
  const duration = Number(raw.defaultDuration);
  return {
    defaultFilter: DEFAULT_VIEWS.includes(raw.defaultFilter as DefaultView)
      ? (raw.defaultFilter as DefaultView)
      : DEFAULT_SETTINGS.defaultFilter,
    customQuery: typeof raw.customQuery === "string" ? raw.customQuery.trim() : "",
    defaultDuration:
      Number.isFinite(duration) && duration >= 5 && duration <= 24 * 60
        ? Math.round(duration / 5) * 5
        : DEFAULT_SETTINGS.defaultDuration,
    includeLinks: raw.includeLinks === true,
    defaultTitle:
      typeof raw.defaultTitle === "string" && raw.defaultTitle.trim()
        ? raw.defaultTitle.trim().slice(0, 200)
        : DEFAULT_SETTINGS.defaultTitle,
    topLinkUrl: normalizeLinkUrl(raw.topLinkUrl),
    topLinkText: normalizeLinkText(raw.topLinkText),
    todoistBar: raw.todoistBar !== false,
    sortWithClaude: raw.sortWithClaude !== false,
  };
}

export async function getSettings(): Promise<Settings> {
  const raw = await chrome.storage.sync.get(DEFAULT_SETTINGS as unknown as Record<string, unknown>);
  return sanitizeSettings(raw);
}

/**
 * The view the panel was last left on (a choiceToValue() string), kept beside the
 * settings for the "Last used" default view. It is state, not a preference, so it
 * is not part of Settings.
 */
export const LAST_VIEW_KEY = "lastView";

export async function getLastView(): Promise<string> {
  const stored = (await chrome.storage.sync.get(LAST_VIEW_KEY))[LAST_VIEW_KEY];
  return typeof stored === "string" ? stored : "";
}

/** Best effort: a view that could not be remembered is not worth an error. */
export function saveLastView(value: string): void {
  try {
    void chrome.storage.sync.set({ [LAST_VIEW_KEY]: value }).catch(() => {});
  } catch {
    /* the extension was reloaded under this page */
  }
}
