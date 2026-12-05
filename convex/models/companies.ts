import { stream } from "convex-helpers/server/stream";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import { requireUrl } from "../lib/urls";
import { requireCountry } from "./countries";
import { withRowsReadCap } from "../lib/pagination";
import { requireNonBlank } from "../lib/validation";
import schema from "../schema";
import { Doc, Id } from "../_generated/dataModel";
import { PaginationOptions, PaginationResult } from "convex/server";

export async function getCompanyByWorkosId(ctx: MutationCtx | QueryCtx, orgId: string) {
  return await ctx.db
    .query("companies")
    .withIndex("by_workosId", (q) => q.eq("workosId", orgId))
    .unique();
}

/** Returns the company, or throws `not_found` if it does not exist. */
export async function requireCompany(
  ctx: MutationCtx | QueryCtx,
  companyId: Id<"companies">,
): Promise<Doc<"companies">> {
  const company = await ctx.db.get("companies", companyId);
  if (company === null) {
    throw apiError("not_found", { companyId });
  }
  return company;
}

/**
 * Returns one cursor-paginated page of companies, optionally restricted to
 * active or inactive ones.
 */
export async function listCompanies(
  ctx: QueryCtx,
  options: { isActive?: boolean; search?: string; paginationOpts: PaginationOptions },
): Promise<PaginationResult<Doc<"companies">>> {
  const { isActive, paginationOpts } = options;
  const search = options.search?.trim().toLowerCase();

  // Unsearched, this paginates the index directly, so the cursor and `isDone`
  // behave like any other feed; searching trades that for a capped scan.
  if (search === undefined || search === "") {
    const companies = ctx.db.query("companies");
    return await (
      isActive === undefined
        ? companies
        : companies.withIndex("by_isActive", (q) => q.eq("isActive", isActive))
    ).paginate(paginationOpts);
  }

  const companies = stream(ctx.db, schema).query("companies");
  return await (
    isActive === undefined
      ? companies
      : companies.withIndex("by_isActive", (q) => q.eq("isActive", isActive))
  )
    .map(async (company) => (company.name.toLowerCase().includes(search) ? company : null))
    .paginate(withRowsReadCap(paginationOpts));
}

/**
 * Folds a company name to the form two signups are compared on: case and
 * spacing are ignored, nothing else is. "Acme Inc" and "Acme" stay different
 * companies, which is the point — only an exact match should block a signup.
 */
export function companyNameKey(name: string): string {
  return name.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

/** The company claiming this name, or null if it is free. */
export async function getCompanyByName(
  ctx: MutationCtx | QueryCtx,
  name: string,
): Promise<Doc<"companies"> | null> {
  const nameKey = companyNameKey(name);
  if (nameKey === "") return null;
  return await ctx.db
    .query("companies")
    .withIndex("by_nameKey", (q) => q.eq("nameKey", nameKey))
    .first();
}

/**
 * Creates an active company for a WorkOS organization.
 *
 * @throws `invalid_state` if `name` or `workosId` is blank.
 * @throws `conflict` if a company already exists for `workosId`, or if another
 *   company already goes by `name`.
 */
export async function createCompany(
  ctx: MutationCtx,
  company: { workosId: string; name: string },
): Promise<Id<"companies">> {
  const workosId = requireNonBlank(company.workosId, "workos_id");
  const name = requireNonBlank(company.name, "company_name");

  // `getCompanyByWorkosId` uses `.unique()`, so a second row for the same org
  // would break every later lookup for it.
  if ((await getCompanyByWorkosId(ctx, workosId)) !== null) {
    throw apiError("conflict", { workosId });
  }

  // The signup form checks this too, but that check is advisory: two people
  // can submit the same name at once, and only this one runs in a transaction.
  if ((await getCompanyByName(ctx, name)) !== null) {
    throw apiError("conflict", { reason: "company_name_taken" });
  }

  return await ctx.db.insert("companies", {
    workosId,
    name,
    nameKey: companyNameKey(name),
    isActive: true,
  });
}

/** Longest industry we store, so a stray paste cannot fill the field. */
export const MAX_INDUSTRY_LENGTH = 80;

/** Matches the counter the onboarding form shows. */
export const MAX_DESCRIPTION_LENGTH = 200;

/**
 * Stamps the company as onboarded once the flow has collected what it asks
 * for. Repeating the call keeps the first completion time.
 *
 * Only the description is required. The website, picture and banner are all
 * skippable in the flow, so demanding them here would strand anyone who
 * skipped one.
 *
 * @throws `invalid_state` with reason `onboarding_incomplete` and the missing
 * field names.
 */
export async function completeCompanyOnboarding(
  ctx: MutationCtx,
  companyId: Id<"companies">,
): Promise<Doc<"companies">> {
  const company = await requireCompany(ctx, companyId);
  if (company.onboardingCompletedAt !== undefined) return company;

  const missing = company.description === undefined ? ["description"] : [];
  if (missing.length > 0) {
    throw apiError("invalid_state", { reason: "onboarding_incomplete", missing });
  }

  const onboardingCompletedAt = Date.now();
  await ctx.db.patch("companies", companyId, { onboardingCompletedAt });
  return { ...company, onboardingCompletedAt };
}

export type CompanyUpdate = {
  name?: string;
  website?: string | null;
  description?: string | null;
  countryOfResidence?: string | null;
  industry?: string | null;
};

/**
 * Updates only the fields that were provided. The picture and banner are not
 * here: they are set by completing their upload, so the stored id always
 * points at finished media.
 *
 * @throws `invalid_state` if a provided field is blank or malformed.
 */
export async function updateCompany(
  ctx: MutationCtx,
  companyId: Id<"companies">,
  fields: CompanyUpdate,
): Promise<void> {
  const patch: Partial<
    Pick<Doc<"companies">, "name" | "website" | "description" | "countryOfResidence" | "industry">
  > = {};
  if (fields.name !== undefined) patch.name = requireNonBlank(fields.name, "company_name");
  // Clients use null to clear an optional field, as in creator updates.
  if (fields.website !== undefined) {
    patch.website =
      fields.website === null
        ? undefined
        : requireUrl(requireNonBlank(fields.website, "website"), { reason: "invalid_website" });
  }
  if (fields.description !== undefined) {
    patch.description =
      fields.description === null
        ? undefined
        : requireNonBlank(fields.description, "description", MAX_DESCRIPTION_LENGTH);
  }
  if (fields.countryOfResidence !== undefined) {
    patch.countryOfResidence =
      fields.countryOfResidence === null ? undefined : requireCountry(fields.countryOfResidence);
  }
  if (fields.industry !== undefined) {
    patch.industry =
      fields.industry === null
        ? undefined
        : requireNonBlank(fields.industry, "industry", MAX_INDUSTRY_LENGTH);
  }
  await ctx.db.patch("companies", companyId, patch);
}
