// Dropping calendar files (.ics) anywhere on Google Calendar.
import { h } from "./dom";

const isCalendarFile = (file: File) => /\.ics$/i.test(file.name) || file.type === "text/calendar";

/**
 * Whether a drag that is still in the air may carry calendar files. File names are
 * hidden until the drop, so go by the type; some systems leave it empty for .ics.
 * Anything else (an image for an event's attachments) is left to Calendar.
 */
function mayBeCalendarFiles(data: DataTransfer | null): boolean {
  const files = [...(data?.items ?? [])].filter((item) => item.kind === "file");
  return files.length > 0 && files.every((item) => item.type === "text/calendar" || item.type === "");
}

/** Calendar's event editor takes file drops of its own. */
const inEditor = () => /\/eventedit/.test(location.pathname);

/** Returns the "Drop to add" veil, to be placed in our UI. */
export function attachFileDrop(onFiles: (files: File[]) => void): HTMLElement {
  const veil = h("div", { class: "drop-veil", hidden: true, "aria-hidden": "true" }, h("div", { class: "drop-note" }, "Drop to add these events to your calendar"));
  // dragleave fires for every element crossed. A dragover comes at least every
  // 350 ms while the drag is over the page, so its absence is the reliable sign.
  let timer = 0;
  const hide = () => {
    clearTimeout(timer);
    veil.hidden = true;
  };
  const over = (event: DragEvent) => {
    if (inEditor() || !mayBeCalendarFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer!.dropEffect = "copy";
    veil.hidden = false;
    clearTimeout(timer);
    timer = window.setTimeout(hide, 600);
  };
  window.addEventListener("dragenter", over, true);
  window.addEventListener("dragover", over, true);
  window.addEventListener(
    "drop",
    (event) => {
      hide();
      if (inEditor() || !mayBeCalendarFiles(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      onFiles([...event.dataTransfer!.files].filter(isCalendarFile));
    },
    true,
  );
  return veil;
}
