import { describe, expect, it } from "vitest";
import { freshnessLabel } from "@/features/campaigns/analytics/data";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const UPDATED_AT = Date.UTC(2026, 11, 5, 12);

describe("Analytics freshness labels", () => {
  it.each([
    [0, "just now"],
    [10 * MINUTE - 1, "just now"],
    [10 * MINUTE, "10 mins ago"],
    [20 * MINUTE - 1, "10 mins ago"],
    [20 * MINUTE, "20 mins ago"],
    [30 * MINUTE, "30 mins ago"],
    [40 * MINUTE, "40 mins ago"],
    [50 * MINUTE, "50 mins ago"],
    [HOUR - 1, "50 mins ago"],
    [HOUR, "1 hour ago"],
    [2 * HOUR - 1, "1 hour ago"],
    [2 * HOUR, "2 hours ago"],
    [23 * HOUR, "23 hours ago"],
    [DAY - 1, "23 hours ago"],
    [DAY, "1 day ago"],
    [2 * DAY, "2 days ago"],
    [7 * DAY - 1, "6 days ago"],
    [7 * DAY, "1 week ago"],
    [14 * DAY - 1, "1 week ago"],
    [14 * DAY, "2 weeks ago"],
    [30 * DAY - 1, "4 weeks ago"],
    [30 * DAY, "1 month ago"],
    [60 * DAY - 1, "1 month ago"],
    [60 * DAY, "2 months ago"],
    [365 * DAY - 1, "12 months ago"],
    [365 * DAY, "1 year ago"],
    [730 * DAY - 1, "1 year ago"],
    [730 * DAY, "2 years ago"],
  ])("shows %s elapsed milliseconds as Updated %s", (elapsed, expected) => {
    expect(freshnessLabel(UPDATED_AT, UPDATED_AT + elapsed)).toBe(`Updated ${expected}`);
  });

  it("preserves the no-observation state and tolerates a client clock behind the reading", () => {
    expect(freshnessLabel(null, UPDATED_AT)).toBe("No metrics collected yet");
    expect(freshnessLabel(UPDATED_AT, UPDATED_AT - MINUTE)).toBe("Updated just now");
  });

  it.each([
    [1, "1st"],
    [2, "2nd"],
    [3, "3rd"],
    [4, "4th"],
    [11, "11th"],
    [12, "12th"],
    [13, "13th"],
    [21, "21st"],
    [22, "22nd"],
    [23, "23rd"],
    [31, "31st"],
  ])("shows the last collected date for closed campaigns on January %s", (day, ordinal) => {
    const collectedAt = Date.UTC(2026, 0, day, 0, 30);
    const expected = `Updated last at January ${ordinal} 2026`;
    expect(freshnessLabel(collectedAt, UPDATED_AT, true)).toBe(expected);
    expect(freshnessLabel(collectedAt, UPDATED_AT + 730 * DAY, true)).toBe(expected);
  });

  it("does not invent a last-updated date when a closed campaign has no observations", () => {
    expect(freshnessLabel(null, UPDATED_AT, true)).toBe("No metrics collected yet");
  });
});
