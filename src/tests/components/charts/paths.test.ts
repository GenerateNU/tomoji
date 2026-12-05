import { describe, expect, it } from "vitest";
import { chartPosition, chartSegments } from "@/components/charts/paths";

it("places sparse observations by elapsed time rather than equal spacing", () => {
  const times = [100, 110, 200];
  expect(times.map((_, index) => chartPosition(index, times.length, times))).toEqual([0, 10, 100]);
  expect(chartPosition(0, 1, [100])).toBe(50);
  expect(chartPosition(1, 3)).toBe(50);
});

describe("chartSegments", () => {
  it("preserves time positions and never joins observations across missing data", () => {
    expect(
      chartSegments(
        [10, 20, null, 40, null, 60, 70],
        (index) => index * 10,
        (n) => n,
      ),
    ).toEqual([
      {
        start: 0,
        points: [
          [0, 10],
          [10, 20],
        ],
      },
      { start: 3, points: [[30, 40]] },
      {
        start: 5,
        points: [
          [50, 60],
          [60, 70],
        ],
      },
    ]);
  });

  it("keeps true zero values and safely handles an entirely missing history", () => {
    expect(
      chartSegments(
        [null, null],
        (i) => i,
        (n) => n,
      ),
    ).toEqual([]);
    expect(
      chartSegments(
        [null, 0, null],
        (i) => i,
        (n) => n,
      ),
    ).toEqual([{ start: 1, points: [[1, 0]] }]);
  });
});
