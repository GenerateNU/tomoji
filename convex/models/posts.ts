import {
  paginationOptsValidator,
  type PaginationOptions,
  type PaginationResult,
} from "convex/server";
import { ConvexError, v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import { EARNING_WINDOW_MS } from "../lib/earningsCalculator";
import { isPostCollectingAnalytics, POST_METRICS_WINDOW_MS } from "../lib/metricCollection";
import { requireAssignment, type AssignmentViewer } from "./assignments";
import { listOpportunityDeliverables } from "./deliverableDrafts";
import { getLatestSubmission } from "./submissions";
import { getXAccountByCreatorId } from "./xAccountLookup";
import { postCaptionCheck } from "../schemas/posts.schema";
import { startPostVerification } from "./postVerifications";
import { normalizeCaption, type getXPostForCaptionCheck } from "../lib/xApi";
import { holdPostEarnings, initializePostEarnings, recordPostViewSnapshot } from "./earningSources";
import {
  METRIC_FIELDS,
  preparePostMetricSnapshot,
  savePreparedPostMetricSnapshot,
  type PostMetricCounters,
} from "./postMetricSnapshots";
import schema from "../schema";

/** Client-facing post fields; earnings evidence and lookup reservations stay internal. */
export const postView = schema
  .doc("posts")
  .pick(
    "_id",
    "_creationTime",
    "submissionId",
    "campaignId",
    "url",
    "xPostId",
    "isActive",
    "isVerified",
    "postedAt",
    "firstVerifiedAt",
    "removedAt",
    "captionCheck",
    "videoCheck",
    "views",
    "viewsUpdatedAt",
    "likes",
    "comments",
    "reposts",
    "quotes",
  );
export type PostView = Infer<typeof postView>;

export function toPostView(post: Doc<"posts">): PostView {
  const result: PostView = {
    _id: post._id,
    _creationTime: post._creationTime,
    submissionId: post.submissionId,
    campaignId: post.campaignId,
    url: post.url,
    xPostId: post.xPostId,
    isActive: post.isActive,
    isVerified: post.isVerified,
  };
  for (const key of [
    "postedAt",
    "firstVerifiedAt",
    "removedAt",
    "captionCheck",
    "videoCheck",
    "views",
    "viewsUpdatedAt",
    "likes",
    "comments",
    "reposts",
    "quotes",
  ] as const) {
    if (post[key] !== undefined) Object.assign(result, { [key]: post[key] });
  }
  return result;
}

/** The creator-supplied fields of a new post. */
export const postCreate = v.object({
  submissionId: v.id("submissions"),
  url: v.string(),
});
export type PostCreate = Infer<typeof postCreate>;

/** Who is reading or acting on posts. Access follows the assignment's. */
export type PostViewer = AssignmentViewer;

const X_HOSTS = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
]);

// `<handle>/status/<id>`, `i/status/<id>`, or `i/web/status/<id>`, with any
// trailing parts like `/photo/1`. A handle is 1-15 letters, digits, or
// underscores. Post ids are numeric, which tells a post apart from other pages.
const X_POST_PATH = /^\/(?:i(?:\/web)?|([A-Za-z0-9_]{1,15}))\/status\/([1-9]\d{0,18})(?:\/.*)?$/;

/**
 * Reads an X post link into its id and canonical URL:
 * `https://x.com/<handle>/status/<id>`, or `https://x.com/i/status/<id>` when
 * the link has no handle. The handle is lowercased because X handles aren't
 * case-sensitive.
 *
 * @throws `invalid_state` with `url_invalid` if it isn't a link to an X post.
 */
function requirePostUrl(value: string): { url: string; xPostId: string } {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw apiError("invalid_state", { reason: "url_invalid" });
  }
  const match = X_POST_PATH.exec(url.pathname);
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    !X_HOSTS.has(url.hostname) ||
    !match
  ) {
    throw apiError("invalid_state", { reason: "url_invalid" });
  }
  const [, handle, xPostId] = match;
  return { url: `https://x.com/${handle?.toLowerCase() ?? "i"}/status/${xPostId}`, xPostId };
}

/**
 * Checks that no other submission has used this X post, active or replaced, so
 * one post can't count twice. A submission may reuse its own earlier link. The
 * index is not unique, so check here; every post with this id belongs to one
 * submission, so the first is enough.
 *
 * @throws `conflict` with `post_already_used` if another submission used it.
 */
async function requirePostUnused(
  ctx: MutationCtx,
  xPostId: string,
  submissionId: Id<"submissions">,
): Promise<void> {
  const existing = await ctx.db
    .query("posts")
    .withIndex("by_xPostId", (q) => q.eq("xPostId", xPostId))
    .first();
  if (existing !== null && existing.submissionId !== submissionId) {
    throw apiError("conflict", { reason: "post_already_used" });
  }
}

/**
 * @throws `invalid_state` with `post_inactive` if the post was replaced. Only a
 * submission's active post can change.
 */
function requireActive(post: Doc<"posts">): void {
  if (!post.isActive) {
    throw apiError("invalid_state", { reason: "post_inactive" });
  }
}

/**
 * Records the live X post for the creator's approved submission. The post
 * starts unverified; `postedAt` is set when an operator verifies it.
 *
 * @throws `not_found` if the submission doesn't exist or isn't the creator's.
 * @throws `invalid_state` if the submission isn't approved, the assignment
 * isn't active, or the URL isn't an X post link.
 * @throws `conflict` if the submission already has an active post, or another
 * submission used the same X post.
 */
export async function createPost(
  ctx: MutationCtx,
  creatorId: Id<"creators">,
  fields: PostCreate,
): Promise<Id<"posts">> {
  const submission = await ctx.db.get("submissions", fields.submissionId);
  if (submission === null) throw apiError("not_found", { resource: "submission" });
  const assignment = await requireAssignment(
    ctx,
    { role: "creator", creatorId },
    submission.assignmentId,
  );
  if (submission.status !== "approved") {
    throw apiError("invalid_state", { reason: "submission_not_approved" });
  }
  if (assignment.status !== "active") {
    throw apiError("invalid_state", { reason: "assignment_not_active" });
  }
  const { url, xPostId } = requirePostUrl(fields.url);
  // One active post per submission, and so per deliverable, since each
  // deliverable has at most one approved submission. The index is not unique,
  // so check here.
  const existing = await ctx.db
    .query("posts")
    .withIndex("by_submissionId_and_isActive", (q) =>
      q.eq("submissionId", submission._id).eq("isActive", true),
    )
    .first();
  if (existing !== null) {
    throw apiError("conflict", { reason: "already_posted" });
  }
  await requirePostUnused(ctx, xPostId, submission._id);

  return await ctx.db.insert("posts", {
    submissionId: submission._id,
    campaignId: assignment.campaignId,
    creatorId,
    url,
    xPostId,
    isActive: true,
    isVerified: false,
    earningsTrackingVersion: 1,
  });
}

/**
 * Returns a post the viewer may see: creators see their own, company users see
 * their company's, and operators see all. Replaced posts are returned too, so
 * disputes can still see the old link.
 *
 * @throws `not_found` if the post doesn't exist or the viewer may not see it.
 */
export async function requirePost(
  ctx: QueryCtx | MutationCtx,
  viewer: PostViewer,
  postId: Id<"posts">,
): Promise<Doc<"posts">> {
  return (await requirePostAccess(ctx, viewer, postId)).post;
}

/** The post and its assignment, if the viewer may see the assignment. */
async function requirePostAccess(
  ctx: QueryCtx | MutationCtx,
  viewer: PostViewer,
  postId: Id<"posts">,
): Promise<{ post: Doc<"posts">; assignment: Doc<"assignments"> }> {
  const post = await ctx.db.get("posts", postId);
  const submission = post && (await ctx.db.get("submissions", post.submissionId));
  if (!post || !submission) throw apiError("not_found", { resource: "post" });
  // Throws `not_found` when the viewer can't see the post's assignment.
  const assignment = await requireAssignment(ctx, viewer, submission.assignmentId);
  return { post, assignment };
}

/**
 * The post, for a reviewer changing its verification. Verification can only
 * change while the assignment is active, since payouts are settled from it;
 * later fixes go through disputes. The viewer decides which posts are reachable
 * at all: a company user only ever sees their own company's.
 *
 * @throws `not_found` if the post doesn't exist or the viewer may not see it.
 * @throws `invalid_state` if the post was replaced (`post_inactive`) or the
 * assignment ended (`assignment_not_active`).
 */
async function requireEditablePost(
  ctx: QueryCtx | MutationCtx,
  viewer: PostViewer,
  postId: Id<"posts">,
): Promise<Doc<"posts">> {
  const { post, assignment } = await requirePostAccess(ctx, viewer, postId);
  requireActive(post);
  if (assignment.status !== "active") {
    throw apiError("invalid_state", { reason: "assignment_not_active" });
  }
  return post;
}

/**
 * Authorizes a reviewer and names the post to read from X. Nothing is written:
 * the publish time is read first so it is never typed by hand.
 *
 * @throws `not_found` if the post doesn't exist or the viewer may not see it.
 * @throws `invalid_state` if the post was replaced, the assignment ended, or
 * the post is already verified.
 */
export async function startPostVerificationRead(
  ctx: QueryCtx | MutationCtx,
  viewer: PostViewer,
  postId: Id<"posts">,
): Promise<{ xPostId: string }> {
  const post = await requireEditablePost(ctx, viewer, postId);
  if (post.isVerified) throw apiError("invalid_state", { reason: "post_already_verified" });
  if (post.removedAt !== undefined) throw apiError("invalid_state", { reason: "post_removed" });
  return { xPostId: post.xPostId };
}

/** The new link for a creator's post. */
export const postReplacement = v.object({ url: v.string() });
export type PostReplacement = Infer<typeof postReplacement>;

/**
 * Replaces the creator's unverified post with a new one for a new link. The
 * old post stays as an inactive record for disputes; the new one starts
 * unverified, without `postedAt` or metrics, which belonged to the old link.
 *
 * @throws `not_found` if the post doesn't exist or isn't the creator's.
 * @throws `invalid_state` if the post was already replaced or is verified, the
 * assignment isn't active, or the URL isn't an X post link.
 * @throws `conflict` if another submission used the same X post.
 * @returns the new post.
 */
export async function replacePost(
  ctx: MutationCtx,
  creatorId: Id<"creators">,
  postId: Id<"posts">,
  fields: PostReplacement,
): Promise<Doc<"posts">> {
  const { post, assignment } = await requirePostAccess(ctx, { role: "creator", creatorId }, postId);
  requireActive(post);
  if (post.isVerified) {
    throw apiError("invalid_state", { reason: "post_verified" });
  }
  if (assignment.status !== "active") {
    throw apiError("invalid_state", { reason: "assignment_not_active" });
  }
  const { url, xPostId } = requirePostUrl(fields.url);
  if (xPostId === post.xPostId) return post;
  await requirePostUnused(ctx, xPostId, post.submissionId);
  // This post may have been verified before it became replaceable again.
  // Hold any existing agreement; the helper is a no-op when none exists.
  await holdPostEarnings(ctx, postId, "post_replaced");
  await ctx.db.patch("posts", postId, { isActive: false });
  const newPostId = await ctx.db.insert("posts", {
    submissionId: post.submissionId,
    campaignId: post.campaignId,
    creatorId,
    url,
    xPostId,
    isActive: true,
    isVerified: false,
    ...(post.earningsTrackingVersion === undefined
      ? {}
      : { earningsTrackingVersion: post.earningsTrackingVersion }),
    ...(post.firstVerifiedAt === undefined ? {} : { firstVerifiedAt: post.firstVerifiedAt }),
    ...(post.earningsTimingUnknown ? { earningsTimingUnknown: true } : {}),
  });
  return (await ctx.db.get("posts", newPostId))!;
}

/** When the post went live, read off X rather than typed by whoever verifies it. */
export type PostVerification = { postedAt: number }; // Unix milliseconds.

/**
 * Marks an unverified post verified and records when it went live on X.
 *
 * `viewer` defaults to the operator scope for the automatic paths, which act
 * for the system rather than for a signed-in user. A route verifying on
 * someone's behalf passes that caller's own scope instead, so a company user
 * can only ever reach their own company's posts.
 *
 * @throws `not_found` if the post doesn't exist or the viewer may not see it.
 * @throws `invalid_state` if the assignment isn't active, the post is already
 * verified, or `postedAt` isn't a past Unix time in whole milliseconds.
 */
export async function verifyPost(
  ctx: MutationCtx,
  postId: Id<"posts">,
  { postedAt }: PostVerification,
  viewer: PostViewer = { role: "operator" },
): Promise<Doc<"posts">> {
  const post = await requireEditablePost(ctx, viewer, postId);
  if (post.isVerified) {
    throw apiError("invalid_state", { reason: "post_already_verified" });
  }
  if (post.removedAt !== undefined) {
    throw apiError("invalid_state", { reason: "post_removed" });
  }
  const campaign = await ctx.db.get("campaigns", post.campaignId);
  if (campaign === null) throw apiError("not_found", { resource: "campaign" });
  if (!Number.isSafeInteger(postedAt) || postedAt < 0 || postedAt > Date.now()) {
    throw apiError("invalid_state", { reason: "invalid_posted_at" });
  }
  const earnings = await initializePostEarnings(ctx, postId, Date.now());
  const firstVerifiedAt = post.firstVerifiedAt ?? earnings?.startedAt;
  const patch = {
    isVerified: true,
    postedAt,
    ...(firstVerifiedAt === undefined ? { earningsTimingUnknown: true } : { firstVerifiedAt }),
  };
  await ctx.db.patch("posts", postId, patch);
  // Re-verification keeps the original clock, so its reads are already scheduled.
  if (post.firstVerifiedAt === undefined && firstVerifiedAt !== undefined) {
    await scheduleEarningsReads(ctx, postId, firstVerifiedAt);
  } else if (earnings !== null && earnings.postId !== postId) {
    // A replacement: settlement keeps reading the original post and holds variable
    // earnings for review, so the reviewer just gets one current reading of the new link.
    await scheduleReadNow(ctx, postId);
  }
  return { ...post, ...patch };
}

/** Earnings settle the final period from a reading in the 5 minutes before the cutoff. */
export const CUTOFF_READ_WINDOW_MS = 5 * 60 * 1000;
// Read 4 minutes before the cutoff, leaving room for X's response, and again 2 minutes
// before in case the first read failed, so even a slow retry lands before the cutoff.
const CUTOFF_READ_OFFSETS_MS = [4 * 60 * 1000, 2 * 60 * 1000];

/**
 * Earnings reads run only while the sync is switched on. This checks the flag
 * alone so X configuration can never fail a verification; the reads validate it
 * when they run.
 */
function earningsReadsEnabled(): boolean {
  return env.X_METRICS_SYNC_ENABLED === "true";
}

/**
 * Schedules one X read of the post right away. It's skipped if the post gets a
 * reading after this point anyway, as when the caption check that verified it
 * also stored its counts.
 */
async function scheduleReadNow(ctx: MutationCtx, postId: Id<"posts">): Promise<void> {
  if (!earningsReadsEnabled()) return;
  await ctx.scheduler.runAfter(0, internal.xMetrics.collect, {
    postIds: [postId],
    readSince: Date.now(),
  });
}

/**
 * Schedules the X reads earnings need beyond the daily sync: one now, for the
 * views at verification, and two just before the earnings window ends.
 */
async function scheduleEarningsReads(
  ctx: MutationCtx,
  postId: Id<"posts">,
  firstVerifiedAt: number,
): Promise<void> {
  if (!earningsReadsEnabled()) return;
  await scheduleReadNow(ctx, postId);
  const cutoffAt = firstVerifiedAt + EARNING_WINDOW_MS;
  for (const offset of CUTOFF_READ_OFFSETS_MS) {
    await ctx.scheduler.runAt(cutoffAt - offset, internal.xMetrics.collectForCutoff, {
      postId,
      cutoffAt,
    });
  }
}

/**
 * Marks a verified post unverified, for example when an operator finds it
 * doesn't match the approved submission. `postedAt` is cleared with it, since
 * it was entered on verification. The creator can then fix the link.
 *
 * @throws `not_found` if the post doesn't exist.
 * @throws `invalid_state` if the assignment isn't active or the post isn't verified.
 */
export async function unverifyPost(
  ctx: MutationCtx,
  postId: Id<"posts">,
  viewer: PostViewer = { role: "operator" },
): Promise<Doc<"posts">> {
  const post = await requireEditablePost(ctx, viewer, postId);
  if (!post.isVerified) {
    throw apiError("invalid_state", { reason: "post_not_verified" });
  }
  await holdPostEarnings(ctx, postId, "verification_changed");
  await ctx.db.patch("posts", postId, {
    isVerified: false,
    postedAt: undefined,
    captionCheck: "manualReview",
    captionCheckStartedAt: undefined,
  });
  // Read it back so the cleared field is absent rather than `undefined`.
  return (await ctx.db.get("posts", postId))!;
}

/** Throws unless `count` is a nonnegative whole number. */
function requireCount(count: number, reason: string, field?: string) {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw apiError("invalid_state", { reason, ...(field === undefined ? {} : { field }) });
  }
}

/**
 * Stores the post's current view count and when it was fetched. Views are what
 * payouts use, so only server code calls this and creators can't inflate them.
 * Immutable financial evidence remains available after Analytics stops; current
 * counters update only during this verified post's 32-day collection window.
 *
 * @throws `not_found` if the post doesn't exist.
 * @throws `invalid_state` if the post was replaced, or with `invalid_views` if
 * the count isn't a nonnegative whole number.
 */
export async function updatePostViews(
  ctx: MutationCtx,
  postId: Id<"posts">,
  views: number,
): Promise<Doc<"posts">> {
  return updatePostMetrics(ctx, postId, { views });
}

/** Engagement counts from X. Any can be left out; a left-out count keeps its stored value. */
export const postEngagement = v.object({
  likes: v.optional(v.number()),
  comments: v.optional(v.number()),
  reposts: v.optional(v.number()),
  quotes: v.optional(v.number()),
});
export type PostEngagement = Infer<typeof postEngagement>;

/**
 * Stores whichever engagement counts are given, for analytics. Kept apart from
 * `updatePostViews` so these counts never hold back or change what payouts use.
 *
 * @throws `not_found` if the post doesn't exist.
 * @throws `invalid_state` if the post was replaced, or with `invalid_engagement`
 * and the `field` if a given count isn't a nonnegative whole number.
 */
export async function updatePostEngagement(
  ctx: MutationCtx,
  postId: Id<"posts">,
  engagement: PostEngagement,
): Promise<Doc<"posts">> {
  return updatePostMetrics(ctx, postId, engagement);
}

/** Store only counters actually observed together, keeping their original observation time. */
async function updatePostMetrics(
  ctx: MutationCtx,
  postId: Id<"posts">,
  counters: PostMetricCounters,
  observedAt = Date.now(),
): Promise<Doc<"posts">> {
  const post = await ctx.db.get("posts", postId);
  if (post === null) throw apiError("not_found", { resource: "post" });
  requireActive(post);
  const observed: PostMetricCounters = {};
  for (const field of METRIC_FIELDS) {
    const count = counters[field];
    if (count === undefined) continue;
    requireCount(
      count,
      field === "views" ? "invalid_views" : "invalid_engagement",
      field === "views" ? undefined : field,
    );
    observed[field] = count;
  }
  if (Object.keys(observed).length === 0) return post;

  const { assignment, campaign } = await metricPostContext(ctx, post);
  const collectAnalytics =
    isPostCollectingAnalytics(post, assignment, campaign, Date.now()) &&
    isPostCollectingAnalytics(post, assignment, campaign, observedAt);

  // A repeated delivery carries the same observation time and normalized counters.
  // Distinct subset readings at the same time remain distinct observations.
  const prepared = collectAnalytics
    ? await preparePostMetricSnapshot(ctx, {
        postId,
        observedAt,
        sourceKey: `metrics:${observedAt}:${JSON.stringify(observed)}`,
        ...observed,
      })
    : null;
  if (observed.views !== undefined) {
    // Earnings keep their existing immutable evidence and source-key contract.
    // This checks conflicts before the analytics snapshot or engagement is written.
    await recordPostViewSnapshot(ctx, {
      postId,
      observedAt,
      views: observed.views,
      sourceKey: `metrics:${observedAt}`,
    });
  }
  // An already-applied observation must not overwrite a distinct later delivery
  // whose counter happened to share the same millisecond.
  if (!prepared || "existing" in prepared) return (await ctx.db.get("posts", postId))!;
  await savePreparedPostMetricSnapshot(ctx, prepared);
  // Compare the clock for the supplied counter only: a later views-only reading
  // must not suppress a delayed but newer likes reading. Legacy clocks stay
  // unknown until that counter is observed; no timestamp is inferred from views.
  const patch: PostEngagement = {};
  const engagementUpdatedAt = { ...post.engagementUpdatedAt };
  for (const field of ENGAGEMENT_FIELDS) {
    const value = observed[field];
    const currentTime = engagementUpdatedAt[field];
    if (value === undefined || (currentTime !== undefined && observedAt < currentTime)) continue;
    patch[field] = value;
    engagementUpdatedAt[field] = observedAt;
  }
  if (Object.keys(patch).length > 0)
    await ctx.db.patch("posts", postId, { ...patch, engagementUpdatedAt });
  return (await ctx.db.get("posts", postId))!;
}

/**
 * The assignment's active posts, newest first: one per deliverable with an
 * approved submission. Approval is final, so a deliverable's approved
 * submission is its latest. An opportunity has at most `MAX_DELIVERABLES`, so
 * this is bounded and returned as a single page.
 */
async function listAssignmentPosts(
  ctx: QueryCtx,
  assignment: Doc<"assignments">,
): Promise<Doc<"posts">[]> {
  const posts: Doc<"posts">[] = [];
  for (const deliverable of await listOpportunityDeliverables(ctx, assignment.opportunityId)) {
    const submission = await getLatestSubmission(ctx, assignment._id, deliverable._id);
    if (submission?.status !== "approved") continue;
    const post = await ctx.db
      .query("posts")
      .withIndex("by_submissionId_and_isActive", (q) =>
        q.eq("submissionId", submission._id).eq("isActive", true),
      )
      .first();
    if (post !== null) posts.push(post);
  }
  return posts.sort((a, b) => b._creationTime - a._creationTime);
}

/** `list` takes exactly one of `assignmentId` or `campaignId`. */
export const postListFilters = v.object({
  assignmentId: v.optional(v.id("assignments")),
  campaignId: v.optional(v.id("campaigns")),
  paginationOpts: paginationOptsValidator,
});

/**
 * Returns one page of active posts, newest first, for either an assignment or
 * a campaign. An assignment has at most one active post per deliverable, all
 * returned in one page; replaced posts are only reachable by id. Campaign listing is for the
 * owning company and operators; creators only see their own posts.
 *
 * @throws `invalid_state` with `invalid_filter` unless exactly one filter is given.
 * @throws `not_found` if the assignment or campaign isn't visible to the viewer.
 * @throws `forbidden` if a creator lists by campaign.
 */
export async function listPosts(
  ctx: QueryCtx,
  viewer: PostViewer,
  options: Infer<typeof postListFilters>,
): Promise<PaginationResult<Doc<"posts">>> {
  const { assignmentId, campaignId, paginationOpts } = options;
  if ((assignmentId === undefined) === (campaignId === undefined)) {
    throw apiError("invalid_state", { reason: "invalid_filter" });
  }

  if (assignmentId !== undefined) {
    const assignment = await requireAssignment(ctx, viewer, assignmentId);
    return { page: await listAssignmentPosts(ctx, assignment), isDone: true, continueCursor: "" };
  }

  if (viewer.role === "creator") {
    throw apiError("forbidden", { reason: "creators_list_by_assignment" });
  }
  const campaign = await ctx.db.get("campaigns", campaignId!);
  if (campaign === null || (viewer.role === "company" && campaign.companyId !== viewer.companyId)) {
    throw apiError("not_found", { resource: "campaign" });
  }
  return await ctx.db
    .query("posts")
    .withIndex("by_campaignId_and_isActive", (q) =>
      q.eq("campaignId", campaign._id).eq("isActive", true),
    )
    .order("desc")
    .paginate(paginationOpts);
}

/** Reads the approved caption for the current linked post before a paid X lookup. */
export async function getPostCaptionInput(ctx: QueryCtx, postId: Id<"posts">) {
  const post = await ctx.db.get("posts", postId);
  if (post === null) throw apiError("not_found", { resource: "post" });
  requireActive(post);
  const submission = await ctx.db.get("submissions", post.submissionId);
  if (submission?.status !== "approved")
    throw apiError("invalid_state", { reason: "submission_not_approved" });
  return { xPostId: post.xPostId, caption: submission.caption };
}

const captionCheckRetryMs = 30_000;

export const creatorCaptionCheck = v.union(
  v.literal("alreadyChecked"),
  v.literal("inProgress"),
  // The caption matched and the published video is being compared with the approved file.
  v.literal("checkingVideo"),
  // The caption matched but the post carries no video to compare with the draft.
  v.literal("videoMissing"),
  postCaptionCheck,
);

export const captionCheckReservation = v.union(
  v.object({ status: creatorCaptionCheck }),
  v.object({
    status: v.literal("lookup"),
    xPostId: v.string(),
    startedAt: v.number(),
  }),
);

/** Authorizes and reserves an X read; drafts with no caption go straight to manual review. */
export async function startCreatorCaptionCheck(
  ctx: MutationCtx,
  creatorId: Id<"creators">,
  postId: Id<"posts">,
): Promise<Infer<typeof captionCheckReservation>> {
  const { post, assignment } = await requirePostAccess(ctx, { role: "creator", creatorId }, postId);
  requireActive(post);
  if (assignment.status !== "active")
    throw apiError("invalid_state", { reason: "assignment_not_active" });
  if (post.videoCheck === "checking") return { status: "checkingVideo" };
  if (post.isVerified || post.captionCheck === "match" || post.captionCheck === "manualReview")
    return { status: "alreadyChecked" };
  const submission = await ctx.db.get("submissions", post.submissionId);
  if (submission?.status !== "approved")
    throw apiError("invalid_state", { reason: "submission_not_approved" });
  const account = submission.caption ? await getXAccountByCreatorId(ctx, creatorId) : null;
  if (!submission.caption || account?.status !== "connected") {
    await ctx.db.patch("posts", postId, { captionCheck: "manualReview" });
    return { status: "manualReview" };
  }
  const startedAt = Date.now();
  if (
    post.captionCheckStartedAt !== undefined &&
    startedAt - post.captionCheckStartedAt < captionCheckRetryMs
  ) {
    return { status: "inProgress" };
  }
  await ctx.db.patch("posts", postId, { captionCheckStartedAt: startedAt });
  return { status: "lookup", xPostId: post.xPostId, startedAt };
}

/** Rechecks ownership and the active link before applying a result from X. */
export async function finishCreatorCaptionCheck(
  ctx: MutationCtx,
  creatorId: Id<"creators">,
  postId: Id<"posts">,
  startedAt: number,
  published: Awaited<ReturnType<typeof getXPostForCaptionCheck>>,
): Promise<Infer<typeof creatorCaptionCheck>> {
  const { post, assignment } = await requirePostAccess(ctx, { role: "creator", creatorId }, postId);
  requireActive(post);
  if (assignment.status !== "active")
    throw apiError("invalid_state", { reason: "assignment_not_active" });
  if (post.videoCheck === "checking") return "checkingVideo";
  if (post.isVerified || post.captionCheck === "match" || post.captionCheck === "manualReview")
    return "alreadyChecked";
  if (post.captionCheckStartedAt !== startedAt) return "inProgress";
  const submission = await ctx.db.get("submissions", post.submissionId);
  if (submission?.status !== "approved" || !submission.caption)
    throw apiError("invalid_state", { reason: "submission_not_approved" });
  const account = await getXAccountByCreatorId(ctx, creatorId);
  const sameAuthor = account?.status === "connected" && account.xUserId === published.authorId;
  const status =
    sameAuthor && normalizeCaption(submission.caption) === normalizeCaption(published.text)
      ? "match"
      : "mismatch";

  // Extra media and reposts carry content no check here can account for.
  const publishedAfterDraft =
    published.postedAt >= Math.floor(submission._creationTime / 1000) * 1000;
  const eligible = status === "match" && !published.hasExtraContent && publishedAfterDraft;
  await ctx.db.patch("posts", postId, { captionCheck: status });
  if (!eligible) return status;

  // Without fingerprinting there is no approved transcript to match, so a video
  // draft keeps waiting for a person exactly as it did before.
  if (submission.mediaId && env.VIDEO_FINGERPRINT_ENABLED === "true") {
    // A caption match cannot verify a video's content; the approved file has to be matched.
    if (!published.video) {
      await ctx.db.patch("posts", postId, { videoCheck: "mismatch" });
      return "videoMissing";
    }
    const observedAt = Date.now();
    await startPostVerification(ctx, postId, submission.mediaId, {
      // The live version is what gets verified, even when a pre-edit link was pasted.
      xPostId: published.latestEditId,
      durationMs: published.video.durationMs,
      url: published.video.url,
      postedAt: published.postedAt,
      initialMetrics: { ...publishedCounts(published), observedAt },
    });
    await recordPublishedCounts(ctx, postId, published, observedAt);
    return "checkingVideo";
  }

  if (submission.mediaId) return status;
  await verifyPostFromX(ctx, postId, published);
  return status;
}

/**
 * A text post is verified immediately, so this gives its day-zero counts and
 * earnings baseline. A video retains the same financial evidence while its
 * counts wait for the content match; its earnings baseline needs a later read.
 */
async function recordPublishedCounts(
  ctx: MutationCtx,
  postId: Id<"posts">,
  published: Awaited<ReturnType<typeof getXPostForCaptionCheck>>,
  observedAt = Date.now(),
): Promise<void> {
  await updatePostMetrics(ctx, postId, publishedCounts(published), observedAt);
}

function publishedCounts(
  published: Awaited<ReturnType<typeof getXPostForCaptionCheck>>,
): PostMetricCounters {
  return {
    ...(published.views === undefined ? {} : { views: published.views }),
    ...published.engagement,
  };
}

/** A verification reading of the post on X, taken at the moment it is confirmed. */
export const publishedVerification = v.object({
  postedAt: v.number(),
  views: v.optional(v.number()),
  engagement: v.optional(postEngagement),
});
export type PublishedVerification = Infer<typeof publishedVerification>;

/**
 * Verifies a post from a reading of the live X post. The reading at
 * verification gives analytics day-zero counts and is the baseline earnings
 * measure later views against.
 *
 * @throws everything `verifyPost` throws.
 */
export async function verifyPostFromX(
  ctx: MutationCtx,
  postId: Id<"posts">,
  published: PublishedVerification,
  viewer: PostViewer = { role: "operator" },
): Promise<Doc<"posts">> {
  await verifyPost(ctx, postId, { postedAt: published.postedAt }, viewer);
  // Views and engagement come from one X read, so they are one observation.
  return await updatePostMetrics(ctx, postId, {
    ...(published.views === undefined ? {} : { views: published.views }),
    ...published.engagement,
  });
}

/** What the daily X sync needs to fetch a post's counts and store them. */
export const earningPost = v.object({ postId: v.id("posts"), xPostId: v.string() });
export type EarningPost = Infer<typeof earningPost>;

/**
 * One bounded page of current verified posts within 32 days of first verification.
 * Campaign closure does not shorten the post's earnings or collection window.
 * Skipped posts make a page shorter than requested; `continueCursor` still moves past
 * them, so paging covers every eligible post once.
 */
export async function listEarningPosts(
  ctx: QueryCtx,
  now: number,
  paginationOpts: PaginationOptions,
): Promise<PaginationResult<EarningPost>> {
  const result = await ctx.db
    .query("posts")
    .withIndex("by_isVerified_and_isActive_and_firstVerifiedAt", (q) =>
      q
        .eq("isVerified", true)
        .eq("isActive", true)
        .gte("firstVerifiedAt", now - POST_METRICS_WINDOW_MS)
        .lte("firstVerifiedAt", now),
    )
    .paginate(paginationOpts);
  const page: EarningPost[] = [];
  for (const post of result.page) {
    if (await shouldCollectPostMetrics(ctx, post, now)) {
      page.push({ postId: post._id, xPostId: post.xPostId });
    }
  }
  return { ...result, page };
}

/**
 * Resolve the ownership path once before choosing Analytics and financial destinations.
 */
async function metricPostContext(ctx: QueryCtx, post: Doc<"posts">) {
  const submission = await ctx.db.get("submissions", post.submissionId);
  const assignment = submission ? await ctx.db.get("assignments", submission.assignmentId) : null;
  const campaign = await ctx.db.get("campaigns", post.campaignId);
  return { assignment, campaign };
}

async function shouldCollectPostMetrics(ctx: QueryCtx, post: Doc<"posts">, now: number) {
  const { assignment, campaign } = await metricPostContext(ctx, post);
  return isPostCollectingAnalytics(post, assignment, campaign, now);
}

/**
 * The verified, active posts among `postIds` within their original collection window,
 * skipping removed posts, cancelled assignments, and, with `readSince`, posts that already have a
 * view reading at or after that time.
 *
 * @throws `invalid_state` for more than 100 posts, X's limit for one lookup.
 */
export async function listCollectionTargets(
  ctx: QueryCtx,
  postIds: Id<"posts">[],
  readSince?: number,
): Promise<EarningPost[]> {
  if (postIds.length > 100) throw apiError("invalid_state", { reason: "too_many_posts" });
  const targets: EarningPost[] = [];
  for (const postId of new Set(postIds)) {
    const post = await ctx.db.get("posts", postId);
    if (post === null || !(await shouldCollectPostMetrics(ctx, post, Date.now()))) continue;
    if (readSince !== undefined) {
      const recent = await ctx.db
        .query("postViewSnapshots")
        .withIndex("by_postId_and_observedAt", (q) =>
          q.eq("postId", postId).gte("observedAt", readSince),
        )
        .first();
      if (recent !== null) continue;
    }
    targets.push({ postId, xPostId: post.xPostId });
  }
  return targets;
}

const ENGAGEMENT_FIELDS = ["likes", "comments", "reposts", "quotes"] as const;

/** One post's counts from the daily X sync. */
export const syncedCounts = v.object({
  postId: v.id("posts"),
  views: v.number(),
  engagement: postEngagement,
  // Captured when X returned the counts, so delayed deliveries do not look fresh.
  observedAt: v.optional(v.number()),
  xPostId: v.optional(v.string()), // Expected provider identity, rechecked after the request.
});
export type SyncedCounts = Infer<typeof syncedCounts>;

/** What `saveSyncedCounts` stored, and which posts it skipped and why. */
export const syncedCountsResult = v.object({
  saved: v.number(),
  skipped: v.array(v.object({ postId: v.id("posts"), reason: v.string() })),
});
export type SyncedCountsResult = Infer<typeof syncedCountsResult>;

/**
 * Stores the sync's counts for each post that's still active, skipping posts
 * replaced or removed since they were listed. Each post is saved on its own: an
 * expected failure (an invalid count, a snapshot conflict) skips just that post,
 * and these are all raised before anything is written for it. Engagement is
 * checked first so a bad engagement count can't leave the views saved alone.
 */
export async function saveSyncedCounts(
  ctx: MutationCtx,
  counts: SyncedCounts[],
): Promise<SyncedCountsResult> {
  let saved = 0;
  const skipped: SyncedCountsResult["skipped"] = [];
  for (const { postId, views, engagement, observedAt, xPostId } of counts) {
    const post = await ctx.db.get("posts", postId);
    if (
      post === null ||
      (xPostId !== undefined && xPostId !== post.xPostId) ||
      !(await shouldCollectPostMetrics(ctx, post, Date.now()))
    )
      continue;
    try {
      await updatePostMetrics(ctx, postId, { views, ...engagement }, observedAt);
      saved++;
    } catch (error) {
      if (!(error instanceof ConvexError)) throw error;
      const data = error.data as { reason?: unknown; code?: unknown };
      skipped.push({ postId, reason: String(data.reason ?? data.code) });
    }
  }
  return { saved, skipped };
}
