import { paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import {
  authedMutation,
  authedQuery,
  companyQuery,
  operatorMutation,
  requireCallerAdminViewer,
  requireCallerViewer,
} from "./lib/functions";
import {
  claimDispute,
  countCompanyDisputes,
  createDispute,
  disputeCounts,
  disputeCreate,
  disputeListFilters,
  disputeResolution,
  disputeView,
  listDisputes,
  requireDispute,
  resolveDispute,
} from "./models/disputes";

/**
 * Opens a dispute on an assignment the caller can see, whatever its status.
 * Creators and company admins can open one, and an assignment can have
 * several. Each side has its own reasons. Picking "other" requires a
 * `customReason` in the opener's own words. `postId` optionally says which post it's about, and
 * `evidenceMediaIds` attaches the opener's `dispute-evidence` uploads. Text is
 * stored trimmed.
 *
 * @throws `not_found` if the assignment doesn't exist or isn't the caller's, or
 * `postId` isn't a post on that assignment.
 * @throws `forbidden` if the caller is a Tomoji operator (reason
 * `operator_cannot_open`), a company member who isn't an admin, or a company
 * user whose token names an org they don't belong to.
 * @throws `invalid_state` if the reason isn't one the caller's side can give, a
 * `customReason` is missing for "other" or given for any other reason, or the
 * text is blank or too long.
 * @returns the new dispute's id.
 */
export const create = authedMutation({
  args: disputeCreate.fields,
  returns: v.id("disputes"),
  handler: async (ctx, args) => {
    const viewer = await requireCallerAdminViewer(ctx, ctx.user);
    return await createDispute(ctx, viewer, ctx.user._id, args);
  },
});

/**
 * Returns one dispute. Creators see disputes on their own assignments, without
 * user IDs; company users see their company's and operators see any. Every
 * side gets the reviewing Tomoji admin's email once one claims it, and
 * `actionNeeded` says whether the caller has something to do (see `claim`).
 *
 * @throws `not_found` if it doesn't exist or isn't the caller's.
 */
export const get = authedQuery({
  args: { disputeId: v.id("disputes") },
  returns: disputeView,
  handler: async (ctx, args) => {
    const viewer = await requireCallerViewer(ctx, ctx.user);
    return await requireDispute(ctx, viewer, ctx.user._id, args.disputeId);
  },
});

/**
 * Lists disputes with cursor pagination: the caller's company's or creator's,
 * or every company's for operators. `status` picks open or resolved (the Active
 * and Past tabs); `openedByRole` keeps only those one side opened. Resolved
 * disputes come most recently closed first; open ones newest first, or oldest
 * first for operators. Each row is what `get` returns to the same caller,
 * including the reviewer's email. Company users and operators also get the
 * creator's name and email.
 *
 * @throws `forbidden` if a company user's token names an org they don't belong to.
 */
export const list = authedQuery({
  args: disputeListFilters.fields,
  returns: paginationResultValidator(disputeView),
  handler: async (ctx, args) => {
    const viewer = await requireCallerViewer(ctx, ctx.user);
    return await listDisputes(ctx, viewer, ctx.user._id, args);
  },
});

/**
 * Counts the caller's company's open and resolved disputes (the Active and
 * Past tabs), each capped at 100 with `capped` set past it.
 */
export const counts = companyQuery({
  args: {},
  returns: disputeCounts,
  handler: async (ctx) => {
    return await countCompanyDisputes(ctx, ctx.membership.companyId);
  },
});

/**
 * Makes the calling Tomoji admin the reviewer of an open dispute, replacing any
 * earlier reviewer (this is also how a dispute changes hands). Once claimed,
 * every side sees the reviewer's email; the company has to email the creator
 * and the reviewer, and when the company opened it the creator is told to
 * expect that email. Both sides are notified. Claiming a dispute you already
 * review changes nothing and notifies no one.
 *
 * @throws `not_found` if the dispute doesn't exist.
 * @throws `invalid_state` with reason `already_resolved` if it's resolved.
 * @returns the dispute as the caller sees it.
 */
export const claim = operatorMutation({
  args: { disputeId: v.id("disputes") },
  returns: disputeView,
  handler: async (ctx, { disputeId }) => {
    return await claimDispute(ctx, ctx.user._id, disputeId);
  },
});

/**
 * Ends an open dispute once it's settled over email: `approved` (in the
 * opener's favor), `denied`, or `closed` (settled with no ruling), with an
 * optional note. Only the dispute's reviewer can, so claim it first. Ending a
 * dispute is final and notifies both sides.
 *
 * @throws `not_found` if the dispute doesn't exist.
 * @throws `forbidden` with reason `not_reviewer` if the caller isn't its reviewer.
 * @throws `invalid_state` if it's already resolved (reason `already_resolved`)
 * or the note is too long.
 * @returns the dispute as the caller sees it.
 */
export const resolve = operatorMutation({
  args: { disputeId: v.id("disputes"), ...disputeResolution.fields },
  returns: disputeView,
  handler: async (ctx, { disputeId, ...resolution }) => {
    return await resolveDispute(ctx, ctx.user._id, disputeId, resolution);
  },
});
