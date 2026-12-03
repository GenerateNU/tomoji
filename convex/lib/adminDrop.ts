import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx, MutationCtx } from "../_generated/server";
import { ADMIN_DROP_CLAIM_MS, claimAdminDrop } from "../models/companyUsers";

/**
 * Reserves an admin who is about to be dropped (see `claimAdminDrop`) and
 * schedules the reservation's expiry in the same transaction, so an
 * interrupted call can never leave it held for good. Returns the claim time.
 */
export async function claimAndScheduleAdminDrop(
  ctx: MutationCtx,
  membership: Doc<"companyUsers">,
  actorMembershipId: Id<"companyUsers">,
): Promise<number> {
  const claimedAt = await claimAdminDrop(ctx, membership, actorMembershipId);
  await ctx.scheduler.runAfter(ADMIN_DROP_CLAIM_MS, internal.companyUsers.releaseAdminDrop, {
    membershipId: membership._id,
    claimedAt,
  });
  return claimedAt;
}

/**
 * Releases an admin-drop reservation after a failure. The caller rethrows the
 * original error whatever happens here: a failed release only means the
 * reservation lives until it expires.
 */
export async function releaseAfterFailure(
  ctx: Pick<ActionCtx, "runMutation">,
  membershipId: Id<"companyUsers">,
  claimedAt: number | null,
): Promise<void> {
  if (claimedAt === null) return;
  try {
    await ctx.runMutation(internal.companyUsers.releaseAdminDrop, { membershipId, claimedAt });
  } catch (releaseError) {
    console.error("could not release admin drop reservation", { membershipId, releaseError });
  }
}
