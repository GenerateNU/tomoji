import { describe, expect, test } from "vitest";
import { findDuplicateLink, findDuplicateLinks } from "../../lib/links";

describe("findDuplicateLinks", () => {
  test("reports both copies of a repeated link", () => {
    expect(
      findDuplicateLinks(["https://a.example", "https://b.example", "https://A.example/"]),
    ).toEqual({ links: [0, 2], otherLinks: [] });
  });

  test("reports a link and the GitHub or LinkedIn link it repeats", () => {
    expect(
      findDuplicateLinks(
        ["https://a.example", "https://linkedin.com/in/creator/"],
        ["https://github.com/creator", "https://linkedin.com/in/creator"],
      ),
    ).toEqual({ links: [1], otherLinks: [1] });
  });

  test("reports every copy when there are several repeats", () => {
    expect(
      findDuplicateLinks(
        ["https://a.example", "https://b.example", "https://a.example", "https://b.example/"],
        ["https://a.example"],
      ),
    ).toEqual({ links: [0, 1, 2, 3], otherLinks: [0] });
  });

  test("skips blank and invalid entries, keeping positions", () => {
    expect(
      findDuplicateLinks(["", "not a url", "https://a.example", "https://a.example"], [null, ""]),
    ).toEqual({ links: [2, 3], otherLinks: [] });
  });

  test("never reports the other links against each other", () => {
    expect(findDuplicateLinks([], ["https://a.example", "https://a.example"])).toEqual({
      links: [],
      otherLinks: [],
    });
  });

  test("reports nothing for distinct links", () => {
    expect(findDuplicateLinks(["https://a.example", "https://b.example"])).toEqual({
      links: [],
      otherLinks: [],
    });
  });
});

describe("findDuplicateLink", () => {
  test("matches links that differ only in host case or a trailing slash on the path", () => {
    expect(findDuplicateLink(["https://Example.com/", "https://example.com"])).toBe(1);
    expect(findDuplicateLink(["https://example.com/work/", "https://example.com/work"])).toBe(1);
  });

  // Only the path's trailing slash is ignored; a query or fragment can name a different page.
  test.each([
    ["https://example.com/?q=a/", "https://example.com/?q=a"],
    ["https://example.com/?next=/work/", "https://example.com/?next=/work"],
    ["https://example.com/#section/", "https://example.com/#section"],
  ])("keeps %s and %s apart", (first, second) => {
    expect(findDuplicateLink([first, second])).toBeNull();
  });

  test("still matches the same query or fragment when the path has a trailing slash", () => {
    expect(
      findDuplicateLink(["https://example.com/work/?q=a", "https://example.com/work?q=a"]),
    ).toBe(1);
  });
});
