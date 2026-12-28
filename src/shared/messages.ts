// Typed request/response protocol between the content script / options page
// and the service worker. Every network call goes through the worker so tokens
// never reach a web page context.
import type {
  AddResult,
  CalendarContext,
  CompleteResult,
  CreateResult,
  ErrorInfo,
  EventDraft,
  FilesRead,
  FilterSpec,
  FoundTasks,
  FreeSlot,
  ImportEvent,
  RemoveResult,
  TodoistProject,
  TodoistSection,
  TodoistTask,
  UndoRequest,
  UndoResult,
} from "./types";

export interface Api {
  "tasks/list": {
    req: { filter: FilterSpec };
    /** `sections` is filled for project and Inbox views (empty for filter views). */
    res: { tasks: TodoistTask[]; projects: TodoistProject[]; sections: TodoistSection[] };
  };
  /** The same tasks as they are in Todoist now, in the order asked for. */
  "tasks/get": { req: { ids: string[] }; res: FoundTasks };
  "tasks/complete": { req: { ids: string[] }; res: CompleteResult };
  "todoist/test": { req: Record<string, never>; res: { projectCount: number } };
  "calendar/context": { req: Record<string, never>; res: CalendarContext };
  "calendar/freeSlot": { req: { minutes: number }; res: FreeSlot };
  "google/connect": { req: Record<string, never>; res: CalendarContext };
  "google/disconnect": { req: Record<string, never>; res: CalendarContext };
  "event/create": { req: { draft: EventDraft; complete: boolean }; res: CreateResult };
  "undo": { req: UndoRequest; res: UndoResult };
  "ics/read": { req: { files: { name: string; text: string }[] }; res: FilesRead };
  "ics/add": { req: { events: ImportEvent[]; calendarId: string }; res: AddResult };
  "ics/remove": { req: { ids: string[]; calendarId: string }; res: RemoveResult };
  /** Open claude.ai with the sorting prompt for this Inbox or project page. */
  "claude/open": { req: { projectUrl: string }; res: null };
  "options/open": { req: Record<string, never>; res: null };
  /** Dev builds only: reload the extension after a rebuild. */
  "dev/reload": { req: Record<string, never>; res: null };
}

export type ApiType = keyof Api;
export type ApiRequest<K extends ApiType = ApiType> = { type: K } & Api[K]["req"];
export type Result<T> = { ok: true; data: T } | { ok: false; error: ErrorInfo };

const TYPES: ReadonlySet<string> = new Set<ApiType>([
  "tasks/list",
  "tasks/get",
  "tasks/complete",
  "todoist/test",
  "calendar/context",
  "calendar/freeSlot",
  "google/connect",
  "google/disconnect",
  "event/create",
  "undo",
  "ics/read",
  "ics/add",
  "ics/remove",
  "claude/open",
  "options/open",
  "dev/reload",
]);

export function isApiRequest(message: unknown): message is ApiRequest {
  return typeof message === "object" && message !== null && TYPES.has((message as { type?: unknown }).type as string);
}

/** What the script on Todoist's page may ask for. Everything else is for Calendar and our own pages. */
export const TODOIST_PAGE_TYPES: ReadonlySet<ApiType> = new Set<ApiType>([
  "tasks/get",
  "tasks/complete",
  "calendar/context",
  "calendar/freeSlot",
  "event/create",
  "undo",
  "claude/open",
  "options/open",
]);

export const STALE_MESSAGE = "Todoist → Calendar was updated. Reload this tab to keep using it.";
const NO_REPLY_MESSAGE = "The extension didn't respond. Try again.";

/**
 * False once the extension has been reloaded or updated: this content script
 * keeps running in the tab but can no longer reach chrome.* APIs.
 */
export function isContextAlive(): boolean {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

/**
 * Send a request to the service worker. Never throws: failures come back as `{ ok: false }`.
 *
 * "no-reply" means the request went out and no answer came back (the worker was
 * stopped or restarted mid-request). The worker may still have acted on it, so
 * callers that create or change something must not treat it as "nothing happened".
 */
export async function send<K extends ApiType>(type: K, payload: Api[K]["req"]): Promise<Result<Api[K]["res"]>> {
  if (!isContextAlive()) return { ok: false, error: { kind: "stale", message: STALE_MESSAGE } };
  try {
    const response = (await chrome.runtime.sendMessage({ type, ...payload })) as Result<Api[K]["res"]> | undefined;
    if (!response) return { ok: false, error: { kind: "no-reply", message: NO_REPLY_MESSAGE } };
    return response;
  } catch (error) {
    // "Extension context invalidated" after the extension was reloaded; otherwise
    // typically "The message port closed before a response was received."
    const message = error instanceof Error ? error.message : String(error);
    if (/context invalidated/i.test(message) || !isContextAlive()) {
      return { ok: false, error: { kind: "stale", message: STALE_MESSAGE } };
    }
    return { ok: false, error: { kind: "no-reply", message: NO_REPLY_MESSAGE } };
  }
}
