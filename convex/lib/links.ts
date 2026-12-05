/**
 * Comparison key for a link: `URL.href` lowercases the host, and trailing `/`s
 * on the path are dropped, so `https://Example.com/` and `https://example.com`
 * match. The query and fragment stay as typed, since `?q=a/` and `?q=a` can be
 * different pages. Null when the value is not a URL.
 */
function linkKey(link: string): string | null {
  try {
    const url = new URL(link);
    // An emptied path reads back as `/` in web URLs, so the root keeps one form.
    url.pathname = url.pathname.replace(/\/+$/, "");
    return url.href;
  } catch {
    return null;
  }
}

/** Positions in each list that share their link with another entry. */
export type DuplicateLinks = { links: number[]; otherLinks: number[] };

/**
 * Every position involved in a repeat, so a form can mark both copies: rows of
 * `links` that match another row or one of the profile's other links (GitHub,
 * LinkedIn), and the other links they match. Other links are only reported
 * against `links`, never against each other. Entries in either list that are
 * blank or not URLs (a row still being typed, an older saved value) are
 * skipped, and positions refer to the original lists.
 */
export function findDuplicateLinks(
  links: readonly string[],
  otherLinks: readonly (string | null | undefined)[] = [],
): DuplicateLinks {
  const groups = new Map<string, DuplicateLinks>();
  function group(key: string) {
    let found = groups.get(key);
    if (found === undefined) {
      found = { links: [], otherLinks: [] };
      groups.set(key, found);
    }
    return found;
  }
  for (const [index, link] of otherLinks.entries()) {
    const key = link ? linkKey(link) : null;
    if (key !== null) group(key).otherLinks.push(index);
  }
  for (const [index, link] of links.entries()) {
    const key = linkKey(link);
    if (key !== null) group(key).links.push(index);
  }
  const duplicates: DuplicateLinks = { links: [], otherLinks: [] };
  for (const found of groups.values()) {
    if (found.links.length === 0 || found.links.length + found.otherLinks.length < 2) continue;
    duplicates.links.push(...found.links);
    duplicates.otherLinks.push(...found.otherLinks);
  }
  duplicates.links.sort((a, b) => a - b);
  duplicates.otherLinks.sort((a, b) => a - b);
  return duplicates;
}

/**
 * Position of the first link that repeats an earlier one, or one of the
 * profile's other links (GitHub, LinkedIn), or null. Skips the same entries
 * as `findDuplicateLinks`.
 */
export function findDuplicateLink(
  links: readonly string[],
  otherLinks: readonly (string | null | undefined)[] = [],
): number | null {
  const seen = new Set<string>();
  for (const link of otherLinks) {
    const key = link ? linkKey(link) : null;
    if (key !== null) seen.add(key);
  }
  for (const [index, link] of links.entries()) {
    const key = linkKey(link);
    if (key === null) continue;
    if (seen.has(key)) return index;
    seen.add(key);
  }
  return null;
}
