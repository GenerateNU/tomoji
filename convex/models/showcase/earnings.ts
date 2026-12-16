import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { apiError } from "../../lib/errors";
import { POST_METRICS_WINDOW_MS } from "../../lib/metricCollection";
import { createPayout } from "../payouts";
import type { SeededAssignment } from "./pipeline";
import { SHOWCASE_WORKOS_PREFIX, track } from "./registry";

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** Days the creator's activity grid draws: 24 weeks of 7. */
/**
 * Where every seeded post's "View post on X" goes. A real, public post, so the
 * link resolves at the showcase; it is nobody's work in this world, and the
 * handle in it is not the creator the post is attached to.
 */
const SHOWCASE_POST_URL = "https://x.com/daoho04/status/2114490773043388518";

const ACTIVITY_DAYS = 168;
/** How old the demo creator's newest post is. */
const HOST_FIRST_POST_AGE = 3;
const HOST_POST_LIMIT = 14;
/**
 * Of those, the most that may be on the demo company's own briefs. The rest
 * are the ladder that fills the activity grid, so this is also the floor on
 * how far back that grid reaches.
 */
const HOST_OWN_POSTS = 4;

/**
 * Days between one demo-creator post and the next. Collection runs for 32 days
 * after a post goes live, so a grid cell only has a reading in it if some post
 * was inside its window that day. Spacing the posts to span the grid is what
 * makes the creator's activity read as a working year rather than a few
 * islands, and the step has to come from how many posts there are: too wide
 * and the grid gains holes, too narrow and it stops short of the left edge.
 */
function hostStep(count: number): number {
  if (count <= 1) return 15;
  // A post's readings run forward from the day after it went live, so the
  // oldest post has to be older than the grid for its left edge to be covered,
  // and no two posts may sit more than a collection window apart.
  const span = ACTIVITY_DAYS + 4 - HOST_FIRST_POST_AGE;
  return Math.min(32, Math.max(6, Math.ceil(span / (count - 1))));
}
/** Settlement periods a post is paid over. More of them, more of an earnings curve. */
const HOST_PERIODS = 5;
const MARKET_PERIODS = 2;
/**
 * Days between one settlement and the next. The demo creator's own earnings
 * chart plots a point per settlement, so a slower cadence leaves the month
 * they land on with a bar or two; everyone else settles weekly, as the live
 * sweep does, because nobody opens their chart.
 */
const HOST_CADENCE_DAYS = 4;
const MARKET_CADENCE_DAYS = 7;

/**
 * How old everyone else's posts are. Weighted hard towards the last few weeks,
 * because the company's analytics opens on this week and a marketplace whose
 * work is evenly spread over five months has an empty screen on the day. A
 * busy account's posting history really does look like this: most of it
 * recent, a tail behind it.
 */
function marketAge(index: number): number {
  const bucket = index % 10;
  if (bucket < 3) return spread(index, 1, 6);
  if (bucket < 7) return spread(index + 31, 7, 34);
  return spread(index + 67, 35, 140);
}

/**
 * Days collection runs for, less a day of margin. The demo company's analytics
 * reads only posts still inside this window, and a single post past it blanks
 * the whole views chart, so nothing published on its briefs is older.
 */
const COLLECTING_DAYS = Math.floor(POST_METRICS_WINDOW_MS / DAY) - 1;

/**
 * The moment a post went live. Posts are placed a whole number of days back,
 * which would land every one of them at the same time of day and collapse
 * every day's readings onto a single instant — the company's sparkline reads
 * its posts in observation order, so a cluster like that gives it one point to
 * draw. The hour offset spreads them around the clock.
 */
function postedAtFor(now: number, ageDays: number, index: number): number {
  // A post placed less than a day back is spread around the clock by its own
  // age already, and the offset would push it out of the window it was put in.
  const offset = ageDays < 1 ? 0 : ((index * 7) % 24) * HOUR;
  return now - ageDays * DAY - offset;
}

/** When a post's first metric reading lands, in days after it went live. */
const FIRST_READING_DAYS = 2 / 24;

/**
 * The hours of today the demo company's newest posts are placed in. Its
 * analytics page opens on "this week", and both the Performance and the Posts
 * tab filter on the day a post went live, so with nothing inside that window
 * the page opens on two empty tabs. Hours rather than days because the window
 * is only a few hours wide early on a Monday.
 *
 * The floor clears the wait before a post has been read at all, which is the
 * two hours to its first verification plus the two from there to its first
 * reading. That matters more than it looks: a post with nothing recorded yet
 * counts as unknown rather than zero, and a single one of those blanks the
 * company's views chart. The ceiling keeps them inside today. Spread across
 * that range rather than stacked on one hour because the company's sparkline
 * reads its posts in observation order, and posts sharing an instant give it a
 * single point to draw.
 */
const HOST_COMPANY_FIRST_HOUR = 6;
const HOST_COMPANY_LAST_HOUR = 21;

function hostCompanyAge(index: number): number {
  if (index % 3 !== 0) return spread(index, 1, COLLECTING_DAYS);
  return spread(index, HOST_COMPANY_FIRST_HOUR, HOST_COMPANY_LAST_HOUR) / 24;
}

/**
 * The demo creator's own posts on those briefs. The floor is what puts money
 * on the current month: a post pays from its own date forward, so one posted
 * yesterday has not settled anything yet, and a page opened early in a month
 * would read as a drop from the last one. The ceiling keeps every one of them
 * inside the collection window the company's analytics reads.
 */
function hostOwnAge(index: number): number {
  return spread(index, 8, 20);
}

export type SeededPost = {
  postId: Id<"posts">;
  views: number;
  postedAt: number;
};

/**
 * A deterministic spread so two runs produce the same numbers and nobody has
 * to explain why the chart moved between demos.
 */
function spread(seed: number, min: number, max: number): number {
  let hash = seed * 2654435761;
  hash ^= hash >>> 13;
  return min + (Math.abs(hash) % (max - min + 1));
}

/**
 * The engagement counts that go with a view total, at believable rates. The
 * seed has to be the post's, never the reading's: these counters are
 * cumulative, and the creator's charts plot the difference between one day and
 * the next. A rate that moved between readings would send likes backwards and
 * draw a chart with negative days on it.
 */
function engagement(views: number, seed: number) {
  const likeRate = 0.021 + spread(seed, 0, 18) / 1000;
  return {
    likes: Math.round(views * likeRate),
    comments: Math.round(views * (likeRate / 6)),
    reposts: Math.round(views * (likeRate / 3)),
    quotes: Math.round(views * (likeRate / 12)),
  };
}

/**
 * Posts are inserted rather than created through `createPost`, which requires
 * a real X post id. A seeded post must never be read from X: the sync filters
 * ids through `xPostIdPattern` before it calls the API, so the id's format is
 * what stops a credit being spent on it, and a numeric one would be a live
 * lookup against a post that is not ours.
 *
 * The link is a real post, by the showcase's own request, so that following it
 * lands somewhere rather than on an error page. It is deliberately the same
 * one everywhere and is not built from the id beside it: nothing reads the
 * two as a pair, and the sync keys on the id alone.
 */
async function seedPost(
  ctx: MutationCtx,
  submission: Doc<"submissions">,
  assignment: Doc<"assignments">,
  index: number,
  postedAt: number,
  now: number,
): Promise<SeededPost | null> {
  if (submission.status !== "approved") return null;
  const xPostId = `${SHOWCASE_WORKOS_PREFIX}${index}`;
  const views = spread(index + 977, 18_000, 540_000);
  const postId = await ctx.db.insert("posts", {
    submissionId: submission._id,
    campaignId: assignment.campaignId,
    creatorId: assignment.creatorId,
    url: SHOWCASE_POST_URL,
    xPostId,
    isActive: true,
    postedAt,
    firstVerifiedAt: postedAt + 2 * HOUR,
    earningsTrackingVersion: 1,
    isVerified: true,
    captionCheck: "match",
    videoCheck: "match",
    views,
    viewsUpdatedAt: Math.min(now, postedAt + POST_METRICS_WINDOW_MS),
    ...engagement(views, index),
    engagementUpdatedAt: { likes: now, comments: now, reposts: now, quotes: now },
  });
  await track(ctx, "posts", postId);
  return { postId, views, postedAt };
}

/** How much of a post's final total it had reached, day by day. A post front-loads. */
function reachedByDay(day: number): number {
  // A saturating curve: fast for a week, then a long tail that never quite
  // stops. Deterministic, so the same post draws the same line every run.
  return 1 - Math.exp(-day / 5.2);
}

/**
 * Daily history for the charts. Written into both snapshot tables because the
 * creator's post charts read views from one and every other metric from the
 * other; seeding only one leaves half of each chart flat.
 *
 * `stepDays` is how often a reading was taken. The demo creator's posts get a
 * reading every day, which is what fills their activity grid; the rest are
 * coarser, because nobody opens those charts and every row costs a write.
 */
export async function seedPostHistory(
  ctx: MutationCtx,
  post: Doc<"posts">,
  stepDays: number,
  now: number,
): Promise<number> {
  const existing = await ctx.db
    .query("postViewSnapshots")
    .withIndex("by_postId_and_observedAt", (q) => q.eq("postId", post._id))
    .first();
  if (existing !== null) return 0;
  const views = post.views ?? 0;
  const start = post.firstVerifiedAt ?? post.postedAt ?? post._creationTime;
  const endsAt = Math.min(now, start + POST_METRICS_WINDOW_MS);
  // One rate for the post, held across every reading of it.
  let seed = 0;
  for (const ch of post._id) seed = (seed * 31 + ch.charCodeAt(0)) % 100_000;
  let written = 0;
  async function reading(day: number): Promise<boolean> {
    const observedAt = start + day * DAY;
    if (observedAt > endsAt) return false;
    const cumulative = Math.round(views * reachedByDay(day));
    const sourceKey = `${SHOWCASE_WORKOS_PREFIX}hour_${Math.round(day * 24)}`;
    const counters = { views: cumulative, ...engagement(cumulative, seed) };
    const viewId = await ctx.db.insert("postViewSnapshots", {
      postId: post._id,
      observedAt,
      sourceKey,
      receivedAt: observedAt,
      ...counters,
    });
    await track(ctx, "postViewSnapshots", viewId);
    const metricId = await ctx.db.insert("postMetricSnapshots", {
      postId: post._id,
      observedAt,
      sourceKey,
      receivedAt: observedAt,
      ...counters,
    });
    await track(ctx, "postMetricSnapshots", metricId);
    written += 2;
    return true;
  }
  // A reading on the day it went live, whatever the step. Company analytics
  // sums its posts day by day and a post with nothing recorded yet is unknown
  // rather than zero — one of those blanks the whole company's chart for that
  // day, so no seeded post is ever left without a first reading.
  await reading(FIRST_READING_DAYS);
  for (let day = stepDays; await reading(day); day += stepDays);
  return written;
}

/**
 * The earnings agreement behind a post, written already settled. The live path
 * would schedule a sweep that runs every minute; a seeded row has nothing left
 * to read, so it arrives complete and the sweep never sees it.
 */
async function seedEarnings(
  ctx: MutationCtx,
  post: SeededPost,
  assignment: Doc<"assignments">,
  deliverableId: Id<"deliverables">,
  now: number,
): Promise<{ earningsId: Id<"deliverableEarnings">; amount: number }> {
  const startedAt = post.postedAt + 2 * HOUR;
  const endsAt = startedAt + 30 * DAY;
  const variable = Math.min(
    Math.round((post.views / 1000) * assignment.cpmRateCents),
    Math.max(assignment.paymentCapCents - assignment.fixedFeeCents, 0),
  );
  const amount = assignment.fixedFeeCents + variable;
  const earningsId = await ctx.db.insert("deliverableEarnings", {
    assignmentId: assignment._id,
    deliverableId,
    postId: post.postId,
    creatorId: assignment.creatorId,
    companyId: assignment.companyId,
    campaignId: assignment.campaignId,
    fixedFeeCents: assignment.fixedFeeCents,
    cpmRateCents: assignment.cpmRateCents,
    paymentCapCents: assignment.paymentCapCents,
    currency: "usd",
    policyVersion: 1,
    startedAt,
    endsAt,
  });
  await track(ctx, "deliverableEarnings", earningsId);
  // Parked, not scheduled: `nextCheckAt` is what the one-minute sweep reads,
  // and a complete row with none is invisible to it.
  const scheduleId = await ctx.db.insert("earningsSchedules", {
    earningsId,
    status: "complete",
    retryCount: 0,
    lastAttemptedAt: now,
  });
  await track(ctx, "earningsSchedules", scheduleId);
  return { earningsId, amount };
}

/** The settlement record a payout points back to. */
async function seedCalculation(
  ctx: MutationCtx,
  earningsId: Id<"deliverableEarnings">,
  post: SeededPost,
  assignment: Doc<"assignments">,
  deliverableId: Id<"deliverables">,
  payout: Doc<"payouts">,
  periodIndex: number,
  isFinal: boolean,
  cutoffViews: number,
  now: number,
): Promise<void> {
  const fixed = periodIndex === 0 ? assignment.fixedFeeCents : 0;
  const calculationId = await ctx.db.insert("earningCalculations", {
    earningsId,
    assignmentId: assignment._id,
    deliverableId,
    postId: post.postId,
    periodIndex,
    periodStartsAt: post.postedAt + 2 * HOUR,
    periodEndsAt: payout.earningPeriod?.endsAt ?? now,
    isFinal,
    component: "combined",
    sourceKey: payout.sourceKey,
    status: "recorded",
    fixedFeeCents: assignment.fixedFeeCents,
    cpmRateCents: assignment.cpmRateCents,
    paymentCapCents: assignment.paymentCapCents,
    currency: "usd",
    policyVersion: 1,
    baselineViews: 0,
    cutoffViews,
    cumulativeEligibleViews: cutoffViews,
    fixedEarnedCents: assignment.fixedFeeCents,
    variableEarnedCents: Math.max(payout.amount - fixed, 0),
    totalEarnedCents: payout.amount,
    newFixedCents: fixed,
    newVariableCents: Math.max(payout.amount - fixed, 0),
    newPayoutCents: payout.amount,
    capApplied: payout.amount >= assignment.paymentCapCents,
    payoutId: payout._id,
    calculatedAt: now,
    completedAt: now,
  });
  await track(ctx, "earningCalculations", calculationId);
}

/**
 * The payment states a payout passes through, minus the failures. Weighted
 * towards money the company still owes, because the payout page is one of the
 * screens the demo is for and an empty "needs approval" list says nothing. One
 * payout is left approvable so a real test charge can be run on the day.
 */
const PAYOUT_STATES = [
  "transferred",
  "pending",
  "transferred",
  "processing",
  "pending",
  "transferred",
  "queued",
  "pending",
  "transferred",
  "pending",
  "processing",
  "approvable",
] as const;

async function settlePayout(
  ctx: MutationCtx,
  payout: Doc<"payouts">,
  state: (typeof PAYOUT_STATES)[number],
  stripeAccountId: string,
  now: number,
): Promise<void> {
  if (state === "pending" || state === "approvable") {
    // Left for the company to approve — the approvable one is the live-charge
    // demo. The deadline is far enough out that the auto-approval sweep will
    // not reach it during the showcase.
    await ctx.db.patch("payouts", payout._id, { approvalDueAt: now + 40 * DAY });
    return;
  }
  // Approval follows the period it settled, not the run. Stamping every
  // transfer at the same hour draws the company's spend chart as one spike and
  // leaves the current week — the page's default period — reading zero.
  const settledAt = payout.reviewRequestedAt ?? now - 6 * DAY;
  const approvedAt = Math.min(settledAt + 6 * HOUR, now - 3 * HOUR);
  await ctx.db.patch("payouts", payout._id, {
    approvalStatus: "approved",
    approvedAt,
    approvalSource: "company",
    paymentStatus: state,
    queuedAt: approvedAt + HOUR,
    ...(state === "transferred" ? { transferredAt: approvedAt + 2 * HOUR } : {}),
  });
  if (state === "queued") return;
  const paymentId = await ctx.db.insert("payments", {
    payoutId: payout._id,
    attempt: 1,
    stripeAccountId,
    paymentMethodId: `pm_${SHOWCASE_WORKOS_PREFIX}${payout.companyId}`,
    stripePaymentIntentId: `pi_${SHOWCASE_WORKOS_PREFIX}${payout._id}`,
    status: state === "transferred" ? "succeeded" : "processing",
    settlementCurrency: "usd",
    lastCheckedAt: approvedAt + 2 * HOUR,
    ...(state === "transferred"
      ? {
          stripeFee: Math.round(payout.amount * 0.029) + 30,
          creatorNet: payout.amount - (Math.round(payout.amount * 0.029) + 30),
        }
      : {}),
  });
  await track(ctx, "payments", paymentId);
}

/** A creator's Stripe Connect account, fabricated only for synthetic creators. */
async function seedStripeAccount(
  ctx: MutationCtx,
  creatorId: Id<"creators">,
  now: number,
): Promise<string> {
  const existing = await ctx.db
    .query("stripeAccounts")
    .withIndex("by_creatorId", (q) => q.eq("creatorId", creatorId))
    .first();
  if (existing !== null) return existing.stripeAccountId;
  const user = await ctx.db.get("creators", creatorId);
  const owner = user && (await ctx.db.get("users", user.userId));
  if (owner === null || owner === undefined) throw apiError("not_found", { resource: "creator" });
  if (!owner.workosId.startsWith(SHOWCASE_WORKOS_PREFIX)) {
    throw apiError("invalid_state", {
      reason: "showcase_stripe_account_required",
      creatorId,
    });
  }
  const stripeAccountId = `acct_${SHOWCASE_WORKOS_PREFIX}${creatorId}`;
  const id = await ctx.db.insert("stripeAccounts", {
    creatorId,
    stripeAccountId,
    detailsSubmitted: true,
    payoutsEnabled: true,
    requirementsDue: false,
    stripeUpdatedAt: now,
  });
  await track(ctx, "stripeAccounts", id);
  return stripeAccountId;
}

/**
 * The money behind one post, settled over `periods` payouts rather than one.
 * A single settlement draws an earnings chart with one point on it; a post
 * that paid out three times over a month draws a line.
 */
async function seedPayouts(
  ctx: MutationCtx,
  post: SeededPost,
  assignment: Doc<"assignments">,
  deliverableId: Id<"deliverables">,
  earningsId: Id<"deliverableEarnings">,
  total: number,
  periods: number,
  cadenceDays: number,
  stripeAccountId: string,
  firstState: number,
  now: number,
): Promise<number> {
  const startsAt = post.postedAt + 2 * HOUR;
  // Most of a post's money arrives in its first settlement and the rest tails
  // off, the way the views behind it do. Normalised so the shares always add
  // up to the total however many periods there turn out to be.
  const weights = Array.from({ length: periods }, (_, period) => 1 / (period + 1.6));
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  let paid = 0;
  let created = 0;
  for (let period = 0; period < periods; period++) {
    const isFinal = period === periods - 1;
    // Periods land a fixed stretch apart, the last one a day ago, so the chart
    // has dates on it rather than a single spike.
    const endsAt = Math.min(now - DAY, startsAt + (period + 1) * cadenceDays * DAY);
    if (endsAt <= startsAt) break;
    const share = isFinal ? total - paid : Math.round((total * weights[period]) / weightTotal);
    if (share <= 0) break;
    const payout = await createPayout(ctx, {
      assignmentId: assignment._id,
      sourceKey: `${SHOWCASE_WORKOS_PREFIX}settlement_${period}`,
      amount: share,
      currency: "usd",
      postId: post.postId,
      earningPeriod: { startsAt, endsAt },
    });
    await track(ctx, "payouts", payout._id);
    // `createPayout` stamps the request with the current time; the demo needs
    // it to read as the end of the period it settled.
    await ctx.db.patch("payouts", payout._id, { reviewRequestedAt: endsAt });
    await seedCalculation(
      ctx,
      earningsId,
      post,
      assignment,
      deliverableId,
      payout,
      period,
      isFinal,
      Math.round(post.views * ((period + 1) / periods)),
      now,
    );
    await settlePayout(
      ctx,
      { ...payout, reviewRequestedAt: endsAt },
      PAYOUT_STATES[(firstState + period) % PAYOUT_STATES.length],
      stripeAccountId,
      now,
    );
    paid += share;
    created++;
  }
  return created;
}

/**
 * Everything downstream of one approved draft: the published post, the
 * earnings it settled, the payouts and the charges behind them. Metric history
 * is written separately, in `seedPostHistory`, because it is far too many rows
 * to share a transaction with this.
 *
 * Every state here is the business working. The failure modes the product can
 * also produce — a declined card, a payout needing attention, a post X says is
 * gone — are left out on purpose: a showcase should not be a tour of errors.
 */
async function publish(
  ctx: MutationCtx,
  assignment: Doc<"assignments">,
  submission: Doc<"submissions">,
  index: number,
  postedAt: number,
  periods: number,
  cadenceDays: number,
  now: number,
): Promise<{ posts: number; payouts: number }> {
  const post = await seedPost(ctx, submission, assignment, index, postedAt, now);
  if (post === null) return { posts: 0, payouts: 0 };
  const { earningsId, amount } = await seedEarnings(
    ctx,
    post,
    assignment,
    submission.deliverableId,
    now,
  );
  const stripeAccountId = await seedStripeAccount(ctx, assignment.creatorId, now);
  const payouts = await seedPayouts(
    ctx,
    post,
    assignment,
    submission.deliverableId,
    earningsId,
    amount,
    periods,
    cadenceDays,
    stripeAccountId,
    index,
    now,
  );
  return { posts: 1, payouts };
}

/** The assignment's latest draft, if that draft was approved. */
async function approvedDraft(
  ctx: MutationCtx,
  assignment: Doc<"assignments">,
): Promise<Doc<"submissions"> | null> {
  if (assignment.status !== "active" && assignment.status !== "completed") return null;
  const submission = await ctx.db
    .query("submissions")
    .withIndex("by_assignmentId_and_deliverableId", (q) => q.eq("assignmentId", assignment._id))
    .order("desc")
    .first();
  return submission?.status === "approved" ? submission : null;
}

/**
 * The demo creator's published work, in one pass. It runs apart from everyone
 * else's because the posts have to be laddered across the whole activity grid,
 * and the spacing depends on how many of them there turn out to be — which is
 * only knowable once the whole set is in hand.
 */
export async function seedHostEarnings(
  ctx: MutationCtx,
  assignments: SeededAssignment[],
  hostCreatorId: Id<"creators">,
  hostCompanyId: Id<"companies">,
  now: number,
): Promise<{ posts: number; payouts: number }> {
  // Work on the demo company's own briefs stays inside the collection window;
  // the ladder that fills the activity grid is built from the rest. So the own
  // ones are capped rather than taken in whatever order they arrive: every one
  // past the cap is a rung the ladder loses, and a ladder short of rungs
  // leaves the grid's older half empty.
  type Row = { assignment: Doc<"assignments">; submission: Doc<"submissions"> };
  const own: Row[] = [];
  const away: Row[] = [];
  for (const seeded of assignments) {
    if (seeded.creatorId !== hostCreatorId) continue;
    if (own.length + away.length >= HOST_POST_LIMIT) break;
    const assignment = await ctx.db.get("assignments", seeded.assignmentId);
    if (assignment === null) continue;
    const isOwn = assignment.companyId === hostCompanyId;
    if (isOwn && own.length >= HOST_OWN_POSTS) continue;
    const submission = await approvedDraft(ctx, assignment);
    if (submission === null) continue;
    (isOwn ? own : away).push({ assignment, submission });
  }
  const step = hostStep(away.length);
  let posts = 0;
  let payouts = 0;
  for (const [index, { assignment, submission }] of [...own, ...away].entries()) {
    const isOwn = index < own.length;
    const age = isOwn ? hostOwnAge(index) : HOST_FIRST_POST_AGE + (index - own.length) * step;
    const settled = await publish(
      ctx,
      assignment,
      submission,
      index,
      postedAtFor(now, age, index),
      HOST_PERIODS,
      HOST_CADENCE_DAYS,
      now,
    );
    posts += settled.posts;
    payouts += settled.payouts;
  }
  return { posts, payouts };
}

/** Everyone else's published work, over one slice of the assignments. */
export async function seedEarningsSlice(
  ctx: MutationCtx,
  assignments: SeededAssignment[],
  hostCreatorId: Id<"creators">,
  hostCompanyId: Id<"companies">,
  now: number,
  offset: number,
  limit: number,
): Promise<{ posts: number; payouts: number; hasMore: boolean }> {
  let posts = 0;
  let payouts = 0;
  for (let index = offset; index < Math.min(offset + limit, assignments.length); index++) {
    const seeded = assignments[index];
    if (seeded.creatorId === hostCreatorId) continue;
    const assignment = await ctx.db.get("assignments", seeded.assignmentId);
    if (assignment === null) continue;
    const submission = await approvedDraft(ctx, assignment);
    if (submission === null) continue;
    const settled = await publish(
      ctx,
      assignment,
      submission,
      // Past the demo creator's own run of indexes, so no two posts can claim
      // the same stand-in X id.
      HOST_POST_LIMIT + index,
      postedAtFor(
        now,
        assignment.companyId === hostCompanyId ? hostCompanyAge(index) : marketAge(index),
        index,
      ),
      MARKET_PERIODS,
      MARKET_CADENCE_DAYS,
      now,
    );
    posts += settled.posts;
    payouts += settled.payouts;
  }
  return { posts, payouts, hasMore: offset + limit < assignments.length };
}
