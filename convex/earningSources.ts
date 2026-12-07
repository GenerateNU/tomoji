import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import {
  confirmedRemoval,
  postReadOutcomes,
  postRemovalEvidence,
  postViewObservation,
  recordPostReadOutcomes,
  recordPostRemoval,
  recordPostViewSnapshot,
} from "./models/earningSources";
import schema from "./schema";

/** Trusted metric ingestion: caller supplies the actual observation time, not delivery time. */
export const recordViews = internalMutation({
  args: postViewObservation.fields,
  returns: schema.doc("postViewSnapshots"),
  handler: async (ctx, args) => await recordPostViewSnapshot(ctx, args),
});

/** Tracks absences from X and names the posts that have been gone long enough to act on. */
export const recordReadOutcomes = internalMutation({
  args: postReadOutcomes.fields,
  returns: v.array(confirmedRemoval),
  handler: async (ctx, args) => await recordPostReadOutcomes(ctx, args),
});

/** A confirmed removal ends future accrual; temporary request failures are not evidence. */
export const recordRemoval = internalMutation({
  args: postRemovalEvidence.fields,
  returns: schema.doc("posts"),
  handler: async (ctx, args) => await recordPostRemoval(ctx, args),
});
