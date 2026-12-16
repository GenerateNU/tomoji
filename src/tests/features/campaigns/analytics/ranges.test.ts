import { describe, expect, it } from "vitest";
import {
  analyticsRange,
  spendRange,
  formatMetric,
  formatAmount,
  freshnessLabel,
} from "@/features/campaigns/analytics/data";

describe("live analytics presentation", () => {
  it("keeps performance requests on UTC days across local daylight-saving changes", () => {
    const from = Date.parse("2026-09-21T00:00:00Z");
    const to = Date.parse("2026-11-02T00:00:00Z");
    expect(analyticsRange(Date.parse("2026-11-01T23:30:00Z"), 42)).toEqual({ from, to });
    expect(analyticsRange(Date.parse("2026-11-01T00:30:00Z"), 42)).toEqual({ from, to });
  });
  it("includes the current UTC Monday week without requesting a thirteenth bucket", () => {
    expect(spendRange(Date.parse("2026-12-06T23:30:00Z"), 12)).toEqual({
      from: Date.parse("2026-09-14T00:00:00Z"),
      to: Date.parse("2026-12-07T00:00:00Z"),
    });
  });
  it("distinguishes unavailable metrics and financial breakdowns from known zero", () => {
    expect(formatMetric(null)).toBe("—");
    expect(formatMetric(0)).toBe("0");
    expect(formatAmount(null, "usd")).toBe("—");
    expect(formatAmount(0, "usd")).toBe("$0");
    expect(freshnessLabel(null, 0)).toBe("No metrics collected yet");
    expect(freshnessLabel(0, 7_200_000)).toBe("Updated 2 hours ago");
  });
});
