# Todoist → Calendar

A Chrome extension (Manifest V3) that turns Todoist tasks into **one** Google Calendar event, then checks them off in Todoist, with Undo. It also adds events from calendar files.

| Where | What you can do |
| --- | --- |
| **Google Calendar** | Drag tasks from a side panel onto the calendar, or press **Schedule…** |
| **Google Calendar** | Drop `.ics` files on the page, then press **Add all** |
| **Todoist** | Select tasks, then press **Schedule** or **Copy** |

It replaces two older extensions, [todoist-multi-select](https://github.com/Kerollosl/todoist-multi-select) and [ics-and-flights-to-gcal](https://github.com/Kerollosl/ics-and-flights-to-gcal). Remove them in `chrome://extensions`, or both sets of buttons show up.

## On Google Calendar

- A Todoist button in Calendar's right-hand rail (next to Keep, Tasks and Contacts) opens a 320px side panel. The panel docks beside the rail like Calendar's own Tasks panel, and the grid narrows rather than being covered. If the rail is hidden, a floating tab on the right edge opens a floating panel instead. In a narrow window (under 720px) the panel and the event dialog are sheets along the bottom edge: tap to select, swipe to change section, and use **Schedule…** instead of dragging.
- The panel opens on your **Inbox**, with one page per Todoist section, like board columns:
  - Swipe left and right, click a section tab, or press ← →.
  - The "Inbox ▾" switcher picks any project (also paged by section) or Today & overdue, Today, Overdue, Upcoming, All tasks, or your own Todoist filter.
  - Search across every section: titles, descriptions, project names and labels (`@errand`).
  - Each row has an **Open in Todoist** link (shown on hover, or press O for the task under the keyboard cursor).
  - Set **Open the panel on** to *Last used* in the options to reopen the panel where you left it.
  - Each row has a selection box in the task's priority color, a description preview, a colored due date, the duration, a recurring icon, and nested subtasks.
- Multi-select, across sections:
  - Click toggles a task, shift-click selects a range, and cmd/ctrl-click adds one.
  - Keyboard: ↑/↓ moves, ←/→ changes section, Space toggles, shift+↑/↓ extends the range, ⌘/Ctrl+A selects all on the page, Esc clears.
  - The footer shows how many tasks are selected and their total time.
- Dragging any selected task drags the whole selection. A ghost event shows where the event will land:
  - Day and week views snap to 15 minutes.
  - The header band above the grid creates an all-day event.
  - Month view creates all-day events.
- No drag needed: **Schedule…** (or ⌘/Ctrl+Enter in the list) opens the same popover for the selection, or for the task under the keyboard cursor, starting at the next time that is long enough and free:
  - It checks the calendars that are ticked in Google Calendar and that you can edit. All-day events, events marked Free and invitations you declined don't count as busy.
  - It looks 7 days ahead, between 6 AM and 11 PM.
  - The popover says when it could not check every calendar.
- A confirmation popover lets you edit the title (default "Todoist"), the date and the times, and shows the numbered task list. The event is as long as the tasks' Todoist durations added up, or the default length if none has one. The end date shows only for all-day events and events that run past midnight. The popover warns about recurring tasks. Then choose **Create & check off tasks** or **Create event only**.
- The event description is plain text, one numbered task per line, with optional Todoist links. Each line of a task's own Todoist description follows as an indented bullet:
  ```
  1. Task title
     • First line of its description
     • Second line
  2. Task title
  ```
- Optional **top bar link**: give it a URL (and a label, if you like) in the options, and it appears in the middle of the top bar on both Google Calendar and Todoist, for example to jump from one to the other. It opens in a new tab and gives way to the page's own header controls when they need the room.

### Calendar files

Drop one or more `.ics` files anywhere on Google Calendar, or use the calendar button at the top of the panel. A list shows what is in them. Untick what you don't want, pick a calendar, and press **Add all**. Undo removes what was just added.

- Adding the same file twice doesn't make copies.
- Repeating events stay repeating. Single dates that were changed in a series, cancelled events and events with an unknown time zone are left out, and the list says so. It links to Google Calendar's own import for those.
- Guests are not invited.

## On Todoist

Select tasks as you normally do in Todoist. Two buttons appear above its toolbar:

- **Schedule** opens the same popover as on Google Calendar, at the next free time.
- **Copy** (or ⌘/Ctrl+Shift+C) copies the task names as a list. The message that follows has **Mark complete**, with Undo.

Todoist's toolbar also gets a **Priority** button. **Sort with Claude**, in the sidebar, adds the sections Group 1, 2 and 3 to a board and opens a sorting prompt in Claude. Nothing is sent until you press Send there.

Unofficial. Not affiliated with Todoist (Doist) or Google.

## How it behaves when things go wrong

- **Tasks are completed only after Google confirms the event exists.** If event creation fails, nothing in Todoist changes.
- **Uncertain outcomes are checked, not retried.** Each event gets a client-chosen ID. If the insert's response is lost or unreadable (network error, 5xx, a cut-off reply), the extension looks the event up by that ID. If it still can't tell, it completes nothing and tells you to check your calendar. The same goes when the extension's own background worker stops answering mid-request: the popover says the event may or may not exist and does not offer a blind retry.
- **Tasks are closed one at a time and never retried silently.** A rate limit, auth error or lost connection stops the run. The toast names every task that failed or wasn't attempted.
- **Undo** (also ⌘/Ctrl+Z while the panel has the focus) reopens the completed tasks and deletes the event. **Reopen tasks only** keeps the event. Recurring tasks can't be un-advanced: completing one moves it to its next date, and the toast says so.
- **Without Google access**, a drop opens a prefilled `calendar.google.com/calendar/render?action=TEMPLATE` page instead, and tasks are never checked off, because the event isn't real until you save it. The whole description travels in that link, so a very long task list is cut to fit: whole lines are kept from the top, and the last line says how many were left out.
- **Time zones:** times are sent as RFC 3339 with an explicit offset plus a `timeZone` field. The zone is your primary calendar's own zone, read from the Calendar API, not hardcoded. If the grid's GMT label disagrees with that zone, the popover says so.

## Options

Click the extension's toolbar icon to open them.

| Section | What you can set |
| --- | --- |
| **Todoist** | Save, test or remove your API token |
| **Google Calendar** | Connect or disconnect. **Setup and details** holds the OAuth steps, the calendar's time zone and the extension ID |
| **On Todoist** | Turn **Schedule and Copy** or **Sort with Claude** off |
| **Panel and events** | The view the panel opens on, your own Todoist filter, the default event title and length (30 minutes), and Todoist links in the event |
| **Top bar link** | The URL and text of the optional link |

Panel, event and link settings save as you type.

## Update everything

```bash
npm run update
```

This updates this extension, [youtube-playlist-manager](https://github.com/Kerollosl/youtube-playlist-manager) and gcal-plus: it pulls `main`, builds this extension, and puts gcal-plus live. It ends with the extensions to reload in `chrome://extensions`, which only you can do.

- The other folders must be next to this one, or one folder over, such as `extensions/…` and `projects/…`.
- A folder with uncommitted edits, or on another branch, is skipped and named.
- gcal-plus needs a one-time setup. Turn on the [Apps Script API](https://script.google.com/home/usersettings), run `npx @google/clasp login`, and put its script ID in `.clasp.json`. The script asks before it replaces the live code for the first time.

## Build and load

Requirements: Node 22+ and Google Chrome.

```bash
git clone https://github.com/Kerollosl/todoist-to-calendar.git
cd todoist-to-calendar
npm install
npm run build        # writes dist/ and prints the extension ID
```

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose the **`dist/`** folder (not the repo root).
3. The extension ID is always `dbpjookphadmnhcajloppmfhifjglbhi`, because `manifest.base.json` contains a fixed public key.
4. Click the extension's toolbar icon to open **Options**, paste your Todoist API token (Todoist → Settings → Integrations → Developer), and click **Save token**.
5. Open [Google Calendar](https://calendar.google.com) and click the Todoist button in the right-hand rail.

After any code change, run `npm run build` (or `npm run watch`), then click the reload icon on the extension card and refresh the Calendar and Todoist tabs.

**Faster loop:** `npm run dev` makes a dev build. Load it once, and every later `npm run dev` makes open Calendar tabs reload the extension and refresh themselves. Dev builds expose a build-stamp file to calendar.google.com, so use `npm run build` for everyday use.

## Google Calendar setup

Creating events through the API needs your own OAuth client ID. Without one, the extension uses the prefilled-page fallback described above.

1. In the [Google Cloud console](https://console.cloud.google.com/projectcreate), create a project.
2. **APIs & Services → Library** → enable **Google Calendar API**.
3. **Google Auth Platform** (OAuth consent screen) → **Get started**: app name, your email, audience **External**.
4. **Audience** → add your Google account as a **test user**, and leave the app in Testing.
5. **Data access** → **Add or remove scopes** → add `https://www.googleapis.com/auth/calendar.events` and `https://www.googleapis.com/auth/calendar.calendarlist.readonly`. The second one only lists your calendars, so that free time covers all of them and you can pick one for a calendar file.
6. **Clients** → **Create client** → type **Chrome Extension** → **Item ID** `dbpjookphadmnhcajloppmfhifjglbhi` → **Create**. Copy the Client ID.
7. Copy `.env.example` to `.env`, set `GOOGLE_CLIENT_ID=…apps.googleusercontent.com`, then run `npm run build`.
8. Reload the extension in `chrome://extensions`, open Options and click **Connect Google Calendar**. If you connected before the second scope was added, click **Allow all calendars** once.

`chrome.identity.getAuthToken` signs in with the Google account of your Chrome profile. In Testing mode Google may ask you to approve access again about once a week.

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | Todoist token (`chrome.storage.local`) and preferences (`chrome.storage.sync`) |
| `identity` | Google OAuth token for the Calendar API |
| `clipboardWrite` | **Copy** on Todoist, and the Sort with Claude prompt |
| `https://calendar.google.com/*` | The panel, drag-and-drop and calendar files on Calendar |
| `https://app.todoist.com/*` | The buttons on Todoist |
| `https://api.todoist.com/*` | Todoist API v1 (list, close and reopen tasks) |
| `https://www.googleapis.com/*` | Calendar API (insert, get and delete events; read busy times, the time zone and the list of calendars) |

The top bar link is a separate small content script that also runs on `https://app.todoist.com/*`. It reads the link's two preferences and makes no requests, so it needs no host permission of its own.

All network calls happen in the background service worker. The content script never sees either token: the worker limits `chrome.storage.local` to extension contexts (`setAccessLevel`, part of the `storage` permission), so a script running in the Calendar page's content-script world cannot read the Todoist token.

## Development

```bash
npm run dev         # dev build: open Calendar tabs auto-reload on the next dev build
npm run watch       # rebuild on change
npm test            # Vitest unit tests (geometry, time zones, selection, description, flow, the panel, both API clients)
npm run typecheck   # tsc --noEmit
npm run check       # typecheck + test + build
npm run update      # update every tool (see above)
npm run package     # zip dist/ for the Chrome Web Store
```

| Path | What |
| --- | --- |
| `src/content/calendarGeometry.ts` | **The fragile part.** Cursor → day/time from Calendar's DOM. Every selector it relies on is documented at the top of the file. |
| `src/content/railButton.ts` | Rail launcher and floating-tab fallback |
| `src/content/dock.ts` | Docks the panel into Calendar's layout beside the rail (fragile; falls back to floating) |
| `src/content/theme.ts` | Reads Calendar's light/dark theme, surface color, card radius and font at runtime |
| `src/content/panel.ts`, `drag.ts`, `dragSession.ts`, `popover.ts`, `toast.ts` | In-page UI (closed Shadow DOM) |
| `src/content/importFlow.ts`, `importDialog.ts`, `fileDrop.ts` | Adding calendar files |
| `src/content/eventFlow.ts` | Popover → create → undo, shared by Calendar and Todoist |
| `src/todoist/` | Everything on Todoist's page. Its selectors are in `selectors.ts` (fragile) |
| `src/content/topLink.ts` | The optional top bar link, on Calendar and Todoist |
| `src/core/` | Pure, unit-tested logic: selection, sections/pages, time/RFC 3339, description, filters, template URL, results, free time, calendar files |
| `src/background/` | Service worker: Todoist and Calendar clients, create → close → undo flow |
| `src/options/` | Options page |
| `scripts/update-all.mjs` | `npm run update` |

If Google changes Calendar's markup, start with `calendarGeometry.ts`, `railButton.ts` and `dock.ts`.
