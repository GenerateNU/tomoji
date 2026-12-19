import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { apiError } from "../../lib/errors";
import {
  completeCompanyOnboarding,
  getCompanyByName,
  getCompanyByWorkosId,
  updateCompany,
} from "../companies";
import { getCompanyUser, getCompanyUserByUserId } from "../companyUsers";
import { completeCreatorOnboarding, getCreatorByUserId, updateCreatorProfile } from "../creators";
import { applyMembership, getEmailOwner, normalizeEmail, upsertUser } from "../users";
import { SHOWCASE_WORKOS_PREFIX, track } from "./registry";
import {
  ALL_COMPANIES,
  FILLER_CREATORS,
  HOST_COMPANY,
  HOST_CREATOR,
  type CompanySpec,
  type CreatorSpec,
} from "../../../seed/world";

/** Synthetic accounts share this domain, so none can ever receive mail. */
const DEMO_DOMAIN = "tomoji-showcase.example";

export type HostAccounts = {
  creatorUser: Doc<"users">;
  creator: Doc<"creators">;
  company: Doc<"companies">;
  admin: Doc<"companyUsers">;
};

export type SeededCompany = { spec: CompanySpec; companyId: Id<"companies">; adminId: Id<"users"> };
export type SeededCreator = { spec: CreatorSpec; creatorId: Id<"creators">; userId: Id<"users"> };

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Creates a user nobody can sign in as, and records it. The `showcase_` prefix
 * is what lets the clear tell this row from a real person's, so every synthetic
 * account must go through here.
 */
async function createSyntheticUser(
  ctx: MutationCtx,
  key: string,
  firstName: string,
  lastName: string,
): Promise<Doc<"users">> {
  const email = `${key}@${DEMO_DOMAIN}`;
  const existing = await getEmailOwner(ctx, email);
  if (existing !== null) throw apiError("conflict", { reason: "showcase_email_in_use", email });
  const userId = await upsertUser(ctx, {
    workosId: `${SHOWCASE_WORKOS_PREFIX}${key}`,
    email,
    firstName,
    lastName,
  });
  await track(ctx, "users", userId);
  // upsertUser inserts the creator row alongside the user; both are ours.
  const creator = await getCreatorByUserId(ctx, userId);
  if (creator !== null) await track(ctx, "creators", creator._id);
  return (await ctx.db.get("users", userId))!;
}

/**
 * An adult birthday spread across 22–41 by handle, so the directory's age
 * filter has a range to work on and a re-seed gives each persona the same age.
 * UTC midnight, which is the only form the profile accepts.
 */
function birthdate(now: number, handle: string): number {
  let hash = 0;
  for (const ch of handle) hash = (hash * 31 + ch.charCodeAt(0)) % 100_000;
  const today = new Date(now);
  return Date.UTC(
    today.getUTCFullYear() - 22 - (hash % 20),
    hash % 12,
    1 + (Math.floor(hash / 12) % 28),
  );
}

/**
 * Fills in a creator's profile from its persona, connects their X handle, and
 * records every row it writes.
 */
async function applyPersona(
  ctx: MutationCtx,
  user: Doc<"users">,
  creatorId: Id<"creators">,
  spec: CreatorSpec,
  now: number,
): Promise<void> {
  await updateCreatorProfile(ctx, user, {
    countryOfResidence: "US",
    dateOfBirth: birthdate(now, spec.handle),
    followerRange: spec.followerRange,
    githubLink: spec.githubLink ?? `https://github.com/${spec.handle}`,
    linkedinLink: spec.linkedinLink ?? `https://www.linkedin.com/in/${spec.handle}`,
    niches: [...spec.niches],
    skills: [...spec.skills],
    languages: [...spec.languages],
  });
  for (const table of ["creatorNiches", "creatorSkills", "creatorLanguages"] as const) {
    const rows = await ctx.db
      .query(table)
      .withIndex("by_creatorId", (q) => q.eq("creatorId", creatorId))
      .take(50);
    for (const row of rows) await track(ctx, table, row._id);
  }
  await connectX(ctx, creatorId, spec, now);
  await completeCreatorOnboarding(ctx, user);
}

/**
 * A connected X account with no credentials row. Nothing in the read path
 * loads one, and without it no sync can ever spend a credential on a handle
 * that does not exist.
 */
async function connectX(
  ctx: MutationCtx,
  creatorId: Id<"creators">,
  spec: CreatorSpec,
  now: number,
): Promise<void> {
  const existing = await ctx.db
    .query("xAccounts")
    .withIndex("by_creatorId", (q) => q.eq("creatorId", creatorId))
    .first();
  if (existing !== null) return;
  const id = await ctx.db.insert("xAccounts", {
    creatorId,
    xUserId: `${SHOWCASE_WORKOS_PREFIX}x_${spec.handle}`,
    username: spec.handle,
    displayName: `${spec.firstName} ${spec.lastName}`,
    linkedAt: now,
    updatedAt: now,
    status: "connected",
  });
  await track(ctx, "xAccounts", id);
}

/**
 * The creator the demo signs in as. With an email, that real account is dressed
 * up and left otherwise untouched; without one, a stand-in is created so an
 * engineer can QA the rest of the world without an invitation.
 */
async function resolveCreator(ctx: MutationCtx, email: string | undefined, now: number) {
  const creatorUser =
    email === undefined
      ? await createSyntheticUser(
          ctx,
          "host-creator",
          HOST_CREATOR.firstName,
          HOST_CREATOR.lastName,
        )
      : await requireAccount(ctx, email, "creator");
  const creator = await getCreatorByUserId(ctx, creatorUser._id);
  if (creator === null) throw apiError("invalid_state", { reason: "showcase_creator_missing" });
  await applyPersona(ctx, creatorUser, creator._id, HOST_CREATOR, now);
  return { creatorUser, creator: (await ctx.db.get("creators", creator._id))! };
}

async function requireAccount(
  ctx: MutationCtx,
  email: string,
  role: "creator" | "company",
): Promise<Doc<"users">> {
  const user = await getEmailOwner(ctx, normalizeEmail(email));
  if (user?.role !== role || !user.isActive)
    throw apiError("invalid_state", { reason: "showcase_account_not_found", role, email });
  return user;
}

/**
 * The company the demo signs in as, and its admin. A real admin keeps the
 * company they already belong to; the description and industry are filled in so
 * the profile does not read as half-set-up.
 */
async function resolveCompany(ctx: MutationCtx, email: string | undefined) {
  if (email === undefined) {
    const user = await createSyntheticUser(ctx, "host-admin", "Avery", "Lin");
    const companyId = await joinCompany(ctx, user, HOST_COMPANY.name, "host-company");
    await describeCompany(ctx, companyId, HOST_COMPANY);
    return {
      company: (await ctx.db.get("companies", companyId))!,
      admin: (await getCompanyUser(ctx, user._id, companyId))!,
    };
  }
  const user = await requireAccount(ctx, email, "company");
  const admin = await getCompanyUserByUserId(ctx, user._id);
  const company = admin ? await ctx.db.get("companies", admin.companyId) : null;
  if (admin?.role !== "admin" || !admin.isActive || !company?.isActive)
    throw apiError("invalid_state", { reason: "showcase_company_admin_required", email });
  await describeCompany(ctx, company._id, HOST_COMPANY);
  return { company: (await ctx.db.get("companies", company._id))!, admin };
}

/** Writes a company's public profile text. Never renames a real company. */
async function describeCompany(
  ctx: MutationCtx,
  companyId: Id<"companies">,
  spec: CompanySpec & { website?: string },
): Promise<void> {
  await updateCompany(ctx, companyId, {
    website: spec.website ?? `https://${spec.domain}`,
    description: spec.description,
    industry: spec.industry,
    countryOfResidence: "US",
  });
  await completeCompanyOnboarding(ctx, companyId);
}

/** Creates the company behind a synthetic admin and records every row it touches. */
async function joinCompany(
  ctx: MutationCtx,
  user: Doc<"users">,
  name: string,
  key: string,
): Promise<Id<"companies">> {
  const orgId = `${SHOWCASE_WORKOS_PREFIX}org_${key}`;
  if (await getCompanyByWorkosId(ctx, orgId))
    throw apiError("conflict", { reason: "showcase_company_exists", name });
  // A real company already holds this name, which for the host company means
  // someone signed up as it. Attaching to it needs the email, so that the
  // seed can never adopt a real company nobody named.
  if (await getCompanyByName(ctx, name))
    throw apiError("conflict", {
      reason: "showcase_company_name_taken",
      name,
      hint: "pass companyAdminEmail to attach to the real company instead",
    });
  await applyMembership(ctx, {
    workosUserId: user.workosId,
    organizationId: orgId,
    organizationName: name,
    role: "admin",
  });
  const company = await getCompanyByWorkosId(ctx, orgId);
  if (company === null) throw apiError("invalid_state", { reason: "showcase_company_not_created" });
  await track(ctx, "companies", company._id);
  const membership = await getCompanyUser(ctx, user._id, company._id);
  if (membership !== null) await track(ctx, "companyUsers", membership._id);
  return company._id;
}

/**
 * One slice of the company catalogue, each with an admin nobody can sign in
 * as. Sliced because a Convex mutation gets a second of compute and building
 * a company is a dozen model calls; the caller walks the catalogue a few at a
 * time.
 */
export async function seedCompanies(
  ctx: MutationCtx,
  offset: number,
  limit: number,
): Promise<{ seeded: SeededCompany[]; hasMore: boolean }> {
  const seeded: SeededCompany[] = [];
  for (const spec of ALL_COMPANIES.slice(offset, offset + limit)) {
    const key = slug(spec.name);
    const user = await createSyntheticUser(ctx, `admin-${key}`, "Dana", spec.name);
    const companyId = await joinCompany(ctx, user, spec.name, key);
    await describeCompany(ctx, companyId, spec);
    seeded.push({ spec, companyId, adminId: user._id });
  }
  return { seeded, hasMore: offset + limit < ALL_COMPANIES.length };
}

/** One slice of the creators who fill applicant lists and directories. */
export async function seedCreators(
  ctx: MutationCtx,
  now: number,
  offset: number,
  limit: number,
): Promise<{ seeded: SeededCreator[]; hasMore: boolean }> {
  const seeded: SeededCreator[] = [];
  for (const spec of FILLER_CREATORS.slice(offset, offset + limit)) {
    const user = await createSyntheticUser(
      ctx,
      `creator-${spec.handle}`,
      spec.firstName,
      spec.lastName,
    );
    const creator = await getCreatorByUserId(ctx, user._id);
    if (creator === null) throw apiError("invalid_state", { reason: "showcase_creator_missing" });
    await applyPersona(ctx, user, creator._id, spec, now);
    seeded.push({ spec, creatorId: creator._id, userId: user._id });
  }
  return { seeded, hasMore: offset + limit < FILLER_CREATORS.length };
}

/**
 * The Tomoji admin who reviews disputes. A real operator is used when one is
 * named, because the queue is theirs; otherwise a stand-in is created so a
 * resolved dispute has someone recorded against it.
 */
export async function seedOperator(
  ctx: MutationCtx,
  email: string | undefined,
): Promise<Doc<"users">> {
  if (email !== undefined) {
    const user = await getEmailOwner(ctx, normalizeEmail(email));
    if (user?.role !== "operator" || !user.isActive)
      throw apiError("invalid_state", { reason: "showcase_operator_not_found", email });
    return user;
  }
  const userId = await ctx.db.insert("users", {
    workosId: `${SHOWCASE_WORKOS_PREFIX}operator`,
    email: `operator@${DEMO_DOMAIN}`,
    firstName: "Jordan",
    lastName: "Reyes",
    role: "operator",
    isActive: true,
  });
  await track(ctx, "users", userId);
  return (await ctx.db.get("users", userId))!;
}

/** Resolves the two accounts a visitor signs in as. */
export async function seedHostAccounts(
  ctx: MutationCtx,
  emails: { creatorEmail?: string; companyAdminEmail?: string },
  now: number,
): Promise<HostAccounts> {
  const { creatorUser, creator } = await resolveCreator(ctx, emails.creatorEmail, now);
  const { company, admin } = await resolveCompany(ctx, emails.companyAdminEmail);
  return { creatorUser, creator, company, admin };
}
