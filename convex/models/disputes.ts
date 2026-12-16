import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import { optionalNonBlank, requireNonBlank } from "../lib/validation";
import {
  companyDisputeReasons,
  creatorDisputeReasons,
  disputeOutcome,
  disputeReason,
  disputeShapes,
  disputeStatus,
} from "../schemas/disputes.schema";
import { userRole } from "../schemas/users.schema";
import { MAX_DISPUTE_EVIDENCE, requireSupportingMedia } from "./supportingMedia";
import { canViewResource } from "../lib/authz";
import { requireAssignment, type AssignmentViewer } from "./assignments";
import { getCompanyUser } from "./companyUsers";
import {
  notifyCompanyUser,
  notifyCreator,
  notifyOperators,
  type NotificationContent,
} from "./notifications";

export const disputeCreate = v.object({
  assignmentId: v.id("assignments"),
  postId: v.optional(v.id("posts")),
  reason: disputeReason,
  customReason: v.optional(v.string()),
  description: v.string(),
  evidenceMediaIds: v.optional(v.array(v.id("mediaUploads"))),
});
export type DisputeCreate = Infer<typeof disputeCreate>;

/** How a dispute's reviewer ends it. */
export const disputeResolution = v.object({
  outcome: disputeOutcome,
  note: v.optional(v.string()),
});
export type DisputeResolution = Infer<typeof disputeResolution>;

/**
 * User IDs are optional because creators never get them (see `toDisputeView`).
 * `companyName` and `companyLogoMediaId` are joined in because creators can't
 * read companies; the media itself any signed-in user may fetch.
 */
export const disputeView = v.union(
  ...disputeShapes(v.optional(v.id("users")), {
    _id: v.id("disputes"),
    _creationTime: v.number(),
    companyName: v.string(),
    // Absent when the company has no logo on file.
    companyLogoMediaId: v.optional(v.id("mediaUploads")),
    // The reviewing Tomoji admin's email, for every side, once one claims it.
    reviewerEmail: v.optional(v.string()),
    // Whether the caller has something to do: for the company, email the creator
    // and the reviewer; for the creator, expect that email when the company opened
    // it; for the reviewer, resolve it. Never true before a reviewer claims it.
    actionNeeded: v.boolean(),
    // The creator's full name, for every side (absent with no name on file).
    creatorName: v.optional(v.string()),
    // Their picture, so the company sees a face rather than initials.
    creatorPictureId: v.optional(v.id("mediaUploads")),
    // Company users and operators only: the creator's email.
    creatorEmail: v.optional(v.string()),
  }),
);
export type DisputeView = Infer<typeof disputeView>;

export const disputeListFilters = v.object({
  status: disputeStatus,
  openedByRole: v.optional(userRole),
  paginationOpts: paginationOptsValidator,
});
export type DisputeListFilters = Infer<typeof disputeListFilters>;

/** Convex has no count API, so each tab's count stops here. */
export const DISPUTE_COUNT_CAP = 100;

const disputeCount = v.object({ value: v.number(), capped: v.boolean() });

/** How many disputes each tab holds. */
export const disputeCounts = v.object({
  open: disputeCount,
  resolved: disputeCount,
});
export type DisputeCounts = Infer<typeof disputeCounts>;

/** A company's open and resolved dispute counts, each capped at `DISPUTE_COUNT_CAP`. */
export async function countCompanyDisputes(
  ctx: QueryCtx,
  companyId: Id<"companies">,
): Promise<DisputeCounts> {
  const count = async (status: DisputeListFilters["status"]) => {
    const rows = await ctx.db
      .query("disputes")
      .withIndex("by_companyId_and_status_and_resolvedAt", (q) =>
        q.eq("companyId", companyId).eq("status", status),
      )
      .take(DISPUTE_COUNT_CAP + 1);
    return {
      value: Math.min(rows.length, DISPUTE_COUNT_CAP),
      capped: rows.length > DISPUTE_COUNT_CAP,
    };
  };
  const [open, resolved] = await Promise.all([count("open"), count("resolved")]);
  return { open, resolved };
}

type OpenDispute = Extract<Doc<"disputes">, { status: "open" }>;
export type ResolvedDispute = Extract<Doc<"disputes">, { status: "resolved" }>;

type DisputeReason = Infer<typeof disputeReason>;

const REASONS_BY_ROLE = {
  company: companyDisputeReasons,
  creator: creatorDisputeReasons,
} as const satisfies Record<"company" | "creator", readonly DisputeReason[]>;

const OPERATOR: AssignmentViewer = { role: "operator" };

const MAX_LENGTH = {
  customReason: 200,
  description: 5000,
  note: 2000,
} as const;

/** Any open dispute holds the assignment's payouts, including disputes about a specific post. */
export async function hasOpenDispute(
  ctx: QueryCtx | MutationCtx,
  assignmentId: Id<"assignments">,
): Promise<boolean> {
  return (
    (await ctx.db
      .query("disputes")
      .withIndex("by_assignmentId_and_status", (q) =>
        q.eq("assignmentId", assignmentId).eq("status", "open"),
      )
      .first()) !== null
  );
}

/**
 * Opens a dispute on any assignment the caller can see, whatever its status.
 * Errors are listed on the `disputes.create` route.
 */
export async function createDispute(
  ctx: MutationCtx,
  viewer: AssignmentViewer,
  openedBy: Id<"users">,
  input: DisputeCreate,
): Promise<Id<"disputes">> {
  // A dispute is between the company and the creator; Tomoji reviews it.
  if (viewer.role === "operator") {
    throw apiError("forbidden", { reason: "operator_cannot_open" });
  }
  const assignment = await requireAssignment(ctx, viewer, input.assignmentId);
  const allowed: readonly DisputeReason[] = REASONS_BY_ROLE[viewer.role];
  if (!allowed.includes(input.reason)) {
    throw apiError("invalid_state", { reason: "dispute_reason_not_allowed" });
  }
  const customReason = requireCustomReason(input);
  if (input.postId !== undefined) {
    await requirePostOnAssignment(ctx, input.postId, assignment._id);
  }
  const description = requireNonBlank(input.description, "description", MAX_LENGTH.description);
  // The opener owns every file: a dispute cannot cite the other side's uploads.
  const evidenceMediaIds =
    input.evidenceMediaIds === undefined
      ? undefined
      : await requireSupportingMedia(
          ctx,
          openedBy,
          "dispute-evidence",
          input.evidenceMediaIds,
          MAX_DISPUTE_EVIDENCE,
        );

  const dispute = {
    assignmentId: assignment._id,
    companyId: assignment.companyId,
    creatorId: assignment.creatorId,
    campaignId: assignment.campaignId,
    postId: input.postId,
    openedBy,
    openedByRole: viewer.role,
    reason: input.reason,
    customReason,
    description,
    evidenceMediaIds,
    status: "open" as const,
  };
  const disputeId = await ctx.db.insert("disputes", dispute);
  await notifyDisputeParties(ctx, dispute, { userId: openedBy, role: viewer.role }, (subject) => ({
    type: "disputeOpened",
    title: `A dispute was opened on ${subject}`,
    target: disputeTarget(disputeId),
  }));
  return disputeId;
}

/** Reports a missing post and one from another assignment the same way. */
async function requirePostOnAssignment(
  ctx: MutationCtx,
  postId: Id<"posts">,
  assignmentId: Id<"assignments">,
): Promise<void> {
  const post = await ctx.db.get("posts", postId);
  const submission = post && (await ctx.db.get("submissions", post.submissionId));
  if (!submission || submission.assignmentId !== assignmentId) {
    throw apiError("not_found", { resource: "post" });
  }
}

/** "other" needs the opener's own reason; every other reason must leave it out. */
function requireCustomReason({
  reason,
  customReason,
}: Pick<DisputeCreate, "reason" | "customReason">): string | undefined {
  if (reason === "other") {
    return requireNonBlank(customReason ?? "", "customReason", MAX_LENGTH.customReason);
  }
  if (customReason !== undefined) {
    throw apiError("invalid_state", { reason: "custom_reason_not_allowed" });
  }
  return undefined;
}

/**
 * Makes the calling Tomoji admin the dispute's reviewer, replacing any earlier
 * one, so this also hands a dispute over. Claiming it again as its reviewer
 * changes nothing. Errors are listed on the `disputes.claim` route.
 */
export async function claimDispute(
  ctx: MutationCtx,
  reviewerId: Id<"users">,
  disputeId: Id<"disputes">,
): Promise<DisputeView> {
  const dispute = await requireOpenDispute(ctx, disputeId);
  if (dispute.reviewerId === reviewerId) {
    return await toDisputeView(ctx, OPERATOR, reviewerId, dispute);
  }
  const claimed: OpenDispute = { ...dispute, reviewerId };
  await ctx.db.replace("disputes", dispute._id, claimed);
  await notifyDisputeParties(ctx, claimed, { userId: reviewerId, role: "operator" }, (subject) => ({
    type: "disputeClaimed",
    title: `A Tomoji admin is reviewing the dispute on ${subject}`,
    target: disputeTarget(dispute._id),
  }));
  return await toDisputeView(ctx, OPERATOR, reviewerId, claimed);
}

/**
 * Ends an open dispute: approved (in the opener's favor), denied, or closed
 * (settled over email with no ruling). Only its reviewer can. Errors are listed
 * on the `disputes.resolve` route.
 */
export async function resolveDispute(
  ctx: MutationCtx,
  resolvedBy: Id<"users">,
  disputeId: Id<"disputes">,
  { outcome, note }: DisputeResolution,
): Promise<DisputeView> {
  const dispute = await requireOpenDispute(ctx, disputeId);
  if (dispute.reviewerId !== resolvedBy) {
    throw apiError("forbidden", { reason: "not_reviewer" });
  }
  const { reviewerId: _reviewer, ...rest } = dispute;
  const resolved: ResolvedDispute = {
    ...rest,
    status: "resolved",
    resolvedBy,
    resolvedAt: Date.now(),
    outcome,
    // A blank note is stored as no note.
    note: optionalNonBlank(note, "note", MAX_LENGTH.note),
  };
  await ctx.db.replace("disputes", dispute._id, resolved);
  await notifyDisputeParties(
    ctx,
    resolved,
    { userId: resolvedBy, role: "operator" },
    (subject) => ({
      type: "disputeResolved",
      title: `Tomoji ${outcome} the dispute on ${subject}`,
      body: resolved.note,
      target: disputeTarget(dispute._id),
    }),
  );
  return await toDisputeView(ctx, OPERATOR, resolvedBy, resolved);
}

/** Operators see every dispute, so there's nothing to conceal. */
async function requireOpenDispute(
  ctx: MutationCtx,
  disputeId: Id<"disputes">,
): Promise<OpenDispute> {
  const dispute = await ctx.db.get("disputes", disputeId);
  if (dispute === null) throw apiError("not_found", { resource: "dispute" });
  if (dispute.status !== "open") {
    throw apiError("invalid_state", { reason: "already_resolved" });
  }
  return dispute;
}

/** Links a notification to the dispute. */
function disputeTarget(disputeId: Id<"disputes">) {
  return { kind: "dispute" as const, disputeId };
}

/**
 * Notifies everyone on a dispute except whoever acted: the creator, the
 * opportunity's owner and the company member who opened it (if one did), and
 * every active operator unless Tomoji acted. Company members who have left
 * aren't told, and an owner who also opened it gets one notification. Call it
 * from the mutation that makes the change, so a refused change notifies no
 * one. Like other notifications, none are sent if the opportunity is missing.
 */
async function notifyDisputeParties(
  ctx: MutationCtx,
  dispute: Pick<
    Doc<"disputes">,
    "assignmentId" | "companyId" | "creatorId" | "openedBy" | "openedByRole"
  >,
  actor: { userId: Id<"users">; role: AssignmentViewer["role"] },
  content: (subject: string) => NotificationContent,
): Promise<void> {
  const assignment = await ctx.db.get("assignments", dispute.assignmentId);
  const opportunity = assignment && (await ctx.db.get("opportunities", assignment.opportunityId));
  if (opportunity === null) return;
  const notification = content(opportunity.title);

  // Only the dispute's own creator can act on it as a creator.
  if (actor.role !== "creator") {
    await notifyCreator(ctx, dispute.creatorId, notification);
  }

  // The opportunity's owner, plus the member who opened the dispute if that's
  // someone else. notifyCompanyUser skips members who have left the company.
  const members = [await ctx.db.get("companyUsers", opportunity.createdBy)];
  if (dispute.openedByRole === "company") {
    const opener = await getCompanyUser(ctx, dispute.openedBy, dispute.companyId);
    if (opener !== null && opener._id !== opportunity.createdBy) members.push(opener);
  }
  for (const member of members) {
    if (member !== null && member.userId !== actor.userId) {
      await notifyCompanyUser(ctx, member._id, notification);
    }
  }

  if (actor.role !== "operator") await notifyOperators(ctx, notification);
}

/** One dispute, as the viewer may see it. `callerId` decides the reviewer's `actionNeeded`. */
export async function requireDispute(
  ctx: QueryCtx,
  viewer: AssignmentViewer,
  callerId: Id<"users">,
  disputeId: Id<"disputes">,
): Promise<DisputeView> {
  const dispute = await requireVisibleDispute(ctx, viewer, disputeId);
  return await toDisputeView(ctx, viewer, callerId, dispute);
}

/** Reports a missing dispute and someone else's the same way. */
export async function requireVisibleDispute(
  ctx: QueryCtx,
  viewer: AssignmentViewer,
  disputeId: Id<"disputes">,
): Promise<Doc<"disputes">> {
  const dispute = await ctx.db.get("disputes", disputeId);
  // A dispute's company and creator are copied from its assignment, so the
  // assignment's access rule applies without reading it.
  if (dispute === null || !canViewResource(viewer, dispute)) {
    throw apiError("not_found", { resource: "dispute" });
  }
  return dispute;
}

/**
 * One page of disputes in one status, optionally only those one side opened:
 * the caller's company's or creator's, or every company's for operators.
 * Resolved disputes come most recently closed first. Open ones come newest
 * first, except for operators, who work the queue oldest first.
 */
export async function listDisputes(
  ctx: QueryCtx,
  viewer: AssignmentViewer,
  callerId: Id<"users">,
  { status, openedByRole, paginationOpts }: DisputeListFilters,
): Promise<PaginationResult<DisputeView>> {
  const order = viewer.role === "operator" && status === "open" ? "asc" : "desc";
  const result = await disputesOf(ctx, viewer, status, openedByRole)
    .order(order)
    .paginate(paginationOpts);
  // Read each company, creator, and reviewer once per page.
  const lookups = new Lookups(ctx);
  const page = await Promise.all(
    result.page.map((dispute) => toDisputeView(ctx, viewer, callerId, dispute, lookups)),
  );
  return { ...result, page };
}

function disputesOf(
  ctx: QueryCtx,
  viewer: AssignmentViewer,
  status: DisputeListFilters["status"],
  openedByRole: DisputeListFilters["openedByRole"],
) {
  const disputes = ctx.db.query("disputes");
  switch (viewer.role) {
    case "company":
      return openedByRole === undefined
        ? disputes.withIndex("by_companyId_and_status_and_resolvedAt", (q) =>
            q.eq("companyId", viewer.companyId).eq("status", status),
          )
        : disputes.withIndex("by_companyId_and_status_and_openedByRole_and_resolvedAt", (q) =>
            q
              .eq("companyId", viewer.companyId)
              .eq("status", status)
              .eq("openedByRole", openedByRole),
          );
    case "creator":
      return openedByRole === undefined
        ? disputes.withIndex("by_creatorId_and_status_and_resolvedAt", (q) =>
            q.eq("creatorId", viewer.creatorId).eq("status", status),
          )
        : disputes.withIndex("by_creatorId_and_status_and_openedByRole_and_resolvedAt", (q) =>
            q
              .eq("creatorId", viewer.creatorId)
              .eq("status", status)
              .eq("openedByRole", openedByRole),
          );
    case "operator":
      return openedByRole === undefined
        ? disputes.withIndex("by_status_and_resolvedAt", (q) => q.eq("status", status))
        : disputes.withIndex("by_status_and_openedByRole_and_resolvedAt", (q) =>
            q.eq("status", status).eq("openedByRole", openedByRole),
          );
  }
}

/** Caches the reads a page of disputes repeats. */
class Lookups {
  private companies = new Map<
    Id<"companies">,
    Promise<{ name: string; logoMediaId?: Id<"mediaUploads"> }>
  >();
  private creators = new Map<Id<"creators">, Promise<Contact>>();
  private reviewers = new Map<Id<"users">, Promise<string | undefined>>();

  constructor(private ctx: QueryCtx) {}

  /** Companies are deactivated, never deleted. */
  company(companyId: Id<"companies">): Promise<{ name: string; logoMediaId?: Id<"mediaUploads"> }> {
    return cached(this.companies, companyId, async () => {
      const company = await this.ctx.db.get("companies", companyId);
      if (company === null) throw apiError("misconfigured");
      return { name: company.name, logoMediaId: company.profilePictureMediaId };
    });
  }

  creator(creatorId: Id<"creators">): Promise<Contact> {
    return cached(this.creators, creatorId, async () => {
      const creator = await this.ctx.db.get("creators", creatorId);
      const user = creator && (await this.ctx.db.get("users", creator.userId));
      const name = [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim();
      return {
        name: name || undefined,
        email: user?.email,
        pictureId: user?.profilePictureMediaId,
      };
    });
  }

  /** A Tomoji admin's email; anyone else's isn't shown as a reviewer's. */
  reviewerEmail(userId: Id<"users">): Promise<string | undefined> {
    return cached(this.reviewers, userId, async () => {
      const user = await this.ctx.db.get("users", userId);
      return user?.role === "operator" ? user.email : undefined;
    });
  }
}

type Contact = { name?: string; email?: string; pictureId?: Id<"mediaUploads"> };

function cached<K, T>(map: Map<K, Promise<T>>, key: K, load: () => Promise<T>): Promise<T> {
  let value = map.get(key);
  if (value === undefined) {
    value = load();
    map.set(key, value);
  }
  return value;
}

/**
 * What the caller still has to do. Nothing happens until a reviewer claims it;
 * then the company always starts the email thread, so the company has to act,
 * and the creator has to expect that email when the company opened it.
 */
function actionNeeded(
  viewer: AssignmentViewer,
  callerId: Id<"users">,
  dispute: Doc<"disputes">,
): boolean {
  if (dispute.status !== "open" || dispute.reviewerId === undefined) return false;
  switch (viewer.role) {
    case "operator":
      return dispute.reviewerId === callerId;
    case "company":
      return true;
    case "creator":
      return dispute.openedByRole === "company";
  }
}

/**
 * Copies an explicit list of fields rather than spreading the row, so a field
 * added to the schema later stays hidden until it's added here. Creators never
 * get user IDs.
 */
async function toDisputeView(
  ctx: QueryCtx,
  viewer: AssignmentViewer,
  callerId: Id<"users">,
  dispute: Doc<"disputes">,
  lookups = new Lookups(ctx),
): Promise<DisputeView> {
  const reviewerId = dispute.status === "open" ? dispute.reviewerId : dispute.resolvedBy;
  const showIds = viewer.role !== "creator";
  const [company, reviewerEmail, creator] = await Promise.all([
    lookups.company(dispute.companyId),
    reviewerId && lookups.reviewerEmail(reviewerId),
    lookups.creator(dispute.creatorId),
  ]);
  const shared = {
    _id: dispute._id,
    _creationTime: dispute._creationTime,
    assignmentId: dispute.assignmentId,
    companyId: dispute.companyId,
    companyName: company.name,
    ...(company.logoMediaId && { companyLogoMediaId: company.logoMediaId }),
    creatorId: dispute.creatorId,
    campaignId: dispute.campaignId,
    postId: dispute.postId,
    openedBy: showIds ? dispute.openedBy : undefined,
    openedByRole: dispute.openedByRole,
    reason: dispute.reason,
    customReason: dispute.customReason,
    description: dispute.description,
    evidenceMediaIds: dispute.evidenceMediaIds,
    reviewerEmail: reviewerEmail || undefined,
    actionNeeded: actionNeeded(viewer, callerId, dispute),
    creatorName: creator?.name,
    creatorPictureId: creator?.pictureId,
    creatorEmail: showIds ? creator?.email : undefined,
  };
  if (dispute.status === "open") {
    return {
      ...shared,
      status: "open",
      reviewerId: showIds ? dispute.reviewerId : undefined,
    };
  }
  return {
    ...shared,
    status: "resolved",
    resolvedBy: showIds ? dispute.resolvedBy : undefined,
    resolvedAt: dispute.resolvedAt,
    outcome: dispute.outcome,
    note: dispute.note,
  };
}
