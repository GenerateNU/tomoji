/**
 * The world is built in phases, each its own transaction, because one world
 * big enough to fill every screen is far more rows than a single Convex
 * mutation may write. A phase therefore cannot hand JavaScript values to the
 * next one. It does not need to: every row it wrote left a receipt, so the
 * next phase reads its input back out of the database.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { SeededBrief } from "./briefs";
import type { SeededAssignment } from "./pipeline";
import { receiptsFor } from "./registry";

/** Every brief this run created, oldest first. */
export async function seededBriefs(ctx: MutationCtx, limit: number): Promise<SeededBrief[]> {
  const { docIds } = await receiptsFor(ctx, "opportunities", 0, limit);
  const briefs: SeededBrief[] = [];
  for (const docId of docIds) {
    const opportunity = await ctx.db.get("opportunities", docId as Id<"opportunities">);
    if (opportunity === null) continue;
    briefs.push({
      opportunityId: opportunity._id,
      companyId: opportunity.companyId,
      campaignId: opportunity.campaignId,
      isGated: opportunity.isGated,
      status: opportunity.status,
    });
  }
  return briefs;
}

/**
 * Every synthetic company this run created, in the order it created them —
 * which is the catalogue's own order, so an index into this list means the
 * same thing it meant when the companies were written.
 */
export async function seededCompanies(ctx: MutationCtx, limit: number): Promise<Id<"companies">[]> {
  const { docIds } = await receiptsFor(ctx, "companies", 0, limit);
  const ids: Id<"companies">[] = [];
  for (const docId of docIds) {
    const company = await ctx.db.get("companies", docId as Id<"companies">);
    if (company !== null) ids.push(company._id);
  }
  return ids;
}

/** Every synthetic creator this run created, in the order it created them. */
export async function seededCreators(ctx: MutationCtx, limit: number): Promise<Id<"creators">[]> {
  const { docIds } = await receiptsFor(ctx, "creators", 0, limit);
  const ids: Id<"creators">[] = [];
  for (const docId of docIds) {
    const creator = await ctx.db.get("creators", docId as Id<"creators">);
    if (creator === null) continue;
    // Every user gets a creator row, company admins included, and the clear
    // has to know about those too. They are not people who apply to briefs,
    // though: once an admin joins a company the company can no longer see
    // their creator profile, so work placed on one shows up as an unavailable
    // creator on the payouts and applicants screens.
    const user = await ctx.db.get("users", creator.userId);
    if (user?.isActive !== true || user.role !== "creator") continue;
    ids.push(creator._id);
  }
  return ids;
}

/**
 * Every assignment this run created, oldest first. The demo creator's come
 * first, because the pipeline phase places them before anyone else's, which is
 * what puts their work at the front of the posts, payouts and disputes the
 * later phases build on it.
 */
export async function seededAssignments(
  ctx: MutationCtx,
  limit: number,
): Promise<SeededAssignment[]> {
  const { docIds } = await receiptsFor(ctx, "assignments", 0, limit);
  const assignments: SeededAssignment[] = [];
  for (const docId of docIds) {
    const assignment = await ctx.db.get("assignments", docId as Id<"assignments">);
    if (assignment === null) continue;
    assignments.push({ assignmentId: assignment._id, creatorId: assignment.creatorId });
  }
  return assignments;
}
