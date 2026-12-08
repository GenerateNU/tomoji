import { describe, expect, test } from "vitest";
import { SIGNUP_WEEKS, signupWindowStart, weekLabels } from "@/features/operator/lib/analytics";

const WEEK_MS = 7 * 86_400_000;
// A Wednesday, mid-afternoon in whatever zone the test machine keeps.
const now = new Date(2026, 11, 2, 15, 30).getTime();

describe("signupWindowStart", () => {
  test("puts the current week on a Monday at midnight", () => {
    const thisWeek = new Date(signupWindowStart(now) + (SIGNUP_WEEKS - 1) * WEEK_MS);

    expect(thisWeek.getDay()).toBe(1);
    expect([thisWeek.getHours(), thisWeek.getMinutes(), thisWeek.getSeconds()]).toEqual([0, 0, 0]);
  });

  test("leaves the current week as the last of SIGNUP_WEEKS", () => {
    const elapsed = now - signupWindowStart(now);

    expect(elapsed).toBeGreaterThanOrEqual((SIGNUP_WEEKS - 1) * WEEK_MS);
    expect(elapsed).toBeLessThan(SIGNUP_WEEKS * WEEK_MS);
  });

  test("holds still all day, so the page doesn't requery as it sits open", () => {
    const morning = signupWindowStart(new Date(2026, 11, 2, 0, 5).getTime());
    const evening = signupWindowStart(new Date(2026, 11, 2, 23, 55).getTime());

    expect(morning).toBe(evening);
  });

  test("counts a Monday as the start of its own week", () => {
    const monday = new Date(2026, 11, 7, 9).getTime();

    expect(signupWindowStart(monday)).toBe(
      new Date(2026, 11, 7).getTime() - (SIGNUP_WEEKS - 1) * WEEK_MS,
    );
  });
});

describe("weekLabels", () => {
  test("names every third week and leaves the rest blank", () => {
    const start = signupWindowStart(now);
    const weeks = Array.from({ length: SIGNUP_WEEKS }, (_, index) => ({
      startsAt: start + index * WEEK_MS,
    }));

    const labels = weekLabels(weeks);

    expect(labels).toHaveLength(SIGNUP_WEEKS);
    expect(labels.filter((label) => label !== "")).toHaveLength(4);
    expect(labels[0]).toBe(
      new Date(start).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      }),
    );
    expect(labels[1]).toBe("");
  });

  test("names the Monday even where a fixed week drifts across a clock change", () => {
    const monday = new Date(2026, 2, 16).getTime();
    const named = weekLabels([{ startsAt: monday }]);

    expect(weekLabels([{ startsAt: monday - 3_600_000 }])).toEqual(named);
    expect(weekLabels([{ startsAt: monday + 3_600_000 }])).toEqual(named);
  });

  test("returns nothing for no weeks", () => {
    expect(weekLabels([])).toEqual([]);
  });
});
