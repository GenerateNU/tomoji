import { v } from "convex/values";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import { env, internalMutation, type MutationCtx } from "./_generated/server";
import { apiError } from "./lib/errors";
import { HALF_HOUR_MS } from "./lib/validation";
import { getCompanyUserByUserId } from "./models/companyUsers";
import { updateCreatorLanguages } from "./models/creatorLanguages";
import { listCreatorNiches, updateCreatorNiches } from "./models/creatorNiches";
import { getCreatorByUserId } from "./models/creators";
import { listCreatorSkills, updateCreatorSkills } from "./models/creatorSkills";
import { creatorName, type NotificationContent } from "./models/notifications";
import { updateOpportunityLanguages } from "./models/opportunityLanguages";
import { updateOpportunityNiches } from "./models/opportunityNiches";
import { scoreOpportunityMatch, type CreatorSignals } from "./models/opportunityMatch";
import { updateOpportunitySkills } from "./models/opportunitySkills";
import { createPayout } from "./models/payouts";
import { getStripeCustomerByCompanyId } from "./models/stripeCustomers";
import { applyMembership, getEmailOwner, normalizeEmail, upsertUser } from "./models/users";

const dayMs = 24 * 60 * 60 * 1000;
const demoCampaignTitle = "[Demo] Northstar Studio launch";
const demoOrg = "org_tomoji_seed_northstar";
const demoCreator = {
  workosId: "user_tomoji_seed_maya",
  email: "maya.chen@tomoji-seed.example",
  firstName: "Maya",
  lastName: "Chen",
};
const demoAdmin = {
  workosId: "user_tomoji_seed_jordan",
  email: "jordan.lee@tomoji-seed.example",
  firstName: "Jordan",
  lastName: "Lee",
};
const matchTags = { niches: ["developer-tools"], skills: ["typescript"] };
const campaignReadLimit = 200;
const catalogReadLimit = 200;
const demoCaption = "From a blank canvas to a shippable prototype with Northstar Studio. #ad";

const seedAccounts = {
  creatorEmail: v.optional(v.string()),
  companyAdminEmail: v.optional(v.string()),
};

/** Requires a deliberate opt-in on the target development deployment. */
function requireDevSeed(): void {
  if (env.TOMOJI_DEV_SEED !== "true")
    throw apiError("invalid_state", { reason: "dev_seed_disabled" });
}

/** Finds the explicitly selected account or creates its reserved synthetic counterpart. */
async function seedUser(
  ctx: MutationCtx,
  email: string | undefined,
  demo: {
    workosId: string;
    email: string;
    firstName: string;
    lastName: string;
  },
  role: "creator" | "company",
) {
  if (email === undefined) {
    const existing = await getEmailOwner(ctx, demo.email);
    if (existing !== null && existing.workosId !== demo.workosId)
      throw apiError("conflict", { reason: "demo_email_in_use" });
    if (existing === null) {
      const userId = await upsertUser(ctx, demo);
      if (role === "company") {
        await applyMembership(ctx, {
          workosUserId: demo.workosId,
          organizationId: demoOrg,
          organizationName: "Northstar Labs (Demo)",
          role: "admin",
        });
      }
      return (await ctx.db.get("users", userId))!;
    }
    email = demo.email;
  }
  const user = await getEmailOwner(ctx, normalizeEmail(email));
  if (user?.role !== role || !user.isActive)
    throw apiError("invalid_state", { reason: "seed_account_not_found", role });
  return user;
}

/** Resolves the campaign, author and creator without choosing arbitrary real accounts. */
async function seedWorkspace(
  ctx: MutationCtx,
  args: {
    creatorEmail?: string;
    companyAdminEmail?: string;
  },
) {
  const creatorUser = await seedUser(ctx, args.creatorEmail, demoCreator, "creator");
  const adminUser = await seedUser(ctx, args.companyAdminEmail, demoAdmin, "company");
  const creator = await getCreatorByUserId(ctx, creatorUser._id);
  if (creator === null) throw apiError("not_found", { resource: "creator" });
  const admin = await getCompanyUserByUserId(ctx, adminUser._id);
  const company = admin && (await ctx.db.get("companies", admin.companyId));
  if (admin?.role !== "admin" || !company?.isActive)
    throw apiError("invalid_state", { reason: "seed_company_admin_required" });

  const campaigns = await ctx.db
    .query("campaigns")
    .withIndex("by_companyId", (q) => q.eq("companyId", company._id))
    .take(campaignReadLimit);
  if (campaigns.length === campaignReadLimit)
    throw apiError("invalid_state", { reason: "too_many_campaigns_to_seed" });
  const campaign = campaigns.find((row) => row.title === demoCampaignTitle) ?? null;

  if (campaign !== null) {
    const existing = await ctx.db
      .query("assignments")
      .withIndex("by_campaignId", (q) => q.eq("campaignId", campaign._id))
      .first();
    if (existing?.creatorId !== creator._id)
      throw apiError("conflict", { reason: "demo_campaign_already_in_use" });
  }

  return {
    creator,
    admin,
    company,
    campaign,
    isSyntheticCreator: creatorUser.workosId === demoCreator.workosId,
    isSyntheticCompany: adminUser.workosId === demoAdmin.workosId,
  };
}

/** Completes a synthetic creator profile so the sample account has meaningful match signals. */
async function fillDemoProfile(ctx: MutationCtx, creatorId: Id<"creators">, now: number) {
  const niches = ["developer-tools", "web-development"];
  const skills = ["typescript", "react"];
  await updateCreatorNiches(ctx, creatorId, niches);
  await updateCreatorSkills(ctx, creatorId, skills);
  await updateCreatorLanguages(ctx, creatorId, ["english"]);
  await ctx.db.patch("creators", creatorId, {
    countryOfResidence: "US",
    followerRange: "10k-50k",
    dateOfBirth: Date.UTC(1998, 4, 16),
    githubLink: "https://example.com/github/tomoji-demo",
    linkedinLink: "https://example.com/linkedin/tomoji-demo",
    additionalLinks: ["https://example.com/tomoji-demo"],
    onboardingCompletedAt: now,
  });
  return { niches, skills, followerRange: "10k-50k" as const };
}

/** Populates an isolated profile, including inert X records; never touches a real profile. */
async function seedDemoProfile(ctx: MutationCtx, now: number) {
  const user = await seedUser(
    ctx,
    undefined,
    {
      workosId: "user_tomoji_seed_riley",
      email: "riley.park@tomoji-seed.example",
      firstName: "Riley",
      lastName: "Park",
    },
    "creator",
  );
  const creator = (await getCreatorByUserId(ctx, user._id))!;
  const signals = await fillDemoProfile(ctx, creator._id, now);
  const account = await ctx.db
    .query("xAccounts")
    .withIndex("by_creatorId", (q) => q.eq("creatorId", creator._id))
    .unique();
  if (account === null) {
    const xAccountId = await ctx.db.insert("xAccounts", {
      creatorId: creator._id,
      xUserId: "0",
      username: "riley_demo",
      displayName: "Riley Park (Demo)",
      linkedAt: now - dayMs,
      updatedAt: now,
      status: "reconnect_required",
    });
    // This cannot decrypt or refresh. It represents an expired session, with no actual OAuth material.
    await ctx.db.insert("xAccountCredentials", {
      xAccountId,
      encryptedTokens: {
        ciphertext: new ArrayBuffer(0),
        iv: new ArrayBuffer(0),
        keyVersion: "fixture",
      },
      accessTokenExpiresAt: now - dayMs,
      scopes: [],
      credentialVersion: 1,
    });
    await ctx.db.insert("xLinkAttempts", {
      creatorId: creator._id,
      stateHash: "expired-demo-link",
      redirectUri: "https://tomoji-seed.example/x/callback",
      expiresAt: now - dayMs,
      status: "failed",
    });
  }

  const stripeAccount = await ctx.db
    .query("stripeAccounts")
    .withIndex("by_creatorId", (q) => q.eq("creatorId", creator._id))
    .unique();
  if (stripeAccount === null) {
    // A disconnected demo account with a reconnect in progress. Neither row
    // references a live Stripe account or belongs to a sign-in selected by email.
    await ctx.db.insert("stripeAccounts", {
      creatorId: creator._id,
      stripeAccountId: "acct_tomoji_seed_disconnected",
      detailsSubmitted: false,
      payoutsEnabled: false,
      requirementsDue: false,
      stripeUpdatedAt: now - dayMs,
      disconnectedAt: now - dayMs,
    });
    await ctx.db.insert("stripeAccountCreations", {
      creatorId: creator._id,
      country: "US",
      startedAt: now,
    });
  }

  return { creatorId: creator._id, signals };
}

const compensation = { fixedFeeCents: 25_000, cpmRateCents: 400, paymentCapCents: 100_000 };
const brief = {
  contentRequirements:
    "Show one Northstar Studio workflow from start to finish with the finished result.",
  reviewPolicy: "Disclose the sponsorship with #ad and name Northstar Studio in the caption.",
};

const scenarios = [
  {
    stage: "notStarted",
    title: "First look: build a dashboard",
    task: "Build a dashboard from a starter",
  },
  { stage: "pending", title: "Components in practice", task: "Create and reuse a component" },
  {
    stage: "changesRequested",
    title: "A brief to prototype walkthrough",
    task: "Walk through a brief and show the result",
  },
  {
    stage: "approved",
    title: "A faster way to hand off designs",
    task: "Demonstrate the handoff workflow",
  },
  { stage: "posted", title: "Launch recap", task: "Share the finished prototype" },
  {
    stage: "applying",
    title: "Inside a design systems team",
    task: "Show how your team maintains a component library",
  },
] as const;

type SeedCampaign = Pick<Doc<"campaigns">, "companyId" | "createdBy"> & { _id: Id<"campaigns"> };
type Brief = Pick<
  Doc<"opportunities">,
  "title" | "description" | "deadline" | "isGated" | "usesAiReviewDefault"
> &
  Partial<Pick<Doc<"opportunities">, "reviewPolicy">>;

/** Creates a discoverable brief and one deliverable with validated taxonomy selections. */
async function seedOpportunity(
  ctx: MutationCtx,
  campaign: SeedCampaign,
  fields: Brief,
  options: {
    niches: string[];
    skills: string[];
    task: string;
  },
) {
  const opportunityId = await ctx.db.insert("opportunities", {
    ...brief,
    ...fields,
    ...compensation,
    companyId: campaign.companyId,
    campaignId: campaign._id,
    createdBy: campaign.createdBy,
    status: "open",
    maxSlots: 8,
    numFilledSlots: 0,
  });
  await updateOpportunityNiches(ctx, opportunityId, options.niches);
  await updateOpportunitySkills(ctx, opportunityId, options.skills);
  await updateOpportunityLanguages(ctx, opportunityId, ["english"]);

  const reviewCriteria = [
    { id: "sponsorship", description: "Disclose the sponsorship with #ad." },
    { id: "product", description: "Name Northstar Studio in the caption." },
  ];
  const deliverableId = await ctx.db.insert("deliverables", {
    opportunityId,
    createdBy: campaign.createdBy,
    title: options.task,
    description: fields.description,
    reviewCriteria,
  });
  return { opportunityId, deliverableId, reviewCriteria };
}

/**
 * The demo creator's two posts. The second went up long after the first, so the
 * older weeks of the activity grid have one post behind them and the recent
 * weeks have two. That gap is what makes the per-post average read differently
 * from the day's total.
 */
const demoPosts = [
  {
    slug: "launch-recap",
    task: "Share the finished prototype",
    days: 84,
    views: 12_500,
    likes: 430,
    comments: 24,
    reposts: 61,
    quotes: 9,
    unread: [61, 60, 23],
  },
  {
    slug: "behind-the-build",
    task: "Show how it came together",
    days: 35,
    views: 4_200,
    likes: 190,
    comments: 11,
    reposts: 27,
    quotes: 4,
    unread: [12],
  },
] as const;

type DemoPost = (typeof demoPosts)[number];

/**
 * A daily reading history for a demo post: fast early growth that tapers off,
 * with a few days missing so the activity grid shows what an unread day looks
 * like next to a quiet one. Deterministic, so reseeding writes the same rows.
 *
 * These are display evidence only. The demo posts have no earnings clock, so
 * nothing here is payable; see the note in the seed test.
 */
function demoViewReadings(now: number, post: DemoPost): { observedAt: number; views: number }[] {
  const curve = (elapsed: number) => 1 - Math.exp(-3.2 * elapsed);
  const readings = [];
  for (let daysAgo = post.days; daysAgo >= 0; daysAgo -= 1) {
    if (post.unread.includes(daysAgo as never)) continue;
    const share = curve((post.days - daysAgo) / post.days) / curve(1);
    readings.push({
      observedAt: now - daysAgo * dayMs,
      views: Math.round(post.views * share),
    });
  }
  return readings;
}

/** The records one scenario created, for notifications that point at them. */
type ScenarioRecords = {
  title: string;
  opportunityId: Id<"opportunities">;
  applicationId: Id<"applications">;
  assignmentId?: Id<"assignments">;
  submissionId?: Id<"submissions">;
};

/** Seeds one complete workflow at the selected point in its lifecycle. */
async function seedScenario(
  ctx: MutationCtx,
  campaign: SeedCampaign,
  creator: Doc<"creators">,
  scenario: (typeof scenarios)[number],
  now: number,
  deadline: number,
): Promise<ScenarioRecords> {
  const usesAiReview =
    scenario.stage === "notStarted" ||
    scenario.stage === "pending" ||
    scenario.stage === "changesRequested";
  const description = `${scenario.task}. Keep the walkthrough under one minute.`;
  const { opportunityId, deliverableId, reviewCriteria } = await seedOpportunity(
    ctx,
    campaign,
    {
      title: scenario.title,
      description,
      deadline,
      isGated: true,
      usesAiReviewDefault: usesAiReview,
    },
    { task: scenario.task, ...matchTags },
  );
  const applicationId = await ctx.db.insert("applications", {
    opportunityId,
    creatorId: creator._id,
    companyId: campaign.companyId,
    note: "I make short tutorials for designers who code.",
    status: scenario.stage === "applying" ? "offered" : "accepted",
    statusLastUpdatedAt: now,
    offerExpiresAt: Math.ceil((now + 2 * dayMs) / HALF_HOUR_MS) * HALF_HOUR_MS,
    offerAcceptedAt: scenario.stage === "applying" ? undefined : now,
  });

  if (scenario.stage === "applying") {
    await ctx.db.insert("opportunityStars", { creatorId: creator._id, opportunityId });
    return { title: scenario.title, opportunityId, applicationId };
  }

  const scope = { creatorId: creator._id, companyId: campaign.companyId, campaignId: campaign._id };
  const assignmentId = await ctx.db.insert("assignments", {
    ...scope,
    ...compensation,
    opportunityId,
    usesAiReview,
    status: scenario.stage === "posted" ? "completed" : "active",
  });
  await ctx.db.patch("opportunities", opportunityId, { numFilledSlots: 1 });

  if (scenario.stage === "notStarted") {
    // An abandoned grant exercises the media table without implying any S3 bytes exist.
    await ctx.db.insert("mediaUploads", {
      ownerUserId: creator.userId,
      kind: "video-submission",
      assignmentId,
      stagingKey: `staging/video-submission/seed-${assignmentId}`,
      contentType: "video/mp4",
      grantExpiresAt: now - dayMs,
      status: "pending",
    });
    return { title: scenario.title, opportunityId, applicationId, assignmentId };
  }

  const draft = {
    assignmentId,
    deliverableId,
    usesAiReview,
    draftDescription: "A one-minute walkthrough with a finished example.",
    caption:
      scenario.stage === "changesRequested" ? "A quick Northstar Studio walkthrough." : demoCaption,
  };
  const review = {
    reviewerType: "companyUser" as const,
    reviewedBy: campaign.createdBy,
    reviewedAt: now,
  };
  const status = scenario.stage === "posted" ? "approved" : scenario.stage;
  const submissionId = await ctx.db.insert(
    "submissions",
    status === "pending"
      ? { ...draft, status }
      : status === "approved"
        ? { ...draft, ...review, status }
        : {
            ...draft,
            reviewerType: "ai",
            reviewedAt: now,
            status,
            reviewNote: "Disclose the sponsorship with #ad.",
          },
  );

  if (status === "pending") {
    // An existing fallback for the company to review; no provider job is enqueued.
    await ctx.db.insert("aiReviewAttempts", {
      submissionId,
      caption: draft.caption,
      criteria: reviewCriteria,
      context: { title: scenario.title, description, ...brief },
      status: "manualReview",
      failureReason: "disabled",
      finishedAt: now,
    });
  }

  if (status === "changesRequested") {
    await ctx.db.insert("aiReviewAttempts", {
      submissionId,
      caption: draft.caption,
      criteria: reviewCriteria,
      context: { title: scenario.title, description, ...brief },
      status: "completed",
      startedAt: now,
      finishedAt: now,
      result: {
        model: "fixture",
        inputTokens: 0,
        outputTokens: 0,
        results: [
          {
            criterionId: "sponsorship",
            outcome: "not_met",
            confidence: 0.98,
            probabilities: { met: 0.01, not_met: 0.98, uncertain: 0.01 },
          },
          {
            criterionId: "product",
            outcome: "met",
            confidence: 0.98,
            probabilities: { met: 0.98, not_met: 0.01, uncertain: 0.01 },
          },
        ],
      },
    });
  }

  if (scenario.stage === "posted") {
    // Explicitly synthetic: the statuses and metrics are examples, not fetched from X.
    let postId: Id<"posts"> | undefined;
    for (const [index, demo] of demoPosts.entries()) {
      // The first post hangs off the scenario's own submission; each later one
      // needs its own deliverable, since a submission carries a single post.
      let postSubmissionId = submissionId;
      if (index > 0) {
        const extraDeliverableId = await ctx.db.insert("deliverables", {
          opportunityId,
          createdBy: campaign.createdBy,
          title: demo.task,
          description: `${demo.task}. Keep the walkthrough under one minute.`,
          reviewCriteria,
        });
        postSubmissionId = await ctx.db.insert("submissions", {
          ...draft,
          ...review,
          deliverableId: extraDeliverableId,
          status: "approved",
        });
      }
      const demoPostId = await ctx.db.insert("posts", {
        submissionId: postSubmissionId,
        campaignId: campaign._id,
        creatorId: creator._id,
        url: `https://tomoji-seed.example/posts/${demo.slug}`,
        xPostId: `fixture-${postSubmissionId}`,
        isActive: true,
        isVerified: true,
        captionCheck: "match",
        postedAt: now - demo.days * dayMs,
        views: demo.views,
        viewsUpdatedAt: now,
        likes: demo.likes,
        comments: demo.comments,
        reposts: demo.reposts,
        quotes: demo.quotes,
      });
      postId ??= demoPostId;
      // Gives the creator's activity grid a history to draw.
      for (const reading of demoViewReadings(now, demo)) {
        await ctx.db.insert("postViewSnapshots", {
          postId: demoPostId,
          ...reading,
          sourceKey: `demo-metrics:${demo.slug}:${reading.observedAt}`,
          receivedAt: reading.observedAt,
        });
      }
    }
    if (postId === undefined) throw new Error("demoPosts must not be empty");
    await createPayout(ctx, {
      assignmentId,
      postId,
      sourceKey: "demo-fixed-fee",
      amount: compensation.fixedFeeCents,
      currency: "usd",
    });
    // An earlier week's views, approved and paid before the dispute opened.
    // The charge is synthetic; no Stripe object has these ids.
    const paid = await createPayout(ctx, {
      assignmentId,
      postId,
      sourceKey: "demo-views-week-1",
      amount: 5_000,
      currency: "usd",
      earningPeriod: { startsAt: now - 10 * dayMs, endsAt: now - 3 * dayMs },
    });
    await ctx.db.patch("payouts", paid._id, {
      approvalStatus: "approved",
      approvalSource: "automatic",
      approvedAt: now,
      paymentStatus: "transferred",
      transferredAt: now,
    });
    await ctx.db.insert("payments", {
      payoutId: paid._id,
      attempt: 1,
      stripeAccountId: "acct_tomoji_seed",
      stripePaymentIntentId: `pi_tomoji_seed_${paid._id}`,
      status: "succeeded",
      stripeFee: 175,
      creatorNet: 4_825,
      settlementCurrency: "usd",
    });
    await ctx.db.insert("disputes", {
      ...scope,
      assignmentId,
      postId,
      openedBy: creator.userId,
      openedByRole: "creator",
      reason: "payoutAmount",
      description:
        "The payout shows the base fee. Can you confirm when the view bonus is included?",
      status: "open",
    });
  }

  return { title: scenario.title, opportunityId, applicationId, assignmentId, submissionId };
}

type Stage = (typeof scenarios)[number]["stage"];
type SeedNotification = NotificationContent & { isRead: boolean };

/**
 * One notification per type whose target page exists, for the creator and the
 * company admin, read and unread, each pointing at the scenario it describes.
 * Titles follow the templates in `models/`. Dispute notifications are left out
 * until `notificationHref` links disputes, since clicking one would open nothing.
 */
async function seedNotifications(
  ctx: MutationCtx,
  creator: Doc<"creators">,
  admin: Doc<"companyUsers">,
  campaign: Pick<Doc<"campaigns">, "_id" | "title">,
  records: Map<Stage, ScenarioRecords>,
) {
  const missing = () => apiError("invalid_state", { reason: "seed_scenario_missing" });
  const scenario = (stage: Stage) => {
    const record = records.get(stage);
    if (record === undefined) throw missing();
    return record;
  };
  const submission = (stage: "pending" | "changesRequested" | "approved") => {
    const { assignmentId, submissionId, title } = scenario(stage);
    if (assignmentId === undefined || submissionId === undefined) throw missing();
    return { title, target: { kind: "submission" as const, submissionId, assignmentId } };
  };

  const name = (await creatorName(ctx, creator._id)) || "A creator";
  const offer = scenario("applying");
  const application = {
    kind: "application" as const,
    applicationId: offer.applicationId,
    opportunityId: offer.opportunityId,
  };
  const started = scenario("notStarted");
  if (started.assignmentId === undefined) throw missing();
  const assignment = { kind: "assignment" as const, assignmentId: started.assignmentId };
  const pending = submission("pending");
  const revision = submission("changesRequested");
  const approved = submission("approved");

  // Oldest first: the list is newest first, so the unread rows land on top.
  const toCreator: SeedNotification[] = [
    {
      type: "applicationRejected",
      title: `Your application for ${offer.title} wasn't accepted`,
      target: application,
      isRead: true,
    },
    {
      type: "applicationOpportunityClosed",
      title: `${offer.title} has closed`,
      target: application,
      isRead: true,
    },
    {
      type: "applicationOfferExpired",
      title: `Your offer for ${offer.title} expired`,
      target: application,
      isRead: true,
    },
    {
      type: "assignmentCancelled",
      title: `Your assignment for ${started.title} was cancelled`,
      target: assignment,
      isRead: true,
    },
    {
      type: "submissionApproved",
      title: `Your draft for ${approved.title} was approved`,
      target: approved.target,
      isRead: true,
    },
    {
      type: "payoutStripeSetupNeeded",
      title: "A $250 payment is waiting for your Stripe setup",
      body: "Finish setting up Stripe to get paid.",
      target: assignment,
      isRead: true,
    },
    {
      type: "payoutDisputed",
      title: "A company disputed a $250 payment to you",
      target: assignment,
      isRead: true,
    },
    {
      type: "applicationOpportunityFull",
      title: `${offer.title} has filled all its slots`,
      target: application,
      isRead: false,
    },
    {
      type: "submissionChangesRequested",
      title: `Changes requested on your draft for ${revision.title}`,
      body: "Disclose the sponsorship with #ad.",
      target: revision.target,
      isRead: false,
    },
    {
      type: "applicationOffered",
      title: `You received an offer for ${offer.title}`,
      body: "Accept before the offer expires.",
      target: application,
      isRead: false,
    },
  ];
  const toAdmin: SeedNotification[] = [
    {
      type: "campaignClosed",
      title: `${campaign.title} ended`,
      target: { kind: "campaign", campaignId: campaign._id },
      isRead: true,
    },
    {
      type: "applicationDeclined",
      title: `${name} declined your offer for ${offer.title}`,
      target: application,
      isRead: true,
    },
    {
      type: "applicationOfferExpired",
      title: `${name}'s offer for ${offer.title} expired unanswered`,
      target: application,
      isRead: true,
    },
    {
      type: "assignmentTermsDeclined",
      title: `${name} declined terms for ${started.title}`,
      target: assignment,
      isRead: true,
    },
    {
      type: "applicationAccepted",
      title: `${name} accepted your offer for ${started.title}`,
      target: assignment,
      isRead: true,
    },
    {
      type: "assignmentClaimed",
      title: `${name} joined ${started.title}`,
      target: assignment,
      isRead: true,
    },
    {
      type: "assignmentTermsAccepted",
      title: `${name} accepted terms for ${started.title}`,
      target: assignment,
      isRead: true,
    },
    {
      type: "submissionResubmitted",
      title: `${name} resubmitted a draft for ${revision.title}`,
      target: revision.target,
      isRead: true,
    },
    {
      type: "payoutPaymentFailed",
      title: `Payment of $250 to ${name} failed`,
      body: "The company card was declined (insufficient_funds). Update it in settings.",
      target: assignment,
      isRead: true,
    },
    // Operators get these; the demo admin shows them so every type renders.
    {
      type: "payoutChargedTwice",
      title: `A $250 payout to ${name} was charged twice`,
      target: assignment,
      isRead: true,
    },
    {
      type: "payoutDisputeClosed",
      title: `Dispute on a $250 payment to ${name} won`,
      target: assignment,
      isRead: true,
    },
    {
      type: "payoutRefunded",
      title: `${name} refunded $50 of a payment`,
      target: assignment,
      isRead: true,
    },
    {
      type: "opportunityClosed",
      title: `${offer.title} closed at its deadline`,
      target: { kind: "opportunity", opportunityId: offer.opportunityId },
      isRead: false,
    },
    {
      type: "applicationReceived",
      title: `${name} applied to ${offer.title}`,
      target: application,
      isRead: false,
    },
    {
      type: "submissionCreated",
      title: `A draft for ${pending.title} needs your review`,
      target: pending.target,
      isRead: false,
    },
  ];
  for (const notification of toCreator)
    await ctx.db.insert("notifications", { ...notification, userId: creator.userId });
  for (const notification of toAdmin)
    await ctx.db.insert("notifications", { ...notification, userId: admin.userId });
}

const offerScenarios = [
  {
    // Inside the final day, so the offer shows its live countdown.
    title: "Behind the scenes of a product launch",
    task: "Show how your team prepares a launch",
    status: "offered",
    offerExpiresAt: (now: number) =>
      Math.ceil((now + 18 * 60 * 60 * 1000) / HALF_HOUR_MS) * HALF_HOUR_MS,
    reviewPolicy: [
      "Disclose the sponsorship with #ad.",
      "Name Northstar Studio in the caption.",
      "Don't show customer data or unreleased features.",
      "Keep the video under one minute.",
    ].join("\n"),
  },
  {
    // A blank review policy skips the terms step.
    title: "A day in the life of a design engineer",
    task: "Film a day working with Northstar Studio",
    status: "offered",
    offerExpiresAt: (now: number) => Math.ceil((now + 3 * dayMs) / HALF_HOUR_MS) * HALF_HOUR_MS,
    reviewPolicy: "",
  },
  {
    title: "Teardown of a popular landing page",
    task: "Break down a landing page you admire",
    status: "offerExpired",
    offerExpiresAt: (now: number) => Math.floor((now - dayMs) / HALF_HOUR_MS) * HALF_HOUR_MS,
    reviewPolicy: undefined,
  },
] as const;

/** Seeds open offers in each display state: urgent, live without terms, and expired. */
async function seedOffers(
  ctx: MutationCtx,
  campaign: SeedCampaign,
  creator: Doc<"creators">,
  signals: CreatorSignals,
  demoProfile: { creatorId: Id<"creators">; signals: CreatorSignals },
  now: number,
) {
  for (const [index, offer] of offerScenarios.entries()) {
    const { opportunityId } = await seedOpportunity(
      ctx,
      campaign,
      {
        title: offer.title,
        description: `${offer.task}. Keep the walkthrough under one minute.`,
        deadline: Math.ceil((now + (14 + index) * dayMs) / HALF_HOUR_MS) * HALF_HOUR_MS,
        isGated: true,
        usesAiReviewDefault: false,
        ...(offer.reviewPolicy === undefined ? {} : { reviewPolicy: offer.reviewPolicy }),
      },
      { task: offer.task, ...matchTags },
    );
    await ctx.db.insert("applications", {
      opportunityId,
      creatorId: creator._id,
      companyId: campaign.companyId,
      note: "I make short tutorials for designers who code.",
      status: offer.status,
      statusLastUpdatedAt: now,
      offerExpiresAt: offer.offerExpiresAt(now),
    });
    await seedScore(ctx, demoProfile.creatorId, demoProfile.signals, opportunityId);
    await seedScore(ctx, creator._id, signals, opportunityId);
  }
}

/** Uses the same matching rules as discovery, without scheduling scoring jobs. */
async function seedScore(
  ctx: MutationCtx,
  creatorId: Id<"creators">,
  signals: CreatorSignals,
  opportunityId: Id<"opportunities">,
) {
  const score = scoreOpportunityMatch(signals, matchTags);
  if (score > 0) await ctx.db.insert("opportunityScores", { creatorId, opportunityId, score });
}

/**
 * Creates an all-table dataset in one transaction. Retrying returns the existing
 * campaign and preserves any changes made while testing against it.
 */
export const run = internalMutation({
  args: seedAccounts,
  returns: v.object({
    created: v.boolean(),
    campaignId: v.id("campaigns"),
    companyId: v.id("companies"),
    creatorId: v.id("creators"),
  }),
  handler: async (ctx, args) => {
    requireDevSeed();
    const { creator, admin, company, campaign, isSyntheticCreator, isSyntheticCompany } =
      await seedWorkspace(ctx, args);
    const ids = { companyId: company._id, creatorId: creator._id };
    if (campaign !== null) return { ...ids, campaignId: campaign._id, created: false };

    const now = Date.now();
    const campaignFields = { companyId: company._id, createdBy: admin._id };
    const campaignId = await ctx.db.insert("campaigns", {
      ...campaignFields,
      title: demoCampaignTitle,
      description: "A collection of creator tutorials for the Northstar Studio launch.",
      status: "open",
      budgetCents: 900_000,
    });
    const demoProfile = await seedDemoProfile(ctx, now);
    const signals = isSyntheticCreator
      ? await fillDemoProfile(ctx, creator._id, now)
      : {
          niches: await listCreatorNiches(ctx, creator._id),
          skills: await listCreatorSkills(ctx, creator._id),
          followerRange: creator.followerRange,
        };
    const records = new Map<Stage, ScenarioRecords>();
    for (const [index, scenario] of scenarios.entries()) {
      const deadline = Math.ceil((now + (7 + index) * dayMs) / HALF_HOUR_MS) * HALF_HOUR_MS;
      const record = await seedScenario(
        ctx,
        { ...campaignFields, _id: campaignId },
        creator,
        scenario,
        now,
        deadline,
      );
      records.set(scenario.stage, record);
      await seedScore(ctx, demoProfile.creatorId, demoProfile.signals, record.opportunityId);
      await seedScore(ctx, creator._id, signals, record.opportunityId);
    }
    await seedOffers(
      ctx,
      { ...campaignFields, _id: campaignId },
      creator,
      signals,
      demoProfile,
      now,
    );
    await seedNotifications(
      ctx,
      creator,
      admin,
      { _id: campaignId, title: demoCampaignTitle },
      records,
    );

    // A historical invitation record, not a pending WorkOS invite someone can accept.
    await ctx.db.insert("invites", {
      workosId: `invite_tomoji_seed_${campaignId}`,
      email: "sam.rivera@tomoji-seed.example",
      kind: "companyUser",
      companyId: company._id,
      role: "member",
      expiresAt: now - dayMs,
    });

    // Only the synthetic company: a real one's card setup would reuse this
    // customer, which doesn't exist in Stripe. No card, so it shows `missing`.
    if (isSyntheticCompany && (await getStripeCustomerByCompanyId(ctx, company._id)) === null) {
      await ctx.db.insert("stripeCustomers", {
        companyId: company._id,
        stripeCustomerId: "cus_tomoji_seed",
        stripeUpdatedAt: now,
      });
    }

    return { ...ids, campaignId, created: true };
  },
});

const MORE_TOPICS = [
  {
    topic: "Edge functions",
    niches: ["cloud-computing", "web-development"],
    skills: ["typescript", "nodejs"],
  },
  {
    topic: "Local-first sync",
    niches: ["databases", "frontend-development"],
    skills: ["react", "sql"],
  },
  { topic: "Fine-tuning small models", niches: ["machine-learning", "llms"], skills: ["python"] },
  {
    topic: "Terminal power tools",
    niches: ["developer-tools", "operating-systems-linux"],
    skills: ["bash-shell", "rust"],
  },
  {
    topic: "Agent evals",
    niches: ["ai-agents", "software-testing-qa"],
    skills: ["python", "typescript"],
  },
  { topic: "Mobile offline mode", niches: ["mobile-development"], skills: ["swift", "kotlin"] },
  { topic: "Kubernetes in ten minutes", niches: ["devops", "cloud-computing"], skills: ["go"] },
  {
    topic: "Accessible forms",
    niches: ["frontend-development", "design"],
    skills: ["html", "accessibility"],
  },
  {
    topic: "Realtime multiplayer",
    niches: ["game-dev", "web-development"],
    skills: ["websockets", "typescript"],
  },
  {
    topic: "Data pipelines",
    niches: ["data-engineering", "data-science"],
    skills: ["python", "sql"],
  },
  {
    topic: "Shipping a SaaS solo",
    niches: ["startups", "freelancing-indie-hacking"],
    skills: ["nextjs"],
  },
  {
    topic: "Securing your API",
    niches: ["cybersecurity", "api-development"],
    skills: ["rest-apis", "graphql"],
  },
] as const;

const MORE_FORMATS = [
  "walkthrough",
  "first look",
  "build-along",
  "explainer",
  "deep dive",
] as const;

const METRICS_PAYOUT_DAYS = [7, 14, 21, 28, 30];

/** Deterministic per-index shape of a display-only post, so reruns and tests agree. */
function metricsPostSpec(index: number) {
  const days = 6 + ((index * 7) % 35);
  const totalViews = 2_000 + ((index * 3_571) % 18_000);
  const curveDays = Math.min(days, 30);
  const counters = (day: number) => {
    const views = Math.floor(totalViews * (Math.min(day, curveDays) / curveDays) ** 1.35);
    return {
      views,
      likes: Math.floor(views * 0.031),
      comments: Math.floor(views * 0.004),
      reposts: Math.floor(views * 0.006),
      quotes: Math.floor(views * 0.0012),
    };
  };
  // Some days have no X reading, so the charts show gaps; never the first or last day.
  const isUnreadDay = (day: number) => day !== 0 && day !== days && (day + index) % 9 === 4;
  return { days, counters, isUnreadDay };
}

/**
 * Adds one completed, display-only post with daily view and engagement history and
 * backdated approved payouts. It carries no earnings evidence (no firstVerifiedAt,
 * earnings clock, schedule or calculations), so the X sync and earnings ignore it.
 */
async function seedMetricsPost(
  ctx: MutationCtx,
  campaign: SeedCampaign,
  creatorId: Id<"creators">,
  approvedBy: Id<"users">,
  index: number,
  now: number,
) {
  const { days, counters, isUnreadDay } = metricsPostSpec(index);
  const { topic, niches, skills } = MORE_TOPICS[index % MORE_TOPICS.length];
  const title = `[Posts] ${topic}: post ${index + 1}`;
  const postedAt = now - days * dayMs;
  const description = `A post about ${topic.toLowerCase()} for developers.`;
  const { opportunityId, deliverableId } = await seedOpportunity(
    ctx,
    campaign,
    {
      title,
      description,
      deadline: Math.ceil((postedAt + 21 * dayMs) / HALF_HOUR_MS) * HALF_HOUR_MS,
      isGated: false,
      usesAiReviewDefault: false,
    },
    {
      task: `Post about ${topic.toLowerCase()}`,
      niches: [...niches],
      skills: [...skills],
    },
  );
  await ctx.db.patch("opportunities", opportunityId, { status: "closed", numFilledSlots: 1 });
  await ctx.db.insert("applications", {
    opportunityId,
    creatorId,
    companyId: campaign.companyId,
    note: "I make short tutorials for designers who code.",
    status: "accepted",
    statusLastUpdatedAt: postedAt,
    offerExpiresAt: Math.ceil((postedAt + 2 * dayMs) / HALF_HOUR_MS) * HALF_HOUR_MS,
    offerAcceptedAt: postedAt,
  });
  const scope = { creatorId, companyId: campaign.companyId, campaignId: campaign._id };
  const assignmentId = await ctx.db.insert("assignments", {
    ...scope,
    ...compensation,
    opportunityId,
    usesAiReview: false,
    status: "completed",
  });
  const submissionId = await ctx.db.insert("submissions", {
    assignmentId,
    deliverableId,
    usesAiReview: false,
    draftDescription: "A one-minute walkthrough with a finished example.",
    caption: demoCaption,
    status: "approved",
    reviewerType: "companyUser",
    reviewedBy: campaign.createdBy,
    reviewedAt: postedAt,
  });

  const observedDays: number[] = [];
  for (let day = 0; day <= days; day++) if (!isUnreadDay(day)) observedDays.push(day);
  const lastObservedAt = Math.min(postedAt + days * dayMs, now);
  const postId = await ctx.db.insert("posts", {
    submissionId,
    campaignId: campaign._id,
    creatorId,
    url: `https://tomoji-seed.example/posts/metrics-${index}`,
    xPostId: `fixture-${submissionId}`,
    isActive: true,
    isVerified: true,
    captionCheck: "match",
    postedAt,
    viewsUpdatedAt: lastObservedAt,
    ...counters(days),
  });
  for (const day of observedDays) {
    const observedAt = Math.min(postedAt + day * dayMs, now);
    const sourceKey = `demo-metrics:metrics-${index}:${observedAt}`;
    const values = counters(day);
    await ctx.db.insert("postViewSnapshots", {
      postId,
      observedAt,
      views: values.views,
      sourceKey,
      receivedAt: observedAt,
    });
    await ctx.db.insert("postMetricSnapshots", {
      postId,
      observedAt,
      sourceKey,
      receivedAt: observedAt,
      ...values,
    });
  }

  const boundaries = days < 7 ? [days] : METRICS_PAYOUT_DAYS.filter((day) => day <= days);
  let previousViews = 0;
  let previousDay = 0;
  let paidSoFar = 0;
  for (const [periodIndex, day] of boundaries.entries()) {
    const cutoffViews = counters(day).views;
    const fixed = periodIndex === 0 ? compensation.fixedFeeCents : 0;
    const variable = Math.round(
      ((cutoffViews - previousViews) * compensation.cpmRateCents) / 1_000,
    );
    const amount = Math.max(
      1,
      Math.min(fixed + variable, compensation.paymentCapCents - paidSoFar),
    );
    const at = Math.min(postedAt + day * dayMs, now);
    await ctx.db.insert("payouts", {
      ...scope,
      assignmentId,
      deliverableId,
      postId,
      sourceKey: `demo-metrics-period-${periodIndex}`,
      amount,
      currency: "usd",
      earningPeriod: { startsAt: postedAt + previousDay * dayMs, endsAt: at },
      reviewRequestedAt: at,
      approvalDueAt: at + 3 * dayMs,
      approvalStatus: "approved",
      approvedAt: at,
      approvalSource: "company",
      approvedBy,
      paymentStatus: "transferred",
      transferredAt: at,
    });
    paidSoFar += amount;
    previousViews = cutoffViews;
    previousDay = day;
  }
}

/**
 * The email of the creator the demo was seeded for, so a follow-up run without
 * explicit accounts extends the existing demo instead of conflicting with it.
 * Undefined when no demo exists, leaving account selection to seedWorkspace.
 */
async function demoCreatorEmail(ctx: MutationCtx): Promise<string | undefined> {
  const all = await ctx.db.query("campaigns").take(campaignReadLimit);
  if (all.length === campaignReadLimit)
    throw apiError("invalid_state", { reason: "too_many_campaigns_to_seed" });
  for (const campaign of all) {
    if (campaign.title !== demoCampaignTitle) continue;
    const assignment = await ctx.db
      .query("assignments")
      .withIndex("by_campaignId", (q) => q.eq("campaignId", campaign._id))
      .first();
    const creator = assignment && (await ctx.db.get("creators", assignment.creatorId));
    const user = creator && (await ctx.db.get("users", creator.userId));
    if (user) return user.email;
  }
  return undefined;
}

/**
 * Ensures the seed campaign has at least count additional briefs for pagination tests,
 * and, when posts is given, that many inert completed posts with metric history.
 */
export const more = internalMutation({
  args: { ...seedAccounts, count: v.optional(v.number()), posts: v.optional(v.number()) },
  returns: v.object({ added: v.number(), postsAdded: v.optional(v.number()) }),
  handler: async (ctx, args) => {
    requireDevSeed();
    const count = args.count ?? (args.posts === undefined ? 30 : 0);
    const minCount = args.posts === undefined ? 1 : 0;
    if (!Number.isInteger(count) || count < minCount || count > 100)
      throw apiError("invalid_state", { reason: "invalid_seed_catalog_count" });
    if (
      args.posts !== undefined &&
      (!Number.isInteger(args.posts) || args.posts < 1 || args.posts > 20)
    )
      throw apiError("invalid_state", { reason: "invalid_seed_post_count" });
    const { campaign, creator, admin } = await seedWorkspace(ctx, {
      ...args,
      creatorEmail: args.creatorEmail ?? (await demoCreatorEmail(ctx)),
    });
    if (campaign?.status !== "open") throw apiError("invalid_state", { reason: "run_seed_first" });
    const catalog = await ctx.db
      .query("opportunities")
      .withIndex("by_campaignId_and_status", (q) => q.eq("campaignId", campaign._id))
      .take(catalogReadLimit);
    if (catalog.length === catalogReadLimit)
      throw apiError("invalid_state", { reason: "too_many_opportunities_to_seed" });
    const titles = new Set(catalog.map((row) => row.title));
    const deadline = Math.ceil((Date.now() + 21 * dayMs) / HALF_HOUR_MS) * HALF_HOUR_MS;
    let added = 0;
    for (let index = 0; index < count; index++) {
      const { topic, niches, skills } = MORE_TOPICS[index % MORE_TOPICS.length];
      const format = MORE_FORMATS[Math.floor(index / MORE_TOPICS.length) % MORE_FORMATS.length];
      const number = Math.floor(index / (MORE_TOPICS.length * MORE_FORMATS.length)) + 1;
      const title = `[Catalog] ${topic}: ${format}${number === 1 ? "" : ` ${number}`}`;
      if (titles.has(title)) continue;
      await seedOpportunity(
        ctx,
        campaign,
        {
          title,
          description: `A ${format} for developers working on ${topic.toLowerCase()}.`,
          deadline,
          isGated: index % 3 === 0,
          usesAiReviewDefault: false,
        },
        {
          task: `Record a ${format} on ${topic.toLowerCase()}`,
          niches: [...niches],
          skills: [...skills],
        },
      );
      added++;
    }
    if (args.posts === undefined) return { added };
    const now = Date.now();
    let postsAdded = 0;
    for (let index = 0; index < args.posts; index++) {
      const { topic } = MORE_TOPICS[index % MORE_TOPICS.length];
      if (titles.has(`[Posts] ${topic}: post ${index + 1}`)) continue;
      await seedMetricsPost(ctx, campaign, creator._id, admin.userId, index, now);
      postsAdded++;
    }
    return { added, postsAdded };
  },
});

/**
 * Deletes the demo campaign and everything the seed hung off it, so a later run
 * can rebuild it against a different account. An invite marker ties the
 * reset to the campaign created by the seed.
 */
export const clearDemo = internalMutation({
  args: {},
  returns: v.object({ campaigns: v.number(), documents: v.number() }),
  handler: async (ctx) => {
    requireDevSeed();
    const all = await ctx.db.query("campaigns").take(campaignReadLimit);
    if (all.length === campaignReadLimit)
      throw apiError("invalid_state", { reason: "too_many_campaigns_to_seed" });
    const demos = [];
    for (const campaign of all) {
      const marker = await ctx.db
        .query("invites")
        .withIndex("by_workosId", (q) => q.eq("workosId", `invite_tomoji_seed_${campaign._id}`))
        .unique();
      if (marker?.companyId === campaign.companyId) demos.push({ campaign, marker });
    }

    let documents = 0;
    const removed = {
      campaigns: new Set<string>(),
      opportunities: new Set<string>(),
      applications: new Set<string>(),
      assignments: new Set<string>(),
      submissions: new Set<string>(),
      disputes: new Set<string>(),
    };
    const userIds = new Set<Id<"users">>();

    async function drop<T extends TableNames>(table: T, rows: { _id: Id<T> }[]) {
      for (const row of rows) {
        await ctx.db.delete(table, row._id);
        documents++;
      }
    }

    for (const { campaign, marker } of demos) {
      const opportunities = await ctx.db
        .query("opportunities")
        .withIndex("by_campaignId_and_deadline", (q) => q.eq("campaignId", campaign._id))
        .collect();
      const assignments = await ctx.db
        .query("assignments")
        .withIndex("by_campaignId", (q) => q.eq("campaignId", campaign._id))
        .collect();
      const creatorIds = new Set(assignments.map((row) => row.creatorId));

      for (const { _id: opportunityId } of opportunities) {
        removed.opportunities.add(opportunityId);
        for (const table of [
          "opportunityNiches",
          "opportunitySkills",
          "opportunityLanguages",
          "opportunityScores",
          "deliverables",
        ] as const) {
          await drop(
            table,
            await ctx.db
              .query(table)
              .withIndex("by_opportunityId", (q) => q.eq("opportunityId", opportunityId))
              .collect(),
          );
        }
        const applications = await ctx.db
          .query("applications")
          .withIndex("by_opportunityId_and_creatorId", (q) => q.eq("opportunityId", opportunityId))
          .collect();
        for (const row of applications) {
          removed.applications.add(row._id);
          creatorIds.add(row.creatorId);
        }
        await drop("applications", applications);
        // Stars are indexed by creator, so each known creator is checked in turn.
        for (const creatorId of creatorIds) {
          await drop(
            "opportunityStars",
            await ctx.db
              .query("opportunityStars")
              .withIndex("by_creatorId_and_opportunityId", (q) =>
                q.eq("creatorId", creatorId).eq("opportunityId", opportunityId),
              )
              .collect(),
          );
        }
      }

      for (const { _id: assignmentId } of assignments) {
        removed.assignments.add(assignmentId);
        const submissions = await ctx.db
          .query("submissions")
          .withIndex("by_assignmentId_and_deliverableId", (q) => q.eq("assignmentId", assignmentId))
          .collect();
        for (const { _id: submissionId } of submissions) {
          removed.submissions.add(submissionId);
          await drop(
            "aiReviewAttempts",
            await ctx.db
              .query("aiReviewAttempts")
              .withIndex("by_submissionId", (q) => q.eq("submissionId", submissionId))
              .collect(),
          );
          const posts = await ctx.db
            .query("posts")
            .withIndex("by_submissionId_and_isActive", (q) => q.eq("submissionId", submissionId))
            .collect();
          for (const { _id: postId } of posts) {
            const postDisputes = await ctx.db
              .query("disputes")
              .withIndex("by_postId", (q) => q.eq("postId", postId))
              .collect();
            for (const row of postDisputes) removed.disputes.add(row._id);
            await drop("disputes", postDisputes);
            // The demo post carries a seeded reading history; without this the
            // rows outlive the post they describe.
            await drop(
              "postViewSnapshots",
              await ctx.db
                .query("postViewSnapshots")
                .withIndex("by_postId_and_observedAt", (q) => q.eq("postId", postId))
                .collect(),
            );
            await drop(
              "postMetricSnapshots",
              await ctx.db
                .query("postMetricSnapshots")
                .withIndex("by_postId_and_observedAt", (q) => q.eq("postId", postId))
                .collect(),
            );
          }
          await drop("posts", posts);
        }
        await drop("submissions", submissions);
        const disputes = await ctx.db
          .query("disputes")
          .withIndex("by_assignmentId", (q) => q.eq("assignmentId", assignmentId))
          .collect();
        for (const row of disputes) removed.disputes.add(row._id);
        await drop("disputes", disputes);
        const payouts = await ctx.db
          .query("payouts")
          .withIndex("by_assignmentId_and_sourceKey", (q) => q.eq("assignmentId", assignmentId))
          .collect();
        for (const { _id: payoutId } of payouts) {
          await drop(
            "payments",
            await ctx.db
              .query("payments")
              .withIndex("by_payoutId_and_attempt", (q) => q.eq("payoutId", payoutId))
              .collect(),
          );
        }
        await drop("payouts", payouts);
      }
      await drop("assignments", assignments);
      await drop("opportunities", opportunities);

      await drop("invites", [marker]);

      for (const creatorId of creatorIds) {
        const creator = await ctx.db.get("creators", creatorId);
        if (creator !== null) userIds.add(creator.userId);
      }
      const members = await ctx.db
        .query("companyUsers")
        .withIndex("by_companyId", (q) => q.eq("companyId", campaign.companyId))
        .collect();
      for (const member of members) userIds.add(member.userId);

      removed.campaigns.add(campaign._id);
      await drop("campaigns", [campaign]);
    }

    // Grants carry no index, so the whole table is matched against the assignments.
    const media = await ctx.db.query("mediaUploads").collect();
    await drop(
      "mediaUploads",
      media.filter((row) => row.assignmentId && removed.assignments.has(row.assignmentId)),
    );

    for (const userId of userIds) {
      const rows = await ctx.db
        .query("notifications")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .collect();
      await drop(
        "notifications",
        rows.filter(({ target }) => {
          switch (target.kind) {
            case "application":
              return removed.applications.has(target.applicationId);
            case "assignment":
              return removed.assignments.has(target.assignmentId);
            case "submission":
              return removed.submissions.has(target.submissionId);
            case "opportunity":
              return removed.opportunities.has(target.opportunityId);
            case "campaign":
              return removed.campaigns.has(target.campaignId);
            case "dispute":
              return removed.disputes.has(target.disputeId);
          }
        }),
      );
    }

    return { campaigns: demos.length, documents };
  },
});

/**
 * A demo review queue for the company submissions screen.
 *
 * The main `run` seed builds one creator's workspace; this builds the other
 * side of the same workflow — enough drafts across enough campaigns that the
 * queue's tabs, campaign filter, search and sort all have something to do, and
 * one deliverable deep enough to show the round history.
 */

const reviewQueuePrefix = "[Review demo]";

const reviewCreators = [
  {
    workosId: "user_tomoji_review_priya",
    email: "priya.raman@tomoji-seed.example",
    firstName: "Priya",
    lastName: "Raman",
  },
  {
    workosId: "user_tomoji_review_marcus",
    email: "marcus.hale@tomoji-seed.example",
    firstName: "Marcus",
    lastName: "Hale",
  },
  {
    workosId: "user_tomoji_review_ana",
    email: "ana.silva@tomoji-seed.example",
    firstName: "Ana",
    lastName: "Silva",
  },
  {
    workosId: "user_tomoji_review_tom",
    email: "tom.okafor@tomoji-seed.example",
    firstName: "Tom",
    lastName: "Okafor",
  },
  {
    workosId: "user_tomoji_review_zoe",
    email: "zoe.lindqvist@tomoji-seed.example",
    firstName: "Zoe",
    lastName: "Lindqvist",
  },
] as const;

/** One draft. `note` is the reviewer's feedback and is required by a change request. */
type Round = {
  status: "pending" | "approved" | "changesRequested";
  daysAgo: number;
  description: string;
  caption?: string;
  note?: string;
  video?: boolean;
};

type QueueEntry = { creator: number; deliverable: number; rounds: Round[] };

const reviewCampaigns: {
  title: string;
  description: string;
  deliverables: { title: string; description: string }[];
  entries: QueueEntry[];
}[] = [
  {
    title: `${reviewQueuePrefix} Studio launch week`,
    description: "Short walkthroughs for the Studio launch, one workflow each.",
    deliverables: [
      {
        title: "Install to first deploy",
        description: "Take it from an empty folder to something running, under two minutes.",
      },
      {
        title: "Build a dashboard from a starter",
        description: "Start from a template and make it yours.",
      },
      {
        title: "Hand off a design",
        description: "Show the handoff from the designer's side and the developer's.",
      },
    ],
    entries: [
      {
        creator: 0,
        deliverable: 0,
        rounds: [
          {
            status: "pending",
            daysAgo: 1,
            description: "First cut. Ends on the deploy URL opening in a new tab.",
            caption:
              "Empty folder to a live URL in 90 seconds with Northstar Studio. #ad @northstar",
            video: true,
          },
        ],
      },
      {
        creator: 0,
        deliverable: 1,
        rounds: [
          {
            status: "changesRequested",
            daysAgo: 9,
            description: "Walkthrough of the starter, ending on the finished dashboard.",
            caption: "Built this dashboard before my coffee went cold.",
            note: "Great pacing, but the caption is missing #ad. Please add it and resubmit.",
            video: true,
          },
          {
            status: "pending",
            daysAgo: 2,
            description: "Re-uploaded with the disclosure in the caption.",
            caption: "Built this dashboard before my coffee went cold. #ad @northstar",
            video: true,
          },
        ],
      },
      {
        creator: 0,
        deliverable: 2,
        rounds: [
          {
            status: "approved",
            daysAgo: 12,
            description: "Split screen: the design on the left, the generated code on the right.",
            caption: "Designer to developer with nothing lost in between. #ad @northstar",
            note: "Exactly what we asked for. Approved.",
            video: true,
          },
        ],
      },
      {
        creator: 1,
        deliverable: 0,
        rounds: [
          {
            status: "approved",
            daysAgo: 14,
            description: "Terminal-first take, no editor until the very end.",
            caption: "One command, one deploy. #ad @northstar",
            note: "Love the terminal angle. Approved.",
            video: true,
          },
        ],
      },
      {
        creator: 1,
        deliverable: 1,
        rounds: [
          {
            status: "pending",
            daysAgo: 3,
            description: "Longer cut — I kept the part where the first build fails.",
            caption: "The first build failed. Here's the fix. #ad @northstar",
            video: true,
          },
        ],
      },
      {
        creator: 1,
        deliverable: 2,
        rounds: [
          {
            status: "changesRequested",
            daysAgo: 5,
            description: "Handoff demo, recorded on the staging project.",
            caption: "From Figma to shipped. #ad @northstar",
            note: "The staging URL is visible at 0:42 — please blur it or re-record.",
            video: true,
          },
        ],
      },
    ],
  },
  {
    title: `${reviewQueuePrefix} Developer tooling series`,
    description: "Everyday tooling, shown by people who actually use it.",
    deliverables: [
      {
        title: "Terminal setup tour",
        description: "What's in your terminal and why.",
      },
      {
        title: "Debugging a failing build",
        description: "A real failure, start to fix.",
      },
    ],
    entries: [
      {
        creator: 2,
        deliverable: 0,
        rounds: [
          {
            status: "pending",
            daysAgo: 1,
            description: "Quick tour, finishes on the Studio integration.",
            caption: "My terminal setup, and the one tool I'd keep. #ad @northstar",
            video: true,
          },
        ],
      },
      {
        creator: 2,
        deliverable: 1,
        rounds: [
          {
            status: "changesRequested",
            daysAgo: 16,
            description: "First attempt. The failure takes a while to reproduce.",
            caption: "Debugging a build failure the slow way.",
            note: "Too long before the failure shows. Can you cut the first 40 seconds?",
            video: true,
          },
          {
            status: "changesRequested",
            daysAgo: 8,
            description: "Trimmed the intro as asked.",
            caption: "Debugging a build failure, no filler. #ad",
            note: "Much better. One more thing: please name Northstar Studio in the caption.",
            video: true,
          },
          {
            status: "pending",
            daysAgo: 1,
            description: "Caption updated. Same cut as round 2.",
            caption: "Debugging a build failure, no filler. #ad @northstar Studio",
            video: true,
          },
        ],
      },
      {
        creator: 3,
        deliverable: 0,
        rounds: [
          {
            status: "approved",
            daysAgo: 11,
            description: "Minimal setup, one plugin at a time.",
            caption: "Four tools, nothing else. #ad @northstar",
            note: "Clean and clear. Approved.",
            video: true,
          },
        ],
      },
      {
        creator: 3,
        deliverable: 1,
        rounds: [
          {
            status: "pending",
            daysAgo: 4,
            description: "Caught a real flake on camera, left it in.",
            caption: "The build failed twice. Here's why. #ad @northstar",
            video: true,
          },
        ],
      },
    ],
  },
  {
    title: `${reviewQueuePrefix} Launch recap`,
    description: "Short recaps of what shipped, for the launch-week roundup.",
    deliverables: [
      { title: "Launch recap", description: "Sixty seconds on what shipped and why it matters." },
      { title: "What shipped this week", description: "A written-through recap with b-roll." },
    ],
    entries: [
      {
        creator: 4,
        deliverable: 0,
        rounds: [
          {
            status: "pending",
            daysAgo: 1,
            description: "Recap cut. Happy to re-voice if the pacing is off.",
            caption: "Everything Northstar shipped this week, in a minute. #ad",
            video: true,
          },
        ],
      },
      {
        creator: 4,
        deliverable: 1,
        rounds: [
          {
            status: "approved",
            daysAgo: 10,
            description: "Written-through version with b-roll over the voiceover.",
            caption: "A week of shipping, recapped. #ad @northstar",
            note: "Approved — the b-roll makes it.",
            video: true,
          },
        ],
      },
      {
        creator: 0,
        deliverable: 0,
        rounds: [
          {
            status: "changesRequested",
            daysAgo: 6,
            description: "My take on the recap, slightly over a minute.",
            caption: "What shipped this week at Northstar.",
            note: "Needs the disclosure, and please bring it under a minute.",
            video: true,
          },
        ],
      },
      {
        creator: 1,
        deliverable: 1,
        rounds: [
          {
            status: "pending",
            daysAgo: 2,
            description: "No voiceover on this one — captions carry it.",
            caption: "Launch week, no talking. #ad @northstar",
            video: true,
          },
        ],
      },
    ],
  },
];

const reviewVideo = v.object({ key: v.string(), sizeBytes: v.number() });

/**
 * Builds the queue against the company the named admin already administers, so
 * it lands in the workspace the reviewer will actually sign in to.
 */
export const seedReviewQueue = internalMutation({
  args: {
    companyAdminEmail: v.string(),
    /** Uploaded by `scripts/upload-seed-videos.ts`; cycled across the drafts. */
    videos: v.optional(v.array(reviewVideo)),
  },
  returns: v.object({
    companyId: v.id("companies"),
    campaigns: v.number(),
    submissions: v.number(),
    rows: v.number(),
  }),
  handler: async (ctx, args) => {
    requireDevSeed();
    const admin = await seedUser(ctx, args.companyAdminEmail, demoAdmin, "company");
    const membership = await getCompanyUserByUserId(ctx, admin._id);
    const company = membership && (await ctx.db.get("companies", membership.companyId));
    if (membership?.role !== "admin" || !company?.isActive)
      throw apiError("invalid_state", { reason: "seed_company_admin_required" });

    const existing = await ctx.db
      .query("campaigns")
      .withIndex("by_companyId", (q) => q.eq("companyId", company._id))
      .take(campaignReadLimit);
    if (existing.some((row) => row.title.startsWith(reviewQueuePrefix)))
      throw apiError("conflict", { reason: "review_queue_already_seeded" });

    const now = Date.now();
    const videos = args.videos ?? [];
    let videoIndex = 0;

    const creators = await Promise.all(
      reviewCreators.map(async (profile) => {
        const user = await seedUser(ctx, undefined, profile, "creator");
        const creator = await getCreatorByUserId(ctx, user._id);
        if (creator === null) throw apiError("not_found", { resource: "creator" });
        await ctx.db.patch("creators", creator._id, {
          countryOfResidence: "US",
          followerRange: "10k-50k",
          onboardingCompletedAt: now,
        });
        return { user, creator };
      }),
    );

    let submissions = 0;
    let rows = 0;
    for (const [campaignIndex, plan] of reviewCampaigns.entries()) {
      const campaignId = await ctx.db.insert("campaigns", {
        companyId: company._id,
        createdBy: membership._id,
        title: plan.title,
        description: plan.description,
        status: "open",
        budgetCents: 500_000,
      });
      const deadline =
        Math.ceil((now + (14 + campaignIndex) * dayMs) / HALF_HOUR_MS) * HALF_HOUR_MS;
      const opportunityId = await ctx.db.insert("opportunities", {
        ...brief,
        ...compensation,
        companyId: company._id,
        campaignId,
        createdBy: membership._id,
        title: plan.title.replace(`${reviewQueuePrefix} `, ""),
        description: plan.description,
        deadline,
        isGated: true,
        usesAiReviewDefault: false,
        status: "open",
        maxSlots: 12,
        numFilledSlots: 0,
      });
      await updateOpportunityNiches(ctx, opportunityId, matchTags.niches);
      await updateOpportunitySkills(ctx, opportunityId, matchTags.skills);
      await updateOpportunityLanguages(ctx, opportunityId, ["english"]);

      const deliverableIds = await Promise.all(
        plan.deliverables.map((deliverable) =>
          ctx.db.insert("deliverables", {
            opportunityId,
            createdBy: membership._id,
            title: deliverable.title,
            description: deliverable.description,
            reviewCriteria: [
              { id: "sponsorship", description: "Disclose the sponsorship with #ad." },
              { id: "product", description: "Name Northstar Studio in the caption." },
            ],
          }),
        ),
      );

      // One assignment per creator in this campaign; several deliverables share it.
      const assignments = new Map<number, Id<"assignments">>();
      for (const entry of plan.entries) {
        let assignmentId = assignments.get(entry.creator);
        if (assignmentId === undefined) {
          const { creator } = creators[entry.creator];
          assignmentId = await ctx.db.insert("assignments", {
            ...compensation,
            companyId: company._id,
            campaignId,
            creatorId: creator._id,
            opportunityId,
            usesAiReview: false,
            // Active, so a pending draft stays reviewable.
            status: "active",
          });
          assignments.set(entry.creator, assignmentId);
          await ctx.db.patch("opportunities", opportunityId, {
            numFilledSlots: assignments.size,
          });
        }

        for (const round of entry.rounds) {
          const { user } = creators[entry.creator];
          let mediaId: Id<"mediaUploads"> | undefined;
          if (round.video && videos.length > 0) {
            const video = videos[videoIndex++ % videos.length];
            mediaId = await ctx.db.insert("mediaUploads", {
              ownerUserId: user._id,
              kind: "video-submission",
              assignmentId,
              stagingKey: video.key.replace("media/", "staging/"),
              permanentKey: video.key,
              contentType: "video/mp4",
              grantExpiresAt: now - dayMs,
              status: "complete",
              sizeBytes: video.sizeBytes,
            });
          }
          const draft = {
            assignmentId,
            deliverableId: deliverableIds[entry.deliverable],
            usesAiReview: false,
            draftDescription: round.description,
            caption: round.caption,
            mediaId,
          };
          const reviewedAt = now - round.daysAgo * dayMs + 2 * 60 * 60 * 1000;
          await ctx.db.insert(
            "submissions",
            round.status === "pending"
              ? { ...draft, status: "pending" }
              : round.status === "approved"
                ? {
                    ...draft,
                    status: "approved",
                    reviewerType: "companyUser",
                    reviewedBy: membership._id,
                    reviewedAt,
                    reviewNote: round.note,
                  }
                : {
                    ...draft,
                    status: "changesRequested",
                    reviewerType: "companyUser",
                    reviewedBy: membership._id,
                    reviewedAt,
                    reviewNote: round.note ?? "Please address the brief and resubmit.",
                  },
          );
          submissions++;
        }
        rows++;
      }
    }

    return { companyId: company._id, campaigns: reviewCampaigns.length, submissions, rows };
  },
});

/** Deletes everything `seedReviewQueue` made for one company, so it can be rebuilt. */
export const clearReviewQueue = internalMutation({
  args: { companyAdminEmail: v.string() },
  returns: v.object({ campaigns: v.number(), documents: v.number() }),
  handler: async (ctx, args) => {
    requireDevSeed();
    const admin = await seedUser(ctx, args.companyAdminEmail, demoAdmin, "company");
    const membership = await getCompanyUserByUserId(ctx, admin._id);
    if (membership === null)
      throw apiError("invalid_state", { reason: "seed_company_admin_required" });

    const all = await ctx.db
      .query("campaigns")
      .withIndex("by_companyId", (q) => q.eq("companyId", membership.companyId))
      .take(campaignReadLimit);
    const demos = all.filter((row) => row.title.startsWith(reviewQueuePrefix));

    let documents = 0;
    const drop = async <T extends TableNames>(table: T, docs: { _id: Id<T> }[]) => {
      for (const doc of docs) {
        await ctx.db.delete(table, doc._id);
        documents++;
      }
    };

    for (const campaign of demos) {
      const opportunities = await ctx.db
        .query("opportunities")
        .withIndex("by_campaignId_and_deadline", (q) => q.eq("campaignId", campaign._id))
        .collect();
      const assignments = await ctx.db
        .query("assignments")
        .withIndex("by_campaignId", (q) => q.eq("campaignId", campaign._id))
        .collect();

      for (const { _id: opportunityId } of opportunities) {
        for (const table of [
          "opportunityNiches",
          "opportunitySkills",
          "opportunityLanguages",
          "opportunityScores",
          "deliverables",
        ] as const) {
          await drop(
            table,
            await ctx.db
              .query(table)
              .withIndex("by_opportunityId", (q) => q.eq("opportunityId", opportunityId))
              .collect(),
          );
        }
      }
      for (const { _id: assignmentId } of assignments) {
        await drop(
          "submissions",
          await ctx.db
            .query("submissions")
            .withIndex("by_assignmentId_and_deliverableId", (q) =>
              q.eq("assignmentId", assignmentId),
            )
            .collect(),
        );
      }
      const media = await ctx.db.query("mediaUploads").collect();
      const owned = new Set(assignments.map((row) => row._id as string));
      await drop(
        "mediaUploads",
        media.filter((row) => row.assignmentId && owned.has(row.assignmentId)),
      );
      await drop("assignments", assignments);
      await drop("opportunities", opportunities);
      await drop("campaigns", [campaign]);
    }

    return { campaigns: demos.length, documents };
  },
});
