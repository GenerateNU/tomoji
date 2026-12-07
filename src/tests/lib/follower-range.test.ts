import { describe, expect, test } from "vitest";
import { FOLLOWER_RANGES } from "@convex/models/followerRanges";
import { FOLLOWER_RANGE_OPTIONS, toFollowerRange } from "@/lib/follower-range";

describe("toFollowerRange", () => {
  test("keeps a range the server accepts", () => {
    expect(toFollowerRange("10k-50k")).toBe("10k-50k");
  });

  test("reads nothing chosen as unset", () => {
    expect(toFollowerRange(null)).toBe("");
    expect(toFollowerRange("")).toBe("");
  });

  test("reads a value outside the list as unset rather than passing it on", () => {
    // The select's own type is a loose string. Anything the mutation would
    // reject has to stop here, not reach it.
    expect(toFollowerRange("1m-plus")).toBe("");
  });
});

test("every range is offered, in ascending order", () => {
  expect(FOLLOWER_RANGE_OPTIONS.map((option) => option.value)).toEqual(
    FOLLOWER_RANGES.map((entry) => entry.name),
  );
});
