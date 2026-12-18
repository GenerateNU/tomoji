import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { stream } from "convex-helpers/server/stream";
import { apiError } from "../lib/errors";
import { requireUrl } from "../lib/urls";
import {
  APPLICATION_SWEEP_BATCH,
  DEFAULT_MAXIMUM_ROWS_READ,
  withRowsReadCap,
} from "../lib/pagination";
import { requireNonBlank, isHalfHourTimestamp } from "../lib/validation";
import { requireMembership } from "./companyUsers";
import {
  deliverableCreate,
  requireAiReviewCriteria,
  insertDeliverables,
  listOpportunityDeliverables,
} from "./deliverableDrafts";
import { notifyCompanyUser, notifyCreator } from "./notifications";
import { requireNiche } from "./niches";
import { requireSkill } from "./skills";
import { requirePaymentMethod } from "./stripeCustomers";
import { describeMatch, getCreatorSignals, type CreatorSignals } from "./opportunityMatch";
import {
  hasOpportunityNiche,
  listOpportunityNiches,
  updateOpportunityNiches,
} from "./opportunityNiches";
import { listOpportunityLanguages, updateOpportunityLanguages } from "./opportunityLanguages";
import {
  hasOpportunitySkill,
  listOpportunitySkills,
  updateOpportunitySkills,
} from "./opportunitySkills";
import schema from "../schema";
import { followerRange } from "../schemas/creators.schema";

export const opportunityCreate = schema
  .doc("opportunities")
  .omit("_id", "_creationTime", "companyId", "createdBy", "numFilledSlots", "status")
  .extend({
    status: v.union(v.literal("draft"), v.literal("open")),
    // Optional even when open; more can be added later through `deliverables.create`.
    deliverables: v.optional(v.array(deliverableCreate)),
    // Selections are association rows, not columns, so they are inputs of their own.
    niches: v.optional(v.array(v.string())),
    skills: v.optional(v.array(v.string())),
    languages: v.optional(v.array(v.string())),
  });

export type OpportunityCreate = Infer<typeof opportunityCreate>;

export const opportunityView = schema.doc("opportunities").extend({
  niches: v.array(v.string()),
  skills: v.array(v.string()),
  languages: v.array(v.string()),
});
export type OpportunityView = Infer<typeof opportunityView>;

/** Joins bounded selections onto an already-authorized opportunity document. */
export async function getOpportunityView(
  ctx: QueryCtx | MutationCtx,
  opportunity: Doc<"opportunities">,
): Promise<OpportunityView> {
  const [niches, skills, languages] = await Promise.all([
    listOpportunityNiches(ctx, opportunity._id),
    listOpportunitySkills(ctx, opportunity._id),
    listOpportunityLanguages(ctx, opportunity._id),
  ]);
  return { ...opportunity, niches, skills, languages };
}

// Allowlist creator fields so new stored fields do not become public by default.
export const creatorOpportunity = schema
  .doc("opportunities")
  .pick(
    "_id",
    "_creationTime",
    "title",
    "description",
    "isGated",
    "usesAiReviewDefault",
    "maxSlots",
    "numFilledSlots",
    "deadline",
    "status",
    "fixedFeeCents",
    "cpmRateCents",
    "paymentCapCents",
    "contentRequirements",
    "reviewPolicy",
    "minFollowerRange",
  )
  .extend({
    companyName: v.string(),
    // Shown on feed cards; fetched through `media.getCompanyMedia`.
    companyLogoMediaId: v.optional(v.id("mediaUploads")),
    companyBannerMediaId: v.optional(v.id("mediaUploads")),
    niches: v.array(v.string()),
    skills: v.array(v.string()),
    languages: v.array(v.string()),
  });

export type CreatorOpportunity = Infer<typeof creatorOpportunity>;

/**
 * Whether creators must accept the opportunity's terms and conditions (its
 * review policy) before an offer can be accepted. A blank policy means no
 * terms step.
 */
export function hasReviewPolicy(opportunity: Pick<Doc<"opportunities">, "reviewPolicy">): boolean {
  return opportunity.reviewPolicy.trim() !== "";
}

/** Builds the allowlisted creator-facing brief from an opportunity and its company. */
export function toCreatorOpportunity(
  opportunity: Doc<"opportunities">,
  company: Pick<Doc<"companies">, "name">,
  selections: Pick<OpportunityView, "niches" | "skills" | "languages">,
): CreatorOpportunity {
  return {
    _id: opportunity._id,
    _creationTime: opportunity._creationTime,
    title: opportunity.title,
    description: opportunity.description,
    isGated: opportunity.isGated,
    usesAiReviewDefault: opportunity.usesAiReviewDefault,
    maxSlots: opportunity.maxSlots,
    numFilledSlots: opportunity.numFilledSlots,
    deadline: opportunity.deadline,
    status: opportunity.status,
    fixedFeeCents: opportunity.fixedFeeCents,
    cpmRateCents: opportunity.cpmRateCents,
    paymentCapCents: opportunity.paymentCapCents,
    contentRequirements: opportunity.contentRequirements,
    reviewPolicy: opportunity.reviewPolicy,
    minFollowerRange: opportunity.minFollowerRange,
    companyName: company.name,
    niches: selections.niches,
    skills: selections.skills,
    languages: selections.languages,
  };
}

/** Adds the company's logo and banner IDs, when it has them, for feed cards. */
function withCompanyMedia(
  brief: CreatorOpportunity,
  company: Doc<"companies">,
): CreatorOpportunity {
  return {
    ...brief,
    ...(company.profilePictureMediaId && { companyLogoMediaId: company.profilePictureMediaId }),
    ...(company.bannerMediaId && { companyBannerMediaId: company.bannerMediaId }),
  };
}

/** Returns a role-appropriate opportunity response after enforcing visibility. */
export async function getOpportunity(
  ctx: QueryCtx,
  opportunityId: Id<"opportunities">,
  caller: { user: Doc<"users">; orgId: string | null },
): Promise<OpportunityView | CreatorOpportunity> {
  const opportunity = await requireOpportunity(ctx, opportunityId, caller);
  if (caller.user.role === "company" || caller.user.role === "operator")
    return await getOpportunityView(ctx, opportunity);

  const company = await ctx.db.get("companies", opportunity.companyId);
  if (company === null) {
    throw apiError("not_found", { resource: "opportunity" });
  }
  return withCompanyMedia(
    toCreatorOpportunity(opportunity, company, await getOpportunityView(ctx, opportunity)),
    company,
  );
}

// Deliverables change through the `deliverables` routes.
export const opportunityUpdate = opportunityCreate
  .omit("campaignId", "status", "productAccessLink", "minFollowerRange", "deliverables")
  .partial()
  .extend({
    productAccessLink: v.optional(v.union(v.string(), v.null())),
    minFollowerRange: v.optional(v.union(followerRange, v.null())),
  });

export type OpportunityUpdate = Infer<typeof opportunityUpdate>;

/** Requires an exact UTC :00 or :30 deadline with zero seconds and milliseconds. */
function validateOpportunityDeadline(deadline: number): void {
  if (!isHalfHourTimestamp(deadline)) {
    throw apiError("invalid_state", { reason: "invalid_deadline" });
  }
}

/** Applies the shared, idempotent close transition without rewriting workflow records. */
async function applyOpportunityClose(
  ctx: MutationCtx,
  opportunity: Doc<"opportunities">,
): Promise<Doc<"opportunities">> {
  if (opportunity.status === "closed") return opportunity;
  await ctx.db.patch("opportunities", opportunity._id, { status: "closed" });
  // Enqueued rather than inline: the deadline cron closes up to 50 opportunities
  // in one transaction, and an opportunity's applications are unbounded. The
  // sweep ends every application still waiting on it, not just notifies.
  await ctx.scheduler.runAfter(0, internal.opportunities.notifyClosed, {
    opportunityId: opportunity._id,
  });
  return { ...opportunity, status: "closed" };
}

/**
 * Tells one bounded batch of creators with a pending or offered application
 * that the opportunity closed, since neither can go further. Returns the
 * cursor to continue from, or `null` when the batch was the last one.
 *
 * Unlike the full sweep this leaves the applications alone, so it cannot
 * advance by status and pages by cursor instead. It walks every application on
 * the opportunity and skips the ones that are already resolved; the cursor is
 * stable because nothing here writes to an indexed field. A continuation that
 * fails and runs again can renotify its own page, which is why the close
 * notice has to stay safe to deliver more than once.
 */
/**
 * Ends one bounded batch of applications left waiting on a closed
 * opportunity, telling each creator and marking it `opportunityClosed`.
 *
 * Not a rejection: nobody judged these creators, the thing they applied to
 * ended. Offers go too, because a closed opportunity cannot be accepted.
 *
 * It needs no cursor, for the same reason `markApplicationsFullBatch` needs
 * none: every row it patches leaves the `pending` and `offered` ranges, so the
 * next batch reads the next rows and a retry cannot resee a patched row.
 * Returns whether more may remain.
 */
export async function closeWaitingApplicationsBatch(
  ctx: MutationCtx,
  opportunityId: Id<"opportunities">,
): Promise<boolean> {
  const opportunity = await ctx.db.get("opportunities", opportunityId);
  if (opportunity === null) return false;
  // Rechecked every batch, so reopening part-way through stops the rest.
  if (opportunity.status !== "closed") return false;
  const now = Date.now();
  let budget = APPLICATION_SWEEP_BATCH;
  for (const status of ["pending", "offered"] as const) {
    if (budget === 0) return true;
    const waiting = await ctx.db
      .query("applications")
      .withIndex("by_opportunityId_and_status", (q) =>
        q.eq("opportunityId", opportunityId).eq("status", status),
      )
      .take(budget);
    budget -= waiting.length;
    for (const application of waiting) {
      await ctx.db.patch("applications", application._id, {
        status: "opportunityClosed" as const,
        statusLastUpdatedAt: now,
      });
      await notifyCreator(ctx, application.creatorId, {
        type: "applicationOpportunityClosed",
        title: `${opportunity.title} has closed`,
        target: {
          kind: "application",
          applicationId: application._id,
          opportunityId,
        },
      });
    }
  }
  return budget === 0;
}

/** Permanently closes an owned published opportunity, preserving existing commitments. */
export async function closeOpportunity(
  ctx: MutationCtx,
  membership: Doc<"companyUsers">,
  opportunityId: Id<"opportunities">,
): Promise<Doc<"opportunities">> {
  const { opportunity } = await requireOwnedOpportunity(ctx, membership, opportunityId);
  if (opportunity.status === "draft") {
    throw apiError("invalid_state", { reason: "opportunity_not_published" });
  }
  return await applyOpportunityClose(ctx, opportunity);
}

/** Closes a bounded batch of overdue published opportunities, returning them and whether more may remain. */
export async function closeExpiredOpportunities(
  ctx: MutationCtx,
): Promise<{ closedIds: Id<"opportunities">[]; hasMore: boolean }> {
  const now = Date.now();
  const batchSize = 50;
  const closedIds: Id<"opportunities">[] = [];
  let hasMore = false;
  for (const status of ["open", "paused"] as const) {
    const opportunities = await ctx.db
      .query("opportunities")
      .withIndex("by_status_and_deadline", (q) => q.eq("status", status).lte("deadline", now))
      .take(batchSize);
    for (const opportunity of opportunities) {
      await applyOpportunityClose(ctx, opportunity);
      closedIds.push(opportunity._id);
      // A manual close is the company's own action; only the deadline close is news to them.
      await notifyCompanyUser(ctx, opportunity.createdBy, {
        type: "opportunityClosed",
        title: `${opportunity.title} closed at its deadline`,
        target: { kind: "opportunity", opportunityId: opportunity._id },
      });
    }
    hasMore ||= opportunities.length === batchSize;
  }
  return { closedIds, hasMore };
}

/** Loads an owned opportunity and its campaign for company lifecycle transitions and reads. */
export async function requireOwnedOpportunity(
  ctx: QueryCtx | MutationCtx,
  membership: Doc<"companyUsers">,
  opportunityId: Id<"opportunities">,
): Promise<{ opportunity: Doc<"opportunities">; campaign: Doc<"campaigns"> }> {
  const opportunity = await ctx.db.get("opportunities", opportunityId);
  if (opportunity === null || opportunity.companyId !== membership.companyId) {
    throw apiError("not_found", { resource: "opportunity" });
  }
  const campaign = await ctx.db.get("campaigns", opportunity.campaignId);
  const company = await ctx.db.get("companies", opportunity.companyId);
  if (
    campaign === null ||
    campaign.companyId !== opportunity.companyId ||
    company === null ||
    !company.isActive
  ) {
    throw apiError("not_found", { resource: "opportunity" });
  }
  return { opportunity, campaign };
}

/** Loads an owned opportunity whose brief may change: neither it nor its campaign is closed, and it hasn't expired. */
export async function requireEditableOpportunity(
  ctx: MutationCtx,
  membership: Doc<"companyUsers">,
  opportunityId: Id<"opportunities">,
): Promise<{ opportunity: Doc<"opportunities">; campaign: Doc<"campaigns"> }> {
  const { opportunity, campaign } = await requireOwnedOpportunity(ctx, membership, opportunityId);
  if (opportunity.status === "closed" || campaign.status === "closed") {
    throw apiError("invalid_state", { reason: "opportunity_not_editable" });
  }
  // Deadline closure is permanent even during the interval before the cron materializes it.
  if (opportunity.status !== "draft" && opportunity.deadline <= Date.now()) {
    throw apiError("invalid_state", { reason: "opportunity_expired" });
  }
  return { opportunity, campaign };
}

/** Shared pause transition; callers must first authorize the scope and verify the opportunity is open. */
export async function applyOpportunityPause(
  ctx: MutationCtx,
  opportunity: Doc<"opportunities">,
): Promise<Doc<"opportunities">> {
  await ctx.db.patch("opportunities", opportunity._id, { status: "paused" });
  return { ...opportunity, status: "paused" };
}

/** Pauses an owned open opportunity without changing its existing workflow records. */
export async function pauseOpportunity(
  ctx: MutationCtx,
  membership: Doc<"companyUsers">,
  opportunityId: Id<"opportunities">,
): Promise<Doc<"opportunities">> {
  const { opportunity, campaign } = await requireOwnedOpportunity(ctx, membership, opportunityId);
  if (opportunity.status !== "open") {
    throw apiError("invalid_state", { reason: "opportunity_not_open" });
  }
  if (campaign.status === "closed") {
    throw apiError("invalid_state", { reason: "campaign_closed" });
  }
  return await applyOpportunityPause(ctx, opportunity);
}

/** Resumes an owned paused opportunity without altering its campaign or agreed terms. */
export async function resumeOpportunity(
  ctx: MutationCtx,
  membership: Doc<"companyUsers">,
  opportunityId: Id<"opportunities">,
): Promise<Doc<"opportunities">> {
  const { opportunity, campaign } = await requireOwnedOpportunity(ctx, membership, opportunityId);
  if (opportunity.status !== "paused") {
    throw apiError("invalid_state", { reason: "opportunity_not_paused" });
  }
  // Campaign and opportunity pause state are independent; resuming one cannot resume the other.
  if (campaign.status !== "open") {
    throw apiError("invalid_state", { reason: "campaign_not_open" });
  }
  validateOpportunityDeadline(opportunity.deadline);
  if (opportunity.deadline <= Date.now()) {
    throw apiError("invalid_state", { reason: "invalid_deadline" });
  }
  if (opportunity.usesAiReviewDefault) {
    requireAiReviewCriteria(true, await listOpportunityDeliverables(ctx, opportunityId));
  }
  await requirePaymentMethod(ctx, membership.companyId);
  await ctx.db.patch("opportunities", opportunityId, { status: "open" });
  return { ...opportunity, status: "open" };
}

/** Publishes an owned draft after validating its brief and parent campaign. */
export async function publishOpportunity(
  ctx: MutationCtx,
  membership: Doc<"companyUsers">,
  opportunityId: Id<"opportunities">,
): Promise<Doc<"opportunities">> {
  const { opportunity, campaign } = await requireOwnedOpportunity(ctx, membership, opportunityId);
  if (opportunity.status !== "draft") {
    throw apiError("invalid_state", { reason: "opportunity_not_draft" });
  }
  if (campaign.status !== "open") {
    throw apiError("invalid_state", { reason: "campaign_not_open" });
  }
  // Validate the target state so a deadline allowed on a draft must still be future at publication.
  const normalized = validateOpportunityFields({
    ...opportunity,
    status: "open",
  });
  if (opportunity.usesAiReviewDefault) {
    requireAiReviewCriteria(true, await listOpportunityDeliverables(ctx, opportunityId));
  }
  await requirePaymentMethod(ctx, membership.companyId);
  await ctx.db.patch("opportunities", opportunityId, {
    status: "open",
    ...normalized,
  });
  return { ...opportunity, status: "open", ...normalized };
}

/** Removes an owned, unused draft without cascading into workflow history. */
export async function removeOpportunity(
  ctx: MutationCtx,
  membership: Doc<"companyUsers">,
  opportunityId: Id<"opportunities">,
): Promise<void> {
  const { opportunity } = await requireOwnedOpportunity(ctx, membership, opportunityId);
  if (opportunity.status !== "draft" || opportunity.numFilledSlots !== 0) {
    throw apiError("invalid_state", { reason: "opportunity_not_removable" });
  }
  // Check all statuses: historical applications and assignments must not become orphaned.
  const applications = await ctx.db
    .query("applications")
    .withIndex("by_opportunityId_and_status", (q) => q.eq("opportunityId", opportunityId))
    .take(1);
  const assignments = await ctx.db
    .query("assignments")
    .withIndex("by_opportunityId_and_status", (q) => q.eq("opportunityId", opportunityId))
    .take(1);
  if (applications.length > 0 || assignments.length > 0) {
    throw apiError("invalid_state", {
      reason: "opportunity_has_workflow_history",
    });
  }
  // Deliverables are part of the brief, not workflow history, so they go with it.
  for (const deliverable of await listOpportunityDeliverables(ctx, opportunityId)) {
    await ctx.db.delete("deliverables", deliverable._id);
  }
  await updateOpportunityNiches(ctx, opportunityId, []);
  await updateOpportunitySkills(ctx, opportunityId, []);
  await updateOpportunityLanguages(ctx, opportunityId, []);
  await ctx.db.delete("opportunities", opportunityId);
}

/** Updates an owned brief and its defaults without changing existing assignment terms. */
export async function updateOpportunity(
  ctx: MutationCtx,
  membership: Doc<"companyUsers">,
  opportunityId: Id<"opportunities">,
  updates: OpportunityUpdate,
): Promise<OpportunityView> {
  const { opportunity } = await requireEditableOpportunity(ctx, membership, opportunityId);

  const patch: Partial<OpportunityCreate> = {};
  for (const field of ["title", "description", "contentRequirements", "reviewPolicy"] as const) {
    if (updates[field] !== undefined) patch[field] = updates[field];
  }
  for (const field of [
    "maxSlots",
    "deadline",
    "fixedFeeCents",
    "cpmRateCents",
    "paymentCapCents",
  ] as const) {
    if (updates[field] !== undefined) patch[field] = updates[field];
  }
  for (const field of ["isGated", "usesAiReviewDefault"] as const) {
    if (updates[field] !== undefined) patch[field] = updates[field];
  }
  // Omitted fields stay unchanged; null removes the optional link, as in creator updates.
  if (updates.productAccessLink !== undefined) {
    patch.productAccessLink =
      updates.productAccessLink === null
        ? undefined
        : requireUrl(updates.productAccessLink, {
            reason: "invalid_product_access_link",
          });
  }
  if (updates.minFollowerRange !== undefined) {
    patch.minFollowerRange = updates.minFollowerRange ?? undefined;
  }
  const updated = { ...opportunity, ...patch };
  if (updated.usesAiReviewDefault) {
    requireAiReviewCriteria(true, await listOpportunityDeliverables(ctx, opportunityId));
  }
  const normalized = validateOpportunityFields(updated);
  if (updated.maxSlots < opportunity.numFilledSlots) {
    throw apiError("invalid_state", { reason: "capacity_below_filled_slots" });
  }
  if (
    updates.deadline !== undefined &&
    opportunity.status !== "draft" &&
    updates.deadline <= Date.now()
  ) {
    throw apiError("invalid_state", { reason: "invalid_deadline" });
  }

  const niches =
    updates.niches === undefined
      ? await listOpportunityNiches(ctx, opportunityId)
      : await updateOpportunityNiches(ctx, opportunityId, updates.niches);
  const skills =
    updates.skills === undefined
      ? await listOpportunitySkills(ctx, opportunityId)
      : await updateOpportunitySkills(ctx, opportunityId, updates.skills);
  const languages =
    updates.languages === undefined
      ? await listOpportunityLanguages(ctx, opportunityId)
      : await updateOpportunityLanguages(ctx, opportunityId, updates.languages);
  await ctx.db.patch("opportunities", opportunityId, {
    ...patch,
    ...normalized,
  });
  return { ...updated, ...normalized, niches, skills, languages };
}

export const opportunityList = schema
  .doc("opportunities")
  .pick("campaignId", "status")
  .partial()
  .extend({
    paginationOpts: paginationOptsValidator,
  });

/**
 * Discovery filters. Within niches or skills a brief needs any one of them;
 * across filters it needs all. `isGated` picks briefs that need an
 * application (true) or let creators claim a spot (false). `applied` keeps
 * only briefs the caller has an application on, in any status (true), or only
 * those they don't (false). `actedOn` keeps only briefs the
 * caller has applied to or claimed (true), or only those they haven't (false),
 * as Home's recommendations do. `eligible` keeps only briefs whose
 * follower minimum and skills the caller meets. `search` matches title words, best
 * match first, instead of deadline order.
 */
export const opportunityDiscover = opportunityList.pick("paginationOpts").extend({
  search: v.optional(v.string()),
  niches: v.optional(v.array(v.string())),
  skills: v.optional(v.array(v.string())),
  isGated: v.optional(v.boolean()),
  applied: v.optional(v.boolean()),
  actedOn: v.optional(v.boolean()),
  eligible: v.optional(v.boolean()),
});

/**
 * Returns the creator-facing brief if creators may see the opportunity: it's
 * open, its campaign is open, and its company is active. Otherwise `null`.
 */
export async function getVisibleCreatorOpportunity(
  ctx: QueryCtx,
  opportunity: Doc<"opportunities">,
): Promise<CreatorOpportunity | null> {
  const company = await getVisibleOpportunityCompany(ctx, opportunity);
  return company === null
    ? null
    : withCompanyMedia(
        toCreatorOpportunity(opportunity, company, await getOpportunityView(ctx, opportunity)),
        company,
      );
}

/**
 * Returns the opportunity's company if creators may see the opportunity: it's
 * open, its campaign is open, and its company is active. Otherwise `null`.
 */
export async function getVisibleOpportunityCompany(
  ctx: QueryCtx | MutationCtx,
  opportunity: Doc<"opportunities">,
): Promise<Doc<"companies"> | null> {
  if (opportunity.status !== "open") return null;
  const campaign = await ctx.db.get("campaigns", opportunity.campaignId);
  if (
    campaign === null ||
    campaign.status !== "open" ||
    campaign.companyId !== opportunity.companyId
  ) {
    return null;
  }
  const company = await ctx.db.get("companies", opportunity.companyId);
  return company !== null && company.isActive ? company : null;
}

/**
 * A discovery cursor names the section it continues: the creator's scored
 * matches, best first, then every other open brief by deadline.
 */
type DiscoverCursor = { section: "matches" | "rest"; cursor: string | null };

function parseDiscoverCursor(cursor: string | null): DiscoverCursor {
  if (cursor === null) return { section: "matches", cursor: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(cursor);
  } catch {
    throw apiError("invalid_state", { reason: "invalid_cursor" });
  }
  if (
    Array.isArray(parsed) &&
    (parsed[0] === "matches" || parsed[0] === "rest") &&
    (parsed[1] === null || typeof parsed[1] === "string")
  ) {
    return { section: parsed[0], cursor: parsed[1] };
  }
  throw apiError("invalid_state", { reason: "invalid_cursor" });
}

function formatDiscoverCursor({ section, cursor }: DiscoverCursor): string {
  return JSON.stringify([section, cursor]);
}

async function hasOpportunityScore(
  ctx: QueryCtx,
  creatorId: Id<"creators">,
  opportunityId: Id<"opportunities">,
): Promise<boolean> {
  const score = await ctx.db
    .query("opportunityScores")
    .withIndex("by_creatorId_and_opportunityId", (q) =>
      q.eq("creatorId", creatorId).eq("opportunityId", opportunityId),
    )
    .unique();
  return score !== null;
}

async function hasApplied(
  ctx: QueryCtx,
  creatorId: Id<"creators">,
  opportunityId: Id<"opportunities">,
): Promise<boolean> {
  const application = await ctx.db
    .query("applications")
    .withIndex("by_opportunityId_and_creatorId", (q) =>
      q.eq("opportunityId", opportunityId).eq("creatorId", creatorId),
    )
    .first();
  return application !== null;
}

/** True when the creator has an application on the opportunity or holds an assignment on it. */
async function hasActedOn(
  ctx: QueryCtx,
  creatorId: Id<"creators">,
  opportunityId: Id<"opportunities">,
): Promise<boolean> {
  if (await hasApplied(ctx, creatorId, opportunityId)) return true;
  const assignment = await ctx.db
    .query("assignments")
    .withIndex("by_opportunityId_and_creatorId", (q) =>
      q.eq("opportunityId", opportunityId).eq("creatorId", creatorId),
    )
    .first();
  return assignment !== null;
}

/**
 * Builds the check a brief must pass to appear in discovery: visible to
 * creators and matching every filter. Returns the creator-facing brief, or
 * `null` to leave it out.
 */
function discoverFilter(
  ctx: QueryCtx,
  options: Infer<typeof opportunityDiscover>,
  creatorId?: Id<"creators">,
  signals?: CreatorSignals,
): (opportunity: Doc<"opportunities">) => Promise<CreatorOpportunity | null> {
  const niches = options.niches?.map(requireNiche) ?? [];
  const skills = options.skills?.map(requireSkill) ?? [];
  return async (opportunity) => {
    if (options.isGated !== undefined && opportunity.isGated !== options.isGated) return null;
    if (
      niches.length > 0 &&
      !(await anyAsync(niches, (name) => hasOpportunityNiche(ctx, opportunity._id, name)))
    ) {
      return null;
    }
    if (
      skills.length > 0 &&
      !(await anyAsync(skills, (name) => hasOpportunitySkill(ctx, opportunity._id, name)))
    ) {
      return null;
    }
    if (options.applied !== undefined) {
      const applied =
        creatorId !== undefined && (await hasApplied(ctx, creatorId, opportunity._id));
      if (applied !== options.applied) return null;
    }
    if (options.actedOn !== undefined && creatorId !== undefined) {
      if ((await hasActedOn(ctx, creatorId, opportunity._id)) !== options.actedOn) return null;
    }
    const brief = await getVisibleCreatorOpportunity(ctx, opportunity);
    if (brief !== null && options.eligible === true) {
      if (signals === undefined || !describeMatch(signals, brief).isEligible) return null;
    }
    return brief;
  };
}

async function anyAsync<T>(items: T[], check: (item: T) => Promise<boolean>): Promise<boolean> {
  for (const item of items) if (await check(item)) return true;
  return false;
}

/** Search results read per query; enough for a feed, well under Convex's 1,024 cap. */
const MAX_SEARCH_RESULTS = 200;

/**
 * Pages through the best title matches. Search results can't be streamed, so
 * this reads the top matches, filters them, and pages by position: the cursor
 * is how many filtered results earlier pages returned.
 */
async function searchOpportunities(
  ctx: QueryCtx,
  search: string,
  options: Infer<typeof opportunityDiscover>,
  filter: (opportunity: Doc<"opportunities">) => Promise<CreatorOpportunity | null>,
): Promise<PaginationResult<CreatorOpportunity>> {
  const matches = await ctx.db
    .query("opportunities")
    .withSearchIndex("search_title", (q) => q.search("title", search).eq("status", "open"))
    .take(MAX_SEARCH_RESULTS);
  const briefs = (await Promise.all(matches.map(filter))).filter((brief) => brief !== null);
  const { cursor, numItems } = options.paginationOpts;
  const start = cursor === null ? 0 : Number(cursor);
  if (!Number.isSafeInteger(start) || start < 0) {
    throw apiError("invalid_state", { reason: "invalid_cursor" });
  }
  const end = start + numItems;
  return {
    page: briefs.slice(start, end),
    isDone: end >= briefs.length,
    continueCursor: String(Math.min(end, briefs.length)),
  };
}

/**
 * Discovers open briefs across active companies, narrowed by the discovery
 * filters. With a creator, briefs that match their profile come first, best
 * match first; the rest follow by deadline. Without one, every brief is in
 * deadline order. A search orders by title relevance instead.
 *
 * Cursors, end cursors, and split cursors all name the section they belong
 * to, and each section's stream gets the caller's full pagination options. So
 * `usePaginatedQuery` can pin each loaded page to its range: a brief whose
 * score changes moves into whichever loaded page now covers it, instead of
 * showing twice or not at all.
 */
export async function discoverOpportunities(
  ctx: QueryCtx,
  options: Infer<typeof opportunityDiscover>,
  creatorId?: Id<"creators">,
): Promise<PaginationResult<CreatorOpportunity>> {
  // Eligibility compares each brief with the caller's profile, read once here.
  const creator =
    options.eligible === true && creatorId !== undefined
      ? await ctx.db.get("creators", creatorId)
      : null;
  const signals = creator === null ? undefined : await getCreatorSignals(ctx, creator);
  const filter = discoverFilter(ctx, options, creatorId, signals);
  const search = options.search?.trim() ?? "";
  if (search !== "") return await searchOpportunities(ctx, search, options, filter);
  const paginationOpts = withRowsReadCap(options.paginationOpts);
  const visible = async (opportunity: Doc<"opportunities"> | null) =>
    opportunity === null ? null : await filter(opportunity);
  const rest = stream(ctx.db, schema)
    .query("opportunities")
    .withIndex("by_status_and_deadline", (q) => q.eq("status", "open"))
    .map(async (opportunity) => {
      // Matches were listed already.
      if (creatorId !== undefined && (await hasOpportunityScore(ctx, creatorId, opportunity._id))) {
        return null;
      }
      return await visible(opportunity);
    });

  if (creatorId === undefined) return await rest.paginate(paginationOpts);

  const start = parseDiscoverCursor(paginationOpts.cursor);
  const end = paginationOpts.endCursor ? parseDiscoverCursor(paginationOpts.endCursor) : null;
  const inSection = (
    section: DiscoverCursor["section"],
    page: PaginationResult<CreatorOpportunity>,
  ): PaginationResult<CreatorOpportunity> => ({
    ...page,
    continueCursor: formatDiscoverCursor({ section, cursor: page.continueCursor }),
    splitCursor: page.splitCursor && formatDiscoverCursor({ section, cursor: page.splitCursor }),
  });
  // A rest section that starts at its beginning ends this page right after the matches.
  const endsAtMatches = end?.section === "rest" && end.cursor === null;
  // A page pinned to end in the rest list owns every match after its start, so
  // it reads them all: capping them at numItems would drop matches a rescore
  // added after the page loaded, since the next page starts past the matches.
  const pinnedPastMatches = end?.section === "rest" ? paginationOpts.endCursor : undefined;

  let matches: CreatorOpportunity[] = [];
  if (start.section === "matches") {
    // Filter inside the stream so hidden or off-niche matches don't leave pages short.
    const page = await stream(ctx.db, schema)
      .query("opportunityScores")
      .withIndex("by_creatorId_and_score", (q) => q.eq("creatorId", creatorId))
      .order("desc")
      .map(async (score) => await visible(await ctx.db.get("opportunities", score.opportunityId)))
      .paginate({
        ...paginationOpts,
        numItems: pinnedPastMatches
          ? (paginationOpts.maximumRowsRead ?? DEFAULT_MAXIMUM_ROWS_READ)
          : paginationOpts.numItems,
        cursor: start.cursor,
        endCursor: end?.section === "matches" ? end.cursor : undefined,
      });
    if (pinnedPastMatches && !page.isDone) {
      // Too many to read at once: keep the pinned end and have the client split
      // the page where this read stopped.
      const splitCursor = formatDiscoverCursor({ section: "matches", cursor: page.continueCursor });
      return {
        page: page.page,
        isDone: false,
        continueCursor: pinnedPastMatches,
        splitCursor,
        pageStatus: "SplitRequired",
      };
    }
    if (end?.section === "matches" || !page.isDone) {
      return inSection("matches", { ...page, isDone: false });
    }
    // The matches ran out; the rest list starts after them, on this page if there's room.
    const room = paginationOpts.numItems - page.page.length;
    if (endsAtMatches || (end === null && room <= 0)) {
      return {
        page: page.page,
        isDone: false,
        continueCursor: formatDiscoverCursor({ section: "rest", cursor: null }),
      };
    }
    matches = page.page;
  }

  const restPage = await rest.paginate({
    ...paginationOpts,
    numItems: Math.max(paginationOpts.numItems - matches.length, 1),
    cursor: start.section === "rest" ? start.cursor : null,
    endCursor: end?.section === "rest" ? end.cursor : undefined,
    // Each brief here also looks up the creator's score, which the stream
    // doesn't count, so it may scan half as many briefs.
    maximumRowsRead: Math.ceil((paginationOpts.maximumRowsRead ?? 0) / 2),
  });
  return inSection("rest", { ...restPage, page: [...matches, ...restPage.page] });
}

/** Lists the company's opportunities, optionally scoped to an owned campaign and status. */
export async function listOpportunities(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  options: Infer<typeof opportunityList>,
): Promise<PaginationResult<OpportunityView>> {
  const { campaignId, status } = options;
  if (campaignId !== undefined) {
    const campaign = await ctx.db.get("campaigns", campaignId);
    if (campaign === null || campaign.companyId !== companyId) {
      throw apiError("not_found", { resource: "campaign" });
    }
    const result = await ctx.db
      .query("opportunities")
      .withIndex("by_campaignId_and_status", (q) => {
        const range = q.eq("campaignId", campaignId);
        return status === undefined ? range : range.eq("status", status);
      })
      .paginate(options.paginationOpts);
    return {
      ...result,
      page: await Promise.all(
        result.page.map((opportunity) => getOpportunityView(ctx, opportunity)),
      ),
    };
  }
  const result = await ctx.db
    .query("opportunities")
    .withIndex("by_companyId_and_status", (q) => {
      const range = q.eq("companyId", companyId);
      return status === undefined ? range : range.eq("status", status);
    })
    .paginate(options.paginationOpts);
  return {
    ...result,
    page: await Promise.all(result.page.map((opportunity) => getOpportunityView(ctx, opportunity))),
  };
}

export const OPPORTUNITY_COUNT_CAP = 100;

export const opportunityCount = v.object({ value: v.number(), capped: v.boolean() });

export const opportunityCounts = v.object({
  draft: opportunityCount,
  open: opportunityCount,
  paused: opportunityCount,
  closed: opportunityCount,
});

/** One owned campaign's opportunity count per status. */
export async function countCampaignOpportunities(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  campaignId: Id<"campaigns">,
): Promise<Infer<typeof opportunityCounts>> {
  const campaign = await ctx.db.get("campaigns", campaignId);
  if (campaign === null || campaign.companyId !== companyId) {
    throw apiError("not_found", { resource: "campaign" });
  }
  const count = async (status: Doc<"opportunities">["status"]) => {
    const rows = await ctx.db
      .query("opportunities")
      .withIndex("by_campaignId_and_status", (q) =>
        q.eq("campaignId", campaignId).eq("status", status),
      )
      .take(OPPORTUNITY_COUNT_CAP + 1);
    return {
      value: Math.min(rows.length, OPPORTUNITY_COUNT_CAP),
      capped: rows.length > OPPORTUNITY_COUNT_CAP,
    };
  };
  const [draft, open, paused, closed] = await Promise.all([
    count("draft"),
    count("open"),
    count("paused"),
    count("closed"),
  ]);
  return { draft, open, paused, closed };
}

/** An owned opportunity's pending applications. */
export async function countPendingApplications(
  ctx: QueryCtx,
  membership: Doc<"companyUsers">,
  opportunityId: Id<"opportunities">,
): Promise<Infer<typeof opportunityCount>> {
  await requireOwnedOpportunity(ctx, membership, opportunityId);
  const rows = await ctx.db
    .query("applications")
    .withIndex("by_opportunityId_and_status", (q) =>
      q.eq("opportunityId", opportunityId).eq("status", "pending"),
    )
    .take(OPPORTUNITY_COUNT_CAP + 1);
  return {
    value: Math.min(rows.length, OPPORTUNITY_COUNT_CAP),
    capped: rows.length > OPPORTUNITY_COUNT_CAP,
  };
}

/** An owned opportunity's applications in every status. */
export async function countApplications(
  ctx: QueryCtx,
  membership: Doc<"companyUsers">,
  opportunityId: Id<"opportunities">,
): Promise<Infer<typeof opportunityCount>> {
  await requireOwnedOpportunity(ctx, membership, opportunityId);
  const rows = await ctx.db
    .query("applications")
    .withIndex("by_opportunityId_and_status", (q) => q.eq("opportunityId", opportunityId))
    .take(OPPORTUNITY_COUNT_CAP + 1);
  return {
    value: Math.min(rows.length, OPPORTUNITY_COUNT_CAP),
    capped: rows.length > OPPORTUNITY_COUNT_CAP,
  };
}

/** Creates a draft or open opportunity in the caller's campaign; ownership is server-derived. */
export async function createOpportunity(
  ctx: MutationCtx,
  membership: Doc<"companyUsers">,
  fields: OpportunityCreate,
): Promise<Id<"opportunities">> {
  const campaign = await ctx.db.get("campaigns", fields.campaignId);
  if (campaign === null || campaign.companyId !== membership.companyId) {
    throw apiError("not_found", { resource: "campaign" });
  }
  if (campaign.status === "closed" || (fields.status === "open" && campaign.status !== "open")) {
    throw apiError("invalid_state", { reason: "campaign_not_open" });
  }
  const { title, description } = validateOpportunityFields(fields);
  const { deliverables = [], ...brief } = fields;
  requireAiReviewCriteria(fields.usesAiReviewDefault, deliverables);
  // Drafts are free to write; opening one lets creators apply for paid work.
  if (fields.status === "open") await requirePaymentMethod(ctx, membership.companyId);
  const { niches, skills, languages, ...storedFields } = brief;
  const productAccess =
    fields.productAccessLink === undefined
      ? {}
      : {
          productAccessLink: requireUrl(fields.productAccessLink, {
            reason: "invalid_product_access_link",
          }),
        };
  const opportunityId = await ctx.db.insert("opportunities", {
    ...storedFields,
    ...productAccess,
    title,
    description,
    companyId: campaign.companyId,
    createdBy: membership._id,
    numFilledSlots: 0,
  });
  await insertDeliverables(ctx, opportunityId, membership._id, deliverables, 0);
  if (niches !== undefined) await updateOpportunityNiches(ctx, opportunityId, niches);
  if (skills !== undefined) await updateOpportunitySkills(ctx, opportunityId, skills);
  if (languages !== undefined) await updateOpportunityLanguages(ctx, opportunityId, languages);
  return opportunityId;
}

/** Validates shared write bounds and returns the normalized brief text. */
function validateOpportunityFields(
  fields: Omit<OpportunityCreate, "status"> & Pick<Doc<"opportunities">, "status">,
): {
  title: string;
  description: string;
} {
  const title = requireNonBlank(fields.title, "title");
  const description = requireNonBlank(fields.description, "description");
  for (const field of ["fixedFeeCents", "cpmRateCents", "paymentCapCents"] as const) {
    if (!Number.isSafeInteger(fields[field]) || fields[field] < 0) {
      throw apiError("invalid_state", {
        reason: "invalid_compensation",
        field,
      });
    }
  }
  if (!Number.isSafeInteger(fields.maxSlots) || fields.maxSlots <= 0) {
    throw apiError("invalid_state", {
      reason: "invalid_capacity",
      field: "maxSlots",
    });
  }
  validateOpportunityDeadline(fields.deadline);
  if (fields.status === "open" && fields.deadline <= Date.now()) {
    throw apiError("invalid_state", { reason: "invalid_deadline" });
  }
  return { title, description };
}

/** Returns an opportunity visible to its company, a creator, or an operator. */
export async function requireOpportunity(
  ctx: QueryCtx | MutationCtx,
  opportunityId: Id<"opportunities">,
  caller: { user: Doc<"users">; orgId: string | null },
): Promise<Doc<"opportunities">> {
  const opportunity = await ctx.db.get("opportunities", opportunityId);
  if (opportunity === null) {
    throw apiError("not_found", { resource: "opportunity" });
  }
  if (caller.user.role === "operator") return opportunity;

  const campaign = await ctx.db.get("campaigns", opportunity.campaignId);
  if (campaign === null || campaign.companyId !== opportunity.companyId) {
    throw apiError("not_found", { resource: "opportunity" });
  }
  if (caller.user.role === "company") {
    if (caller.orgId === null) {
      throw apiError("misconfigured", {
        reason: "company account has no organization",
      });
    }
    const membership = await requireMembership(ctx, caller.user._id, caller.orgId);
    if (membership.companyId !== opportunity.companyId) {
      throw apiError("not_found", { resource: "opportunity" });
    }
    return opportunity;
  }

  const company = await ctx.db.get("companies", opportunity.companyId);
  if (
    opportunity.status !== "open" ||
    campaign.status !== "open" ||
    company === null ||
    !company.isActive
  ) {
    throw apiError("not_found", { resource: "opportunity" });
  }
  return opportunity;
}

const STATS_POST_LIMIT = 500;
const STATS_PAYOUT_LIMIT = 1_000;
const STATS_ASSIGNMENT_LIMIT = 500;

export const opportunityStats = v.object({
  rows: v.array(
    v.object({
      opportunityId: v.id("opportunities"),
      /** Live posts: active, and not taken down from X. */
      posts: v.number(),
      /** Latest X views across those posts; 0 until the daily sync measures them. */
      views: v.number(),
      /** Live posts the sync hasn't measured, so `views` is an undercount. */
      postsWithoutMetrics: v.number(),
      /** USD cents transferred to creators. */
      spendCents: v.number(),
    }),
  ),
  isPartial: v.boolean(),
});

/**
 * Per-opportunity posts, views and spend for one campaign, in a single pass.
 *
 * Neither posts nor payouts carry an `opportunityId`, so both are attributed
 * through the assignment: a payout names its assignment directly, and a post
 * reaches one through its submission. Reading the campaign's rows once and
 * grouping them here keeps this to a handful of indexed reads however many
 * opportunities the campaign holds.
 *
 * @throws `not_found` if the campaign is missing or belongs to another company.
 */
export async function getCampaignOpportunityStats(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  campaignId: Id<"campaigns">,
): Promise<Infer<typeof opportunityStats>> {
  const campaign = await ctx.db.get("campaigns", campaignId);
  if (campaign === null || campaign.companyId !== companyId) {
    throw apiError("not_found", { resource: "campaign" });
  }

  const [assignments, posts, payouts] = await Promise.all([
    ctx.db
      .query("assignments")
      .withIndex("by_campaignId", (q) => q.eq("campaignId", campaignId))
      .take(STATS_ASSIGNMENT_LIMIT + 1),
    ctx.db
      .query("posts")
      .withIndex("by_campaignId_and_isActive", (q) =>
        q.eq("campaignId", campaignId).eq("isActive", true),
      )
      .take(STATS_POST_LIMIT + 1),
    ctx.db
      .query("payouts")
      .withIndex("by_campaignId_and_paymentStatus", (q) =>
        q.eq("campaignId", campaignId).eq("paymentStatus", "transferred"),
      )
      .take(STATS_PAYOUT_LIMIT + 1),
  ]);
  const isPartial =
    assignments.length > STATS_ASSIGNMENT_LIMIT ||
    posts.length > STATS_POST_LIMIT ||
    payouts.length > STATS_PAYOUT_LIMIT;

  const opportunityOf = new Map(
    assignments
      .slice(0, STATS_ASSIGNMENT_LIMIT)
      .map((assignment) => [assignment._id, assignment.opportunityId]),
  );
  const rows = new Map<Id<"opportunities">, Infer<typeof opportunityStats>["rows"][number]>();
  const row = (opportunityId: Id<"opportunities">) => {
    const existing = rows.get(opportunityId);
    if (existing !== undefined) return existing;
    const blank = { opportunityId, posts: 0, views: 0, postsWithoutMetrics: 0, spendCents: 0 };
    rows.set(opportunityId, blank);
    return blank;
  };
  // Every opportunity on the campaign reports, so one with no posts yet still
  // reads as zero rather than going missing from the list.
  for (const opportunityId of opportunityOf.values()) row(opportunityId);

  const live = posts.slice(0, STATS_POST_LIMIT).filter((post) => post.removedAt === undefined);
  const submissions = await Promise.all(
    [...new Set(live.map((post) => post.submissionId))].map((id) => ctx.db.get("submissions", id)),
  );
  const assignmentOf = new Map(
    submissions
      .filter((submission) => submission !== null)
      .map((submission) => [submission._id, submission.assignmentId]),
  );
  for (const post of live) {
    const assignmentId = assignmentOf.get(post.submissionId);
    const opportunityId = assignmentId && opportunityOf.get(assignmentId);
    if (opportunityId === undefined) continue;
    const entry = row(opportunityId);
    entry.posts += 1;
    entry.views += post.views ?? 0;
    if (post.views === undefined) entry.postsWithoutMetrics += 1;
  }
  for (const payout of payouts.slice(0, STATS_PAYOUT_LIMIT)) {
    // Charging only accepts USD payouts.
    if (payout.currency !== "usd") continue;
    const opportunityId = opportunityOf.get(payout.assignmentId);
    if (opportunityId === undefined) continue;
    row(opportunityId).spendCents += payout.amount;
  }
  return { rows: [...rows.values()], isPartial };
}
