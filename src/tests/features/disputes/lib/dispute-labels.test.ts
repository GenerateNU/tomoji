import { describe, expect, test } from "vitest";
import { openedByLabel } from "@/features/disputes/lib/dispute-labels";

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
