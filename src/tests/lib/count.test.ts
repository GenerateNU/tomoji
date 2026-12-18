import { describe, expect, test } from "vitest";
import { formatCount } from "@/lib/count";

describe("formatCount", () => {
  test("leaves small tallies alone", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(1)).toBe("1");
    expect(formatCount(999)).toBe("999");
  });

  test("shortens thousands and millions, lowercased", () => {
    expect(formatCount(1_000)).toBe("1k");
    expect(formatCount(12_400)).toBe("12.4k");
    expect(formatCount(1_200_000)).toBe("1.2m");
  });

  test("keeps at most one decimal, so a tile never wraps", () => {
    expect(formatCount(12_456)).toBe("12.5k");
  });
});
