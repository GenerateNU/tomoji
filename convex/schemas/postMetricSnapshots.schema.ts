import { defineTable } from "convex/server";
import { v } from "convex/values";

/** Observed cumulative analytics counters; missing fields were not measured in this reading. */
export const postMetricCounters = v.object({
  views: v.optional(v.number()),
  likes: v.optional(v.number()),
  comments: v.optional(v.number()),
  reposts: v.optional(v.number()),
  quotes: v.optional(v.number()),
});

/** Analytics history is separate from immutable view evidence used to settle earnings. */
export const postMetricSnapshotsTable = defineTable({
  postId: v.id("posts"),
  observedAt: v.number(),
  sourceKey: v.string(),
  receivedAt: v.number(),
  ...postMetricCounters.fields,
})
  .index("by_postId_and_observedAt", ["postId", "observedAt"])
  .index("by_postId_and_sourceKey", ["postId", "sourceKey"]);
