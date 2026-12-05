import { describe, expect, it } from "vitest";
import { campaignFormValues, parseCampaignForm } from "@/features/campaigns/lib/campaign-form";

describe("campaign details without scheduling", () => {
  it("accepts a name, description, and budget without dates", () => {
    expect(
      parseCampaignForm({
        title: "  Developer launch  ",
        description: "  Build with our platform.  ",
        budget: "1250.05",
      }),
    ).toEqual({
      input: {
        title: "Developer launch",
        description: "Build with our platform.",
        budgetCents: 125005,
      },
    });
  });

  it("does not copy retired dates into an edit draft", () => {
    const campaign = {
      title: "Developer launch",
      description: "Build with our platform.",
      budgetCents: 125005,
      startsAt: Date.parse("2026-10-01T00:00:00Z"),
      endsAt: Date.parse("2026-11-01T00:00:00Z"),
    };
    expect(campaignFormValues(campaign)).toEqual({
      title: "Developer launch",
      description: "Build with our platform.",
      budget: "1250.05",
    });
  });
});
