import { describe, expect, it } from "vitest";
import { companyAnalyticsPeriod } from "@/features/company-analytics/period";

describe("company analytics periods", () => {
  const now = Date.parse("2026-12-06T23:59:00Z");

  it("includes the current UTC week starting Monday", () => {
    expect(companyAnalyticsPeriod("week", now)).toEqual({
      from: Date.parse("2026-11-30T00:00:00Z"),
      to: Date.parse("2026-12-07T00:00:00Z"),
    });
    expect(companyAnalyticsPeriod("week", Date.parse("2026-12-07T00:00:00Z")).from).toBe(
      Date.parse("2026-12-07T00:00:00Z"),
    );
  });

  it("includes the current calendar month and all retained history respectively", () => {
    expect(companyAnalyticsPeriod("month", now).from).toBe(Date.parse("2026-12-01T00:00:00Z"));
    expect(companyAnalyticsPeriod("all", now)).toEqual({
      from: null,
      to: Date.parse("2026-12-07T00:00:00Z"),
    });
  });

  it("keeps query boundaries stable during the day and rolls over across years", () => {
    expect(companyAnalyticsPeriod("week", now)).toEqual(
      companyAnalyticsPeriod("week", Date.parse("2026-12-06T00:01:00Z")),
    );
    expect(companyAnalyticsPeriod("month", Date.parse("2027-01-01T00:00:00Z"))).toEqual({
      from: Date.parse("2027-01-01T00:00:00Z"),
      to: Date.parse("2027-01-02T00:00:00Z"),
    });
  });
});
