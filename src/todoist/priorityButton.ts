// A Priority button beside Labels in Todoist's selection toolbar. It opens Todoist's
// own "More actions" menu, where the priority of several tasks is set.
import { TODOIST } from "./selectors";

export const PRIORITY_CLASS = "ttc-priority-button";

const named = (el: Element, pattern: RegExp) =>
  [el.getAttribute("aria-label"), el.getAttribute("title"), el.textContent].some((name) => pattern.test((name ?? "").trim()));

/** The toolbar's last button, provided this is the toolbar: a handful of buttons, one of them Delete before it. */
function moreButton(bar: Element): HTMLElement | null {
  const buttons = [...bar.querySelectorAll<HTMLElement>('button, [role="button"]')].filter((el) => !el.classList.contains(PRIORITY_CLASS));
  const more = buttons.find((el) => named(el, /more actions/i)) ?? buttons.at(-1);
  const remove = buttons.findIndex((el) => named(el, /^delete(?:\s|$)/i));
  return more && buttons.length >= 3 && buttons.length <= 12 && remove >= 0 && buttons.indexOf(more) > remove ? more : null;
}

export function addPriorityButton(): void {
  const labels = document.querySelector<HTMLElement>(TODOIST.labelsButton);
  const bar = labels?.closest(TODOIST.selectionToolbar);
  if (!labels || !bar || bar.querySelector(`.${PRIORITY_CLASS}`)) return;
  const more = moreButton(bar);
  if (!more || more === labels) return;

  // A copy of the Labels button, so type, spacing and hover match its neighbors.
  const priority = labels.cloneNode(true) as HTMLElement;
  priority.classList.add(PRIORITY_CLASS);
  for (const name of ["id", "data-action-hint", "aria-expanded", "aria-controls"]) priority.removeAttribute(name);
  priority.setAttribute("aria-label", "Priority");
  priority.setAttribute("aria-haspopup", "true");
  const flag = document.createElementNS("http://www.w3.org/2000/svg", "path");
  for (const [name, value] of Object.entries({
    d: "M5.5 20V4.5c4-3 8 3 13 0v10c-5 3-9-3-13 0",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  })) {
    flag.setAttribute(name, value);
  }
  priority.querySelector("svg")?.replaceChildren(flag);
  const texts = document.createTreeWalker(priority, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) if (texts.currentNode.textContent?.trim() === "Labels") texts.currentNode.textContent = "Priority";
  priority.addEventListener("click", () => more.click());
  labels.insertAdjacentElement("afterend", priority);
}

export function removePriorityButton(): void {
  document.querySelector(`.${PRIORITY_CLASS}`)?.remove();
}
