import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import { apiError } from "./lib/errors";
import { requireIdentity } from "./lib/authz";
import { action, env, internalMutation, internalQuery } from "./_generated/server";
import {
  authedQuery,
  creatorMutation,
  creatorContext,
  creatorQuery,
  operatorAction,
  authedMutation,
  authedContext,
  requireCallerViewer,
  requireCallerReviewerViewer,
} from "./lib/functions";
import {
  createPost,
  getPostCaptionInput,
  captionCheckReservation,
  creatorCaptionCheck,
  startCreatorCaptionCheck,
  finishCreatorCaptionCheck,
  earningPost,
  listEarningPosts,
  listPosts,
  postCreate,
  postListFilters,
  postEngagement,
  postReplacement,
  postView,
  publishedVerification,
  startPostVerificationRead,
  verifyPostFromX,
  toPostView,
  replacePost,
  requirePost,
  unverifyPost,
  updatePostEngagement,
  updatePostViews,
} from "./models/posts";
import {
  creatorPostDetail,
  creatorPostList,
  getCreatorPost,
  getViewHistory,
  listCreatorPosts,
  viewHistory as viewHistoryResult,
  viewHistoryArgs,
} from "./models/creatorPosts";
import { getPostSummary, postSummary, postSummaryRange } from "./models/postSummaries";
import { requireCallerCreatorId } from "./models/users";
import schema from "./schema";
import { getXPostForCaptionCheck, getXPostText, normalizeCaption } from "./lib/xApi";

/**
 * Records the live X post for the caller's approved submission. The link is
 * stored in its canonical `https://x.com/<handle>/status/<id>` form, and the
 * post starts unverified.
 *
 * @throws `not_found` if the submission doesn't exist or isn't the caller's.
 * @throws `invalid_state` if the submission isn't approved, the assignment
 * isn't active, or the URL isn't an X post link.
 * @throws `conflict` if the submission already has a post, or another post
 * uses the same X post.
 * @returns the new post's id.
 */
export const create = creatorMutation({
  args: postCreate.fields,
  returns: v.id("posts"),
  handler: async (ctx, args) => {
    const creatorId = await requireCallerCreatorId(ctx, ctx.user);
    return await createPost(ctx, creatorId, args);
  },
});

/**
 * Gets one post. Creators see their own, company users see their company's,
 * and operators see all.
 *
 * @throws `not_found` if the post doesn't exist or isn't visible to the caller.
 */
export const get = authedQuery({
  args: { postId: v.id("posts") },
  returns: postView,
  handler: async (ctx, args) => {
    return toPostView(
      await requirePost(ctx, await requireCallerViewer(ctx, ctx.user), args.postId),
    );
  },
});

/**
 * Lists active posts, newest first, for exactly one of `assignmentId` or
 * `campaignId`. An assignment has at most one active post per deliverable, all
 * returned in one page. Listing by campaign is for the owning
 * company and operators.
 *
 * @throws `invalid_state` unless exactly one filter is given.
 * @throws `not_found` if the assignment or campaign isn't visible to the caller.
 * @throws `forbidden` if a creator lists by campaign.
 */
export const list = authedQuery({
  args: postListFilters.fields,
  returns: paginationResultValidator(postView),
  handler: async (ctx, args) => {
    const result = await listPosts(ctx, await requireCallerViewer(ctx, ctx.user), args);
    return { ...result, page: result.page.map(toPostView) };
  },
});

/**
 * The calling creator's active posts for the Posts page, newest first, with
 * each post's brief, company, current X counts, and earnings so far. Earnings
 * follow the deliverable, so a replacement post keeps what the one before it
 * earned. Reads the creator's 50 most recent assignments per status and 2,000
 * most recent payouts; `isPartial` says more exist.
 */
export const listMine = creatorQuery({
  args: {},
  returns: creatorPostList,
  handler: async (ctx) => {
    return await listCreatorPosts(ctx, await requireCallerCreatorId(ctx, ctx.user));
  },
});

/**
 * One of the calling creator's active posts, with the assignment's agreed
 * terms and each payout it has earned, oldest first.
 *
 * @throws `not_found` if the post doesn't exist, was replaced, or isn't the caller's.
 */
export const getMine = creatorQuery({
  // A string, not v.id: the ID can come from a link, and a malformed one is not_found.
  args: { postId: v.string() },
  returns: creatorPostDetail,
  handler: async (ctx, args) => {
    const postId = ctx.db.normalizeId("posts", args.postId);
    if (postId === null) throw apiError("not_found", { resource: "post" });
    return await getCreatorPost(ctx, await requireCallerCreatorId(ctx, ctx.user), postId);
  },
});

/**
 * How the calling creator's views (or `metric`) grew since `from` (null for all
 * time), across all their active posts or just `postId`, from each X refresh's
 * saved counts. Reads at most 4,000 counts; `isPartial` says more exist.
 *
 * @throws `not_found` if `postId` doesn't exist, was replaced, or isn't the caller's.
 */
export const viewHistory = creatorQuery({
  args: viewHistoryArgs.fields,
  returns: viewHistoryResult,
  handler: async (ctx, args) => {
    return await getViewHistory(ctx, await requireCallerCreatorId(ctx, ctx.user), args);
  },
});

/**
 * The calling creator's average views and likes per verified post that went
 * live since `from`, for Home's posts card. With `previousFrom`, also the
 * averages for posts from then until `from`, for the percentage change. What
 * posts earned comes from `payouts.summary`.
 *
 * @throws `invalid_state` with `summary_range_invalid` if `previousFrom` isn't before `from`.
 */
export const summary = creatorQuery({
  args: postSummaryRange.fields,
  returns: postSummary,
  handler: async (ctx, args) =>
    await getPostSummary(ctx, await requireCallerCreatorId(ctx, ctx.user), args),
});

/**
 * Replaces the caller's unverified post with a new one for a new link. The old
 * post stays as an inactive record for disputes, reachable through `get`.
 *
 * @throws `not_found` if the post doesn't exist or isn't the caller's.
 * @throws `invalid_state` if the post was already replaced or is verified, the
 * assignment isn't active, or the URL isn't an X post link.
 * @throws `conflict` if another submission used the same X post.
 * @returns the new post.
 */
export const replace = creatorMutation({
  args: { postId: v.id("posts"), ...postReplacement.fields },
  returns: postView,
  handler: async (ctx, { postId, ...fields }) => {
    const creatorId = await requireCallerCreatorId(ctx, ctx.user);
    return toPostView(await replacePost(ctx, creatorId, postId, fields));
  },
});

/** Authorizes the reviewer and names the post to read, before any paid X lookup. */
export const beginVerify = internalQuery({
  args: { postId: v.id("posts") },
  returns: v.object({ xPostId: v.string() }),
  handler: async (ctx, { postId }) => {
    const { user } = await authedContext(ctx);
    const viewer = await requireCallerReviewerViewer(ctx, user);
    return await startPostVerificationRead(ctx, viewer, postId);
  },
});

/** Applies a reading of the live post to the same post the reviewer was authorized for. */
export const applyVerify = internalMutation({
  args: { postId: v.id("posts"), published: publishedVerification },
  returns: postView,
  handler: async (ctx, { postId, published }) => {
    const { user } = await authedContext(ctx);
    const viewer = await requireCallerReviewerViewer(ctx, user);
    return toPostView(await verifyPostFromX(ctx, postId, published, viewer));
  },
});

/**
 * Marks a post verified after a reviewer checks it against the approved
 * submission. Operators and company users may both verify; a company user only
 * reaches their own company's posts. `postedAt` and the day-zero counts come
 * from X, so nobody types them.
 *
 * @throws `forbidden` if the caller is a creator, who would be confirming
 * their own payout.
 * @throws `not_found` if the post doesn't exist or the caller may not see it.
 * @throws `invalid_state` if the assignment isn't active or the post is
 * already verified.
 * @throws `misconfigured` if the X bearer token isn't set.
 */
export const verify = action({
  args: { postId: v.id("posts") },
  returns: postView,
  handler: async (ctx, { postId }): Promise<Infer<typeof postView>> => {
    await requireIdentity(ctx);
    const { xPostId } = await ctx.runQuery(internal.posts.beginVerify, { postId });
    const token = env.X_BEARER_TOKEN?.trim();
    if (!token) throw apiError("misconfigured", { reason: "x_bearer_token_missing" });
    const published = await getXPostForCaptionCheck(token, xPostId);
    return await ctx.runMutation(internal.posts.applyVerify, {
      postId,
      published: {
        postedAt: published.postedAt,
        views: published.views,
        engagement: published.engagement,
      },
    });
  },
});

/**
 * Marks a verified post unverified, for example when it doesn't match the
 * approved submission. The creator can then fix the link.
 *
 * @throws `forbidden` if the caller is a creator.
 * @throws `not_found` if the post doesn't exist or the caller may not see it.
 * @throws `invalid_state` if the assignment isn't active or the post isn't verified.
 */
export const unverify = authedMutation({
  args: { postId: v.id("posts") },
  returns: postView,
  handler: async (ctx, args) => {
    const viewer = await requireCallerReviewerViewer(ctx, ctx.user);
    return toPostView(await unverifyPost(ctx, args.postId, viewer));
  },
});

/** Stores a post's current view count, which payouts use. For the X metrics sync. */
export const updateViews = internalMutation({
  args: { postId: v.id("posts"), views: v.number() },
  returns: schema.doc("posts"),
  handler: async (ctx, { postId, views }) => {
    return await updatePostViews(ctx, postId, views);
  },
});

/** Stores a post's engagement counts, apart from its views. For the X metrics sync. */
export const updateEngagement = internalMutation({
  args: { postId: v.id("posts"), ...postEngagement.fields },
  returns: schema.doc("posts"),
  handler: async (ctx, { postId, ...engagement }) => {
    return await updatePostEngagement(ctx, postId, engagement);
  },
});

/** Loads the linked post ID and creator-submitted caption for the operator action. */
export const captionInput = internalQuery({
  args: { postId: v.id("posts") },
  returns: v.object({ xPostId: v.string(), caption: v.optional(v.string()) }),
  handler: async (ctx, { postId }) => await getPostCaptionInput(ctx, postId),
});

const captionMatch = v.union(v.literal("match"), v.literal("mismatch"), v.literal("no_caption"));

/** Compares the published caption to the approved submission for operator verification. */
export const checkCaption = operatorAction({
  args: { postId: v.id("posts") },
  returns: captionMatch,
  handler: async (ctx, { postId }): Promise<"match" | "mismatch" | "no_caption"> => {
    const input = await ctx.runQuery(internal.posts.captionInput, { postId });
    if (!input.caption) return "no_caption";
    const token = env.X_BEARER_TOKEN?.trim();
    if (!token) throw apiError("misconfigured", { reason: "x_bearer_token_missing" });
    const published = await getXPostText(token, input.xPostId);
    // A creator can replace the post while the provider request is in flight.
    await ctx.runQuery(internal.posts.captionInput, { postId });
    return normalizeCaption(input.caption) === normalizeCaption(published) ? "match" : "mismatch";
  },
});

/** What one X read tells us about the live version of a creator's published post. */
const publishedPost = v.object({
  text: v.string(),
  authorId: v.string(),
  postedAt: v.number(),
  latestEditId: v.string(),
  hasExtraContent: v.boolean(),
  video: v.optional(v.object({ durationMs: v.number(), url: v.string() })),
  views: v.optional(v.number()),
  engagement: v.optional(postEngagement),
});

/** Reserves a lookup after proving the caller owns the current active post. */
export const beginCaptionCheck = internalMutation({
  args: { postId: v.id("posts") },
  returns: captionCheckReservation,
  handler: async (ctx, { postId }) => {
    const { user } = await creatorContext(ctx);
    return await startCreatorCaptionCheck(ctx, await requireCallerCreatorId(ctx, user), postId);
  },
});

/** Applies a successful provider response to the same owned post checked earlier. */
export const saveCaptionCheck = internalMutation({
  args: {
    postId: v.id("posts"),
    startedAt: v.number(),
    published: publishedPost,
  },
  returns: creatorCaptionCheck,
  handler: async (ctx, { postId, startedAt, published }) => {
    const { user } = await creatorContext(ctx);
    return await finishCreatorCaptionCheck(
      ctx,
      await requireCallerCreatorId(ctx, user),
      postId,
      startedAt,
      published,
    );
  },
});

const creatorCaptionResult = v.object({
  status: creatorCaptionCheck,
  publishedCaption: v.optional(v.string()),
});

/** Checks the published X caption for an approved draft from the calling creator. */
export const checkMyCaption = action({
  args: { postId: v.id("posts") },
  returns: creatorCaptionResult,
  handler: async (ctx, { postId }): Promise<Infer<typeof creatorCaptionResult>> => {
    await requireIdentity(ctx);
    const input = await ctx.runMutation(internal.posts.beginCaptionCheck, { postId });
    if (input.status !== "lookup") return { status: input.status };
    const token = env.X_BEARER_TOKEN?.trim();
    if (!token) throw apiError("misconfigured", { reason: "x_bearer_token_missing" });
    const published = await getXPostForCaptionCheck(token, input.xPostId);
    const status = await ctx.runMutation(internal.posts.saveCaptionCheck, {
      postId,
      startedAt: input.startedAt,
      published,
    });
    // Only return the public text after the write rechecks the caller and the active link.
    return status === "mismatch" ? { status, publishedCaption: published.text } : { status };
  },
});

/** Internal: posts for the daily X metrics sync, across every company. */
export const listEarning = internalQuery({
  args: { now: v.number(), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(earningPost),
  handler: async (ctx, { now, paginationOpts }) => await listEarningPosts(ctx, now, paginationOpts),
});
