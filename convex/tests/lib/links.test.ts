import { describe, expect, test } from "vitest";
import { findDuplicateLinks } from "../../lib/links";

describe("findDuplicateLinks", () => {
  test("marks only the later copy of a repeated row", () => {
    expect(
      findDuplicateLinks(["https://a.example", "https://b.example", "https://A.example/"]),
    ).toEqual([2]);
  });

  test("marks every copy after the first when there are three", () => {
    expect(
      findDuplicateLinks(["https://a.example", "https://a.example", "https://a.example"]),
    ).toEqual([1, 2]);
  });

  test("marks a row that repeats the GitHub or LinkedIn link, never the other link", () => {
    expect(
      findDuplicateLinks(
        ["https://a.example", "https://linkedin.com/in/creator/"],
        ["https://github.com/creator", "https://linkedin.com/in/creator"],
      ),
    ).toEqual([1]);
  });

  test("marks a row matching an other link even when it is the first row with that link", () => {
    expect(
      findDuplicateLinks(["https://github.com/creator"], ["https://GitHub.com/creator/"]),
    ).toEqual([0]);
  });

  test("marks later copies across rows and other links, sorted", () => {
    expect(
      findDuplicateLinks(
        ["https://a.example", "https://b.example", "https://a.example", "https://b.example/"],
        ["https://a.example"],
      ),
    ).toEqual([0, 2, 3]);
  });

  test("skips blank and invalid entries, keeping original positions", () => {
    expect(
      findDuplicateLinks(["", "not a url", "https://a.example", "https://a.example"], [null, ""]),
    ).toEqual([3]);
  });

  test("never reports the other links against each other", () => {
    expect(findDuplicateLinks([], ["https://a.example", "https://a.example"])).toEqual([]);
  });

  test("reports nothing for distinct links", () => {
    expect(findDuplicateLinks(["https://a.example", "https://b.example"])).toEqual([]);
  });
});

describe("findDuplicateLinks comparison", () => {
  test("matches links that differ only in host case or a trailing slash on the path", () => {
    expect(findDuplicateLinks(["https://Example.com/", "https://example.com"])).toEqual([1]);
    expect(findDuplicateLinks(["https://example.com/work/", "https://example.com/work"])).toEqual([
      1,
    ]);
  });

  // Only the path's trailing slash is ignored; a query or fragment can name a different page.
  test.each([
    ["https://example.com/?q=a/", "https://example.com/?q=a"],
    ["https://example.com/?next=/work/", "https://example.com/?next=/work"],
    ["https://example.com/#section/", "https://example.com/#section"],
  ])("keeps %s and %s apart", (first, second) => {
    expect(findDuplicateLinks([first, second])).toEqual([]);
  });

  test("still matches the same query or fragment when the path has a trailing slash", () => {
    expect(
      findDuplicateLinks(["https://example.com/work/?q=a", "https://example.com/work?q=a"]),
    ).toEqual([1]);
  });
});
