import { describe, expect, test } from "vitest";
import {
  ACTIVITY_DAYS,
  ACTIVITY_WEEKS,
  activityCsv,
  activityGrid,
  activityAveragePerPost,
  activityTotal,
  activityWindow,
  WEEKDAYS,
} from "@/features/profile/lib/view-activity";

// A Wednesday, mid-afternoon UTC.
const now = Date.UTC(2026, 11, 2, 15, 30);

describe("activityWindow", () => {
  test("covers 24 Monday-aligned weeks ending with this week", () => {
    const window = activityWindow(now, "UTC");

    expect(window.dates).toHaveLength(ACTIVITY_DAYS);
    expect(window.dates[0]).toBe("2026-06-22");
    expect(new Date(`${window.dates[0]}T12:00:00Z`).getUTCDay()).toBe(1);
    // The grid runs to the Sunday of the current week, past today.
    expect(window.dates.at(-1)).toBe("2026-12-06");
    expect(window.dates).toContain("2026-12-02");
  });

  test("ends at the start of tomorrow, so the argument holds still all day", () => {
    const morning = activityWindow(Date.UTC(2026, 11, 2, 1), "UTC");
    const evening = activityWindow(Date.UTC(2026, 11, 2, 23), "UTC");

    expect(morning).toEqual(evening);
    expect(morning.to).toBe(Date.UTC(2026, 11, 3));
  });

  test("cuts the window on the caller's own midnights", () => {
    // 15:30 UTC Wednesday is already Thursday in Sydney, so its grid runs a day on.
    const utc = activityWindow(now, "UTC");
    const sydney = activityWindow(now, "Australia/Sydney");

    expect(sydney.dates).toContain("2026-12-03");
    expect(sydney.from).toBe(Date.UTC(2026, 5, 21, 14)); // 22 June 00:00 AEST
    expect(utc.from).toBe(Date.UTC(2026, 5, 22));
  });

  test("starts each day at local midnight across a daylight-saving shift", () => {
    // New York leaves DST on 1 November 2026: midnight moves from UTC-4 to UTC-5.
    const beforeShift = activityWindow(Date.UTC(2026, 9, 20, 15), "America/New_York");
    const afterShift = activityWindow(Date.UTC(2026, 10, 20, 15), "America/New_York");

    expect(new Date(beforeShift.to).getUTCHours()).toBe(4);
    expect(new Date(afterShift.to).getUTCHours()).toBe(5);
  });

  test("spans no more than the window the backend accepts", () => {
    for (const zone of ["UTC", "Australia/Sydney", "America/New_York", "Europe/London"]) {
      const window = activityWindow(now, zone);
      expect(window.to - window.from).toBeLessThanOrEqual(169 * 86_400_000);
      expect(window.to).toBeGreaterThan(window.from);
    }
  });
});

describe("activityGrid", () => {
  const window = activityWindow(now, "UTC");

  test("places a day at its weekday row and week column", () => {
    // 2026-06-22 is the first Monday, so it is row 0, column 0.
    const grid = activityGrid(window, [
      { date: "2026-06-22", postsMeasured: 4, newViews: 40 },
      { date: "2026-06-28", postsMeasured: 1, newViews: 7 },
      { date: "2026-06-29", postsMeasured: 3, newViews: 9 },
    ]);

    expect(grid.values[0][0]).toBe(10);
    // The 28th is the Sunday that closes the first week.
    expect(grid.values[6][0]).toBe(7);
    // The 29th is the Monday that opens the second.
    expect(grid.values[0][1]).toBe(3);
  });

  test("shades the average per post, not the day's total", () => {
    // Two days with identical totals but different numbers of posts behind
    // them: the one spread over fewer posts is the stronger day.
    const grid = activityGrid(window, [
      { date: "2026-06-22", postsMeasured: 10, newViews: 500 },
      { date: "2026-06-23", postsMeasured: 2, newViews: 500 },
    ]);

    expect(grid.values[0][0]).toBe(50);
    expect(grid.values[1][0]).toBe(250);
  });

  test("is a full grid of nulls when nothing was read", () => {
    const grid = activityGrid(window, []);

    expect(grid.rows).toEqual(WEEKDAYS);
    expect(grid.values).toHaveLength(7);
    expect(grid.values.every((row) => row.length === ACTIVITY_WEEKS)).toBe(true);
    expect(grid.values.flat().every((value) => value === null)).toBe(true);
    expect(grid.thresholds).toBeUndefined();
  });

  test("tells a day with no reading apart from one that brought no views", () => {
    const grid = activityGrid(window, [{ date: "2026-06-22", postsMeasured: 2, newViews: 0 }]);

    expect(grid.values[0][0]).toBe(0);
    expect(grid.values[1][0]).toBe(null);
  });

  test("labels a column only where its month starts", () => {
    const grid = activityGrid(window, []);

    expect(grid.columns[0]).toBe("Jun");
    expect(grid.columns.filter(Boolean).length).toBeLessThan(ACTIVITY_WEEKS);
    // The last week opens on 30 November, so no column opens in December even
    // though the grid runs into it.
    expect(grid.columns.filter(Boolean)).toEqual(["Jun", "Jul", "Aug", "Sep", "Oct", "Nov"]);
    expect(grid.columnNames[0]).toBe("Week of Mon, Jun 22, 2026");
  });

  test("derives cut points from the averages, not the totals", () => {
    // Totals rise 40, 80, 120, 160 while the posts behind them rise too, so
    // every day averages the same and the cut points collapse onto it.
    const days = [4, 8, 12, 16].map((posts, index) => ({
      date: window.dates[index],
      postsMeasured: posts,
      newViews: posts * 10,
    }));

    expect(activityGrid(window, days).thresholds).toEqual([10, 10, 10]);
  });
});

describe("activityCsv", () => {
  test("exports one row per measured day with its average", () => {
    const csv = activityCsv([
      { date: "2026-12-01", postsMeasured: 4, newViews: 10 },
      { date: "2026-12-02", postsMeasured: 3, newViews: 10 },
    ]);

    expect(csv.split("\n")).toEqual([
      "date,posts_measured,total_new_views,average_new_views",
      "2026-12-01,4,10,2.5",
      "2026-12-02,3,10,3.33",
    ]);
  });

  test("still carries its header when nothing was measured", () => {
    expect(activityCsv([])).toBe("date,posts_measured,total_new_views,average_new_views");
  });
});

describe("activityTotal", () => {
  test("adds up every measured day", () => {
    expect(
      activityTotal([
        { date: "2026-12-01", postsMeasured: 1, newViews: 10 },
        { date: "2026-12-02", postsMeasured: 1, newViews: 5 },
      ]),
    ).toBe(15);
  });
});

describe("activityAveragePerPost", () => {
  test("weighs every measured day the same, however many posts it read", () => {
    const days = [
      { date: "2026-12-01", postsMeasured: 100, newViews: 1_000 },
      { date: "2026-12-02", postsMeasured: 1, newViews: 30 },
    ];

    // Dividing the totals would give 1030/101, about 10, letting the busier day
    // speak for both. Each day averages 10 and 30, so the answer is 20.
    expect(activityAveragePerPost(days)).toBe(20);
  });

  test("is zero when nothing was measured", () => {
    expect(activityAveragePerPost([])).toBe(0);
  });
});
