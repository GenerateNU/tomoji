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

/**
 * Rows of `links` that repeat an earlier entry, in ascending order. Entries are
 * read in a fixed order: the profile's other links (GitHub, LinkedIn) first,
 * then the rows top to bottom. A row is reported only when its link was already
 * seen, so the later copy is marked and the earlier one, including any other
 * link, never is. Entries that are blank or not URLs (a row still being typed,
 * an older saved value) are skipped, and indices refer to the original `links`.
 */
export function findDuplicateLinks(
  links: readonly string[],
  otherLinks: readonly (string | null | undefined)[] = [],
): number[] {
  const seen = new Set<string>();
  for (const link of otherLinks) {
    const key = link ? linkKey(link) : null;
    if (key !== null) seen.add(key);
  }
  const repeated: number[] = [];
  for (const [index, link] of links.entries()) {
    const key = linkKey(link);
    if (key === null) continue;
    if (seen.has(key)) repeated.push(index);
    else seen.add(key);
  }
  return repeated;
}
