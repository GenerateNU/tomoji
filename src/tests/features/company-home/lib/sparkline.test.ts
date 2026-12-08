import { describe, expect, test } from "vitest";
import { MIN_SPARKLINE_POINTS, sparklineDomain } from "@/features/company-home/lib/sparkline";

describe("sparklineDomain", () => {
  test("uses the values themselves once they span enough of the peak", () => {
    expect(sparklineDomain([100, 200])).toEqual({ min: 100, max: 200 });
  });

  test("pads a near-flat series so a fractional move is not drawn as a cliff", () => {
    // The company home case: two readings 0.17% apart were filling the card.
    const { min, max } = sparklineDomain([7_812_668, 7_826_142]);
    const drawn = (7_826_142 - 7_812_668) / (max - min);
    expect(drawn).toBeLessThan(0.05);
    expect(min).toBeLessThan(7_812_668);
    expect(max).toBeGreaterThan(7_826_142);
  });

  test("keeps the padded window centred on the values", () => {
    const { min, max } = sparklineDomain([1_000, 1_001]);
    expect((min + max) / 2).toBeCloseTo(1_000.5, 6);
  });

  test("never returns an empty range, so a flat series still divides", () => {
    for (const values of [[0], [0, 0], [5, 5]]) {
      const { min, max } = sparklineDomain(values);
      expect(max).toBeGreaterThan(min);
    }
  });

  test("ignores sign flips by scaling off the larger magnitude", () => {
    const { min, max } = sparklineDomain([-50, -49]);
    expect(max - min).toBeGreaterThan(1);
  });

  test("asks for more than two points before drawing a line", () => {
    expect(MIN_SPARKLINE_POINTS).toBeGreaterThan(2);
  });
});
