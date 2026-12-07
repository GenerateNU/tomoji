import { FOLLOWER_RANGES, type FollowerRange } from "@convex/models/followerRanges";

export type { FollowerRange };

export const FOLLOWER_RANGE_OPTIONS = FOLLOWER_RANGES.map((entry) => ({
  value: entry.name,
  label: entry.label,
}));

/**
 * A select's loose `string | null` narrowed to a range the server will accept,
 * or `""` when nothing is chosen. Narrowing against the list rather than
 * casting means an option that stops existing reads as unset instead of
 * reaching the mutation and failing there.
 */
export function toFollowerRange(value: string | null): FollowerRange | "" {
  return FOLLOWER_RANGES.find((entry) => entry.name === value)?.name ?? "";
}

/** The label for a chosen range, or null when nothing is chosen yet. */
export function followerRangeLabel(value: FollowerRange | ""): string | null {
  return FOLLOWER_RANGE_OPTIONS.find((option) => option.value === value)?.label ?? null;
}
