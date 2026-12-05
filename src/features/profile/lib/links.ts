import { MAX_ADDITIONAL_LINKS } from "@convex/schemas/creators.schema";
import { findDuplicateLink, findDuplicateLinks, type DuplicateLinks } from "@convex/lib/links";

type LinkResult = { ok: true; value: string | null } | { ok: false; error: string };
type LinksResult =
  | { ok: true; value: string[] }
  | { ok: false; error: string; index: number | null };

/** Normalizes one https URL the way `requireAdditionalLinks` stores it. */
function parseHttpsUrl(input: string): URL | null {
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

export function parseLinkedinLink(input: string): LinkResult {
  const value = input.trim();
  if (!value) return { ok: true, value: null };

  const url = parseHttpsUrl(/^(www\.)?linkedin\.com\//i.test(value) ? `https://${value}` : value);
  if (
    url !== null &&
    /^([a-z0-9-]+\.)*linkedin\.com$/i.test(url.hostname) &&
    url.pathname !== "/"
  ) {
    // Kept as typed rather than url.href, so a pasted profile URL is unchanged.
    return { ok: true, value: url.href.replace(/\/$/, "") };
  }
  return { ok: false, error: "Enter a LinkedIn URL, such as https://linkedin.com/in/username." };
}

/**
 * Validates the whole set at once. `index` points at the row to mark, or null
 * when the problem is the number of links rather than one of them.
 * `otherLinks` are the profile's GitHub and LinkedIn links, which an extra
 * link may not repeat.
 */
export function parseAdditionalLinks(
  inputs: string[],
  otherLinks: readonly (string | null)[] = [],
): LinksResult {
  const entered = inputs
    .map((input, index) => ({ value: input.trim(), index }))
    .filter((entry) => entry.value !== "");
  if (entered.length > MAX_ADDITIONAL_LINKS) {
    return {
      ok: false,
      error: `Add up to ${MAX_ADDITIONAL_LINKS} links.`,
      index: null,
    };
  }

  const links: string[] = [];
  for (const entry of entered) {
    const url = parseHttpsUrl(entry.value);
    if (url === null) {
      return {
        ok: false,
        error: "Enter a secure URL, such as https://example.com.",
        index: entry.index,
      };
    }
    links.push(url.href);
  }
  // The save error marks the later copy; the form marks every copy as it renders.
  const duplicate = findDuplicateLink(parsedRows(inputs), otherLinks);
  if (duplicate !== null) {
    return { ok: false, error: DUPLICATE_LINK_ERROR, index: duplicate };
  }
  return { ok: true, value: links };
}

export const DUPLICATE_LINK_ERROR = "You've already added this link.";

/** Each row as a parsed URL, or "" for rows that aren't valid links yet. */
function parsedRows(inputs: string[]): string[] {
  return inputs.map((input) => parseHttpsUrl(input.trim())?.href ?? "");
}

/**
 * Every row that repeats another row or the GitHub/LinkedIn link, and which of
 * those two it repeats (0 GitHub, 1 LinkedIn), so the form marks both copies.
 * Rows that aren't valid links yet are skipped, so this can run on every
 * render and flag a duplicate before the creator tries to save.
 */
export function duplicateLinks(
  inputs: string[],
  otherLinks: readonly (string | null)[] = [],
): DuplicateLinks {
  return findDuplicateLinks(parsedRows(inputs), otherLinks);
}
