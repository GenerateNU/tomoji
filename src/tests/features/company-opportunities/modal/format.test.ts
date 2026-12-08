import { describe, expect, it } from "vitest";
import {
  formatCompactAgo,
  formatModalDate,
} from "@/features/company-opportunities/modal/lib/format";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const now = Date.UTC(2026, 10, 26, 12);

describe("formatCompactAgo", () => {
  it("says just now under a minute, and for a future timestamp", () => {
    expect(formatCompactAgo(now - 59_000, now)).toBe("just now");
    expect(formatCompactAgo(now + HOUR, now)).toBe("just now");
  });

  it("uses the largest unit that fits", () => {
    expect(formatCompactAgo(now - 5 * MINUTE, now)).toBe("5m ago");
    expect(formatCompactAgo(now - 3 * HOUR, now)).toBe("3h ago");
    expect(formatCompactAgo(now - 4 * DAY, now)).toBe("4d ago");
    expect(formatCompactAgo(now - 14 * DAY, now)).toBe("2w ago");
    expect(formatCompactAgo(now - 90 * DAY, now)).toBe("3mo ago");
    expect(formatCompactAgo(now - 400 * DAY, now)).toBe("1y ago");
  });
});

describe("formatModalDate", () => {
  it("writes the month out with a four-digit year", () => {
    expect(formatModalDate(new Date(2026, 10, 26, 12).getTime())).toBe("Nov 26, 2026");
  });
});
