import { describe, expect, test } from "vitest";
import { heatStep, quartileThresholds, thresholdStep } from "@/components/charts/paths";

describe("quartileThresholds", () => {
  test("splits the days that saw something into four roughly even steps", () => {
    const values = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    const thresholds = quartileThresholds(values);
    expect(thresholds).toBeDefined();

    const steps = values.map((value) => thresholdStep(value, thresholds!));
    expect(steps).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });

  test("keeps ordinary days readable next to one exceptional one", () => {
    const values = [10, 12, 14, 16, 5_000];
    const thresholds = quartileThresholds(values)!;

    // Against quarters of the maximum every ordinary day collapses onto step 1.
    expect(values.map((value) => heatStep(value, 5_000))).toEqual([1, 1, 1, 1, 4]);
    expect(values.map((value) => thresholdStep(value, thresholds))).toEqual([1, 2, 3, 4, 4]);
  });

  test("leaves zero days unshaded whatever the cut points", () => {
    expect(thresholdStep(0, [1, 2, 3])).toBe(0);
    expect(thresholdStep(-5, [1, 2, 3])).toBe(0);
  });

  test("declines to split too few days, leaving the caller on the maximum scale", () => {
    expect(quartileThresholds([5, 9, 40])).toBeUndefined();
    expect(quartileThresholds([0, 0, 0, 0, 0])).toBeUndefined();
    expect(quartileThresholds([])).toBeUndefined();
  });

  test("ignores days that saw nothing when placing the cut points", () => {
    const withZeroes = quartileThresholds([0, 0, 0, 0, 4, 8, 12, 16]);

    expect(withZeroes).toEqual(quartileThresholds([4, 8, 12, 16]));
  });
});
