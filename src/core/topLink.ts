// The optional link shown in the middle of Calendar's and Todoist's top bar.
// Pure: no DOM, no chrome.*.

export const TOP_LINK_TEXT_MAX = 60;

/**
 * "example.com:8080/x" or "localhost:3000": a host with a port, although it
 * has the shape of a URL scheme ("localhost:"). Only hosts that cannot be
 * mistaken for a real scheme count: localhost, a dotted name, a bracketed IPv6
 * address. So "tel:5551234" and "javascript:1" stay schemes and are refused.
 */
const HOST_WITH_PORT = /^(?:localhost|\[[0-9a-f:.]+\]|[^\s/:?#@]+\.[^\s/:?#@]+):\d{1,5}(?:[/?#]|$)/i;
/** This machine. A dev server there almost never speaks https. */
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?:[:/?#]|$)/i;

/**
 * Normalize a user-typed URL. Bare hosts get https:// (http:// for localhost).
 * Only http(s) is allowed, so a stored value can never become javascript:,
 * data: or similar. Returns "" when the input is empty or not a usable URL.
 */
export function normalizeLinkUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2000) return "";
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !HOST_WITH_PORT.test(trimmed);
  const withScheme = hasScheme ? trimmed : `${LOOPBACK.test(trimmed) ? "http" : "https"}://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return "";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "";
  if (!url.hostname) return "";
  return url.href;
}

export function normalizeLinkText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, TOP_LINK_TEXT_MAX);
}

/** What to render, or null when the link is off (no valid URL). */
export function topLinkView(url: string, text: string): { href: string; label: string } | null {
  const href = normalizeLinkUrl(url);
  if (!href) return null;
  const label = normalizeLinkText(text) || new URL(href).hostname.replace(/^www\./, "");
  return { href, label };
}
