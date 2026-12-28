// Shapes shared by the service worker, content script and options page.

/** Todoist API v1 `due` object (https://developer.todoist.com/api/v1/). */
export interface TodoistDue {
  date: string; // YYYY-MM-DD, or a full datetime for some legacy tasks
  datetime?: string | null;
  string?: string;
  is_recurring: boolean;
  timezone?: string | null;
  lang?: string;
}

export interface TodoistDuration {
  amount: number;
  unit: "minute" | "day";
}

export interface TodoistTask {
  id: string;
  content: string;
  description: string;
  project_id: string;
  section_id?: string | null;
  parent_id?: string | null;
  priority: number; // 1 (normal) … 4 (urgent); the API's 4 is the app's "P1"
  due: TodoistDue | null;
  duration: TodoistDuration | null;
  child_order: number;
  day_order?: number;
  labels?: string[];
}

export interface TodoistProject {
  id: string;
  name: string;
  color?: string;
  child_order: number;
  parent_id?: string | null;
  inbox_project?: boolean;
  is_archived?: boolean;
}

export interface TodoistSection {
  id: string;
  project_id: string;
  name: string;
  section_order: number;
  is_archived?: boolean;
  is_deleted?: boolean;
}

/** What the panel asks the service worker to list. */
export type FilterSpec =
  | { kind: "query"; query: string }
  | { kind: "project"; projectId: string }
  | { kind: "inbox" }
  | { kind: "all" };

/** Tasks looked up by ID. `missing` counts the ones Todoist no longer lists as active. */
export interface FoundTasks {
  tasks: TodoistTask[];
  missing: number;
}

/** Minimal task info carried from the panel into an event draft. */
export interface TaskRef {
  id: string;
  content: string;
  /** Todoist task description; shown as bullets under the task in the event. */
  description?: string;
  isRecurring: boolean;
}

/**
 * An event as the user confirmed it in the popover. Times are wall-clock
 * strings in the calendar's own time zone ("YYYY-MM-DDTHH:MM"), or plain dates
 * ("YYYY-MM-DD") for all-day events, where `end` is inclusive.
 */
export interface EventDraft {
  draftId: string;
  title: string;
  allDay: boolean;
  start: string;
  end: string;
  tasks: TaskRef[];
}

export type ErrorKind =
  | "no-token" // Todoist token missing
  | "auth" // token rejected (401/403)
  | "rate-limit" // 429
  | "offline" // no network
  | "network" // request failed in flight
  | "http" // any other non-2xx
  | "uncertain" // a mutation may or may not have happened
  | "no-reply" // the service worker never answered; for a mutation, the outcome is unknown
  | "google-not-configured" // no OAuth client ID built into the manifest
  | "google-auth" // could not get a Google token
  | "bad-request" // invalid message / input
  | "stale"; // this content script outlived an extension reload/update

export interface ErrorInfo {
  kind: ErrorKind;
  service?: "todoist" | "google";
  message: string;
  retryAfter?: number; // seconds, for rate limits
  status?: number;
}

export interface CloseFailure {
  task: TaskRef;
  reason: string;
}

/** What happened to each of the tasks that were to be completed. */
export interface CloseOutcome {
  closed: TaskRef[];
  failed: CloseFailure[];
  /** Tasks never attempted because a hard stop (rate limit, auth, offline) happened first. */
  notAttempted: TaskRef[];
}

export interface CompleteResult extends CloseOutcome {
  missing: number;
}

export interface CreateResult extends CloseOutcome {
  mode: "api" | "template";
  /** Present when mode === "api". */
  event?: { id: string; htmlLink?: string; timeZone: string };
}

export interface UndoRequest {
  eventId?: string;
  tasks: TaskRef[];
  deleteEvent: boolean;
}

export interface UndoResult {
  reopened: TaskRef[];
  failed: CloseFailure[];
  /** Recurring tasks are skipped: closing advanced their date and reopening cannot move it back. */
  skippedRecurring: TaskRef[];
  eventDeleted: boolean;
  eventError?: string;
}

export interface CalendarContext {
  googleConfigured: boolean;
  googleConnected: boolean;
  googleDisabled: boolean;
  timeZone: string | null;
  /** Whether we may see the calendar list, and so check every calendar for free time. */
  allCalendars: boolean;
}

/** Where Schedule… should start. */
export interface FreeSlot {
  /** On the calendar's clock; null when the next week has no gap that long. */
  slot: { date: string; minutes: number } | null;
  /** False when only some of the calendars could be looked at. */
  complete: boolean;
}

/** One event read from a calendar file, ready to be shown and added. */
export interface ImportEvent {
  /** The same for the same event of the same file, so adding it twice can be noticed. */
  key: string;
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  /** Wall times ("YYYY-MM-DDTHH:MM") in their own IANA zones, or dates when all-day; `end` is exclusive. */
  start: string;
  startZone: string;
  end: string;
  endZone: string;
  /** RRULE, RDATE and EXDATE lines. */
  recurrence: string[];
  /** Marked as not taking up time. */
  free: boolean;
  /** Labels for the list. */
  when: string;
  repeat: string;
  /** Start as an instant (ms), to sort by. */
  startsAt: number;
}

export interface WritableCalendar {
  id: string;
  name: string;
  primary: boolean;
}

export interface FilesRead {
  events: ImportEvent[];
  notes: { file: string; text: string }[];
  /** Where the events can go, main calendar first; empty when we may not see the list. */
  calendars: WritableCalendar[];
}

export interface AddResult {
  /** IDs of the events this call created. Undo deletes these and nothing else. */
  added: string[];
  /** Events that were already there from an earlier import. */
  existed: number;
  failed: { title: string; reason: string }[];
  /** Set when the rest would fail too (rate limit, sign-in, offline): nothing after it was tried. */
  stopped: string | null;
}

export interface RemoveResult {
  removed: number;
  failed: number;
  reason: string | null;
}
