import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import {
  authedQuery,
  requireCallerViewer,
  companyMutation,
  companyQuery,
  creatorMutation,
} from "./lib/functions";
import { requireOwnedOpportunity } from "./models/opportunities";
import { requireCallerCreatorId } from "./models/users";
import {
  createSubmission,
  listSubmissions,
  requireSubmission,
  reviewSubmission,
  submissionDraft,
  submissionReview,
  submissionView,
} from "./models/submissions";
import schema from "./schema";
import {
  listOpportunitySubmissionQueue,
  listSubmissionQueue,
  submissionQueue,
} from "./models/submissionQueue";

/**
 * Submits a draft for one deliverable of the caller's own active assignment.
 * Each deliverable is reviewed on its own: one being pending or approved doesn't
 * block the others. Supply a completed owned video, a caption, or both.
 * AI drafts snapshot confirmed criteria and start background review when enabled.
 *
 * @throws `not_found` if the assignment doesn't exist or isn't the caller's, or
 * the deliverable isn't one of the assignment's opportunity.
 * @throws `invalid_state` if the assignment isn't active, a draft for that
 * deliverable is already approved, a draft field is blank or too long, or the
 * video is incomplete, or an AI draft has no confirmed criteria.
 * @throws `conflict` if a draft for that deliverable is already pending review.
 * @returns the new submission's id.
 */
export const create = creatorMutation({
  args: submissionDraft.fields,
  returns: v.id("submissions"),
  handler: async (ctx, args) => {
    const creatorId = await requireCallerCreatorId(ctx, ctx.user);
    return await createSubmission(ctx, creatorId, args);
  },
});

/**
 * Reviews a pending submission from the caller's company. Any company user in
 * that company can review. Reviews are final. A blank note on an approval is
 * stored as no note.
 *
 * @throws `not_found` if the submission doesn't exist or isn't the company's.
 * @throws `invalid_state` if it was already reviewed, the assignment isn't
 * active, automation is processing, the note on a change request is blank, or the note is too long.
 * @returns the reviewed submission.
 */
export const review = companyMutation({
  args: {
    submissionId: v.id("submissions"),
    review: submissionReview,
  },
  returns: schema.doc("submissions"),
  handler: async (ctx, args) => {
    return await reviewSubmission(ctx, ctx.membership, args.submissionId, args.review);
  },
});

/**
 * Returns one submission, plus `closedWithoutReview`: `true` if it's still
 * pending but its assignment was completed or cancelled.
 * Creators see their own, without reviewer IDs; company users see their company's
 * and operators see any.
 *
 * @throws `not_found` if it doesn't exist or isn't the caller's.
 */
export const get = authedQuery({
  args: { submissionId: v.id("submissions") },
  returns: submissionView,
  handler: async (ctx, args) => {
    const viewer = await requireCallerViewer(ctx, ctx.user);
    return await requireSubmission(ctx, viewer, args.submissionId);
  },
});

/**
 * Lists the drafts for one deliverable of an assignment, newest first, with
 * cursor pagination. Each row is what `get` returns to the same caller.
 *
 * @throws `not_found` if the assignment doesn't exist or isn't the caller's, or
 * the deliverable isn't one of its opportunity's.
 */
export const list = authedQuery({
  args: {
    assignmentId: v.id("assignments"),
    deliverableId: v.id("deliverables"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(submissionView),
  handler: async (ctx, args) => {
    const viewer = await requireCallerViewer(ctx, ctx.user);
    return await listSubmissions(
      ctx,
      viewer,
      args.assignmentId,
      args.deliverableId,
      args.paginationOpts,
    );
  },
});

/** Lists the latest drafts that belong to the caller's company's assignments. */
export const listCompanyQueue = companyQuery({
  args: {},
  returns: submissionQueue,
  handler: async (ctx) => await listSubmissionQueue(ctx, ctx.membership.companyId),
});

/**
 * The same latest drafts, for one of the caller's company's opportunities. Use
 * this rather than filtering `listCompanyQueue`, which reads only the company's
 * newest assignments and so can leave an opportunity's drafts out entirely.
 *
 * @throws `not_found` if the opportunity doesn't exist or isn't the caller's.
 */
export const listOpportunityQueue = companyQuery({
  args: { opportunityId: v.id("opportunities") },
  returns: submissionQueue,
  handler: async (ctx, { opportunityId }) => {
    await requireOwnedOpportunity(ctx, ctx.membership, opportunityId);
    return await listOpportunitySubmissionQueue(ctx, ctx.membership.companyId, opportunityId);
  },
});
