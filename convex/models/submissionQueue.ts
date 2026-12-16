import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { submissionStatus } from "../schemas/submissions.schema";
import { listOpportunityDeliverables } from "./deliverableDrafts";
import { hasAssignments } from "./deliverables";

const assignmentLimit = 80;
// One opportunity fills far fewer slots than a company has assignments, so its
// own window can be wide enough that nothing it owns ever falls outside.
const opportunityAssignmentLimit = 500;
const draftLimit = 250;
const roundLimit = 30;
// Drafts examined across all of an opportunity's deliverables when counting them.
const MAX_COUNTED_PAIRS = 1000;

/** Closed pending drafts cannot be reviewed. Keep reviewed rounds visible. */
export function isReviewableQueueRow(
  latest: Pick<Doc<"submissions">, "status">,
  assignment: Pick<Doc<"assignments">, "status">,
): boolean {
  return latest.status !== "pending" || assignment.status === "active";
}

const queueRow = v.object({
  submissionId: v.id("submissions"),
  assignmentId: v.id("assignments"),
  deliverableId: v.id("deliverables"),
  title: v.string(),
  // The draft's video, so the queue can show it instead of naming it. Absent
  // when the creator submitted a caption on its own.
  mediaId: v.optional(v.id("mediaUploads")),
  creatorId: v.id("creators"),
  creatorName: v.string(),
  creatorHandle: v.union(v.string(), v.null()),
  /** Absent when the creator has no picture, or their user row is gone. */
  creatorPictureId: v.optional(v.id("mediaUploads")),
  campaignId: v.id("campaigns"),
  campaignTitle: v.string(),
  round: v.number(),
  roundIsCapped: v.boolean(),
  submittedAt: v.number(),
  status: submissionStatus,
});

export const submissionQueue = v.object({ rows: v.array(queueRow), isCapped: v.boolean() });

/** Reads the latest draft per deliverable within a bounded window of company assignments. */
export async function listSubmissionQueue(
  ctx: QueryCtx,
  companyId: Id<"companies">,
): Promise<Infer<typeof submissionQueue>> {
  const assignments = await ctx.db
    .query("assignments")
    .withIndex("by_companyId", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(assignmentLimit + 1);
  const queue = await collectQueueRows(ctx, companyId, assignments.slice(0, assignmentLimit));
  return { ...queue, isCapped: queue.isCapped || assignments.length > assignmentLimit };
}

/**
 * The same rows for a single opportunity. The company-wide queue reads only its
 * newest assignments on a shared draft budget, so an opportunity's drafts can
 * fall outside it once the company is busy enough; scoping the read keeps them
 * visible however much else is going on. Callers check ownership.
 */
export async function listOpportunitySubmissionQueue(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  opportunityId: Id<"opportunities">,
): Promise<Infer<typeof submissionQueue>> {
  const assignments = await ctx.db
    .query("assignments")
    .withIndex("by_opportunityId_and_creatorId", (q) => q.eq("opportunityId", opportunityId))
    .take(opportunityAssignmentLimit + 1);
  const queue = await collectQueueRows(
    ctx,
    companyId,
    assignments.slice(0, opportunityAssignmentLimit),
  );
  // That index orders by creator, which means nothing to a reader.
  const rows = [...queue.rows].sort((a, b) => b.submittedAt - a.submittedAt);
  return { rows, isCapped: queue.isCapped || assignments.length > opportunityAssignmentLimit };
}

/** Joins each assignment to the latest draft per deliverable, on a shared read budget. */
async function collectQueueRows(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  assignments: Doc<"assignments">[],
): Promise<Infer<typeof submissionQueue>> {
  const rows: Infer<typeof queueRow>[] = [];
  let remaining = draftLimit;

  // Stop before joining any further assignments once the draft read budget is spent.
  for (const assignment of assignments) {
    const [campaign, creator, deliverables] = await Promise.all([
      ctx.db.get("campaigns", assignment.campaignId),
      ctx.db.get("creators", assignment.creatorId),
      listOpportunityDeliverables(ctx, assignment.opportunityId),
    ]);
    if (campaign?.companyId !== companyId || creator === null) continue;
    const [user, xAccount] = await Promise.all([
      ctx.db.get("users", creator.userId),
      ctx.db
        .query("xAccounts")
        .withIndex("by_creatorId", (q) => q.eq("creatorId", creator._id))
        .first(),
    ]);
    const creatorName = user
      ? [user.firstName, user.lastName].filter(Boolean).join(" ")
      : "Creator";
    const creatorPictureId = user?.profilePictureMediaId;

    for (const deliverable of deliverables) {
      const drafts = await ctx.db
        .query("submissions")
        .withIndex("by_assignmentId_and_deliverableId", (q) =>
          q.eq("assignmentId", assignment._id).eq("deliverableId", deliverable._id),
        )
        .order("desc")
        .take(Math.min(roundLimit + 1, remaining));
      const [latest] = drafts;
      if (latest === undefined) continue;
      const roundIsCapped = drafts.length > roundLimit || drafts.length === remaining;
      remaining -= drafts.length;

      if (isReviewableQueueRow(latest, assignment)) {
        rows.push({
          submissionId: latest._id,
          assignmentId: assignment._id,
          deliverableId: deliverable._id,
          title: deliverable.title,
          ...(latest.mediaId !== undefined && { mediaId: latest.mediaId }),
          creatorId: creator._id,
          creatorName,
          creatorHandle: xAccount?.username ?? null,
          ...(creatorPictureId !== undefined && { creatorPictureId }),
          campaignId: campaign._id,
          campaignTitle: campaign.title,
          round: Math.min(drafts.length, roundLimit),
          roundIsCapped,
          submittedAt: latest._creationTime,
          status: latest.status,
        });
      }
      if (remaining === 0) return { rows, isCapped: true };
    }
  }

  return { rows, isCapped: false };
}

export const deliverableSubmissionCounts = v.object({
  hasAssignments: v.boolean(),
  counts: v.array(
    v.object({
      deliverableId: v.id("deliverables"),
      count: v.number(),
      isCapped: v.boolean(),
    }),
  ),
});

/**
 * How many of an opportunity's creators have submitted for each deliverable,
 * in `deliverables.list` order. Resubmission rounds do not add, and the same
 * filter as the Submissions tab applies, so the counts add up to its rows.
 * Callers check ownership.
 */
export async function countOpportunitySubmissions(
  ctx: QueryCtx,
  opportunityId: Id<"opportunities">,
): Promise<Infer<typeof deliverableSubmissionCounts>> {
  const [deliverables, assigned] = await Promise.all([
    listOpportunityDeliverables(ctx, opportunityId),
    hasAssignments(ctx, opportunityId),
  ]);
  const assignments = new Map<Id<"assignments">, Promise<Doc<"assignments"> | null>>();
  const loadAssignment = (id: Id<"assignments">) => {
    if (!assignments.has(id)) {
      assignments.set(
        id,
        (async () => {
          const assignment = await ctx.db.get("assignments", id);
          if (assignment === null || assignment.opportunityId !== opportunityId) return null;
          // The queue skips assignments whose creator row is missing.
          const creator = await ctx.db.get("creators", assignment.creatorId);
          return creator === null ? null : assignment;
        })(),
      );
    }
    return assignments.get(id)!;
  };

  let remaining = MAX_COUNTED_PAIRS;
  const counts: Infer<typeof deliverableSubmissionCounts>["counts"] = [];
  for (const deliverable of deliverables) {
    let count = 0;
    let isCapped = false;
    let last: Id<"assignments"> | undefined;
    // Newest-first per assignment: each hit is that assignment's latest draft.
    while (true) {
      if (remaining === 0) {
        isCapped = true;
        break;
      }
      const cursor = last;
      const latest = await ctx.db
        .query("submissions")
        .withIndex("by_deliverableId_and_assignmentId", (q) =>
          cursor === undefined
            ? q.eq("deliverableId", deliverable._id)
            : q.eq("deliverableId", deliverable._id).lt("assignmentId", cursor),
        )
        .order("desc")
        .first();
      if (latest === null) break;
      remaining -= 1;
      last = latest.assignmentId;
      const assignment = await loadAssignment(latest.assignmentId);
      if (assignment !== null && isReviewableQueueRow(latest, assignment)) count += 1;
    }
    counts.push({ deliverableId: deliverable._id, count, isCapped });
  }
  return { hasAssignments: assigned, counts };
}
