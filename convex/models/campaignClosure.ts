import { v, type Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { CAMPAIGN_CLOSE_WAIT_MS } from "../lib/campaignClosure";
import { apiError } from "../lib/errors";

export const campaignCloseEligibility = v.object({
  closeAvailableAt: v.union(v.number(), v.null()),
  hasUnknownVerificationTime: v.boolean(),
});

export type CampaignCloseEligibility = Infer<typeof campaignCloseEligibility>;

/** Reads retained verification history, including removed and replaced posts. */
export async function getCampaignCloseEligibility(
  ctx: QueryCtx | MutationCtx,
  campaignId: Id<"campaigns">,
): Promise<CampaignCloseEligibility> {
  const [latest, verifiedWithoutTime, unknownHistory] = await Promise.all([
    ctx.db
      .query("posts")
      .withIndex("by_campaignId_and_firstVerifiedAt_and_isVerified", (q) =>
        q.eq("campaignId", campaignId).gt("firstVerifiedAt", undefined),
      )
      .order("desc")
      .first(),
    ctx.db
      .query("posts")
      .withIndex("by_campaignId_and_firstVerifiedAt_and_isVerified", (q) =>
        q.eq("campaignId", campaignId).eq("firstVerifiedAt", undefined).eq("isVerified", true),
      )
      .first(),
    ctx.db
      .query("posts")
      .withIndex("by_campaignId_and_earningsTimingUnknown", (q) =>
        q.eq("campaignId", campaignId).eq("earningsTimingUnknown", true),
      )
      .first(),
  ]);
  const firstVerifiedAt = latest?.firstVerifiedAt;
  const hasValidTime =
    firstVerifiedAt !== undefined &&
    Number.isSafeInteger(firstVerifiedAt) &&
    firstVerifiedAt >= 0 &&
    Number.isSafeInteger(firstVerifiedAt + CAMPAIGN_CLOSE_WAIT_MS);
  return {
    closeAvailableAt: hasValidTime ? firstVerifiedAt + CAMPAIGN_CLOSE_WAIT_MS : null,
    hasUnknownVerificationTime:
      verifiedWithoutTime !== null || unknownHistory !== null || (latest !== null && !hasValidTime),
  };
}

/** Enforces the original verification deadline when the company closes its campaign. */
export async function assertCampaignCloseEligible(
  ctx: MutationCtx,
  campaignId: Id<"campaigns">,
  at: number,
): Promise<void> {
  const eligibility = await getCampaignCloseEligibility(ctx, campaignId);
  if (eligibility.hasUnknownVerificationTime) {
    throw apiError("invalid_state", { reason: "campaign_verification_time_unknown" });
  }
  if (eligibility.closeAvailableAt !== null && at < eligibility.closeAvailableAt) {
    throw apiError("invalid_state", {
      reason: "campaign_close_too_early",
      closeAvailableAt: eligibility.closeAvailableAt,
    });
  }
}
