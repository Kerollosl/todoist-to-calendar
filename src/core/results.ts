// Human summaries of create/undo outcomes for the toast and the popover. Pure.
import type { AddResult, CloseOutcome, CompleteResult, CreateResult, ErrorInfo, TaskRef, UndoResult } from "../shared/types";
import { plainTitle } from "./tasks";

export interface Summary {
  tone: "success" | "info" | "error";
  message: string;
  details: string[];
}

const quote = (task: Pick<TaskRef, "content">) => `“${plainTitle(task.content)}”`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function describeCreate(result: CreateResult, tasks: readonly TaskRef[], complete: boolean): Summary {
  if (result.mode === "template") {
    return {
      tone: "info",
      message: "Opened a prefilled event in a new tab. Save it there to add it to your calendar.",
      details: complete ? ["Tasks were not checked off, because the event isn't created until you save it."] : [],
    };
  }
  if (!complete) return { tone: "success", message: "Event created", details: [] };

  const { problems, details } = closeDetails(result);
  const closed = result.closed.length;
  return {
    tone: problems ? "error" : "success",
    message: problems
      ? `Event created · ${closed} of ${plural(tasks.length, "task")} checked off`
      : `Event created · ${plural(closed, "task")} checked off`,
    details,
  };
}

function closeDetails(result: CloseOutcome): { problems: boolean; details: string[] } {
  const details: string[] = [];
  for (const failure of result.failed) details.push(`Couldn't check off ${quote(failure.task)}: ${failure.reason}`);
  if (result.notAttempted.length) {
    details.push(`Not attempted after that error: ${result.notAttempted.map(quote).join(", ")}`);
  }
  const problems = details.length > 0;
  for (const task of result.closed.filter((t) => t.isRecurring)) {
    details.push(`${quote(task)} is recurring, so it moved to its next date instead of being finished.`);
  }
  return { problems, details };
}

/** Tasks completed without an event. */
export function describeComplete(result: CompleteResult): Summary {
  const { problems, details } = closeDetails(result);
  if (result.missing) details.push(`${plural(result.missing, "task")} not found in Todoist: already completed, deleted or not synced yet.`);
  const closed = result.closed.length;
  const total = closed + result.failed.length + result.notAttempted.length + result.missing;
  return {
    tone: problems ? "error" : closed ? "success" : "info",
    message: closed === total ? `Completed ${plural(closed, "task")}` : `Completed ${closed} of ${plural(total, "task")}`,
    details,
  };
}

/** Events added from calendar files. `total` is how many were asked for. */
export function describeImport(result: AddResult, total: number): Summary {
  const added = result.added.length;
  const details = result.failed.map(({ title, reason }) => `Couldn't add “${title}”: ${reason}`);
  if (result.stopped) details.push(result.stopped);
  const problems = details.length > 0;
  if (result.existed) details.unshift(`${plural(result.existed, "event")} already on your calendar from an earlier import.`);
  return {
    tone: problems ? "error" : added ? "success" : "info",
    message: problems ? `Added ${added} of ${plural(total, "event")}` : added ? `Added ${plural(added, "event")}` : "Nothing new to add",
    details,
  };
}

export function describeUndo(result: UndoResult, requestedDelete: boolean): Summary {
  const parts: string[] = [];
  if (result.eventDeleted) parts.push("event deleted");
  if (result.reopened.length) parts.push(`${plural(result.reopened.length, "task")} reopened`);
  const details: string[] = [];
  for (const failure of result.failed) details.push(`Couldn't reopen ${quote(failure.task)}: ${failure.reason}`);
  if (requestedDelete && !result.eventDeleted && result.eventError) details.push(`The event was not deleted: ${result.eventError}`);
  for (const task of result.skippedRecurring) {
    details.push(`${quote(task)} is recurring and keeps its new date. Move it back in Todoist if needed.`);
  }
  const problems = result.failed.length > 0 || Boolean(requestedDelete && result.eventError);
  const message = parts.length ? `Undone: ${parts.join(" and ")}` : problems ? "Undo didn't complete" : "Nothing to undo";
  return { tone: problems ? "error" : "success", message: message.charAt(0).toUpperCase() + message.slice(1), details };
}

/**
 * How the popover presents a failed submit: the text, and whether offering
 * "create" again is safe. `sent` is false when the request never left this tab.
 *
 * A request that went out and got no answer (the worker stopped, or the
 * extension was reloaded mid-request) may still have created the event, so it
 * is never offered as a plain retry: that is how one drop becomes two events.
 */
export function describeSubmitFailure(error: ErrorInfo, sent: boolean): { message: string; retryable: boolean } {
  if (!sent || error.kind === "uncertain") return { message: error.message, retryable: false };
  if (error.kind === "no-reply") {
    return {
      message: "The extension stopped responding, so the event may or may not have been created. Check your calendar and Todoist before trying again.",
      retryable: false,
    };
  }
  if (error.kind === "stale") {
    return {
      message: "Todoist → Calendar was updated mid-request, so the event may or may not have been created. Check your calendar and Todoist, then reload this tab.",
      retryable: false,
    };
  }
  return { message: error.message, retryable: true };
}

/** Only link to Google Calendar's own pages. */
export function safeEventLink(href: string | undefined): string | null {
  if (!href) return null;
  try {
    const url = new URL(href);
    return url.protocol === "https:" && (url.hostname === "www.google.com" || url.hostname === "calendar.google.com") ? url.href : null;
  } catch {
    return null;
  }
}
