import { describe, expect, test } from "vitest";
import { openedByLabel, postLabel } from "@/features/disputes/lib/dispute-labels";

const dispute = { companyName: "Anthropic", creatorName: "Linda Alvarez" };

describe("openedByLabel", () => {
  test("names the company when the company opened it", () => {
    expect(openedByLabel({ ...dispute, openedByRole: "company" })).toBe("Anthropic");
  });

  test("names the creator when the creator opened it", () => {
    expect(openedByLabel({ ...dispute, openedByRole: "creator" })).toBe("Linda Alvarez");
  });

  test("falls back when the creator has no name on file", () => {
    expect(openedByLabel({ companyName: "Anthropic", openedByRole: "creator" })).toBe(
      "The creator",
    );
  });
});

describe("postLabel", () => {
  const url = "https://x.com/lindaalvarez/status/1866000000000000000";

  test("names the account and the day it went live", () => {
    const postedAt = new Date(2026, 11, 3, 12).getTime();
    expect(postLabel({ url, postedAt, _creationTime: 0 })).toBe("@lindaalvarez · Dec 3, 2026");
  });

  test("uses the day the link was added before the post is verified", () => {
    const added = new Date(2026, 10, 28, 12).getTime();
    expect(postLabel({ url, _creationTime: added })).toBe("@lindaalvarez · Nov 28, 2026");
  });

  test("falls back to the link when it has no handle", () => {
    const added = new Date(2026, 10, 28, 12).getTime();
    expect(postLabel({ url: "not a link", _creationTime: added })).toBe("X post · Nov 28, 2026");
  });
});
