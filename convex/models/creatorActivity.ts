import { v, type Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";

const DAY = 86_400_000;
/**
 * 24 weeks of 7 days: the widest grid the profile draws. The window itself may
 * run up to a day longer, since a caller aligning it to local midnights crosses
 * daylight-saving shifts.
 */
export const MAX_ACTIVITY_DAYS = 168;
const MAX_SPAN = (MAX_ACTIVITY_DAYS + 1) * DAY;
// Shared read budget, the same shape the company dashboard uses. A creator with
// more history than this gets a partial answer rather than a failed query.
const POST_LIMIT = 200;
const SNAPSHOT_LIMIT = 2_000;

/** A day that had at least one view reading. Days with none are left out. */
export const viewActivityDay = v.object({
  // "2026-12-06", the calendar date in the caller's own time zone.
  date: v.string(),
  postsMeasured: v.number(),
  newViews: v.number(),
});

export const viewActivity = v.object({
  days: v.array(viewActivityDay),
  // True when the read budget ran out, so the figures understate the real ones.
  isPartial: v.boolean(),
});
export type ViewActivity = Infer<typeof viewActivity>;

/** Caller-selected window in Unix milliseconds, with the zone its days are cut on. */
export const viewActivityRange = v.object({
  from: v.number(),
  to: v.number(),
  // IANA name, e.g. "Australia/Sydney". Readings land at whatever instant the
  // sync happened, so which calendar day one falls on is the caller's to decide.
  timeZone: v.string(),
});
export type ViewActivityRange = Infer<typeof viewActivityRange>;

function requireRange({ from, to, timeZone }: ViewActivityRange): Intl.DateTimeFormat {
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    to <= from ||
    to - from > MAX_SPAN
  ) {
    throw apiError("invalid_state", { reason: "activity_range_invalid" });
  }
  try {
    // en-CA renders "2026-12-06", which sorts as it reads.
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    throw apiError("invalid_state", { reason: "activity_time_zone_invalid" });
  }
}

/**
 * Daily view accrual across a creator's posts: how many new views each calendar
 * day brought, and how many of their posts were read that day.
 *
 * Accrual is the rise between consecutive readings of the same post, so a day's
 * figure depends on when the sync ran, not on a fixed hour. A reading that goes
 * backwards contributes nothing rather than a negative, matching how earnings
 * treat a regressed count.
 *
 * Only days with a reading are returned. A day missing from the result had no
 * reading at all, which is not the same as a day that brought no new views.
 */
export async function getCreatorViewActivity(
  ctx: QueryCtx,
  creatorId: Id<"creators">,
  range: ViewActivityRange,
): Promise<ViewActivity> {
  const dateOf = requireRange(range);
  const posts = await ctx.db
    .query("posts")
    .withIndex("by_creatorId_and_isActive_and_postedAt", (q) =>
      q.eq("creatorId", creatorId).eq("isActive", true),
    )
    .take(POST_LIMIT + 1);
  let isPartial = posts.length > POST_LIMIT;
  let remaining = SNAPSHOT_LIMIT;

  const totals = new Map<string, { postsMeasured: Set<Id<"posts">>; newViews: number }>();
  const counted = posts.slice(0, POST_LIMIT).filter((post) => post.isVerified);
  for (const [index, post] of counted.entries()) {
    const baseline = await ctx.db
      .query("postViewSnapshots")
      .withIndex("by_postId_and_observedAt", (q) =>
        q.eq("postId", post._id).lt("observedAt", range.from),
      )
      .order("desc")
      .first();
    const readings = await ctx.db
      .query("postViewSnapshots")
      .withIndex("by_postId_and_observedAt", (q) =>
        q.eq("postId", post._id).gte("observedAt", range.from).lt("observedAt", range.to),
      )
      .take(remaining + 1);
    if (readings.length > remaining) isPartial = true;
    const inBudget = readings.slice(0, remaining);
    remaining -= inBudget.length;

    // The first reading in range accrues from the last one before it. Without a
    // baseline there is nothing to measure against, so it opens the series.
    let previous = baseline?.views;
    for (const reading of inBudget) {
      const date = dateOf.format(new Date(reading.observedAt));
      const day = totals.get(date) ?? { postsMeasured: new Set<Id<"posts">>(), newViews: 0 };
      day.postsMeasured.add(post._id);
      if (previous !== undefined) day.newViews += Math.max(0, reading.views - previous);
      totals.set(date, day);
      previous = reading.views;
    }
    // Out of budget with posts still unread: say so rather than imply zero.
    if (remaining === 0) {
      isPartial ||= index < counted.length - 1;
      break;
    }
  }

  return {
    days: [...totals]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, day]) => ({
        date,
        postsMeasured: day.postsMeasured.size,
        newViews: day.newViews,
      })),
    isPartial,
  };
}
