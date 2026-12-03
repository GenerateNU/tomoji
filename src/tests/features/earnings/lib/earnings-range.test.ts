import { describe, expect, it } from "vitest";
import { formatChange, lastDaysStarts } from "@/features/earnings/lib/earnings-range";

describe("lastDaysStarts", () => {
  // Local dates, so the test holds in any timezone.
  it("starts the window at local midnight `days` ago, and the one before it", () => {
    const now = new Date(2026, 11, 2, 19, 15);
    expect(lastDaysStarts(30, now)).toEqual({
      from: new Date(2026, 10, 2).getTime(),
      previousFrom: new Date(2026, 9, 3).getTime(),
    });
  });

  // Counting calendar days, not 24-hour blocks, keeps midnight across a DST change.
  it("lands on midnight even across a daylight-saving change", () => {
    const { from, previousFrom } = lastDaysStarts(30, new Date(2026, 3, 1, 12));
    expect(new Date(from).getHours()).toBe(0);
    expect(new Date(previousFrom).getHours()).toBe(0);
  });
});

describe("formatChange", () => {
  it("signs a rise with + and keeps one decimal", () => {
    expect(formatChange(423.94)).toEqual({ text: "+423.9%", direction: "up" });
  });

  // A true minus sign, not a hyphen, so it reads as negative and lines up with +.
  it("signs a fall with a minus sign", () => {
    expect(formatChange(-47.35)).toEqual({ text: "−47.4%", direction: "down" });
  });

  it("treats no change as up", () => {
    expect(formatChange(0)).toEqual({ text: "+0%", direction: "up" });
  });

  it("groups thousands", () => {
    expect(formatChange(18_138.3)).toEqual({ text: "+18,138.3%", direction: "up" });
  });
});
