import { describe, expect, test } from "vitest";
import { duplicateLinks, parseAdditionalLinks, withHttps } from "@/features/profile/lib/links";

test("withHttps prefixes links typed without a scheme", () => {
  expect(withHttps(" github.com/me ")).toBe("https://github.com/me");
  expect(withHttps("http://a.example")).toBe("http://a.example");
  expect(withHttps("")).toBe("");
});

describe("duplicateLinks", () => {
  test("finds the later copy as typed, skipping rows that aren't valid yet", () => {
    expect(duplicateLinks(["https://a.example", "https://b", "", "https://A.example/"])).toEqual([
      3,
    ]);
    expect(duplicateLinks(["https://a.example", "a.example"])).toEqual([]);
  });

  test("finds a row that repeats the LinkedIn field", () => {
    expect(
      duplicateLinks(
        ["https://www.linkedin.com/in/creator"],
        [null, "https://www.linkedin.com/in/creator"],
      ),
    ).toEqual([0]);
  });
});

describe("parseAdditionalLinks", () => {
  test("marks the second of two matching links", () => {
    expect(
      parseAdditionalLinks(["https://a.example", "https://b.example", "https://A.example/"]),
    ).toEqual({
      ok: false,
      error: "You've already added this link.",
      index: 2,
    });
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
    ).toEqual({
      ok: false,
      error: "You've already added this link.",
      index: 1,
    });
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
