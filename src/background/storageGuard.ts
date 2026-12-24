// Who may read what the worker keeps in chrome.storage, and what must not outlive a token.
import { TOKEN_KEY } from "../shared/settings";

export const PROJECTS_CACHE_KEY = "projectsCache";

/**
 * chrome.storage.local holds the Todoist token and is, by default, readable from
 * content scripts. Nothing in ours reads it (they ask the worker), so close it to
 * them: a page that got hold of a content script's world must not reach the token.
 * The options page and this worker are extension contexts and keep their access.
 * setAccessLevel comes with the "storage" permission (Chrome 102+); the guard and
 * the catch keep an older or odd browser working as before.
 */
export function keepLocalStorageFromContentScripts(): void {
  try {
    void chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" })?.catch(() => {});
  } catch {
    /* unsupported: storage stays at the browser's default */
  }
}

/** Cached projects belong to the account behind the token: drop them when it changes. */
export function forgetProjectsWhenTokenChanges(): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && TOKEN_KEY in changes) void chrome.storage.session.remove(PROJECTS_CACHE_KEY).catch(() => {});
  });
}
