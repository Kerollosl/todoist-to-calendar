// Task presentation helpers: titles, durations, grouping, due labels. Pure.
import type { TaskRef, TodoistDue, TodoistProject, TodoistTask } from "../shared/types";

export function taskRef(task: TodoistTask): TaskRef {
  return { id: task.id, content: task.content, description: task.description, isRecurring: Boolean(task.due?.is_recurring) };
}

/** The v1 API has no `url` field, so build the web-app link from the ID. */
export function taskUrl(id: string): string {
  return `https://app.todoist.com/app/task/${encodeURIComponent(id)}`;
}

/**
 * The same link for a control that opens it, or null for an ID that does not look
 * like one of Todoist's (letters, digits, "_" and "-"): the page it would open is
 * then not ours to guess. Always https on app.todoist.com.
 */
export function taskLink(id: string): string | null {
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? taskUrl(id) : null;
}

/**
 * `__bold__`, but not the double underscores of a name. As in Markdown, the
 * markers must not sit inside a word (`my__private__field`). Beyond Markdown,
 * a closing marker followed by `.ext` or `(` is read as code (`__init__.py`,
 * `__init__(self)`): the output is plain text, where losing bold costs nothing
 * and losing those underscores changes what the task says.
 */
const UNDERSCORE_BOLD = /(?<![A-Za-z0-9_])__(?=\S)((?:(?!__).)+?)(?<=\S)__(?![A-Za-z0-9_(]|\.[A-Za-z0-9_])/g;

/**
 * Todoist titles are lightweight markdown. Turn them into plain text for the
 * panel and the event description: `[text](url)` → `text (url)`, and drop
 * `**bold**`, `__bold__`, `~~strike~~` and `` `code` `` markers.
 */
export function plainTitle(content: string): string {
  return content
    .replace(/\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, text: string, url: string) => {
      const label = text.trim();
      return !label || label === url ? url : `${label} (${url})`;
    })
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(UNDERSCORE_BOLD, "$1")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function taskDurationMinutes(task: Pick<TodoistTask, "duration">): number | null {
  const d = task.duration;
  if (!d || !Number.isFinite(d.amount) || d.amount <= 0) return null;
  return d.unit === "day" ? d.amount * 24 * 60 : d.amount;
}

/** Sum of the durations the tasks have; `fallback` when none of them has one. */
export function totalDurationMinutes(tasks: readonly Pick<TodoistTask, "duration">[], fallback: number): number {
  let total = 0;
  let any = false;
  for (const task of tasks) {
    const minutes = taskDurationMinutes(task);
    if (minutes !== null) {
      total += minutes;
      any = true;
    }
  }
  return any ? total : fallback;
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** API priority 4 is the app's red "P1"; 1 is the uncolored default. */
export function priorityColor(priority: number): string | null {
  return ({ 4: "#d1453b", 3: "#eb8909", 2: "#246fe0" } as Record<number, string>)[priority] ?? null;
}

export function priorityLabel(priority: number): string {
  return `P${5 - Math.min(4, Math.max(1, priority))}`;
}

export interface TaskGroup {
  projectId: string;
  projectName: string;
  tasks: TodoistTask[];
}

/** Projects in sidebar order: Inbox first, then a depth-first walk by child_order. */
export function projectOrder(projects: readonly TodoistProject[]): Map<string, number> {
  const children = new Map<string | null, TodoistProject[]>();
  const ids = new Set(projects.map((p) => p.id));
  for (const project of projects) {
    const parent = project.parent_id && ids.has(project.parent_id) ? project.parent_id : null;
    const list = children.get(parent) ?? [];
    list.push(project);
    children.set(parent, list);
  }
  const order = new Map<string, number>();
  const visit = (parent: string | null) => {
    const list = (children.get(parent) ?? []).sort(
      (a, b) => Number(Boolean(b.inbox_project)) - Number(Boolean(a.inbox_project)) || a.child_order - b.child_order,
    );
    for (const project of list) {
      if (!order.has(project.id)) {
        order.set(project.id, order.size);
        visit(project.id);
      }
    }
  };
  visit(null);
  return order;
}

/**
 * A timed due date as the moment the browser shows it at, or null when the task
 * has a date only (or the time can't be read). A trailing "Z" or offset means a
 * fixed-zone time stored in UTC; anything else is floating local time.
 */
function dueMoment(due: TodoistDue): Date | null {
  const stamp = due.datetime ?? (due.date.length > 10 ? due.date : null);
  if (!stamp) return null;
  const parsed = /Z$|[+-]\d\d:\d\d$/.test(stamp) ? new Date(stamp) : new Date(stamp.slice(0, 19));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function dueSortKey(task: TodoistTask): string {
  if (!task.due) return "9999-99-99T99:99";
  // Sort on the local clock, the one the row's label is written in. Comparing
  // the raw strings put a UTC "01:00Z" (8 PM the evening before in New York)
  // after that evening's floating times, and on the next day.
  const at = dueMoment(task.due);
  if (at) return `${isoDate(at)}T${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  // Date-only tasks sort before timed ones on the same day (" " sorts before digits).
  return `${task.due.date.slice(0, 10)}T `;
}

export function sortTasks(tasks: readonly TodoistTask[], mode: "manual" | "due"): TodoistTask[] {
  return [...tasks].sort((a, b) => {
    if (mode === "due") {
      const byDue = dueSortKey(a).localeCompare(dueSortKey(b));
      if (byDue !== 0) return byDue;
      if (a.priority !== b.priority) return b.priority - a.priority;
    }
    return a.child_order - b.child_order || a.id.localeCompare(b.id);
  });
}

export function groupByProject(
  tasks: readonly TodoistTask[],
  projects: readonly TodoistProject[],
  mode: "manual" | "due",
): TaskGroup[] {
  const names = new Map(projects.map((p) => [p.id, p.inbox_project ? "Inbox" : p.name]));
  const order = projectOrder(projects);
  const groups = new Map<string, TaskGroup>();
  for (const task of tasks) {
    const group = groups.get(task.project_id) ?? {
      projectId: task.project_id,
      projectName: names.get(task.project_id) ?? "Other project",
      tasks: [],
    };
    group.tasks.push(task);
    groups.set(task.project_id, group);
  }
  return [...groups.values()]
    .sort((a, b) => (order.get(a.projectId) ?? 1e9) - (order.get(b.projectId) ?? 1e9) || a.projectName.localeCompare(b.projectName))
    .map((group) => ({ ...group, tasks: sortTasks(group.tasks, mode) }));
}

export interface DueInfo {
  label: string;
  overdue: boolean;
  isToday: boolean;
  /** Todoist's date colors: overdue red, today green, tomorrow orange, this week purple. */
  tone: "overdue" | "today" | "tomorrow" | "week" | "later";
}

function isoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shiftDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

// Building a date formatter costs far more than using one, and a list asks for a
// due label per row against the same `now`. Formatters are kept for as long as
// that `now` object lives, which is one render: the next render builds its own,
// so a change of time zone or language in a long-open tab is never held on to.
const DUE_FORMATS = {
  time: { hour: "numeric", minute: "2-digit" },
  day: { month: "short", day: "numeric" },
  dayAndYear: { month: "short", day: "numeric", year: "numeric" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;
const dueFormatters = new WeakMap<Date, Map<string, Intl.DateTimeFormat>>();

function dueFormatter(now: Date, locale: string | undefined, format: keyof typeof DUE_FORMATS): Intl.DateTimeFormat {
  let kept = dueFormatters.get(now);
  if (!kept) dueFormatters.set(now, (kept = new Map()));
  const key = `${format} ${locale ?? ""}`;
  let formatter = kept.get(key);
  if (!formatter) kept.set(key, (formatter = new Intl.DateTimeFormat(locale, DUE_FORMATS[format])));
  return formatter;
}

/** Short, human due label relative to `now` (local time), e.g. "Today 2:30 PM", "Nov 12". */
export function dueInfo(due: TodoistDue | null, now: Date, locale?: string): DueInfo | null {
  if (!due?.date) return null;
  const today = isoDate(now);
  let dateOnly = due.date.slice(0, 10);
  let time: string | null = null;
  const at = dueMoment(due);
  if (at) {
    dateOnly = isoDate(at);
    time = dueFormatter(now, locale, "time").format(at);
  }
  let label: string;
  if (dateOnly === today) label = "Today";
  else if (dateOnly === shiftDays(today, 1)) label = "Tomorrow";
  else if (dateOnly === shiftDays(today, -1)) label = "Yesterday";
  else {
    const [y, m, d] = dateOnly.split("-").map(Number) as [number, number, number];
    const sameYear = y === now.getFullYear();
    label = dueFormatter(now, locale, sameYear ? "day" : "dayAndYear").format(new Date(y, m - 1, d));
  }
  const tone: DueInfo["tone"] =
    dateOnly < today ? "overdue"
    : dateOnly === today ? "today"
    : dateOnly === shiftDays(today, 1) ? "tomorrow"
    : dateOnly <= shiftDays(today, 6) ? "week"
    : "later";
  return { label: time ? `${label} ${time}` : label, overdue: dateOnly < today, isToday: dateOnly === today, tone };
}

/** Todoist's named project colors (https://developer.todoist.com/api/v1/#tag/Colors). */
const PROJECT_COLORS: Record<string, string> = {
  berry_red: "#b8256f", red: "#db4035", orange: "#ff9933", yellow: "#fad000", olive_green: "#afb83b",
  lime_green: "#7ecc49", green: "#299438", mint_green: "#6accbc", teal: "#158fad", sky_blue: "#14aaf5",
  light_blue: "#96c3eb", blue: "#4073ff", grape: "#884dff", violet: "#af38eb", lavender: "#eb96eb",
  magenta: "#e05194", salmon: "#ff8d85", charcoal: "#808080", grey: "#b8b8b8", taupe: "#ccac93",
};

export function projectColor(name: string | undefined): string {
  return (name && PROJECT_COLORS[name]) || PROJECT_COLORS.charcoal!;
}

/** First line of a task description, as plain text. */
export function descriptionPreview(description: string): string {
  const first = description.split(/\r?\n/).find((line) => line.trim()) ?? "";
  return plainTitle(first);
}
