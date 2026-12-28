// Calendar files → list → events → toast with Undo.
import { describeImport } from "../core/results";
import { send } from "../shared/messages";
import type { AddResult, ImportEvent } from "../shared/types";
import { ImportDialog } from "./importDialog";
import type { Toasts } from "./toast";

/** Small enough for steady progress, and for the worker to answer long before Chrome would stop it. */
const BATCH = 10;

function batches<T>(items: readonly T[]): T[][] {
  return Array.from({ length: Math.ceil(items.length / BATCH) }, (_, i) => items.slice(i * BATCH, (i + 1) * BATCH));
}

export class ImportFlow {
  readonly dialog = new ImportDialog((events, calendarId, progress) => this.add(events, calendarId, progress));

  constructor(private readonly toasts: Toasts) {}

  async open(files: File[]): Promise<void> {
    if (this.dialog.isBusy) return;
    if (files.length === 0) {
      this.toasts.show({ tone: "info", message: "Only calendar files (.ics) can be added here.", timeoutMs: 6000 });
      return;
    }
    let read: { name: string; text: string }[];
    try {
      read = await Promise.all(files.map(async (file) => ({ name: file.name, text: await file.text() })));
    } catch {
      this.toasts.show({ tone: "error", message: "The file couldn't be read.", timeoutMs: null });
      return;
    }
    const result = await send("ics/read", { files: read });
    if (this.dialog.isBusy) return;
    if (!result.ok) this.toasts.show({ tone: "error", message: result.error.message, timeoutMs: null });
    else this.dialog.open(result.data);
  }

  private async add(events: ImportEvent[], calendarId: string, progress: (done: number) => void): Promise<string | null> {
    const total: AddResult = { added: [], existed: 0, failed: [], stopped: null };
    let done = 0;
    for (const batch of batches(events)) {
      const result = await send("ics/add", { events: batch, calendarId });
      if (!result.ok) {
        // Nothing has happened yet: keep the list open, so it can be tried again.
        // (Trying again is safe: an event that did get added is recognised.)
        if (done === 0) return result.error.message;
        total.stopped = result.error.message;
        break;
      }
      total.added.push(...result.data.added);
      total.existed += result.data.existed;
      total.failed.push(...result.data.failed);
      total.stopped = result.data.stopped;
      if (total.stopped) break;
      done += batch.length;
      progress(done);
    }
    const summary = describeImport(total, events.length);
    this.toasts.show({
      ...summary,
      actions: total.added.length ? [{ label: "Undo", undo: true, run: () => this.undo(total.added, calendarId) }] : [],
      timeoutMs: summary.tone === "error" ? null : 12_000,
    });
    return null;
  }

  private async undo(ids: string[], calendarId: string): Promise<void> {
    let removed = 0;
    let reason: string | null = null;
    for (const batch of batches(ids)) {
      const result = await send("ics/remove", { ids: batch, calendarId });
      if (result.ok) removed += result.data.removed;
      reason = result.ok ? result.data.reason : result.error.message;
      if (reason) break;
    }
    if (reason) this.toasts.show({ tone: "error", message: `Removed ${removed} of ${ids.length} added events`, details: [reason], timeoutMs: null });
    else this.toasts.show({ tone: "success", message: `Undone: ${removed} event${removed === 1 ? "" : "s"} removed`, timeoutMs: 6000 });
  }
}
