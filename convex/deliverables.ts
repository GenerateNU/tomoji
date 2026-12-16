import { v } from "convex/values";
import { authedQuery, companyMutation, companyQuery } from "./lib/functions";
import { findOrgId } from "./lib/identity";
import { deliverableCreate } from "./models/deliverableDrafts";
import {
  createDeliverable,
  deliverableUpdate,
  deliverableView,
  listDeliverables,
  removeDeliverable,
  updateDeliverable,
} from "./models/deliverables";
import { requireOwnedOpportunity } from "./models/opportunities";
import { countOpportunitySubmissions, deliverableSubmissionCounts } from "./models/submissionQueue";
import schema from "./schema";

/**
 * Adds a deliverable to an opportunity owned by the caller's company. Any
 * company user in that company can. Text is stored trimmed.
 *
 * @throws `not_found` if the opportunity doesn't exist or isn't the company's.
 * @throws `invalid_state` if the opportunity or its campaign is closed
 * (`opportunity_not_editable`), it already has the most deliverables allowed
 * (`too_many_deliverables`), or the title or description is blank or too long
 * (`deliverableTitle_blank`, `deliverableDescription_too_long`, …).
 * @returns the new deliverable's id.
 */
export const create = companyMutation({
  args: { opportunityId: v.id("opportunities"), ...deliverableCreate.fields },
  returns: v.id("deliverables"),
  handler: async (ctx, { opportunityId, ...fields }) => {
    return await createDeliverable(ctx, ctx.membership, opportunityId, fields);
  },
});

/**
 * Edits a deliverable's title, description, or confirmed review criteria.
 * Omitted fields stay unchanged; an empty criteria array clears criteria.
 *
 * @throws `not_found` if the deliverable doesn't exist or isn't the company's.
 * @throws `invalid_state` if the opportunity or its campaign is closed
 * (`opportunity_not_editable`), a creator has been assigned
 * (`opportunity_has_assignments`), or the title or description is blank or too long.
 * @returns the updated deliverable.
 */
export const update = companyMutation({
  args: { deliverableId: v.id("deliverables"), ...deliverableUpdate.fields },
  returns: schema.doc("deliverables"),
  handler: async (ctx, { deliverableId, ...updates }) => {
    return await updateDeliverable(ctx, ctx.membership, deliverableId, updates);
  },
});

/**
 * Deletes a deliverable.
 *
 * @throws `not_found` if the deliverable doesn't exist or isn't the company's.
 * @throws `invalid_state` if the opportunity or its campaign is closed, or a
 * creator has been assigned (as in `update`).
 */
export const remove = companyMutation({
  args: { deliverableId: v.id("deliverables") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await removeDeliverable(ctx, ctx.membership, args.deliverableId);
    return null;
  },
});

/**
 * Lists an opportunity's deliverables in the order they were added. Its company
 * and operators get the stored rows. Creators get them without `createdBy`, for
 * an opportunity they can discover or one they've been assigned to.
 *
 * @throws `not_found` if the opportunity doesn't exist or the caller can't see it.
 */
export const list = authedQuery({
  args: { opportunityId: v.id("opportunities") },
  returns: v.array(deliverableView),
  handler: async (ctx, args) => {
    return await listDeliverables(
      ctx,
      { user: ctx.user, orgId: findOrgId(ctx.identity) },
      args.opportunityId,
    );
  },
});

/**
 * Counts, per deliverable, the opportunity's creators who have submitted for it,
 * in `list` order. Resubmission rounds count once, and the Submissions tab's
 * filter applies, so the counts add up to its rows. `isCapped` marks a count
 * cut short by the read budget. `hasAssignments` rides along so the modal can
 * lock deliverable edits without listing every assignment.
 *
 * @throws `not_found` if the opportunity doesn't exist or isn't the caller's.
 */
export const submissionCounts = companyQuery({
  args: { opportunityId: v.id("opportunities") },
  returns: deliverableSubmissionCounts,
  handler: async (ctx, { opportunityId }) => {
    await requireOwnedOpportunity(ctx, ctx.membership, opportunityId);
    return await countOpportunitySubmissions(ctx, opportunityId);
  },
});
