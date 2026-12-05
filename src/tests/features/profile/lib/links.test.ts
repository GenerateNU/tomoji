import { describe, expect, test } from "vitest";
import { duplicateLinks, parseAdditionalLinks } from "@/features/profile/lib/links";

describe("duplicateLinks", () => {
  test("finds both copies as typed, skipping rows that aren't valid yet", () => {
    expect(duplicateLinks(["https://a.example", "https://b", "", "https://A.example/"])).toEqual({
      links: [0, 3],
      otherLinks: [],
    });
    expect(duplicateLinks(["https://a.example", "a.example"])).toEqual({
      links: [],
      otherLinks: [],
    });
  });

  test("finds a row and the LinkedIn field it repeats", () => {
    expect(
      duplicateLinks(
        ["https://www.linkedin.com/in/creator"],
        [null, "https://www.linkedin.com/in/creator"],
      ),
    ).toEqual({ links: [0], otherLinks: [1] });
  });
});

describe("parseAdditionalLinks", () => {
  test("marks the second of two matching links", () => {
    expect(
      parseAdditionalLinks(["https://a.example", "https://b.example", "https://A.example/"]),
    ).toEqual({ ok: false, error: "You've already added this link.", index: 2 });
  });

  test("points at the typed row even with a blank row between", () => {
    expect(parseAdditionalLinks(["https://a.example/x", "", "https://a.example/x/"])).toMatchObject(
      { ok: false, index: 2 },
    );
  });

  test("marks a link that repeats the GitHub or LinkedIn field", () => {
    expect(
      parseAdditionalLinks(
        ["https://a.example", "https://www.linkedin.com/in/creator/"],
        ["https://github.com/creator", "https://www.linkedin.com/in/creator"],
      ),
    ).toEqual({ ok: false, error: "You've already added this link.", index: 1 });
  });

  test("ignores empty GitHub and LinkedIn fields", () => {
    expect(parseAdditionalLinks(["https://a.example"], [null, null])).toMatchObject({ ok: true });
  });

  test("accepts links that differ only in their query", () => {
    expect(
      parseAdditionalLinks(["https://a.example/?q=a/", "https://a.example/?q=a"]),
    ).toMatchObject({ ok: true });
  });

  test("accepts distinct links", () => {
    expect(parseAdditionalLinks(["https://a.example", "https://b.example"])).toEqual({
      ok: true,
      value: ["https://a.example/", "https://b.example/"],
    });
  });
});
