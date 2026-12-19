import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { apiError } from "../../lib/errors";
import { createCampaign } from "../campaigns";
import { createOpportunity } from "../opportunities";
import { getStripeCustomerByCompanyId } from "../stripeCustomers";
import { SHOWCASE_WORKOS_PREFIX, track } from "./registry";
import {
  GENERATE_CAMPAIGNS,
  MARKETPLACE_BRIEFS,
  type BriefSpec,
  type CampaignSpec,
} from "../../../seed/world";

const HALF_HOUR = 1_800_000;
const DAY = 86_400_000;

/**
 * One seeded brief, in the shape every later phase needs. It holds no copy on
 * purpose: the phases run in separate transactions and rebuild this from the
 * opportunity rows the first one wrote, so anything not stored would be lost
 * between them.
 */
export type SeededBrief = {
  opportunityId: Id<"opportunities">;
  companyId: Id<"companies">;
  campaignId: Id<"campaigns">;
  isGated: boolean;
  status: "draft" | "open" | "paused" | "closed";
};

/**
 * A deadline the expiry cron will not reach during the showcase, rounded down
 * to an exact half hour because the model only accepts those.
 */
function deadline(now: number, days: number): number {
  return Math.floor((now + days * DAY) / HALF_HOUR) * HALF_HOUR;
}

/**
 * A saved test card for a company nobody can sign in as. Opening a brief or
 * approving a payout needs one, and a fabricated id is only safe here: a real
 * company's next Checkout would reuse the fake customer and fail, so for those
 * the card has to come from Stripe before the seed runs.
 */
export async function seedPaymentMethod(
  ctx: MutationCtx,
  company: Doc<"companies">,
  now: number,
): Promise<void> {
  const existing = await getStripeCustomerByCompanyId(ctx, company._id);
  if (existing !== null) return;
  if (!company.workosId.startsWith(SHOWCASE_WORKOS_PREFIX)) {
    throw apiError("invalid_state", {
      reason: "showcase_payment_method_required",
      company: company.name,
    });
  }
  const id = await ctx.db.insert("stripeCustomers", {
    companyId: company._id,
    stripeCustomerId: `cus_${SHOWCASE_WORKOS_PREFIX}${company._id}`,
    card: {
      paymentMethodId: `pm_${SHOWCASE_WORKOS_PREFIX}${company._id}`,
      brand: "visa",
      last4: "4242",
      expMonth: 8,
      expYear: new Date(now).getUTCFullYear() + 3,
    },
    stripeUpdatedAt: now,
  });
  await track(ctx, "stripeCustomers", id);
}

/** Records a brief's deliverables and tag rows, which the model inserts for us. */
async function trackBriefRows(ctx: MutationCtx, opportunityId: Id<"opportunities">): Promise<void> {
  const deliverables = await ctx.db
    .query("deliverables")
    .withIndex("by_opportunityId", (q) => q.eq("opportunityId", opportunityId))
    .take(50);
  for (const row of deliverables) await track(ctx, "deliverables", row._id);
  for (const table of ["opportunityNiches", "opportunitySkills", "opportunityLanguages"] as const) {
    const rows = await ctx.db
      .query(table)
      .withIndex("by_opportunityId", (q) => q.eq("opportunityId", opportunityId))
      .take(50);
    for (const row of rows) await track(ctx, table, row._id);
  }
}

/**
 * Writes one brief. Paused and closed briefs are created open and then patched
 * into place: the create path only accepts draft and open, and letting a
 * deadline lapse into the status instead would hand the result to a cron.
 */
async function seedBrief(
  ctx: MutationCtx,
  admin: Doc<"companyUsers">,
  campaignId: Id<"campaigns">,
  spec: BriefSpec,
  status: SeededBrief["status"],
  now: number,
  days: number,
): Promise<SeededBrief> {
  const opportunityId = await createOpportunity(ctx, admin, {
    campaignId,
    title: spec.title,
    description: spec.description,
    contentRequirements: spec.contentRequirements,
    reviewPolicy: spec.reviewPolicy,
    isGated: spec.isGated,
    usesAiReviewDefault: spec.usesAiReview === true,
    maxSlots: spec.maxSlots,
    deadline: deadline(now, days),
    fixedFeeCents: spec.fixedFeeCents,
    cpmRateCents: spec.cpmRateCents,
    paymentCapCents: spec.paymentCapCents,
    status: status === "draft" ? "draft" : "open",
    niches: [...spec.niches],
    skills: [...spec.skills],
    languages: [...spec.languages],
    deliverables: spec.deliverables.map((item) => ({
      title: item.title,
      description: item.description,
      ...(item.reviewCriteria === undefined
        ? {}
        : { reviewCriteria: item.reviewCriteria.map((criterion) => ({ ...criterion })) }),
    })),
  });
  await track(ctx, "opportunities", opportunityId);
  await trackBriefRows(ctx, opportunityId);
  // Paused and closed briefs stay open until the world is built. A brief
  // closed now is a brief nobody ever applied to, and a closed campaign with
  // no creators and no spend in it is the emptiest screen in the product.
  // `closeDeferredBriefs` puts them in their real status at the end.
  return { opportunityId, companyId: admin.companyId, campaignId, isGated: spec.isGated, status };
}

/** One campaign and its briefs, in the status the campaign is meant to show. */
async function seedCampaign(
  ctx: MutationCtx,
  admin: Doc<"companyUsers">,
  spec: CampaignSpec,
  now: number,
): Promise<SeededBrief[]> {
  // A campaign is created draft or open for the same reason a brief is: the
  // model refuses the other two, and the close path has side effects we do not
  // want applied to data that is meant to arrive already closed.
  const campaignId = await createCampaign(ctx, {
    companyId: admin.companyId,
    createdBy: admin._id,
    title: spec.title,
    description: spec.description,
    budgetCents: spec.budgetCents,
    status: spec.status === "draft" ? "draft" : "open",
  });
  await track(ctx, "campaigns", campaignId);
  const briefs: SeededBrief[] = [];
  let days = 45;
  for (const brief of spec.briefs) {
    briefs.push(await seedBrief(ctx, admin, campaignId, brief, brief.status, now, days));
    days += 7;
  }
  return briefs;
}

/**
 * Puts the demo company's paused and closed campaigns and briefs into the
 * status they are meant to show, once the work under them exists. Matching is
 * by title, which is how the catalogue identifies them to itself; the test
 * suite asserts those titles are unique.
 *
 * The close path is not used. It has side effects meant for a company closing
 * a campaign today, and this is data that is meant to arrive already closed.
 */
export async function closeDeferredBriefs(
  ctx: MutationCtx,
  companyId: Id<"companies">,
  now: number,
): Promise<{ campaigns: number; briefs: number }> {
  const briefStatus = new Map<string, "draft" | "open" | "paused" | "closed">();
  const campaignStatus = new Map<string, CampaignSpec["status"]>();
  for (const campaign of GENERATE_CAMPAIGNS) {
    campaignStatus.set(campaign.title, campaign.status);
    for (const brief of campaign.briefs) briefStatus.set(brief.title, brief.status);
  }
  let campaigns = 0;
  let briefs = 0;
  for (const campaign of await ctx.db
    .query("campaigns")
    .withIndex("by_companyId_and_status", (q) => q.eq("companyId", companyId))
    .take(200)) {
    for (const opportunity of await ctx.db
      .query("opportunities")
      .withIndex("by_campaignId_and_status", (q) => q.eq("campaignId", campaign._id))
      .take(200)) {
      const status = briefStatus.get(opportunity.title);
      if ((status !== "paused" && status !== "closed") || opportunity.status === status) continue;
      await ctx.db.patch("opportunities", opportunity._id, { status });
      briefs++;
    }
    const status = campaignStatus.get(campaign.title);
    if (status === "paused" && campaign.status !== "paused") {
      await ctx.db.patch("campaigns", campaign._id, { status: "paused" });
      campaigns++;
    }
    if (status === "closed" && campaign.status !== "closed") {
      await ctx.db.patch("campaigns", campaign._id, {
        status: "closed",
        closedAt: now - 14 * DAY,
      });
      campaigns++;
    }
  }
  return { campaigns, briefs };
}

/** One slice of the demo company's campaigns and the briefs under them. */
export async function seedHostBriefs(
  ctx: MutationCtx,
  company: Doc<"companies">,
  admin: Doc<"companyUsers">,
  now: number,
  offset: number,
  limit: number,
): Promise<{ briefs: SeededBrief[]; hasMore: boolean }> {
  await seedPaymentMethod(ctx, company, now);
  const briefs: SeededBrief[] = [];
  for (const spec of GENERATE_CAMPAIGNS.slice(offset, offset + limit)) {
    briefs.push(...(await seedCampaign(ctx, admin, spec, now)));
  }
  return { briefs, hasMore: offset + limit < GENERATE_CAMPAIGNS.length };
}

/**
 * One open campaign per marketplace company, each carrying briefs picked from
 * the catalogue, so the creator's feed, search and the company directory all
 * have more than Generate in them.
 */
export async function seedMarketplaceBriefs(
  ctx: MutationCtx,
  companies: Id<"companies">[],
  now: number,
  offset: number,
  limit: number,
): Promise<{ briefs: SeededBrief[]; hasMore: boolean }> {
  const briefs: SeededBrief[] = [];
  for (let index = offset; index < Math.min(offset + limit, companies.length); index++) {
    const company = await ctx.db.get("companies", companies[index]);
    const admin =
      company === null
        ? null
        : await ctx.db
            .query("companyUsers")
            .withIndex("by_companyId", (q) => q.eq("companyId", company._id))
            .first();
    if (company === null || admin === null)
      throw apiError("invalid_state", { reason: "showcase_company_admin_missing" });
    await seedPaymentMethod(ctx, company, now);
    // Two briefs each, offset through the catalogue so neighbouring companies
    // do not post the same pair.
    const picks = [
      MARKETPLACE_BRIEFS[index % MARKETPLACE_BRIEFS.length],
      MARKETPLACE_BRIEFS[(index + 3) % MARKETPLACE_BRIEFS.length],
    ];
    const campaignId = await createCampaign(ctx, {
      companyId: company._id,
      createdBy: admin._id,
      title: `${company.name} creator program`,
      description: `${company.name} is paying creators to show the product in real use.`,
      budgetCents: 500_000 + index * 25_000,
      status: "open",
    });
    await track(ctx, "campaigns", campaignId);
    for (const [slot, spec] of picks.entries()) {
      briefs.push(
        await seedBrief(ctx, admin, campaignId, spec, "open", now, 30 + index + slot * 11),
      );
    }
  }
  return { briefs, hasMore: offset + limit < companies.length };
}
