import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { apiError } from "../../lib/errors";
import {
  acceptApplication,
  createApplication,
  declineApplication,
  offerApplication,
  rejectApplication,
} from "../applications";
import { acceptAssignmentTerms, claimAssignment } from "../assignments";
import { createSubmission, recordSubmissionReview } from "../submissions";
import type { SeededBrief } from "./briefs";
import { track } from "./registry";
import { AI_REVIEW_NOTES, APPLICATION_NOTES, DRAFT_NOTES, REVIEW_NOTES } from "../../../seed/world";

const HALF_HOUR = 1_800_000;
const DAY = 86_400_000;

/** How many applicants a brief shows. The demo company's own briefs run deeper. */
const HOST_APPLICANTS = 16;
const MARKET_APPLICANTS = 7;
/** Open spots a brief fills on the spot, before the host creator takes theirs. */
const HOST_CLAIMS = 8;
const MARKET_CLAIMS = 4;
/** Ungated briefs the demo creator joins, so their assignment tabs are full. */
const HOST_CREATOR_CLAIMS = 18;
/**
 * Gated briefs the demo creator has already applied to. Most of the feed is
 * gated, so without a cap they would arrive having applied to all of it, and
 * applying to a brief — the thing the gate exists to show — could not be
 * demonstrated on any opportunity on screen.
 */
const HOST_APPLICATIONS = 13;
/**
 * One gated brief in every this many is left alone whatever the cap. The
 * untouched ones are scattered through the feed rather than left in a block at
 * the end, so whichever brief gets opened at the showcase can be applied to.
 */
const HOST_SKIPS_EVERY = 3;
/**
 * Of those, the most that may be the demo company's own. The rest go to other
 * companies on purpose: the creator's activity grid is drawn from posts going
 * back half a year, and the demo company's analytics only reads posts still
 * inside their 32-day collection window — one older post blanks that chart.
 * Splitting the creator's work across companies gives both screens what they
 * need, and a creator who works with several companies is the truer picture.
 */
const HOST_OWN_CLAIMS = 4;
/** Of those, the ones left awaiting terms rather than accepted. */
const HOST_TERMS_PENDING = 3;

/**
 * One seeded assignment. Like `SeededBrief` it carries only ids: the phases
 * that follow run in their own transactions and rebuild this list from the
 * rows this one wrote.
 */
export type SeededAssignment = {
  assignmentId: Id<"assignments">;
  creatorId: Id<"creators">;
};

/** An offer the 30-minute expiry sweep will not reach before the showcase ends. */
function offerExpiry(now: number): number {
  return Math.ceil((now + 45 * DAY) / HALF_HOUR) * HALF_HOUR;
}

/**
 * The spread of application outcomes one gated brief shows. Every one of these
 * is the product working: a company saying no is as much a state the screens
 * have to render as a company saying yes.
 */
const GATED_OUTCOMES = [
  "accepted",
  "pending",
  "offered",
  "rejected",
  "pending",
  "accepted",
  "declined",
  "pending",
  "offered",
  "accepted",
  "pending",
  "rejected",
] as const;

/**
 * The demo creator's own spread, dealt out across the gated briefs in order so
 * the first few land on the demo company's. Front-loaded with variety because
 * a visitor opens the applications tab before they scroll it.
 */
const HOST_OUTCOMES = [
  "accepted",
  "pending",
  "offered",
  "rejected",
  "declined",
  "accepted",
  "pending",
  "offered",
  "pending",
  "accepted",
  "pending",
  "offered",
  "pending",
] as const;

type Outcome = (typeof GATED_OUTCOMES)[number];

/**
 * Walks one application to its outcome. Every step here can legitimately fail —
 * the brief's slots fill up, the creator has applied before — so a refusal ends
 * that applicant rather than the run.
 */
async function applyWithOutcome(
  ctx: MutationCtx,
  brief: SeededBrief,
  creatorId: Id<"creators">,
  outcome: Outcome,
  index: number,
  now: number,
): Promise<SeededAssignment | null> {
  let applicationId: Id<"applications">;
  try {
    applicationId = await createApplication(ctx, creatorId, {
      opportunityId: brief.opportunityId,
      note: APPLICATION_NOTES[index % APPLICATION_NOTES.length],
    });
  } catch {
    return null;
  }
  await track(ctx, "applications", applicationId);
  if (outcome === "pending") return null;
  if (outcome === "rejected") {
    await rejectApplication(ctx, brief.companyId, applicationId);
    return null;
  }
  await offerApplication(ctx, brief.companyId, applicationId, offerExpiry(now));
  if (outcome === "offered") return null;
  if (outcome === "declined") {
    await declineApplication(ctx, creatorId, applicationId);
    return null;
  }
  try {
    const accepted = await acceptApplication(ctx, creatorId, applicationId, {
      acceptedTerms: true,
    });
    await track(ctx, "assignments", accepted.assignmentId);
    return { assignmentId: accepted.assignmentId, creatorId };
  } catch {
    // Slots filled between the offer and the acceptance. The offer stands.
    return null;
  }
}

async function seedGatedBrief(
  ctx: MutationCtx,
  brief: SeededBrief,
  pool: Id<"creators">[],
  depth: number,
  now: number,
): Promise<SeededAssignment[]> {
  const assignments: SeededAssignment[] = [];
  for (let index = 0; index < Math.min(depth, pool.length); index++) {
    const assignment = await applyWithOutcome(
      ctx,
      brief,
      pool[index],
      GATED_OUTCOMES[index % GATED_OUTCOMES.length],
      index,
      now,
    );
    if (assignment !== null) assignments.push(assignment);
  }
  return assignments;
}

/**
 * An ungated brief is joined on the spot, so its assignments start awaiting
 * terms. Only creators the brief would actually accept are used: the claim
 * path checks skills and reach, and a seed that ignored that would be writing
 * rows the product could not produce.
 */
async function seedUngatedBrief(
  ctx: MutationCtx,
  brief: SeededBrief,
  pool: Id<"creators">[],
  slots: number,
  leaveTermsPending: boolean,
): Promise<SeededAssignment[]> {
  const assignments: SeededAssignment[] = [];
  // Walk the whole pool rather than its first few: the claim path checks
  // skills and reach, so a brief asking for Go and observability is joinable
  // by three creators out of twenty, not by whoever comes first.
  for (const creatorId of pool) {
    if (assignments.length === slots) break;
    let assignmentId: Id<"assignments">;
    try {
      assignmentId = await claimAssignment(ctx, creatorId, brief.opportunityId);
    } catch {
      continue;
    }
    await track(ctx, "assignments", assignmentId);
    // Some briefs leave their first claim awaiting terms — a state the
    // assignment list has to render — but only some: an assignment stuck
    // there counts for nothing on the company's roster or its analytics.
    if (assignments.length > 0 || !leaveTermsPending)
      await acceptAssignmentTerms(ctx, creatorId, assignmentId);
    assignments.push({ assignmentId, creatorId });
  }
  return assignments;
}

/**
 * The demo creator's own place in the world, laid out deliberately rather than
 * left to the rotation. Their screens are half the showcase, so every tab they
 * can open — applications waiting on a company, offers waiting on them,
 * assignments awaiting terms, assignments in flight — is filled on purpose.
 */
export async function seedHostPipeline(
  ctx: MutationCtx,
  open: SeededBrief[],
  hostId: Id<"creators">,
  hostCompanyId: Id<"companies">,
  now: number,
): Promise<SeededAssignment[]> {
  const assignments: SeededAssignment[] = [];
  let applied = 0;
  let seenGated = 0;
  let claimed = 0;
  let own = 0;
  for (const brief of open) {
    if (brief.isGated) {
      seenGated++;
      if (seenGated % HOST_SKIPS_EVERY === 0 || applied >= HOST_APPLICATIONS) continue;
      const assignment = await applyWithOutcome(
        ctx,
        brief,
        hostId,
        HOST_OUTCOMES[applied % HOST_OUTCOMES.length],
        applied,
        now,
      );
      applied++;
      if (assignment !== null) assignments.push(assignment);
      continue;
    }
    if (claimed >= HOST_CREATOR_CLAIMS) continue;
    const isOwn = brief.companyId === hostCompanyId;
    if (isOwn && own >= HOST_OWN_CLAIMS) continue;
    let assignmentId: Id<"assignments">;
    try {
      assignmentId = await claimAssignment(ctx, hostId, brief.opportunityId);
    } catch {
      continue;
    }
    await track(ctx, "assignments", assignmentId);
    // The awaiting-terms band sits after the demo company's own briefs, so
    // every claim on those turns into work the company can see.
    const pending = claimed >= HOST_OWN_CLAIMS && claimed < HOST_OWN_CLAIMS + HOST_TERMS_PENDING;
    if (!pending) await acceptAssignmentTerms(ctx, hostId, assignmentId);
    claimed++;
    if (isOwn) own++;
    // The last claim is work that fell through, so the cancelled tab has
    // something in it. Left out of the returned list: nothing downstream
    // should draft, review or publish against it.
    if (claimed === HOST_CREATOR_CLAIMS) {
      await ctx.db.patch("assignments", assignmentId, {
        status: "cancelled",
        cancelledAt: now - 11 * DAY,
      });
      continue;
    }
    assignments.push({ assignmentId, creatorId: hostId });
  }
  return assignments;
}

/** The deliverables of the brief an assignment belongs to. */
async function deliverablesFor(ctx: MutationCtx, opportunityId: Id<"opportunities">) {
  return await ctx.db
    .query("deliverables")
    .withIndex("by_opportunityId", (q) => q.eq("opportunityId", opportunityId))
    .take(20);
}

/**
 * Submits one draft through the model path. The AI reviewer is held off while
 * it runs: it costs money per draft and `AI_REVIEW_ENABLED` is on in
 * production, so a seed run would become an outbound call from there. The
 * verdict is written by hand afterwards instead, which is also the only way to
 * make it deterministic.
 */
async function submitDraft(
  ctx: MutationCtx,
  seeded: SeededAssignment,
  assignment: Doc<"assignments">,
  deliverable: Doc<"deliverables">,
  index: number,
): Promise<Id<"submissions"> | null> {
  const usesAiReview = assignment.usesAiReview;
  if (usesAiReview) {
    await ctx.db.patch("assignments", seeded.assignmentId, { usesAiReview: false });
  }
  let submissionId: Id<"submissions">;
  try {
    submissionId = await createSubmission(ctx, seeded.creatorId, {
      assignmentId: seeded.assignmentId,
      deliverableId: deliverable._id,
      caption: DRAFT_NOTES[index % DRAFT_NOTES.length],
      draftDescription: DRAFT_NOTES[(index + 1) % DRAFT_NOTES.length],
    });
  } catch {
    if (usesAiReview) {
      await ctx.db.patch("assignments", seeded.assignmentId, { usesAiReview: true });
    }
    return null;
  }
  if (usesAiReview) {
    await ctx.db.patch("assignments", seeded.assignmentId, { usesAiReview: true });
    await ctx.db.patch("submissions", submissionId, { usesAiReview: true });
  }
  await track(ctx, "submissions", submissionId);
  return submissionId;
}

/** The company member whose name goes on a human review. */
async function reviewerFor(ctx: MutationCtx, companyId: Id<"companies">) {
  const admin = await ctx.db
    .query("companyUsers")
    .withIndex("by_companyId", (q) => q.eq("companyId", companyId))
    .first();
  if (admin === null) throw apiError("invalid_state", { reason: "showcase_reviewer_missing" });
  return admin;
}

const HUMAN_OUTCOMES = ["pending", "approved", "changesRequested", "approved"] as const;
/**
 * The demo creator's own drafts are approved more often, because everything
 * downstream — their posts, their analytics, their earnings — only exists
 * behind an approval, and those are the screens the showcase is for.
 */
const HOST_OUTCOMES_REVIEW = [
  "approved",
  "approved",
  "changesRequested",
  "approved",
  "approved",
  "pending",
] as const;
const AI_OUTCOMES = [
  "approved",
  "changesRequested",
  "approved",
  "manualReview",
  "approved",
  "approved",
  "changesRequested",
] as const;

/**
 * The evidence an automated verdict leaves behind. Written directly because
 * the live reviewer is never called here; the shape is the one `finishAiReview`
 * would have stored, so the company's screens read it the same way.
 */
async function seedAiReviewAttempt(
  ctx: MutationCtx,
  submission: Doc<"submissions">,
  assignment: Doc<"assignments">,
  deliverable: Doc<"deliverables">,
  outcome: (typeof AI_OUTCOMES)[number],
  now: number,
): Promise<void> {
  const opportunity = await ctx.db.get("opportunities", assignment.opportunityId);
  if (opportunity === null) return;
  const criteria = (deliverable.reviewCriteria ?? []).map((criterion) => ({ ...criterion }));
  if (criteria.length === 0) return;
  // The criterion the change request is about. Keeping it to one keeps the
  // failed-criteria list on the company's screen readable.
  const failed = outcome === "changesRequested" ? criteria[0].id : null;
  const startedAt = now - 2 * DAY;
  const attemptId = await ctx.db.insert("aiReviewAttempts", {
    submissionId: submission._id,
    mediaId: submission.mediaId,
    caption: submission.caption,
    criteria,
    context: {
      title: opportunity.title,
      description: opportunity.description,
      contentRequirements: deliverable.description.trim() || opportunity.contentRequirements,
      reviewPolicy: opportunity.reviewPolicy,
    },
    ...(outcome === "manualReview"
      ? { status: "manualReview" as const, failureReason: "uncertain" as const }
      : {
          status: "completed" as const,
          result: {
            model: "claude-sonnet-4-5",
            inputTokens: 4_180,
            outputTokens: 220,
            results: criteria.map((criterion) => {
              const met = criterion.id !== failed;
              return {
                criterionId: criterion.id,
                outcome: met ? ("met" as const) : ("not_met" as const),
                confidence: met ? 0.94 : 0.89,
                probabilities: met
                  ? { met: 0.94, not_met: 0.03, uncertain: 0.03 }
                  : { met: 0.07, not_met: 0.89, uncertain: 0.04 },
              };
            }),
          },
        }),
    startedAt,
    finishedAt: startedAt + 41_000,
  });
  await track(ctx, "aiReviewAttempts", attemptId);
}

/**
 * Drafts and their reviews, over one slice of the assignments. The whole list
 * is walked twice, once for the briefs a person reviews and once for the ones
 * the automated reviewer does, and the automated pass goes last on purpose:
 * rows inside one transaction keep the order they were written in, so the AI
 * verdicts end up the newest drafts on every list that shows them.
 */
export async function seedSubmissions(
  ctx: MutationCtx,
  assignments: SeededAssignment[],
  hostId: Id<"creators">,
  automated: boolean,
  now: number,
  offset: number,
  limit: number,
): Promise<{ hasMore: boolean }> {
  for (let position = offset; position < Math.min(offset + limit, assignments.length); position++) {
    const seeded = assignments[position];
    const assignment = await ctx.db.get("assignments", seeded.assignmentId);
    if (assignment?.status !== "active") continue;
    if (assignment.usesAiReview !== automated) continue;
    // Leave a few with nothing submitted. Some work is abandoned, and the
    // cancelled state has to come from somewhere real.
    if (position % 9 === 8) continue;
    const deliverables = await deliverablesFor(ctx, assignment.opportunityId);
    if (deliverables.length === 0) continue;
    const deliverable = deliverables[0];
    const submissionId = await submitDraft(ctx, seeded, assignment, deliverable, position);
    if (submissionId === null) continue;
    const submission = await ctx.db.get("submissions", submissionId);
    if (submission?.status !== "pending") continue;

    const isHost = assignment.creatorId === hostId;
    if (!automated) {
      const outcomes = isHost ? HOST_OUTCOMES_REVIEW : HUMAN_OUTCOMES;
      const outcome = outcomes[position % outcomes.length];
      if (outcome === "pending") continue;
      await recordSubmissionReview(
        ctx,
        submission,
        assignment,
        outcome === "changesRequested"
          ? { status: "changesRequested", reviewNote: REVIEW_NOTES[position % REVIEW_NOTES.length] }
          : { status: "approved", reviewNote: "Good to post." },
        {
          reviewerType: "companyUser",
          reviewedBy: (await reviewerFor(ctx, assignment.companyId))._id,
        },
      );
      continue;
    }

    const outcome = isHost
      ? AI_OUTCOMES[position % 3 === 2 ? 1 : 0]
      : AI_OUTCOMES[position % AI_OUTCOMES.length];
    await seedAiReviewAttempt(ctx, submission, assignment, deliverable, outcome, now);
    // A verdict the reviewer could not reach leaves the draft where it is, for
    // a person to decide. That is the state the company screen is built for.
    if (outcome === "manualReview") continue;
    await recordSubmissionReview(
      ctx,
      submission,
      assignment,
      outcome === "changesRequested"
        ? {
            status: "changesRequested",
            reviewNote:
              AI_REVIEW_NOTES.changesRequested[position % AI_REVIEW_NOTES.changesRequested.length],
          }
        : {
            status: "approved",
            reviewNote: AI_REVIEW_NOTES.approved[position % AI_REVIEW_NOTES.approved.length],
          },
      { reviewerType: "ai" },
    );
  }
  return { hasMore: offset + limit < assignments.length };
}

/**
 * Puts the creators who can actually take a brief at the front of its pool.
 * `claimAssignment` demands every skill the brief lists, so a pool dealt out
 * in registration order leaves a specialist brief with one creator on it while
 * the rest of the attempts fail silently.
 */
async function eligibleFirst(
  ctx: MutationCtx,
  brief: SeededBrief,
  pool: Id<"creators">[],
  held: Map<Id<"creators">, Set<string>>,
): Promise<Id<"creators">[]> {
  const required = (
    await ctx.db
      .query("opportunitySkills")
      .withIndex("by_opportunityId", (q) => q.eq("opportunityId", brief.opportunityId))
      .collect()
  ).map((row) => row.name);
  if (required.length === 0) return pool;
  const skillsOf = async (creatorId: Id<"creators">) => {
    const cached = held.get(creatorId);
    if (cached !== undefined) return cached;
    const rows = await ctx.db
      .query("creatorSkills")
      .withIndex("by_creatorId", (q) => q.eq("creatorId", creatorId))
      .collect();
    const names = new Set(rows.map((row) => row.name));
    held.set(creatorId, names);
    return names;
  };
  const front: Id<"creators">[] = [];
  const back: Id<"creators">[] = [];
  const placed = new Set<Id<"creators">>();
  for (const creatorId of pool) {
    if (placed.has(creatorId)) continue;
    placed.add(creatorId);
    const names = await skillsOf(creatorId);
    (required.every((name) => names.has(name)) ? front : back).push(creatorId);
  }
  return front.concat(back);
}

/**
 * The applicant pipeline on one slice of the open briefs. The demo creator is
 * placed before any of this, by `seedHostPipeline`, so their own screens fill
 * before a single slot is taken and their assignments lead the list every
 * later phase walks.
 */
export async function seedBriefPipeline(
  ctx: MutationCtx,
  open: SeededBrief[],
  creators: Id<"creators">[],
  hostCompanyId: Id<"companies">,
  now: number,
  offset: number,
  limit: number,
): Promise<{ assignments: number; hasMore: boolean }> {
  let assignments = 0;
  const held = new Map<Id<"creators">, Set<string>>();
  for (let index = offset; index < Math.min(offset + limit, open.length); index++) {
    const brief = open[index];
    // Rotate the pool so no brief shows the same applicants twice over.
    const rotated = await eligibleFirst(
      ctx,
      brief,
      creators.slice(index % creators.length).concat(creators),
      held,
    );
    const isHostCompany = brief.companyId === hostCompanyId;
    const built = brief.isGated
      ? await seedGatedBrief(
          ctx,
          brief,
          rotated,
          isHostCompany ? HOST_APPLICANTS : MARKET_APPLICANTS,
          now,
        )
      : await seedUngatedBrief(
          ctx,
          brief,
          rotated,
          isHostCompany ? HOST_CLAIMS : MARKET_CLAIMS,
          index % 3 === 0,
        );
    assignments += built.length;
  }
  return { assignments, hasMore: offset + limit < open.length };
}

/**
 * Finishes a slice of the work so the past tense of the product is on screen
 * too: completed assignments on the creator's history, and ones the company
 * cancelled. Which assignment gets which follows from its position rather than
 * from a running tally, so the pass can be split across transactions and still
 * produce the same world. Both are patched rather than driven through their
 * model paths, which fire notifications about things that did not happen in
 * this session.
 */
export async function settleOlderWork(
  ctx: MutationCtx,
  assignments: SeededAssignment[],
  now: number,
  offset: number,
  limit: number,
): Promise<{ hasMore: boolean }> {
  for (let index = offset; index < Math.min(offset + limit, assignments.length); index++) {
    const seeded = assignments[index];
    const assignment = await ctx.db.get("assignments", seeded.assignmentId);
    if (assignment?.status !== "active") continue;
    const latest = await ctx.db
      .query("submissions")
      .withIndex("by_assignmentId_and_deliverableId", (q) =>
        q.eq("assignmentId", seeded.assignmentId),
      )
      .order("desc")
      .first();
    // Only finished work is marked finished: an assignment with a draft still
    // in review has nothing to complete.
    if (latest?.status === "approved" && index % 3 === 0) {
      await ctx.db.patch("assignments", seeded.assignmentId, { status: "completed" });
      continue;
    }
    if (latest === null && index % 2 === 0) {
      await ctx.db.patch("assignments", seeded.assignmentId, {
        status: "cancelled",
        cancelledAt: now - 9 * DAY,
      });
    }
  }
  return { hasMore: offset + limit < assignments.length };
}
