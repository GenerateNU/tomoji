import { describe, expect, it } from "vitest";
import { campaignTiming } from "@/features/campaigns/lib/campaign-status";

const day = 24 * 60 * 60 * 1000;
const now = Date.parse("2026-12-05T12:00:00Z");

describe("campaign timing without schedules", () => {
  it("describes creation rather than a retired planned start", () => {
    const campaign = {
      status: "open" as const,
      _creationTime: now - day,
      startsAt: now + day,
    };
    expect(campaignTiming(campaign, now)).toBe("Created 1 day ago");
  });

  it("uses the recorded close time for ended campaigns", () => {
    const campaign = {
      status: "closed" as const,
      _creationTime: now - 60 * day,
      closedAt: now - 2 * day,
      startsAt: now - 60 * day,
      endsAt: now + day,
    };
    expect(campaignTiming(campaign, now)).toBe("Ended 2 days ago");
  });

  it("does not invent a close time for a legacy ended campaign", () => {
    expect(campaignTiming({ status: "closed", _creationTime: now - day }, now)).toBe("Ended");
  });
});
