import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { claimDispute, createDispute, resolveDispute } from "../disputes";
import type { SeededAssignment } from "./pipeline";
import { track } from "./registry";
import { DISPUTE_CASES, type DisputeSpec } from "../../../seed/world";

/**
 * The dispute queue, which is most of what the operator view has to show. Each
 * case is opened by the side that would really open it, and the resolved ones
 * cover all three outcomes so the history reads like a queue that gets worked
 * rather than one that only fills up.
 */
export async function seedDisputes(
  ctx: MutationCtx,
  assignments: SeededAssignment[],
  operator: Doc<"users">,
): Promise<number> {
  let opened = 0;
  let cursor = 0;
  for (const spec of DISPUTE_CASES) {
    // Not every assignment can carry a dispute — one still awaiting terms has
    // nothing to disagree about, and an assignment only takes one open case.
    // Walk until one accepts rather than skipping the case.
    const placed = await openOn(ctx, assignments, cursor, spec);
    if (placed === null) break;
    cursor = placed.cursor + 1;
    opened++;
    const disputeId = placed.disputeId;
    if (spec.outcome === undefined) continue;
    // A claimed-but-unresolved case gives the operator queue something in
    // progress, not only a backlog and an archive.
    await claimDispute(ctx, operator._id, disputeId);
    if (spec.outcome === "inReview") continue;
    await resolveDispute(ctx, operator._id, disputeId, {
      outcome: spec.outcome,
      note: spec.note,
    });
  }
  return opened;
}

/**
 * Opens one case on the first assignment at or after `from` that will take it,
 * and says which that was so the next case starts past it.
 */
async function openOn(
  ctx: MutationCtx,
  assignments: SeededAssignment[],
  from: number,
  spec: DisputeSpec,
): Promise<{ disputeId: Id<"disputes">; cursor: number } | null> {
  for (let cursor = from; cursor < assignments.length; cursor++) {
    const assignment = await ctx.db.get("assignments", assignments[cursor].assignmentId);
    if (assignment === null) continue;
    const openedBy =
      spec.openedByRole === "creator"
        ? await creatorUser(ctx, assignment)
        : await companyUser(ctx, assignment);
    if (openedBy === null) continue;
    try {
      const disputeId = await createDispute(
        ctx,
        spec.openedByRole === "creator"
          ? { role: "creator", creatorId: assignment.creatorId }
          : { role: "company", companyId: assignment.companyId },
        openedBy._id,
        {
          assignmentId: assignment._id,
          reason: spec.reason,
          description: spec.description,
          ...(spec.reason === "other" ? { customReason: spec.customReason } : {}),
        },
      );
      await track(ctx, "disputes", disputeId);
      return { disputeId, cursor };
    } catch {
      continue;
    }
  }
  return null;
}

/** The user behind an assignment's creator, who can open a creator-side dispute. */
async function creatorUser(
  ctx: MutationCtx,
  assignment: Doc<"assignments">,
): Promise<Doc<"users"> | null> {
  const creator = await ctx.db.get("creators", assignment.creatorId);
  return creator === null ? null : await ctx.db.get("users", creator.userId);
}

/** An admin of the assignment's company, who can open a company-side dispute. */
async function companyUser(
  ctx: MutationCtx,
  assignment: Doc<"assignments">,
): Promise<Doc<"users"> | null> {
  const membership = await ctx.db
    .query("companyUsers")
    .withIndex("by_companyId", (q) => q.eq("companyId", assignment.companyId))
    .first();
  if (membership === null) return null;
  return await ctx.db.get("users", membership.userId);
}
