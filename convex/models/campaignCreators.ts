import { v, type Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { assignmentStatus } from "../schemas/assignments.schema";
import { requireCampaign } from "./campaigns";

export const ASSIGNMENT_LIMIT = 200;
export const POST_LIMIT = 500;
export const PAYOUT_LIMIT = 1000;

const campaignCreatorRow = v.object({
  assignmentId: v.id("assignments"),
  creatorId: v.id("creators"),
  creatorName: v.string(),
  opportunityId: v.id("opportunities"),
  opportunityTitle: v.string(),
  status: assignmentStatus,
  posts: v.number(),
  /** Integer cents, summed across every payout on the assignment. Assumes USD. */
  earnings: v.number(),
});

export const campaignCreators = v.object({
  rows: v.array(campaignCreatorRow),
  isCapped: v.boolean(),
});

const ROSTER_STATUSES = ["active", "completed", "cancelled"] as const;

/**
 * Lists a campaign's creators, one row per assignment that has been accepted,
 * with their live post count and total earnings, highest earner first.
 * Every read is bounded; `isCapped` is true when any of them hit its limit.
 */
export async function listCampaignCreators(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  campaignId: Id<"campaigns">,
): Promise<Infer<typeof campaignCreators>> {
  await requireCampaign(ctx, campaignId, companyId);

  const byStatus = await Promise.all(
    ROSTER_STATUSES.map((status) =>
      ctx.db
        .query("assignments")
        .withIndex("by_campaignId_and_status", (q) =>
          q.eq("campaignId", campaignId).eq("status", status),
        )
        .order("desc")
        .take(ASSIGNMENT_LIMIT + 1),
    ),
  );
  const merged = byStatus.flat().sort((a, b) => b._creationTime - a._creationTime);
  let isCapped = merged.length > ASSIGNMENT_LIMIT;
  const assignments = merged.slice(0, ASSIGNMENT_LIMIT);

  const [posts, payouts] = await Promise.all([
    ctx.db
      .query("posts")
      .withIndex("by_campaignId_and_isActive", (q) =>
        q.eq("campaignId", campaignId).eq("isActive", true),
      )
      .take(POST_LIMIT + 1),
    ctx.db
      .query("payouts")
      .withIndex("by_campaignId_and_reviewRequestedAt", (q) => q.eq("campaignId", campaignId))
      .take(PAYOUT_LIMIT + 1),
  ]);
  if (posts.length > POST_LIMIT || payouts.length > PAYOUT_LIMIT) isCapped = true;

  const postsBySubmission = new Map<Id<"submissions">, number>();
  for (const post of posts.slice(0, POST_LIMIT)) {
    if (post.removedAt !== undefined) continue;
    postsBySubmission.set(post.submissionId, (postsBySubmission.get(post.submissionId) ?? 0) + 1);
  }
  const postsByAssignment = new Map<Id<"assignments">, number>();
  const submissions = await Promise.all(
    [...postsBySubmission.keys()].map((id) => ctx.db.get("submissions", id)),
  );
  for (const submission of submissions) {
    if (submission === null) continue;
    postsByAssignment.set(
      submission.assignmentId,
      (postsByAssignment.get(submission.assignmentId) ?? 0) +
        (postsBySubmission.get(submission._id) ?? 0),
    );
  }

  const earningsByAssignment = new Map<Id<"assignments">, number>();
  for (const payout of payouts.slice(0, PAYOUT_LIMIT)) {
    earningsByAssignment.set(
      payout.assignmentId,
      (earningsByAssignment.get(payout.assignmentId) ?? 0) + payout.amount,
    );
  }

  const creatorNames = new Map<Id<"creators">, Promise<string>>();
  const opportunityTitles = new Map<Id<"opportunities">, Promise<string | null>>();
  const creatorName = (creatorId: Id<"creators">) => {
    let name = creatorNames.get(creatorId);
    if (name === undefined) {
      name = readCreatorName(ctx, creatorId);
      creatorNames.set(creatorId, name);
    }
    return name;
  };
  const opportunityTitle = (opportunityId: Id<"opportunities">) => {
    let title = opportunityTitles.get(opportunityId);
    if (title === undefined) {
      title = ctx.db.get("opportunities", opportunityId).then((doc) => doc?.title ?? null);
      opportunityTitles.set(opportunityId, title);
    }
    return title;
  };

  const rows: (Infer<typeof campaignCreatorRow> & { createdAt: number })[] = [];
  await Promise.all(
    assignments.map(async (assignment) => {
      // Fail closed if a legacy row's denormalized owner disagrees with its parent.
      if (assignment.companyId !== companyId) return;
      const [name, title] = await Promise.all([
        creatorName(assignment.creatorId),
        opportunityTitle(assignment.opportunityId),
      ]);
      if (title === null) return;
      rows.push({
        assignmentId: assignment._id,
        creatorId: assignment.creatorId,
        creatorName: name,
        opportunityId: assignment.opportunityId,
        opportunityTitle: title,
        status: assignment.status,
        posts: postsByAssignment.get(assignment._id) ?? 0,
        earnings: earningsByAssignment.get(assignment._id) ?? 0,
        createdAt: assignment._creationTime,
      });
    }),
  );
  rows.sort((a, b) => b.earnings - a.earnings || b.createdAt - a.createdAt);

  return {
    rows: rows.map(({ createdAt: _createdAt, ...row }) => row),
    isCapped,
  };
}

/** Mirrors the creators CSV export: an unavailable user shows a generic name, never their PII. */
async function readCreatorName(ctx: QueryCtx, creatorId: Id<"creators">): Promise<string> {
  const creator = await ctx.db.get("creators", creatorId);
  const user = creator && (await ctx.db.get("users", creator.userId));
  if (user === null || user === undefined || !user.isActive || user.role !== "creator") {
    return "Creator";
  }
  return [user.firstName.trim(), user.lastName.trim()].filter(Boolean).join(" ") || user.email;
}
