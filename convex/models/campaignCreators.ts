import { v, type Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { assignmentStatus } from "../schemas/assignments.schema";
import { requireCampaign } from "./campaigns";

export const ASSIGNMENT_LIMIT = 200;
export const POST_LIMIT = 500;
export const PAYOUT_LIMIT = 1000;

const campaignCreatorOpportunity = v.object({
  assignmentId: v.id("assignments"),
  opportunityId: v.id("opportunities"),
  opportunityTitle: v.string(),
  status: assignmentStatus,
  posts: v.number(),
  /** Integer cents, summed across every payout on the assignment. Assumes USD. */
  earnings: v.number(),
});

const campaignCreatorRow = v.object({
  creatorId: v.id("creators"),
  creatorName: v.string(),
  /** Absent when the creator has no picture, or their account is gone. */
  profilePictureMediaId: v.optional(v.id("mediaUploads")),
  /** One entry per assignment, highest earner first. Never empty. */
  opportunities: v.array(campaignCreatorOpportunity),
  /** Sum of `opportunities[].posts`. */
  posts: v.number(),
  /** Sum of `opportunities[].earnings`, in cents. */
  earnings: v.number(),
  /** Mean synced likes over this creator's active, non-removed posts here; null if none synced. */
  avgLikes: v.union(v.number(), v.null()),
});

export const campaignCreators = v.object({
  rows: v.array(campaignCreatorRow),
  isCapped: v.boolean(),
});

const ROSTER_STATUSES = ["active", "completed", "cancelled"] as const;

/**
 * Lists a campaign's creators, one row per creator with an accepted assignment.
 * Each row carries a per-opportunity breakdown, the live post count and total
 * earnings summed across it, and the average likes per synced post, highest
 * earner first. Every read is bounded; `isCapped` is true when any of them hit its limit.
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
      .order("desc")
      .take(POST_LIMIT + 1),
    ctx.db
      .query("payouts")
      .withIndex("by_campaignId_and_reviewRequestedAt", (q) => q.eq("campaignId", campaignId))
      .order("desc")
      .take(PAYOUT_LIMIT + 1),
  ]);
  if (posts.length > POST_LIMIT || payouts.length > PAYOUT_LIMIT) isCapped = true;

  const postsBySubmission = new Map<Id<"submissions">, number>();
  const likesBySubmission = new Map<Id<"submissions">, { total: number; count: number }>();
  for (const post of posts.slice(0, POST_LIMIT)) {
    if (post.removedAt !== undefined) continue;
    postsBySubmission.set(post.submissionId, (postsBySubmission.get(post.submissionId) ?? 0) + 1);
    if (post.likes !== undefined) {
      const likes = likesBySubmission.get(post.submissionId) ?? { total: 0, count: 0 };
      likes.total += post.likes;
      likes.count += 1;
      likesBySubmission.set(post.submissionId, likes);
    }
  }
  const postsByAssignment = new Map<Id<"assignments">, number>();
  const likesByAssignment = new Map<Id<"assignments">, { total: number; count: number }>();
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
    const likes = likesBySubmission.get(submission._id);
    if (likes !== undefined) {
      const existing = likesByAssignment.get(submission.assignmentId) ?? { total: 0, count: 0 };
      likesByAssignment.set(submission.assignmentId, {
        total: existing.total + likes.total,
        count: existing.count + likes.count,
      });
    }
  }

  const earningsByAssignment = new Map<Id<"assignments">, number>();
  for (const payout of payouts.slice(0, PAYOUT_LIMIT)) {
    earningsByAssignment.set(
      payout.assignmentId,
      (earningsByAssignment.get(payout.assignmentId) ?? 0) + payout.amount,
    );
  }

  const creatorNames = new Map<Id<"creators">, Promise<CreatorIdentity>>();
  const opportunityTitles = new Map<Id<"opportunities">, Promise<string | null>>();
  const creatorIdentity = (creatorId: Id<"creators">) => {
    let identity = creatorNames.get(creatorId);
    if (identity === undefined) {
      identity = readCreatorIdentity(ctx, creatorId);
      creatorNames.set(creatorId, identity);
    }
    return identity;
  };
  const opportunityTitle = (opportunityId: Id<"opportunities">) => {
    let title = opportunityTitles.get(opportunityId);
    if (title === undefined) {
      title = ctx.db.get("opportunities", opportunityId).then((doc) => doc?.title ?? null);
      opportunityTitles.set(opportunityId, title);
    }
    return title;
  };

  type Entry = Infer<typeof campaignCreatorOpportunity> & { createdAt: number };
  const byCreator = new Map<
    Id<"creators">,
    CreatorIdentity & { entries: Entry[]; likesTotal: number; likedPosts: number }
  >();
  await Promise.all(
    assignments.map(async (assignment) => {
      // Fail closed if a legacy row's denormalized owner disagrees with its parent.
      if (assignment.companyId !== companyId) return;
      const [identity, title] = await Promise.all([
        creatorIdentity(assignment.creatorId),
        opportunityTitle(assignment.opportunityId),
      ]);
      if (title === null) return;
      let group = byCreator.get(assignment.creatorId);
      if (group === undefined) {
        group = { ...identity, entries: [], likesTotal: 0, likedPosts: 0 };
        byCreator.set(assignment.creatorId, group);
      }
      group.entries.push({
        assignmentId: assignment._id,
        opportunityId: assignment.opportunityId,
        opportunityTitle: title,
        status: assignment.status,
        posts: postsByAssignment.get(assignment._id) ?? 0,
        earnings: earningsByAssignment.get(assignment._id) ?? 0,
        createdAt: assignment._creationTime,
      });
      const likes = likesByAssignment.get(assignment._id);
      if (likes !== undefined) {
        group.likesTotal += likes.total;
        group.likedPosts += likes.count;
      }
    }),
  );

  const rows = [...byCreator].map(([creatorId, group]) => {
    group.entries.sort((a, b) => b.earnings - a.earnings || b.createdAt - a.createdAt);
    return {
      creatorId,
      creatorName: group.name,
      ...(group.pictureId !== undefined && { profilePictureMediaId: group.pictureId }),
      posts: group.entries.reduce((sum, entry) => sum + entry.posts, 0),
      earnings: group.entries.reduce((sum, entry) => sum + entry.earnings, 0),
      avgLikes: group.likedPosts > 0 ? group.likesTotal / group.likedPosts : null,
      newestCreation: Math.max(...group.entries.map((entry) => entry.createdAt)),
      opportunities: group.entries.map(({ createdAt: _createdAt, ...entry }) => entry),
    };
  });
  rows.sort((a, b) => b.earnings - a.earnings || b.newestCreation - a.newestCreation);

  return {
    rows: rows.map(({ newestCreation: _newestCreation, ...row }) => row),
    isCapped,
  };
}

/** Mirrors the creators CSV export: an unavailable user shows a generic name, never their PII. */
type CreatorIdentity = { name: string; pictureId?: Id<"mediaUploads"> };

/** One read of the user behind a creator, for both their name and their face. */
async function readCreatorIdentity(
  ctx: QueryCtx,
  creatorId: Id<"creators">,
): Promise<CreatorIdentity> {
  const creator = await ctx.db.get("creators", creatorId);
  const user = creator && (await ctx.db.get("users", creator.userId));
  if (user === null || user === undefined || !user.isActive || user.role !== "creator") {
    return { name: "Creator" };
  }
  return {
    name: [user.firstName.trim(), user.lastName.trim()].filter(Boolean).join(" ") || user.email,
    pictureId: user.profilePictureMediaId,
  };
}
