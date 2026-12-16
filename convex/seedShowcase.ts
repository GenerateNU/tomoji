/**
 * The showcase seed: one creator account, one company account, and a
 * marketplace around them deep enough that every screen has something real on
 * it. Unlike `seed.ts` this is built to run where real data lives, so it writes
 * a receipt for every row it inserts and the clear deletes only those.
 *
 * Turn `TOMOJI_SHOWCASE_SEED` on for the run and off again afterwards. It is a
 * separate flag from `TOMOJI_DEV_SEED` on purpose: that one also arms the dev
 * seed's unguarded clears, which must never be reachable on production.
 *
 * `run` is an action driving a sequence of small phase mutations. A Convex
 * mutation gets a second of compute and a few thousand writes; this world is
 * far more of both, so no part of it can be one transaction. Each phase takes
 * an offset, does a slice, and says whether more is left. Phases pass nothing
 * to each other in memory — every row left a receipt, so the next phase reads
 * its input back out of the database. See `models/showcase/rebuild.ts`.
 */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { env, internalAction, internalMutation, type MutationCtx } from "./_generated/server";
import { apiError } from "./lib/errors";
import {
  seedCompanies,
  seedCreators,
  seedHostAccounts,
  seedOperator,
} from "./models/showcase/accounts";
import {
  closeDeferredBriefs,
  seedHostBriefs,
  seedMarketplaceBriefs,
} from "./models/showcase/briefs";
import { seedDisputes } from "./models/showcase/disputes";
import { seedEarningsSlice, seedHostEarnings, seedPostHistory } from "./models/showcase/earnings";
import { attachShowcaseMedia, requireShowcaseKey, showcaseMedia } from "./models/showcase/media";
import {
  seedBriefPipeline,
  seedHostPipeline,
  seedSubmissions,
  settleOlderWork,
} from "./models/showcase/pipeline";
import {
  seededAssignments,
  seededBriefs,
  seededCompanies,
  seededCreators,
} from "./models/showcase/rebuild";
import {
  clearShowcase,
  receipts,
  receiptsFor,
  showcaseStatus,
  trackNotifications,
} from "./models/showcase/registry";

/** Rows one phase may read back, and rows one clear pass may delete. */
const PHASE_LIMIT = 2_000;
/** Receipts `status` counts in one read. Past it the count is partial, not wrong. */
const STATUS_LIMIT = 12_000;
/**
 * How much of each list one transaction takes on. These are small because the
 * limit that bites is a mutation's second of compute, not its row count:
 * building one company is a dozen model calls, and one gated brief is a dozen
 * applications, each with their own reads, writes and notification.
 */
const BATCH = {
  companies: 3,
  creators: 4,
  hostCampaigns: 1,
  marketCompanies: 2,
  briefs: 2,
  drafts: 6,
  settle: 30,
  earnings: 4,
  posts: 8,
  notifications: 200,
} as const;
/** Passes one loop will drive before giving up on a phase that is not finishing. */
const MAX_PASSES = 400;

/**
 * Daily readings for the demo creator, every other day for the demo company's
 * other posts, weekly for the rest of the marketplace. Nobody opens the charts
 * on a filler creator's post, and every reading is two rows plus two receipts.
 */
const HOST_STEP_DAYS = 1;
const COMPANY_STEP_DAYS = 1;
const MARKET_STEP_DAYS = 7;

function requireShowcaseSeed() {
  if (env.TOMOJI_SHOWCASE_SEED !== "true")
    throw apiError("invalid_state", { reason: "showcase_seed_disabled" });
}

/**
 * Emails of the two accounts a visitor signs in as. A seed cannot create a
 * login — auth resolves the caller by their WorkOS id — so both must be real
 * invited accounts. Leave either out on a dev deployment and a stand-in nobody
 * can sign in as is created instead.
 */
const accountArgs = {
  creatorEmail: v.optional(v.string()),
  companyAdminEmail: v.optional(v.string()),
  // The Tomoji admin whose name goes on resolved disputes. Left out, a
  // stand-in is created; the operator views read the whole platform, so there
  // is nothing account-specific to attach either way.
  operatorEmail: v.optional(v.string()),
};

const sliced = v.object({ hasMore: v.boolean() });

/** The two accounts a visitor signs in as. Everything else hangs off these. */
export const runHost = internalMutation({
  args: accountArgs,
  returns: v.object({ creatorId: v.id("creators"), companyId: v.id("companies") }),
  handler: async (ctx, args) => {
    requireShowcaseSeed();
    const host = await seedHostAccounts(ctx, args, Date.now());
    return { creatorId: host.creator._id, companyId: host.company._id };
  },
});

export const runCompanies = internalMutation({
  args: { offset: v.number() },
  returns: sliced,
  handler: async (ctx, { offset }) => {
    requireShowcaseSeed();
    const { hasMore } = await seedCompanies(ctx, offset, BATCH.companies);
    return { hasMore };
  },
});

export const runCreators = internalMutation({
  args: { offset: v.number() },
  returns: sliced,
  handler: async (ctx, { offset }) => {
    requireShowcaseSeed();
    const { hasMore } = await seedCreators(ctx, Date.now(), offset, BATCH.creators);
    return { hasMore };
  },
});

export const runHostBriefs = internalMutation({
  args: { companyId: v.id("companies"), offset: v.number() },
  returns: sliced,
  handler: async (ctx, { companyId, offset }) => {
    requireShowcaseSeed();
    const company = await ctx.db.get("companies", companyId);
    const admin = await ctx.db
      .query("companyUsers")
      .withIndex("by_companyId", (q) => q.eq("companyId", companyId))
      .first();
    if (company === null || admin === null)
      throw apiError("invalid_state", { reason: "showcase_company_admin_missing" });
    const { hasMore } = await seedHostBriefs(
      ctx,
      company,
      admin,
      Date.now(),
      offset,
      BATCH.hostCampaigns,
    );
    return { hasMore };
  },
});

export const runMarketBriefs = internalMutation({
  args: { offset: v.number() },
  returns: sliced,
  handler: async (ctx, { offset }) => {
    requireShowcaseSeed();
    const companies = await seededCompanies(ctx, PHASE_LIMIT);
    const { hasMore } = await seedMarketplaceBriefs(
      ctx,
      companies,
      Date.now(),
      offset,
      BATCH.marketCompanies,
    );
    return { hasMore };
  },
});

/** The demo creator's own applications, offers and claims, placed first. */
export const runHostPipeline = internalMutation({
  args: { creatorId: v.id("creators"), companyId: v.id("companies") },
  returns: v.object({ assignments: v.number() }),
  handler: async (ctx, { creatorId, companyId }) => {
    requireShowcaseSeed();
    const open = (await seededBriefs(ctx, PHASE_LIMIT)).filter((row) => row.status === "open");
    const assignments = await seedHostPipeline(ctx, open, creatorId, companyId, Date.now());
    return { assignments: assignments.length };
  },
});

export const runBriefPipeline = internalMutation({
  args: { companyId: v.id("companies"), offset: v.number() },
  returns: v.object({ assignments: v.number(), hasMore: v.boolean() }),
  handler: async (ctx, { companyId, offset }) => {
    requireShowcaseSeed();
    const open = (await seededBriefs(ctx, PHASE_LIMIT)).filter((row) => row.status === "open");
    const creators = await seededCreators(ctx, PHASE_LIMIT);
    return await seedBriefPipeline(
      ctx,
      open,
      creators,
      companyId,
      Date.now(),
      offset,
      BATCH.briefs,
    );
  },
});

/**
 * Drafts and their reviews. `automated` picks which half of the briefs this
 * pass is for; the caller runs the human one to the end before starting the
 * automated one, so the AI verdicts come out as the newest drafts.
 */
export const runDrafts = internalMutation({
  args: { creatorId: v.id("creators"), automated: v.boolean(), offset: v.number() },
  returns: sliced,
  handler: async (ctx, { creatorId, automated, offset }) => {
    requireShowcaseSeed();
    const assignments = await seededAssignments(ctx, PHASE_LIMIT);
    return await seedSubmissions(
      ctx,
      assignments,
      creatorId,
      automated,
      Date.now(),
      offset,
      BATCH.drafts,
    );
  },
});

export const runSettle = internalMutation({
  args: { offset: v.number() },
  returns: sliced,
  handler: async (ctx, { offset }) => {
    requireShowcaseSeed();
    const assignments = await seededAssignments(ctx, PHASE_LIMIT);
    return await settleOlderWork(ctx, assignments, Date.now(), offset, BATCH.settle);
  },
});

export const runHostEarnings = internalMutation({
  args: { creatorId: v.id("creators"), companyId: v.id("companies") },
  returns: v.object({ posts: v.number(), payouts: v.number() }),
  handler: async (ctx, { creatorId, companyId }) => {
    requireShowcaseSeed();
    const assignments = await seededAssignments(ctx, PHASE_LIMIT);
    return await seedHostEarnings(ctx, assignments, creatorId, companyId, Date.now());
  },
});

export const runEarnings = internalMutation({
  args: { creatorId: v.id("creators"), companyId: v.id("companies"), offset: v.number() },
  returns: v.object({ posts: v.number(), payouts: v.number(), hasMore: v.boolean() }),
  handler: async (ctx, { creatorId, companyId, offset }) => {
    requireShowcaseSeed();
    const assignments = await seededAssignments(ctx, PHASE_LIMIT);
    return await seedEarningsSlice(
      ctx,
      assignments,
      creatorId,
      companyId,
      Date.now(),
      offset,
      BATCH.earnings,
    );
  },
});

/** Metric history for one slice of the seeded posts. */
export const runMetrics = internalMutation({
  args: { creatorId: v.id("creators"), companyId: v.id("companies"), offset: v.number() },
  returns: v.object({ posts: v.number(), rows: v.number(), hasMore: v.boolean() }),
  handler: async (ctx, { creatorId, companyId, offset }) => {
    requireShowcaseSeed();
    const now = Date.now();
    const { docIds, hasMore } = await receiptsFor(ctx, "posts", offset, BATCH.posts);
    let rows = 0;
    for (const docId of docIds) {
      const post = await ctx.db.get("posts", docId as Id<"posts">);
      if (post === null) continue;
      const campaign = await ctx.db.get("campaigns", post.campaignId);
      const step =
        post.creatorId === creatorId
          ? HOST_STEP_DAYS
          : campaign?.companyId === companyId
            ? COMPANY_STEP_DAYS
            : MARKET_STEP_DAYS;
      rows += await seedPostHistory(ctx, post, step, now);
    }
    return { posts: docIds.length, rows, hasMore };
  },
});

/**
 * Puts the demo company's paused and closed work into its real status, now
 * that there is work under it. Everything was built open, because a brief
 * closed before anyone applied to it is a campaign with nothing in it.
 */
export const runCloseBriefs = internalMutation({
  args: { companyId: v.id("companies") },
  returns: v.object({ campaigns: v.number(), briefs: v.number() }),
  handler: async (ctx, { companyId }) => {
    requireShowcaseSeed();
    return await closeDeferredBriefs(ctx, companyId, Date.now());
  },
});

/** The dispute queue, which is most of what the operator view has to show. */
export const runDisputes = internalMutation({
  args: { operatorEmail: v.optional(v.string()) },
  returns: v.object({ disputes: v.number() }),
  handler: async (ctx, { operatorEmail }) => {
    requireShowcaseSeed();
    const operator = await seedOperator(ctx, operatorEmail);
    const assignments = await seededAssignments(ctx, PHASE_LIMIT);
    return { disputes: await seedDisputes(ctx, assignments, operator) };
  },
});

/**
 * Records the notifications the earlier phases' model calls wrote on their
 * own. They are swept rather than tracked one by one because they are a side
 * effect of a dozen different model functions, and a sweep cannot miss one the
 * way a hand-placed `track` can.
 */
export const runNotifications = internalMutation({
  args: { since: v.number(), offset: v.number() },
  returns: v.object({ tracked: v.number(), hasMore: v.boolean() }),
  handler: async (ctx, { since, offset }) => {
    requireShowcaseSeed();
    return await trackNotifications(ctx, since, offset, BATCH.notifications);
  },
});

export const runStatus = internalMutation({
  args: {},
  returns: v.object({ rows: v.number(), isPartial: v.boolean() }),
  handler: async (ctx: MutationCtx) => {
    requireShowcaseSeed();
    const counted = await showcaseStatus(ctx, STATUS_LIMIT);
    return { rows: counted.total, isPartial: counted.isPartial };
  },
});

/**
 * Phase results, written out rather than inferred. An action that calls its
 * own file's mutations is circular to TypeScript — the module's type depends
 * on the action, whose type depends on the module — and the inference
 * collapses to `any` across the generated API. Annotating here breaks it.
 */
type Sliced = { hasMore: boolean };
type Settled = { posts: number; payouts: number };
type RunResult = {
  creatorId: Id<"creators">;
  companyId: Id<"companies">;
  assignments: number;
  posts: number;
  payouts: number;
  disputes: number;
  notifications: number;
  rows: number;
  isPartial: boolean;
};
type ClearResult = { deleted: number; keptAccounts: number; isDone: boolean };

/** Builds the whole world, a slice per transaction. */
export const run = internalAction({
  args: accountArgs,
  returns: v.object({
    creatorId: v.id("creators"),
    companyId: v.id("companies"),
    assignments: v.number(),
    posts: v.number(),
    payouts: v.number(),
    disputes: v.number(),
    notifications: v.number(),
    rows: v.number(),
    isPartial: v.boolean(),
  }),
  handler: async (ctx, args): Promise<RunResult> => {
    // Every row the run writes lands after this, so the notification sweep at
    // the end can tell this run's from what was already there.
    const since = Date.now() - 1;
    const { creatorId, companyId }: { creatorId: Id<"creators">; companyId: Id<"companies"> } =
      await ctx.runMutation(internal.seedShowcase.runHost, args);

    /** Drives one offset-taking phase to the end, a slice at a time. */
    const drive = async (
      step: (offset: number) => Promise<Sliced>,
      batch: number,
    ): Promise<void> => {
      let offset = 0;
      for (let pass = 0; pass < MAX_PASSES; pass++) {
        const result = await step(offset);
        if (!result.hasMore) return;
        offset += batch;
      }
      throw apiError("invalid_state", { reason: "showcase_phase_unfinished" });
    };

    await drive(
      (offset) => ctx.runMutation(internal.seedShowcase.runCompanies, { offset }),
      BATCH.companies,
    );
    await drive(
      (offset) => ctx.runMutation(internal.seedShowcase.runCreators, { offset }),
      BATCH.creators,
    );
    await drive(
      (offset) => ctx.runMutation(internal.seedShowcase.runHostBriefs, { companyId, offset }),
      BATCH.hostCampaigns,
    );
    await drive(
      (offset) => ctx.runMutation(internal.seedShowcase.runMarketBriefs, { offset }),
      BATCH.marketCompanies,
    );

    const hostPipeline: { assignments: number } = await ctx.runMutation(
      internal.seedShowcase.runHostPipeline,
      { creatorId, companyId },
    );
    let assignments = hostPipeline.assignments;
    await drive(async (offset) => {
      const slice: { assignments: number; hasMore: boolean } = await ctx.runMutation(
        internal.seedShowcase.runBriefPipeline,
        { companyId, offset },
      );
      assignments += slice.assignments;
      return slice;
    }, BATCH.briefs);

    // The human pass runs to the end before the automated one starts, so the
    // AI verdicts are the newest drafts in the database.
    for (const automated of [false, true]) {
      await drive(
        (offset) =>
          ctx.runMutation(internal.seedShowcase.runDrafts, { creatorId, automated, offset }),
        BATCH.drafts,
      );
    }
    await drive(
      (offset) => ctx.runMutation(internal.seedShowcase.runSettle, { offset }),
      BATCH.settle,
    );

    const hostSettled: Settled = await ctx.runMutation(internal.seedShowcase.runHostEarnings, {
      creatorId,
      companyId,
    });
    let posts = hostSettled.posts;
    let payouts = hostSettled.payouts;
    await drive(async (offset) => {
      const slice: Settled & Sliced = await ctx.runMutation(internal.seedShowcase.runEarnings, {
        creatorId,
        companyId,
        offset,
      });
      posts += slice.posts;
      payouts += slice.payouts;
      return slice;
    }, BATCH.earnings);

    // Metric history walks the posts the phase before it wrote, so its offset
    // counts rows returned rather than rows asked for.
    let metricOffset = 0;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const batch: { posts: number; rows: number; hasMore: boolean } = await ctx.runMutation(
        internal.seedShowcase.runMetrics,
        { creatorId, companyId, offset: metricOffset },
      );
      metricOffset += batch.posts;
      if (!batch.hasMore) break;
    }

    await ctx.runMutation(internal.seedShowcase.runCloseBriefs, { companyId });

    const { disputes }: { disputes: number } = await ctx.runMutation(
      internal.seedShowcase.runDisputes,
      { operatorEmail: args.operatorEmail },
    );

    let notifications = 0;
    await drive(async (offset) => {
      const batch: { tracked: number; hasMore: boolean } = await ctx.runMutation(
        internal.seedShowcase.runNotifications,
        { since, offset },
      );
      notifications += batch.tracked;
      return batch;
    }, BATCH.notifications);

    const counted: { rows: number; isPartial: boolean } = await ctx.runMutation(
      internal.seedShowcase.runStatus,
      {},
    );
    return {
      creatorId,
      companyId,
      assignments,
      posts,
      payouts,
      disputes,
      notifications,
      ...counted,
    };
  },
});

/** Deletes one pass of the world. `clear` drives it to the end. */
export const clearPass = internalMutation({
  args: {},
  returns: v.object({ deleted: v.number(), keptAccounts: v.number(), isDone: v.boolean() }),
  handler: async (ctx: MutationCtx) => {
    requireShowcaseSeed();
    return await clearShowcase(ctx, PHASE_LIMIT);
  },
});

export const clear = internalAction({
  args: {},
  returns: v.object({ deleted: v.number(), keptAccounts: v.number(), isDone: v.boolean() }),
  handler: async (ctx): Promise<ClearResult> => {
    let deleted = 0;
    let keptAccounts = 0;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const result: ClearResult = await ctx.runMutation(internal.seedShowcase.clearPass, {});
      deleted += result.deleted;
      keptAccounts = result.keptAccounts;
      if (result.isDone) return { deleted, keptAccounts, isDone: true };
    }
    return { deleted, keptAccounts, isDone: false };
  },
});

export const status = internalMutation({
  args: {},
  returns: v.object({
    total: v.number(),
    isPartial: v.boolean(),
    byTable: v.array(v.object({ table: v.string(), count: v.number() })),
  }),
  handler: async (ctx: MutationCtx) => {
    requireShowcaseSeed();
    const { rows, isPartial } = await receipts(ctx, STATUS_LIMIT);
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.table, (counts.get(row.table) ?? 0) + 1);
    return {
      total: rows.length,
      isPartial,
      byTable: [...counts]
        .map(([table, count]) => ({ table, count }))
        .sort((a, b) => b.count - a.count),
    };
  },
});

/**
 * Hangs already-uploaded files on the seeded world. Separate from `run`
 * because the bytes go to S3 from a script, not from a mutation, and because a
 * logo can be replaced without rebuilding everything around it.
 */
export const attachMedia = internalMutation({
  args: { files: v.array(showcaseMedia) },
  returns: v.object({ companies: v.number(), creators: v.number(), videos: v.number() }),
  handler: async (ctx, { files }) => {
    requireShowcaseSeed();
    return await attachShowcaseMedia(ctx, files.map(requireShowcaseKey));
  },
});
