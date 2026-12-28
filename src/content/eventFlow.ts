// Tasks → confirm popover → event → toast with Undo, for the panel on Google Calendar.
import { initialTimes } from "../core/draft";
import { describeCreate, describeSubmitFailure, describeUndo, safeEventLink } from "../core/results";
import { taskRef, totalDurationMinutes } from "../core/tasks";
import { formatOffset, nextQuarterHour, wallToUtcMs, zoneOffsetMinutes } from "../core/time";
import { isContextAlive, send, type Result } from "../shared/messages";
import type { Settings } from "../shared/settings";
import type { CalendarContext, CreateResult, EventDraft, FreeSlot, TodoistTask } from "../shared/types";
import type { DropTarget } from "./calendarGeometry";
import type { ConfirmPopover, SubmitOutcome } from "./popover";
import type { ToastAction, Toasts } from "./toast";

export type ContextAnswer = Result<CalendarContext>;

export interface EventFlowOptions {
  popover: ConfirmPopover;
  toasts: Toasts;
  /** UTC offset the page's calendar grid is drawn in; null when there is no grid. */
  gridOffset: () => number | null;
  onClosed: () => void;
  onCreated: (result: CreateResult) => void;
  onUndone: () => void;
}

export interface Start {
  target: DropTarget;
  notes: string[];
  /** A few words on where the start came from, shown until it is changed. */
  hint?: string;
}

export class EventFlow {
  constructor(private readonly options: EventFlowOptions) {}

  askContext(): Promise<ContextAnswer> {
    return send("calendar/context", {});
  }

  /** Where an event that was not dropped anywhere starts: the next free slot, or failing that the next quarter hour. */
  async findStart(minutes: number, context: Promise<ContextAnswer>): Promise<Start> {
    const [answer, free] = await Promise.all([context, send("calendar/freeSlot", { minutes })]);
    if (free.ok && free.data?.slot) return { target: { kind: "timed", ...free.data.slot }, notes: partialNote(free.data), hint: "next free time" };
    const target: DropTarget = { kind: "timed", ...nextQuarterHour(Date.now(), answer.ok ? answer.data.timeZone : null) };
    if (free.ok && free.data) return { target, notes: ["There is no gap this long in the next 7 days, so this starts at the next quarter hour."] };
    // Not connected: the popover already says so, and nobody expects a free slot then.
    const connected = answer.ok && answer.data.googleConnected;
    return { target, notes: connected ? ["Your calendar couldn't be checked for free time, so this starts at the next quarter hour."] : [] };
  }

  /** The confirm popover for these tasks, beside the point (x, y). */
  confirm(tasks: readonly TodoistTask[], start: Start, x: number, y: number, answer: ContextAnswer, settings: Settings): void {
    const times = initialTimes(start.target, totalDurationMinutes(tasks, settings.defaultDuration));
    this.options.popover.open(
      {
        x,
        y,
        title: settings.defaultTitle,
        times,
        hint: start.hint,
        tasks: tasks.map(taskRef),
        defaultDuration: settings.defaultDuration,
        includeLinks: settings.includeLinks,
        notes: [...(answer.ok ? this.contextNotes(answer.data, times) : []), ...start.notes],
        submit: (draft, complete) => this.submit(draft, complete),
      },
      this.options.onClosed,
    );
  }

  /** Heads-ups for the popover: fallback mode, sign-in prompt, time-zone mismatch. */
  private contextNotes(context: CalendarContext, times: { allDay: boolean; start: string }): string[] {
    if (!context.googleConfigured || context.googleDisabled) {
      return ["Google Calendar isn't connected, so this opens a prefilled event in a new tab for you to save. Tasks won't be checked off."];
    }
    if (!context.googleConnected) return ["You'll be asked to allow access to Google Calendar first."];
    const grid = this.options.gridOffset();
    if (context.timeZone && grid !== null && !times.allDay) {
      const offset = zoneOffsetMinutes(context.timeZone, wallToUtcMs(times.start, context.timeZone));
      if (offset !== grid) {
        return [
          `The grid shows GMT${formatOffset(grid)}, but your calendar's time zone is ${context.timeZone} (GMT${formatOffset(offset)}). Times are created in ${context.timeZone}.`,
        ];
      }
    }
    return [];
  }

  private async submit(draft: EventDraft, complete: boolean): Promise<SubmitOutcome> {
    const sent = isContextAlive(); // send() refuses up front once the extension has been reloaded
    const result = await send("event/create", { draft, complete });
    if (!result.ok) return { ok: false, ...describeSubmitFailure(result.error, sent) };
    this.showCreated(result.data, draft, complete);
    return { ok: true };
  }

  private showCreated(result: CreateResult, draft: EventDraft, complete: boolean): void {
    const summary = describeCreate(result, draft.tasks, complete);
    const actions: ToastAction[] = [];
    if (result.mode === "api" && result.event) {
      actions.push({ label: "Undo", undo: true, run: () => this.undo(result, true) });
      if (result.closed.length > 0) actions.push({ label: "Reopen tasks only", run: () => this.undo(result, false) });
    }
    const href = safeEventLink(result.event?.htmlLink);
    this.options.toasts.show({
      ...summary,
      actions,
      link: href ? { label: "Open event", href } : undefined,
      timeoutMs: summary.tone === "error" ? null : 12_000,
    });
    this.options.onCreated(result);
  }

  private async undo(result: Pick<CreateResult, "event" | "closed">, deleteEvent: boolean): Promise<void> {
    await undoCompleted(this.options.toasts, result, deleteEvent);
    this.options.onUndone();
  }
}

/** Reopen the tasks that were completed and, if asked, delete the event. Also used by Copy on Todoist. */
export async function undoCompleted(toasts: Toasts, result: Pick<CreateResult, "event" | "closed">, deleteEvent: boolean): Promise<void> {
  const response = await send("undo", { eventId: result.event?.id, tasks: result.closed, deleteEvent });
  if (!response.ok) {
    toasts.show({ tone: "error", message: "Undo failed", details: [response.error.message], timeoutMs: null });
  } else {
    const summary = describeUndo(response.data, deleteEvent);
    toasts.show({ ...summary, timeoutMs: summary.tone === "error" ? null : 6000 });
  }
}

const partialNote = (free: FreeSlot) =>
  free.complete ? [] : ["Not all of your calendars were checked for free time. Allow it under Google Calendar in the extension options."];
