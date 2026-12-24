import { describe, expect, it } from "vitest";
import { MAX_TEMPLATE_URL, buildTemplateUrl, fitDetails } from "../src/core/templateUrl";

const parse = (url: string) => {
  const u = new URL(url);
  return { base: `${u.origin}${u.pathname}`, params: Object.fromEntries(u.searchParams) };
};

describe("buildTemplateUrl", () => {
  it("prefills title, details and timed dates in the user's Calendar zone", () => {
    const { base, params } = parse(
      buildTemplateUrl({ title: "Todoist", details: "1. A\n2. B", allDay: false, start: "2026-11-19T14:00", end: "2026-11-19T14:45" }),
    );
    expect(base).toBe("https://calendar.google.com/calendar/render");
    expect(params).toEqual({ action: "TEMPLATE", text: "Todoist", details: "1. A\n2. B", dates: "20261119T140000/20261119T144500" });
  });
  it("adds ctz when a zone is known", () => {
    const { params } = parse(
      buildTemplateUrl({ title: "T", details: "", allDay: false, start: "2026-11-19T14:00", end: "2026-11-19T15:00", timeZone: "America/New_York" }),
    );
    expect(params.ctz).toBe("America/New_York");
  });
  it("uses an exclusive end date for all-day events and no ctz", () => {
    const { params } = parse(
      buildTemplateUrl({ title: "T", details: "", allDay: true, start: "2026-11-30", end: "2026-11-30", timeZone: "America/New_York" }),
    );
    expect(params.dates).toBe("20261130/20261201");
    expect(params.ctz).toBeUndefined();
  });
  it("encodes special characters safely", () => {
    const url = buildTemplateUrl({ title: "A & B #1", details: "x=1&y=2", allDay: true, start: "2026-11-19", end: "2026-11-19" });
    expect(parse(url).params.text).toBe("A & B #1");
    expect(parse(url).params.details).toBe("x=1&y=2");
  });
});

describe("buildTemplateUrl with a long description", () => {
  const input = (details: string) => ({ title: "Todoist", details, allDay: false, start: "2026-11-19T14:00", end: "2026-11-19T14:45" });
  const detailsOf = (url: string) => new URL(url).searchParams.get("details")!;
  const tasks = (count: number) =>
    Array.from({ length: count }, (_, i) => `${i + 1}. Task number ${i + 1} — https://app.todoist.com/app/task/6XYZ${String(i).padStart(6, "0")}`);

  it("leaves a description that fits exactly as it is", () => {
    const details = tasks(40).join("\n");
    const url = buildTemplateUrl(input(details));
    expect(url.length).toBeLessThanOrEqual(MAX_TEMPLATE_URL);
    expect(detailsOf(url)).toBe(details);
  });

  it("keeps whole lines from the top and says how many were left out", () => {
    const all = tasks(400);
    const url = buildTemplateUrl(input(all.join("\n")));
    expect(url.length).toBeLessThanOrEqual(MAX_TEMPLATE_URL);
    const lines = detailsOf(url).split("\n");
    const kept = lines.slice(0, -1);
    expect(kept.length).toBeGreaterThan(40);
    expect(kept).toEqual(all.slice(0, kept.length)); // every kept line is whole, link included
    expect(lines.at(-1)).toBe(`… ${400 - kept.length} more lines left out: too long for a prefilled event.`);
    // As much as fits: the room left over is smaller than the next line.
    const nextLineCost = new URLSearchParams({ d: `\n${all[kept.length]!}` }).toString().length - 2;
    expect(MAX_TEMPLATE_URL - url.length).toBeLessThan(nextLineCost);
  });

  it("counts what the text costs in a URL, not its characters", () => {
    const wide = Array.from({ length: 300 }, (_, i) => `${i + 1}. 買い物リストを確認する 🛒`); // 9 URL characters per kanji, 12 per emoji
    const url = buildTemplateUrl(input(wide.join("\n")));
    expect(url.length).toBeLessThanOrEqual(MAX_TEMPLATE_URL);
    expect(() => decodeURIComponent(url.split("details=")[1]!.split("&")[0]!.replace(/\+/g, " "))).not.toThrow(); // no half escape
    expect(detailsOf(url).split("\n").at(-1)).toMatch(/^… \d+ more lines left out/);
  });

  it("says 1 more line in the singular", () => {
    expect(fitDetails(`short\n${"x".repeat(200)}`, 120)).toBe("short\n… 1 more line left out: too long for a prefilled event.");
  });

  it("cuts a first line that is too long by itself at a character, and says so", () => {
    const cut = fitDetails(`1. ${"word ".repeat(100)}`, 100);
    expect(cut.endsWith("…")).toBe(true);
    expect(new URLSearchParams({ d: cut }).toString().length - 2).toBeLessThanOrEqual(100);
    expect(cut.length).toBeGreaterThan(60);
    const emoji = fitDetails("🛒".repeat(50), 100);
    expect(emoji).toMatch(/^(?:🛒)+…$/u); // never half a surrogate pair
  });

  it("never cuts inside a link: the whole link goes", () => {
    const line = `1. Read this — https://example.com/${"a".repeat(300)}`;
    const cut = fitDetails(`${line}\n2. Next`, 150);
    expect(cut).toBe("1. Read this —…\n… 1 more line left out: too long for a prefilled event.");
    expect(fitDetails(`https://example.com/${"a".repeat(300)}`, 80)).toBe("…");
  });
});
