import { describe, expect, it } from "vitest";
import { applicationStatusTag } from "@/features/company-opportunities/modal/lib/status-labels";

describe("applicationStatusTag", () => {
  it("asks the company to review pending applications", () => {
    expect(applicationStatusTag("pending")).toEqual({ label: "Needs review", tone: "primary" });
  });

  it("names every other status plainly", () => {
    expect(applicationStatusTag("offered").label).toBe("Offer sent");
    expect(applicationStatusTag("offerExpired").label).toBe("Offer expired");
    expect(applicationStatusTag("opportunityFull").label).toBe("Opportunity full");
    expect(applicationStatusTag("rejected").tone).toBe("neutral");
  });
});
