import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { getCreatorViewActivity, viewActivity, viewActivityRange } from "./models/creatorActivity";
import { companyQuery, creatorMutation, creatorQuery } from "./lib/functions";
import {
  completeCreatorOnboarding,
  creatorProfile,
  creatorStats,
  getCreatorStats,
  getVisibleCreatorStats,
  creatorProfileUpdate,
  listCreators,
  ownCreatorProfile,
  requireCreatorProfile,
  requireCreatorProfileById,
  requireCreatorProfileCompletion,
  updateCreatorProfile,
} from "./models/creators";
import { profileCompletion } from "./models/profileCompletion";

/** Returns all user-facing fields in the authenticated creator's profile. */
export const me = creatorQuery({
  args: {},
  returns: ownCreatorProfile,
  handler: async (ctx) => {
    return await requireCreatorProfile(ctx, ctx.user);
  },
});

/**
 * Returns how complete the authenticated creator's profile is: a whole percent
 * and each item that counts toward it, in display order.
 */
export const completion = creatorQuery({
  args: {},
  returns: profileCompletion,
  handler: async (ctx) => {
    return await requireCreatorProfileCompletion(ctx, ctx.user);
  },
});

/** What the authenticated creator's published work adds up to, for their profile. */
export const myStats = creatorQuery({
  args: {},
  returns: creatorStats,
  handler: async (ctx) => {
    const { creatorId } = await requireCreatorProfile(ctx, ctx.user);
    return await getCreatorStats(ctx, creatorId);
  },
});

/**
 * Daily view accrual across the signed-in creator's posts, for their activity
 * grid. The caller supplies the window and its time zone because only the
 * browser knows which calendar day a reading falls on for the person reading it.
 *
 * Creator-only: a company sees the summary figures, not the day-by-day history.
 */
export const myViewActivity = creatorQuery({
  args: viewActivityRange.fields,
  returns: viewActivity,
  handler: async (ctx, range) => {
    const { creatorId } = await requireCreatorProfile(ctx, ctx.user);
    return await getCreatorViewActivity(ctx, creatorId, range);
  },
});

/** Lists active creator profiles for companies with cursor pagination. */
export const list = companyQuery({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(creatorProfile),
  handler: async (ctx, args) => {
    return await listCreators(ctx, args);
  },
});

/**
 * Returns a specific active creator profile to a company. Any company may read
 * any active creator: profiles are the marketplace's shop window, and nothing
 * marks one private.
 *
 * @throws `not_found` if the creator does not exist or is not active.
 */
export const get = companyQuery({
  args: { creatorId: v.id("creators") },
  returns: creatorProfile,
  handler: async (ctx, args) => {
    return await requireCreatorProfileById(ctx, args.creatorId);
  },
});

/**
 * What a creator's published work adds up to, for a company deciding on them.
 * Kept out of `get` so listing profiles does not read every creator's posts.
 *
 * @throws `not_found` if the creator does not exist or is not active.
 */
export const stats = companyQuery({
  args: { creatorId: v.id("creators") },
  returns: creatorStats,
  handler: async (ctx, args) => {
    return await getVisibleCreatorStats(ctx, args.creatorId);
  },
});

/** Updates the authenticated creator's editable profile fields. */
export const update = creatorMutation({
  args: creatorProfileUpdate.fields,
  returns: ownCreatorProfile,
  handler: async (ctx, args) => {
    const profile = await updateCreatorProfile(ctx, ctx.user, args);
    const { niches, skills, followerRange } = args;
    if ([niches, skills, followerRange].some((field) => field !== undefined)) {
      await ctx.scheduler.runAfter(0, internal.opportunityScores.scoreCreator, {
        creatorId: profile.creatorId,
      });
    }
    return profile;
  },
});

/**
 * Marks the creator's onboarding finished once their profile carries what the
 * flow collects. Until it is set, sign-in routes them back into onboarding.
 *
 * @throws `invalid_state` with reason `onboarding_incomplete` and the missing
 * field names when something is still unset.
 */
export const completeOnboarding = creatorMutation({
  args: {},
  returns: ownCreatorProfile,
  handler: async (ctx) => await completeCreatorOnboarding(ctx, ctx.user),
});
