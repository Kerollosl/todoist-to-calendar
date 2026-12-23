import { describe, expect, it } from "vitest";
import type { TodoistDue, TodoistTask } from "../src/shared/types";

// Due times are shown and sorted in the browser's zone. Pin one that is not UTC
// (each test file runs in its own process), or UTC stamps would sort right by accident.
process.env.TZ = "America/New_York";
const { dueInfo, sortTasks } = await import("../src/core/tasks");

const task = (id: string, due: Partial<TodoistDue> | null, over: Partial<TodoistTask> = {}): TodoistTask => ({
  id,
  content: id,
  description: "",
  project_id: "p1",
  priority: 1,
  due: due ? { date: "", is_recurring: false, ...due } : null,
  duration: null,
  child_order: 1,
  ...over,
});
const order = (tasks: TodoistTask[]) => sortTasks(tasks, "due").map((t) => t.id);

describe("sortTasks by due time", () => {
  it("runs in a zone behind UTC", () => {
    expect(new Date("2026-11-20T01:00:00Z").getHours()).toBe(20);
  });

  it("orders a fixed-zone (UTC) time by the local time it is shown as", () => {
    // 01:00Z on the 20th is 8 PM on the 19th in New York: it belongs before the 19th's 11 PM task and before the 20th.
    const tasks = [
      task("tomorrow-anytime", { date: "2026-11-20" }),
      task("tonight-11pm-floating", { date: "2026-11-19T23:00:00" }),
      task("tonight-8pm-utc", { date: "2026-11-20T01:00:00Z" }),
      task("today-anytime", { date: "2026-11-19" }),
    ];
    expect(order(tasks)).toEqual(["today-anytime", "tonight-8pm-utc", "tonight-11pm-floating", "tomorrow-anytime"]);
    // …which is the day the row's own label puts it on.
    expect(dueInfo(tasks[2]!.due, new Date(2026, 10, 19, 12), "en-US")?.label).toBe("Today 8:00 PM");
  });

  it("compares a UTC time with a floating one on the same clock", () => {
    // 20:00Z is 3 PM in New York, earlier than a floating 4 PM even though "20" > "16".
    expect(order([task("4pm-floating", { date: "2026-11-19T16:00:00" }), task("3pm-utc", { date: "2026-11-19T20:00:00Z" })])).toEqual(["3pm-utc", "4pm-floating"]);
  });

  it("reads the older datetime field and explicit offsets the same way", () => {
    const tasks = [
      task("5pm", { date: "2026-11-19", datetime: "2026-11-19T22:00:00.000000Z" }),
      task("4pm", { date: "2026-11-19", datetime: "2026-11-19T22:00:00+01:00" }),
      task("9am-floating", { date: "2026-11-19", datetime: "2026-11-19T09:00:00" }),
    ];
    expect(order(tasks)).toEqual(["9am-floating", "4pm", "5pm"]);
  });

  it("keeps date-only tasks first on their day, undated tasks last, and falls back on an unreadable time", () => {
    const tasks = [
      task("none", null),
      task("garbled", { date: "2026-11-19Tnot-a-time" }),
      task("timed", { date: "2026-11-19T08:00:00" }),
      task("anytime", { date: "2026-11-19" }),
    ];
    expect(order(tasks)[0]).toBe("anytime");
    expect(order(tasks).at(-1)).toBe("none");
  });
});
