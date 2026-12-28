// Options page: Todoist token, panel defaults, Google Calendar connection.
import { send } from "../shared/messages";
import { DEFAULT_SETTINGS, TOKEN_KEY, getSettings, sanitizeSettings, type Settings } from "../shared/settings";
import type { CalendarContext } from "../shared/types";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function setStatus(el: HTMLElement, text: string, tone: "ok" | "bad" | "" = ""): void {
  el.textContent = text;
  el.className = `status${tone ? ` ${tone}` : ""}`;
}

/** The state at a glance, in a section's title row. */
function setPill(el: HTMLElement, text: string, tone: "ok" | "bad" | ""): void {
  el.textContent = text;
  el.className = `pill${tone ? ` ${tone}` : ""}`;
}

// ------------------------------------------------------------------ Todoist

const tokenInput = $<HTMLInputElement>("token");
const tokenStatus = $("token-status");

async function showTokenState(): Promise<void> {
  const stored = (await chrome.storage.local.get(TOKEN_KEY))[TOKEN_KEY];
  const has = typeof stored === "string" && stored.length > 0;
  tokenInput.value = "";
  tokenInput.placeholder = has ? `Saved token ending in …${(stored as string).slice(-4)}` : "Paste your token";
  $("remove-token").hidden = $("test-token").hidden = !has;
  setPill($("token-state"), has ? "Token saved" : "Not connected", has ? "ok" : "bad");
}

async function testToken(): Promise<void> {
  setStatus(tokenStatus, "Testing…");
  const result = await send("todoist/test", {});
  if (result.ok) setStatus(tokenStatus, `Connected to Todoist · ${result.data.projectCount} projects.`, "ok");
  else setStatus(tokenStatus, result.error.kind === "no-token" ? "No token saved yet." : result.error.message, "bad");
}

$("save-token").addEventListener("click", async () => {
  const token = tokenInput.value.trim();
  if (!token) {
    setStatus(tokenStatus, "Paste a token first.", "bad");
    tokenInput.focus();
    return;
  }
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) {
    setStatus(tokenStatus, "That doesn't look like a Todoist API token.", "bad");
    return;
  }
  await chrome.storage.local.set({ [TOKEN_KEY]: token });
  await showTokenState();
  await testToken();
});
tokenInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") $("save-token").click();
});
$("test-token").addEventListener("click", () => void testToken());
$("remove-token").addEventListener("click", async () => {
  await chrome.storage.local.remove(TOKEN_KEY);
  await showTokenState();
  setStatus(tokenStatus, "Token removed.");
});

// ------------------------------------------------------------- preferences

const prefsStatus = $("prefs-status");
const fields = {
  defaultFilter: $<HTMLSelectElement>("defaultFilter"),
  customQuery: $<HTMLInputElement>("customQuery"),
  defaultTitle: $<HTMLInputElement>("defaultTitle"),
  defaultDuration: $<HTMLInputElement>("defaultDuration"),
  includeLinks: $<HTMLInputElement>("includeLinks"),
  topLinkText: $<HTMLInputElement>("topLinkText"),
  topLinkUrl: $<HTMLInputElement>("topLinkUrl"),
  todoistBar: $<HTMLInputElement>("todoistBar"),
  sortWithClaude: $<HTMLInputElement>("sortWithClaude"),
};
if (/Mac/.test(navigator.platform)) $("copy-keys").textContent = "⌘⇧C";
const topLinkStatus = $("toplink-status");

function fillPrefs(settings: Settings): void {
  fields.defaultFilter.value = settings.defaultFilter;
  fields.customQuery.value = settings.customQuery;
  fields.defaultTitle.value = settings.defaultTitle;
  fields.defaultDuration.value = String(settings.defaultDuration);
  fields.includeLinks.checked = settings.includeLinks;
  fields.topLinkText.value = settings.topLinkText;
  fields.topLinkUrl.value = settings.topLinkUrl;
  fields.todoistBar.checked = settings.todoistBar;
  fields.sortWithClaude.checked = settings.sortWithClaude;
}

/** The form as it stands, sanitized the same way it is stored. */
function readPrefs(): Settings {
  return sanitizeSettings({
    defaultFilter: fields.defaultFilter.value,
    customQuery: fields.customQuery.value,
    defaultTitle: fields.defaultTitle.value,
    defaultDuration: fields.defaultDuration.value,
    includeLinks: fields.includeLinks.checked,
    topLinkText: fields.topLinkText.value,
    topLinkUrl: fields.topLinkUrl.value,
    todoistBar: fields.todoistBar.checked,
    sortWithClaude: fields.sortWithClaude.checked,
  });
}

let saveTimer: number | undefined;
let pageTouched = false; // "Saved." belongs in the section that was changed
for (const key of ["todoistBar", "sortWithClaude"] as const) fields[key].addEventListener("change", () => (pageTouched = true));
function savePrefs(): void {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(async () => {
    const settings = readPrefs();
    await chrome.storage.sync.set(settings);
    if (pageTouched) setStatus($("page-status"), "Saved.", "ok");
    pageTouched = false;
    if (fields.topLinkUrl.value.trim() && !settings.topLinkUrl) {
      setStatus(topLinkStatus, "That URL isn't valid (http or https only), so the link is hidden.", "bad");
    } else {
      setStatus(topLinkStatus, settings.topLinkUrl ? "Saved." : fields.topLinkText.value.trim() ? "Saved. Add a URL to show the link." : "", settings.topLinkUrl ? "ok" : "");
    }
    if (settings.defaultFilter === "custom" && !settings.customQuery) {
      setStatus(prefsStatus, "Saved. Add a custom filter, or the panel uses Today & overdue.", "bad");
    } else {
      setStatus(prefsStatus, "Saved.", "ok");
    }
  }, 300);
}
for (const el of Object.values(fields)) {
  el.addEventListener("input", savePrefs);
  el.addEventListener("change", savePrefs);
}
// Re-show the sanitized value (e.g. duration rounded to 5) when leaving a field.
// Only that field, and from the form rather than from storage: the user is
// usually already typing in the next one, and what they type there is not saved yet.
for (const key of ["defaultDuration", "defaultTitle", "topLinkText"] as const) {
  fields[key].addEventListener("blur", () => {
    fields[key].value = String(readPrefs()[key]);
  });
}

// ----------------------------------------------------------------- Google

const gStatus = $("g-status");
const clientId = chrome.runtime.getManifest().oauth2?.client_id ?? "";

/** `ctx` is null while the answer is awaited, or when there was none: nothing is claimed then. */
function renderGoogle(ctx: CalendarContext | null): void {
  const connected = Boolean(ctx?.googleConnected && !ctx.googleDisabled);
  $("g-client").textContent = clientId ? "Included in this build" : "Not set. Follow the steps below.";
  if (!clientId) setPill($("g-conn"), "Needs setup", "bad");
  else if (!ctx) setPill($("g-conn"), "", "");
  else setPill($("g-conn"), connected ? "Connected" : ctx.googleDisabled ? "Disconnected" : "Not connected", connected ? "ok" : "bad");
  $("g-zone").textContent = ctx?.timeZone ?? "–";
  $<HTMLButtonElement>("g-connect").disabled = !clientId;
  $("g-connect").hidden = connected;
  $("g-disconnect").hidden = !clientId || !connected;
  $("g-calendars").hidden = $("g-calendars-note").hidden = !connected || ctx!.allCalendars;
}

async function refreshGoogle(): Promise<void> {
  const result = await send("calendar/context", {});
  renderGoogle(result.ok ? result.data : null);
  if (!result.ok) setStatus(gStatus, result.error.message, "bad");
}

async function connect(): Promise<void> {
  setStatus(gStatus, "Waiting for Google…");
  const result = await send("google/connect", {});
  if (result.ok) {
    renderGoogle(result.data);
    setStatus(gStatus, result.data.googleConnected ? "Connected to Google Calendar." : "Couldn't finish connecting.", result.data.googleConnected ? "ok" : "bad");
  } else {
    setStatus(gStatus, result.error.message, "bad");
  }
}
$("g-connect").addEventListener("click", () => void connect());
$("g-calendars").addEventListener("click", () => void connect()); // asks for what is still missing
$("g-disconnect").addEventListener("click", async () => {
  const result = await send("google/disconnect", {});
  if (result.ok) {
    renderGoogle(result.data);
    setStatus(gStatus, "Disconnected. Drops now open a prefilled Calendar page instead.");
  } else {
    setStatus(gStatus, result.error.message, "bad");
  }
});

for (const id of ["ext-id", "ext-id-2"]) $(id).textContent = chrome.runtime.id;
$("copy-id").addEventListener("click", async () => {
  await navigator.clipboard.writeText(chrome.runtime.id);
  setStatus(gStatus, "Extension ID copied.", "ok");
});
// chrome:// links can't be followed from a page; open it as a tab instead.
$("ext-link").addEventListener("click", (event) => {
  event.preventDefault();
  void chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
});

// ------------------------------------------------------------------- boot

fillPrefs(DEFAULT_SETTINGS);
void (async () => {
  fillPrefs(await getSettings());
  await showTokenState();
  ($("setup") as HTMLDetailsElement).open = !clientId;
  renderGoogle(null);
  await refreshGoogle();
})();
