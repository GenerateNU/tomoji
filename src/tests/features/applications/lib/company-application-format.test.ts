import { describe, expect, it } from "vitest";
import { companyApplicationStatusTag } from "@/features/applications/lib/company-application-status";
import { formatAppliedDate } from "@/features/applications/lib/format";

describe("formatAppliedDate", () => {
  it("shows the short month, day and year", () => {
    expect(formatAppliedDate(new Date(2026, 11, 2, 15, 30).getTime())).toBe("Dec 2, 2026");
  });
});

describe("companyApplicationStatusTag", () => {
  it("marks refusals red and pending or accepted applications blue", () => {
    expect(companyApplicationStatusTag("pending")).toEqual({ label: "Applied", tone: "primary" });
    expect(companyApplicationStatusTag("accepted")).toEqual({ label: "Accepted", tone: "primary" });
    expect(companyApplicationStatusTag("declined").tone).toBe("destructive");
    expect(companyApplicationStatusTag("rejected").tone).toBe("destructive");
    expect(companyApplicationStatusTag("offered")).toEqual({
      label: "Offer sent",
      tone: "neutral",
    });
  });
});
