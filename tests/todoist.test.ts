import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TodoistProject } from "../src/shared/types";

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
vi.stubGlobal("fetch", fetchMock);
let stored: Record<string, unknown> = {};
vi.stubGlobal("chrome", { storage: { local: { get: async (key: string) => ({ [key]: stored[key] }) } } });

const { closeTask, getTasks, listProjects, listSections, listTasks, reopenTask, sectionProjectId, testConnection } = await import("../src/background/todoist");

const BASE = "https://api.todoist.com/api/v1";
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", ...headers } });
const page = (results: unknown[], next_cursor: string | null = null) => json({ results, next_cursor });
const urls = () => fetchMock.mock.calls.map(([url]) => url.replace(BASE, ""));
const failure = (promise: Promise<unknown>) => promise.then(() => null, (error: { info: unknown }) => error.info);
const project = (id: string, extra: Partial<TodoistProject> = {}): TodoistProject => ({ id, name: id, child_order: 0, ...extra });

beforeEach(() => {
  fetchMock.mockReset();
  stored = { todoistToken: "  secret-token \n" };
  vi.stubGlobal("navigator", { onLine: true });
});

describe("getTasks", () => {
  it("asks for 50 at a time and keeps the order asked for, without the ones that are gone", async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `t${i}`);
    fetchMock.mockResolvedValueOnce(page([{ id: "t3" }, { id: "t1" }]));
    fetchMock.mockResolvedValueOnce(page([{ id: "t55" }]));
    expect((await getTasks(ids)).map((t) => t.id)).toEqual(["t1", "t3", "t55"]);
    expect(urls()).toEqual([`/tasks?ids=${ids.slice(0, 50).join("%2C")}&limit=200`, `/tasks?ids=${ids.slice(50).join("%2C")}&limit=200`]);
  });
});

describe("Todoist requests", () => {
  it("sends the stored token, trimmed, to api.todoist.com and never caches", async () => {
    fetchMock.mockResolvedValueOnce(page([]));
    await listProjects();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${BASE}/projects?limit=200`);
    expect(init?.headers).toEqual({ Authorization: "Bearer secret-token" });
    expect(init?.cache).toBe("no-store");
  });

  it("asks for a token instead of calling Todoist without one", async () => {
    for (const missing of [undefined, "", "   ", 12345]) {
      stored = { todoistToken: missing };
      expect(await failure(listProjects())).toMatchObject({ kind: "no-token", service: "todoist" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("tells being offline from a request that failed on the way", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await failure(listProjects())).toMatchObject({ kind: "network", service: "todoist" });
    vi.stubGlobal("navigator", { onLine: false });
    expect(await failure(listProjects())).toMatchObject({ kind: "offline", service: "todoist" });
  });

  it("reports a rejected token for 401 and 403", async () => {
    for (const status of [401, 403]) {
      fetchMock.mockResolvedValueOnce(json({ error: "Forbidden" }, status));
      expect(await failure(listProjects())).toEqual({ kind: "auth", service: "todoist", status, message: "Todoist rejected the API token. Fix it in the extension options." });
    }
  });

  it("passes on how long a rate limit asks to wait, from the header or the body", async () => {
    fetchMock.mockResolvedValueOnce(json({}, 429, { "Retry-After": "12.2" }));
    expect(await failure(listProjects())).toEqual({ kind: "rate-limit", service: "todoist", status: 429, retryAfter: 13, message: "Todoist rate limit reached. Try again in 13s." });
    fetchMock.mockResolvedValueOnce(json({ error_extra: { retry_after: 40 } }, 429));
    expect(await failure(listProjects())).toMatchObject({ kind: "rate-limit", retryAfter: 40 });
    fetchMock.mockResolvedValueOnce(new Response("slow down", { status: 429 }));
    expect(await failure(listProjects())).toMatchObject({ kind: "rate-limit", retryAfter: undefined, message: "Todoist rate limit reached. Try again shortly." });
  });

  it("includes Todoist's own explanation of other errors, cut to 200 characters", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "Invalid filter query" }, 400));
    expect(await failure(listTasks({ kind: "query", query: "tod &" }, []))).toEqual({ kind: "http", service: "todoist", status: 400, message: "Todoist error 400: Invalid filter query" });
    fetchMock.mockResolvedValueOnce(json({ error: "x".repeat(500) }, 500));
    expect(((await failure(listProjects())) as { message: string }).message).toBe(`Todoist error 500: ${"x".repeat(200)}`);
    fetchMock.mockResolvedValueOnce(new Response("<html>Bad gateway</html>", { status: 502 })); // not JSON: no detail, no crash
    expect(await failure(listProjects())).toMatchObject({ kind: "http", status: 502, message: "Todoist error 502" });
    fetchMock.mockResolvedValueOnce(json({ error: { code: 7 } }, 500)); // only text is ever shown
    expect(await failure(listProjects())).toMatchObject({ message: "Todoist error 500" });
  });

  it("never puts the token in an error", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "nope" }, 401));
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch https://api.todoist.com/ with Bearer secret-token"));
    for (let i = 0; i < 2; i++) expect(JSON.stringify(await failure(listProjects()))).not.toContain("secret-token");
  });
});

describe("Todoist pages", () => {
  it("follows the cursor until there is none, keeping the order", async () => {
    fetchMock.mockResolvedValueOnce(page([{ id: "a" }, { id: "b" }], "cur 1/+"));
    fetchMock.mockResolvedValueOnce(page([{ id: "c" }], "cur2"));
    fetchMock.mockResolvedValueOnce(page([{ id: "d" }]));
    const tasks = await listTasks({ kind: "all" }, []);
    expect(tasks.map((task) => task.id)).toEqual(["a", "b", "c", "d"]);
    expect(urls()).toEqual(["/tasks?limit=200", "/tasks?limit=200&cursor=cur+1%2F%2B", "/tasks?limit=200&cursor=cur2"]);
  });

  it("stops after 50 pages when the cursor never ends", async () => {
    fetchMock.mockImplementation(async () => page([{ id: "again" }], "same"));
    expect(await listTasks({ kind: "all" }, [])).toHaveLength(50);
    expect(fetchMock).toHaveBeenCalledTimes(50);
  });

  it("treats a page without results as empty and a failed page as a failure of the whole list", async () => {
    fetchMock.mockResolvedValueOnce(json({ next_cursor: null }));
    expect(await listTasks({ kind: "all" }, [])).toEqual([]);
    fetchMock.mockResolvedValueOnce(page([{ id: "a" }], "cur"));
    fetchMock.mockResolvedValueOnce(json({ error: "boom" }, 500));
    expect(await failure(listTasks({ kind: "all" }, []))).toMatchObject({ kind: "http", status: 500 }); // not a half list
  });
});

describe("Todoist lists", () => {
  const projects = [project("p1"), project("in", { inbox_project: true })];

  it("asks for each kind of view the right way", async () => {
    fetchMock.mockImplementation(async () => page([]));
    await listTasks({ kind: "query", query: "today | overdue & #Work" }, projects);
    await listTasks({ kind: "project", projectId: "p 1" }, projects);
    await listTasks({ kind: "inbox" }, projects);
    await listTasks({ kind: "all" }, projects);
    expect(urls()).toEqual(["/tasks/filter?query=today+%7C+overdue+%26+%23Work&limit=200", "/tasks?project_id=p+1&limit=200", "/tasks?project_id=in&limit=200", "/tasks?limit=200"]);
  });

  it("says so when there is no Inbox to list, without calling Todoist", async () => {
    expect(await failure(listTasks({ kind: "inbox" }, [project("p1")]))).toMatchObject({ kind: "http", message: "Couldn't find your Todoist Inbox." });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("names the project whose sections a view shows", () => {
    expect(sectionProjectId({ kind: "project", projectId: "p1" }, projects)).toBe("p1");
    expect(sectionProjectId({ kind: "inbox" }, projects)).toBe("in");
    expect(sectionProjectId({ kind: "inbox" }, [project("p1")])).toBeNull();
    expect(sectionProjectId({ kind: "all" }, projects)).toBeNull();
    expect(sectionProjectId({ kind: "query", query: "today" }, projects)).toBeNull();
  });

  it("leaves out archived projects, and archived or deleted sections", async () => {
    fetchMock.mockResolvedValueOnce(page([project("p1"), project("old", { is_archived: true })]));
    expect((await listProjects()).map((p) => p.id)).toEqual(["p1"]);
    fetchMock.mockResolvedValueOnce(page([{ id: "s1" }, { id: "s2", is_archived: true }, { id: "s3", is_deleted: true }]));
    expect((await listSections("p1")).map((s) => s.id)).toEqual(["s1"]);
    expect(urls()[1]).toBe("/sections?project_id=p1&limit=200");
    fetchMock.mockResolvedValueOnce(page([project("a"), project("b"), project("gone", { is_archived: true })]));
    await expect(testConnection()).resolves.toBe(2);
  });

  it("closes and reopens one task by its escaped ID", async () => {
    fetchMock.mockImplementation(async () => new Response(null, { status: 204 }));
    await closeTask("6X7/../x");
    await reopenTask("6X7rM8997g3RQmvh");
    expect(fetchMock.mock.calls.map(([url, init]) => `${init?.method} ${url.replace(BASE, "")}`)).toEqual(["POST /tasks/6X7%2F..%2Fx/close", "POST /tasks/6X7rM8997g3RQmvh/reopen"]);
    fetchMock.mockResolvedValueOnce(json({ error: "Task not found" }, 404));
    expect(await failure(closeTask("nope"))).toMatchObject({ kind: "http", status: 404, message: "Todoist error 404: Task not found" });
  });
});
