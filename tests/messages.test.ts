import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMessage = vi.fn();
const runtime: { id?: string; sendMessage: typeof sendMessage } = { id: "ext", sendMessage };
vi.stubGlobal("chrome", { runtime });

const { STALE_MESSAGE, isApiRequest, send } = await import("../src/shared/messages");

beforeEach(() => {
  sendMessage.mockReset();
  runtime.id = "ext";
});

describe("send", () => {
  it("passes the worker's answer through, success or failure", async () => {
    sendMessage.mockResolvedValueOnce({ ok: true, data: { projectCount: 3 } });
    await expect(send("todoist/test", {})).resolves.toEqual({ ok: true, data: { projectCount: 3 } });
    expect(sendMessage).toHaveBeenCalledWith({ type: "todoist/test" });

    sendMessage.mockResolvedValueOnce({ ok: false, error: { kind: "auth", message: "Todoist rejected the API token." } });
    await expect(send("todoist/test", {})).resolves.toEqual({ ok: false, error: { kind: "auth", message: "Todoist rejected the API token." } });
  });

  it("reports a request that got no answer as no-reply, not as a plain failure", async () => {
    sendMessage.mockResolvedValueOnce(undefined);
    await expect(send("undo", { tasks: [], deleteEvent: false })).resolves.toMatchObject({ ok: false, error: { kind: "no-reply" } });

    sendMessage.mockRejectedValueOnce(new Error("The message port closed before a response was received."));
    const lost = await send("undo", { tasks: [], deleteEvent: false });
    expect(lost).toMatchObject({ ok: false, error: { kind: "no-reply" } });
    // Chrome's raw text is not shown to the user.
    expect(lost.ok === false && lost.error.message).toBe("The extension didn't respond. Try again.");
  });

  it("reports an extension reload as stale, before or during the request", async () => {
    sendMessage.mockRejectedValueOnce(new Error("Extension context invalidated."));
    await expect(send("todoist/test", {})).resolves.toEqual({ ok: false, error: { kind: "stale", message: STALE_MESSAGE } });

    sendMessage.mockImplementationOnce(async () => {
      runtime.id = undefined; // the context died while the request was out
      throw new Error("Something else");
    });
    await expect(send("todoist/test", {})).resolves.toEqual({ ok: false, error: { kind: "stale", message: STALE_MESSAGE } });

    sendMessage.mockClear();
    await expect(send("todoist/test", {})).resolves.toEqual({ ok: false, error: { kind: "stale", message: STALE_MESSAGE } });
    expect(sendMessage).not.toHaveBeenCalled(); // nothing is sent from a dead context
  });
});

describe("isApiRequest", () => {
  it("accepts only known request types", () => {
    expect(isApiRequest({ type: "tasks/list", filter: { kind: "inbox" } })).toBe(true);
    expect(isApiRequest({ type: "tasks/delete" })).toBe(false);
    expect(isApiRequest({})).toBe(false);
    expect(isApiRequest(null)).toBe(false);
    expect(isApiRequest("tasks/list")).toBe(false);
  });
});
