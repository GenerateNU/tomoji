import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import { analyticsCollectionEndsAt } from "../lib/metricCollection";
import { requireCampaign } from "./campaigns";
import { campaignJoins, postIdentity, postMoney, toPostRow } from "./campaignAnalytics";
import {
  analyticsHistoryWindow,
  getPostMetricHistory,
  requireAnalyticsRange,
} from "./campaignAnalyticsHistory";
import type { PostDetail, PostLookup } from "./campaignAnalyticsValidators";
import { requireEarningsDetails } from "./earningsHistory";

/** Opening a post never initializes earnings, refreshes X, or changes financial records. */
export async function getCampaignAnalyticsPost(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  companyRole: Doc<"companyUsers">["role"],
  args: PostLookup,
): Promise<PostDetail> {
  const campaign = await requireCampaign(ctx, args.campaignId, companyId);
  requireAnalyticsRange(args);
  const post = await ctx.db.get("posts", args.postId);
  if (post === null || post.campaignId !== args.campaignId || !post.isActive || !post.isVerified)
    throw apiError("not_found", { resource: "post" });
  const joins = campaignJoins(ctx, companyId, args.campaignId);
  const identity = await postIdentity(ctx, post, joins);
  const [{ money, isPartial }, history, row] = await Promise.all([
    postMoney(ctx, companyId, args.campaignId, post._id),
    getPostMetricHistory(
      ctx,
      post,
      args,
      analyticsHistoryWindow(post, identity.assignment, campaign),
    ),
    toPostRow(ctx, post, joins),
  ]);
  const assignment = identity.assignment;
  const deliverable = identity.deliverable;
  const agreement =
    assignment && deliverable
      ? await ctx.db
          .query("deliverableEarnings")
          .withIndex("by_assignmentId_and_deliverableId", (q) =>
            q.eq("assignmentId", assignment._id).eq("deliverableId", deliverable._id),
          )
          .unique()
      : null;
  const visibleAgreement =
    agreement?.companyId === companyId &&
    agreement.campaignId === args.campaignId &&
    agreement.creatorId === assignment?.creatorId
      ? agreement
      : null;
  const earnings =
    visibleAgreement && assignment && deliverable
      ? await requireEarningsDetails(
          ctx,
          { role: "company", companyId },
          { assignmentId: assignment._id, deliverableId: deliverable._id },
        )
      : null;
  return {
    ...row,
    ...money,
    caption: identity.submission?.caption ?? null,
    mediaId: identity.submission?.mediaId ?? null,
    fixedFeeAmount: earnings?.fixedFeeCents ?? assignment?.fixedFeeCents ?? null,
    cpmRateAmount: earnings?.cpmRateCents ?? assignment?.cpmRateCents ?? null,
    paymentCapAmount: earnings?.paymentCapCents ?? assignment?.paymentCapCents ?? null,
    trackingStartedAt: post.firstVerifiedAt ?? null,
    trackingEndsAt: analyticsCollectionEndsAt(post, assignment, campaign),
    trackingStopped:
      campaign.status === "closed" ||
      campaign.status === "draft" ||
      post.removedAt !== undefined ||
      assignment === null ||
      assignment.status === "cancelled",
    canOpenDispute: companyRole === "admin" && assignment !== null && identity.submission !== null,
    canViewAssignment: assignment !== null,
    history: history.history,
    isPartial: isPartial || history.isPartial,
  };
}
