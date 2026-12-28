// Tasks as they stand on Todoist's page → the numbered list that Copy puts on the clipboard.
import { TODOIST } from "./selectors";

export interface PageTask {
  id: string;
  title: string;
  description: string;
}

/** The text of an element with its links kept as Markdown: [text](url). */
export function textWithLinks(root: Element | null): string {
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
    if (!(node instanceof Element)) return "";
    const inner = () => [...node.childNodes].map(walk).join("");
    if (node instanceof HTMLAnchorElement) {
      const text = inner().trim();
      const { href } = node; // absolute
      return /^https?:|^mailto:|^tel:/.test(href) && href !== text ? `[${text || href}](${href})` : text;
    }
    if (node.tagName === "BR") return "\n";
    return ["P", "DIV", "LI"].includes(node.tagName) ? `${inner()}\n` : inner();
  };
  return root ? walk(root).trim() : "";
}

function firstMatch(root: Element, selectors: readonly string[]): Element | null {
  for (const selector of selectors) {
    const found = root.querySelector(selector);
    if (found) return found;
  }
  return null;
}

export function readTask(el: HTMLElement): PageTask {
  return {
    id: el.dataset.itemId || el.id.replace(/^task-/, ""),
    title: textWithLinks(firstMatch(el, TODOIST.taskTitle)) || "Untitled",
    description: textWithLinks(firstMatch(el, TODOIST.taskDescription)),
  };
}

export function listText(tasks: readonly PageTask[]): string {
  return tasks
    .map((task, i) => {
      const lines = task.description.split("\n").map((line) => line.trim()).filter(Boolean);
      return [`${i + 1}. ${task.title}`, ...lines.map((line) => `    - ${line}`)].join("\n");
    })
    .join("\n\n");
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The page may have lost the focus while tasks were read. The old way needs the clipboardWrite permission only.
    const area = document.createElement("textarea");
    area.value = text;
    area.style.cssText = "position:fixed;opacity:0;top:0;left:0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  }
}
