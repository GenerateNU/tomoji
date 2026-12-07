import { describe, expect, test } from "vitest";
import { additionalLinkErrors, duplicateLinks } from "@/features/onboarding/lib/validation";

describe("duplicateLinks", () => {
  test("finds the later copy as typed, skipping invalid and blank rows", () => {
    expect(duplicateLinks(["a.example", "not a url", "", "https://A.example/"])).toEqual([3]);
    expect(duplicateLinks(["a.example", "b.example"])).toEqual([]);
  });

  test("finds a row that repeats the GitHub field", () => {
    expect(duplicateLinks(["github.com/creator"], ["https://github.com/creator", ""])).toEqual([0]);
  });
});

describe("additionalLinkErrors", () => {
  test("marks only the later copy when a bare domain matches its https form", () => {
    expect(additionalLinkErrors(["example.com", "https://Example.com/"])).toEqual({
      1: "You've already added this link.",
    });
  });

  test("reports an invalid row and skips blanks", () => {
    expect(additionalLinkErrors(["not a url", "", "https://a.example"])).toEqual({
      0: "Enter a valid URL",
    });
  });

  test("marks a link that repeats the GitHub or LinkedIn field", () => {
    expect(
      additionalLinkErrors(
        ["a.example", "linkedin.com/in/creator"],
        ["github.com/creator", "https://linkedin.com/in/creator"],
      ),
    ).toEqual({ 1: "You've already added this link." });
  });

  test("ignores blank or invalid GitHub and LinkedIn fields", () => {
    expect(additionalLinkErrors(["a.example"], ["", "not a url"])).toEqual({});
  });

  test("passes distinct links", () => {
    expect(additionalLinkErrors(["a.example", "b.example"])).toEqual({});
  });
});
