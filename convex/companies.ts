import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalQuery, query } from "./_generated/server";
import { apiError, type ApiErrorData } from "./lib/errors";
import {
  companyAdminMutation,
  companyQuery,
  creatorAction,
  operatorMutation,
  operatorQuery,
} from "./lib/functions";
import { requireNonBlank } from "./lib/validation";
import { addWorkosOrganizationMember, createWorkosOrganization } from "./lib/workos";
import {
  companyNameKey,
  completeCompanyOnboarding,
  createCompany,
  getCompanyByName,
  listCompanies,
  requireCompany,
  updateCompany,
} from "./models/companies";
import { getCompanyUserByUserId } from "./models/companyUsers";
import { getCreatorByUserId, hasCreatorActivity } from "./models/creators";
import { requireUser } from "./models/users";
import schema from "./schema";

const MAX_COMPANY_NAME = 120;

/** A company as returned to operators. `workosId` is internal and left out. */
const companyView = schema.doc("companies").omit("workosId");

/**
 * Picks fields explicitly so `workosId`, or any field added later, is only
 * exposed on purpose. The returns validator rejects extra fields.
 */
function toCompanyView(company: Doc<"companies">): Infer<typeof companyView> {
  const {
    _id,
    _creationTime,
    name,
    isActive,
    profilePictureMediaId,
    bannerMediaId,
    website,
    description,
    countryOfResidence,
    industry,
    onboardingCompletedAt,
  } = company;
  return {
    _id,
    _creationTime,
    name,
    isActive,
    profilePictureMediaId,
    bannerMediaId,
    website,
    description,
    countryOfResidence,
    industry,
    onboardingCompletedAt,
  };
}

/** The signed-in company user's own company. */
export const me = companyQuery({
  args: {},
  returns: companyView,
  handler: async (ctx) => {
    return toCompanyView(await requireCompany(ctx, ctx.membership.companyId));
  },
});

/**
 * Marks the caller's company as onboarded. Admin-only, because the founder
 * who runs the flow is its admin and a member should not finish it for them.
 *
 * @throws `invalid_state` with reason `onboarding_incomplete` and the missing
 * field names.
 */
export const completeOnboarding = companyAdminMutation({
  args: {},
  returns: companyView,
  handler: async (ctx) => {
    return toCompanyView(await completeCompanyOnboarding(ctx, ctx.membership.companyId));
  },
});

/**
 * Gets a company by id. Operator-only for now: companies must never see other
 * companies, and what creators may see is still undecided.
 *
 * @throws `not_found` if `companyId` does not exist.
 */
export const get = operatorQuery({
  args: { companyId: v.id("companies") },
  returns: companyView,
  handler: async (ctx, args) => {
    return toCompanyView(await requireCompany(ctx, args.companyId));
  },
});

/**
 * Updates the caller's company.
 *
 * @throws `invalid_state` if a provided field is blank.
 */
export const update = companyAdminMutation({
  args: {
    name: v.optional(v.string()),
    website: v.optional(v.union(v.string(), v.null())),
    description: v.optional(v.union(v.string(), v.null())),
    countryOfResidence: v.optional(v.union(v.string(), v.null())),
    industry: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await updateCompany(ctx, ctx.membership.companyId, args);
    return null;
  },
});

/**
 * Creates a company for a WorkOS organization. Operator-only.
 *
 * @throws `conflict` if a company already exists for `workosId`.
 * @throws `invalid_state` if `name` or `workosId` is blank.
 */
export const create = operatorMutation({
  args: { workosId: v.string(), name: v.string() },
  returns: v.id("companies"),
  handler: async (ctx, args) => {
    return await createCompany(ctx, args);
  },
});

/**
 * Creates the caller's own company and makes them its first admin.
 *
 * This is the self-serve counterpart to `invites.inviteCompany`, and runs in
 * the same order for the same reason: the WorkOS organization, then the
 * `companies` row, then the membership. The
 * `organization_membership.created` webhook that follows carries no
 * organization name, so it can only attach the caller to a company that
 * already exists — writing the row first is what makes that possible.
 *
 * The caller is a creator, because that is what a self-serve account starts
 * as. Their creator row stays behind, unreachable, exactly as it does when an
 * invited creator becomes a company user.
 *
 * Not safe to retry: a second call makes a second organization. When the
 * membership is the part that failed, the error carries the `companyId` that
 * was created so the caller can be added to it instead of starting over.
 *
 * @throws `invalid_state` if the name is blank or too long, or the caller
 * already has creator activity that a company account would strand.
 * @throws `conflict` if the caller already belongs to a company.
 */
export const createOwn = creatorAction({
  args: { name: v.string() },
  // The organization goes back to the caller: the session that made this
  // company predates its WorkOS membership, so its token carries no
  // organization and has to be re-scoped before it can act as one.
  returns: v.object({ companyId: v.id("companies"), organizationId: v.string() }),
  handler: async (ctx, args): Promise<{ companyId: Id<"companies">; organizationId: string }> => {
    const name = requireNonBlank(args.name, "company_name", MAX_COMPANY_NAME);
    // Before the organization is made, so a name that is already taken does
    // not leave one stranded in WorkOS with no company row to reach it.
    await ctx.runQuery(internal.companies.assertCanCreateOwn, { name });

    const organizationId = await createWorkosOrganization(name);
    const companyId: Id<"companies"> = await ctx.runMutation(internal.invites.registerCompany, {
      workosId: organizationId,
      name,
    });
    try {
      await addWorkosOrganizationMember(organizationId, ctx.user.workosId, "admin");
    } catch (error) {
      throw withCompanyId(error, companyId);
    }
    return { companyId, organizationId };
  },
});

/** Re-throws a failure with the company that was already created. */
function withCompanyId(error: unknown, companyId: Id<"companies">): unknown {
  if (!(error instanceof ConvexError)) return error;
  const data = error.data as ApiErrorData;
  return apiError(data.code, { ...data, companyId, companyCreated: true });
}

/**
 * Says whether a signup can still claim this company name.
 *
 * The only function here that answers a signed-out caller, because the signup
 * form has to ask before an account exists. It takes a name and returns a
 * boolean: it will not confirm a name nobody asked about, and it never says
 * which company holds a taken one. `createCompany` is what actually enforces
 * this; a stale answer here only costs the user a clearer error later.
 */
export const nameAvailable = query({
  args: { name: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    // Too long to use, so there is nothing to tell them about availability.
    if (args.name.length > MAX_COMPANY_NAME) return false;
    if (companyNameKey(args.name) === "") return false;
    return (await getCompanyByName(ctx, args.name)) === null;
  },
});

/**
 * Refuses a caller who cannot become a company: one who already belongs to
 * one, one whose creator work would be stranded by the conversion, and one
 * asking for a name another company already goes by.
 *
 * `creatorAction` turns away an actual company user before this runs, so the
 * membership check only catches a creator carrying a stale one. It is kept
 * because the alternative is a WorkOS organization nobody can reach:
 * `applyMembership` would refuse the membership afterwards, by which point
 * the organization and company row already exist.
 */
export const assertCanCreateOwn = internalQuery({
  args: { name: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { user } = await requireUser(ctx);
    const membership = await getCompanyUserByUserId(ctx, user._id);
    if (membership !== null) throw apiError("conflict", { reason: "already_in_company" });

    if ((await getCompanyByName(ctx, args.name)) !== null) {
      throw apiError("conflict", { reason: "company_name_taken" });
    }

    const creator = await getCreatorByUserId(ctx, user._id);
    if (creator !== null && (await hasCreatorActivity(ctx, creator._id))) {
      throw apiError("invalid_state", { reason: "creator_has_activity" });
    }
    return null;
  },
});

/**
 * Lists companies for operators with cursor pagination. Includes inactive
 * companies unless `isActive` is given; `search` matches the company name.
 */
export const list = operatorQuery({
  args: {
    isActive: v.optional(v.boolean()),
    search: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(companyView),
  handler: async (ctx, args) => {
    const result = await listCompanies(ctx, args);
    return { ...result, page: result.page.map(toCompanyView) };
  },
});
