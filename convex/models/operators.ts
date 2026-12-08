import { v, type Infer } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/**
 * Convex has no count API, so a total is the number of rows read. Every count
 * here stops at this many and says so, rather than scanning an unbounded table
 * to render one tile.
 */
export const COUNT_CAP = 1000;

export const operatorCount = v.object({
  value: v.number(),
  /** The real total is at least `value`; the scan stopped at the cap. */
  capped: v.boolean(),
});

export const operatorOverview = v.object({
  companies: operatorCount,
  activeCompanies: operatorCount,
  activeCreators: operatorCount,
  openDisputes: operatorCount,
  openOpportunities: operatorCount,
  activeAssignments: operatorCount,
});

async function count(rows: Promise<unknown[]>): Promise<Infer<typeof operatorCount>> {
  const read = await rows;
  return { value: Math.min(read.length, COUNT_CAP), capped: read.length > COUNT_CAP };
}

/** The platform-wide tiles on the operator home page. */
export async function getOperatorOverview(ctx: QueryCtx): Promise<Infer<typeof operatorOverview>> {
  const take = COUNT_CAP + 1;
  const [
    companies,
    activeCompanies,
    activeCreators,
    openDisputes,
    openOpportunities,
    activeAssignments,
  ] = await Promise.all([
    count(ctx.db.query("companies").take(take)),
    count(
      ctx.db
        .query("companies")
        .withIndex("by_isActive", (q) => q.eq("isActive", true))
        .take(take),
    ),
    count(
      ctx.db
        .query("users")
        .withIndex("by_role_and_isActive", (q) => q.eq("role", "creator").eq("isActive", true))
        .take(take),
    ),
    count(
      ctx.db
        .query("disputes")
        .withIndex("by_status_and_resolvedAt", (q) => q.eq("status", "open"))
        .take(take),
    ),
    count(
      ctx.db
        .query("opportunities")
        .withIndex("by_status_and_deadline", (q) => q.eq("status", "open"))
        .take(take),
    ),
    count(
      ctx.db
        .query("assignments")
        .withIndex("by_status", (q) => q.eq("status", "active"))
        .take(take),
    ),
  ]);

  return {
    companies,
    activeCompanies,
    activeCreators,
    openDisputes,
    openOpportunities,
    activeAssignments,
  };
}

/** Weeks of signup history the operator home page charts. */
export const SIGNUP_WEEKS = 12;

const WEEK_MS = 7 * 86_400_000;

/**
 * Signups read per role before the chart says it is showing a floor rather
 * than a total. Twelve weeks of a healthy launch stays well under this.
 */
export const SIGNUP_CAP = 2000;

export const signupTrend = v.object({
  weeks: v.array(
    v.object({
      startsAt: v.number(),
      creators: v.number(),
      companyUsers: v.number(),
    }),
  ),
  /** A role hit `SIGNUP_CAP`, so the later weeks are undercounted. */
  isCapped: v.boolean(),
});

/**
 * New creators and company users per week, for `SIGNUP_WEEKS` weeks from
 * `from`. The caller picks `from` so the buckets line up with the reader's own
 * weeks; a query must not read the clock itself.
 */
export async function getSignupTrend(
  ctx: QueryCtx,
  from: number,
): Promise<Infer<typeof signupTrend>> {
  const to = from + SIGNUP_WEEKS * WEEK_MS;
  const since = async (role: "creator" | "company") =>
    await ctx.db
      .query("users")
      .withIndex("by_role", (q) =>
        q.eq("role", role).gte("_creationTime", from).lt("_creationTime", to),
      )
      .take(SIGNUP_CAP + 1);
  const [creators, companyUsers] = await Promise.all([since("creator"), since("company")]);

  const weeks = Array.from({ length: SIGNUP_WEEKS }, (_, index) => ({
    startsAt: from + index * WEEK_MS,
    creators: 0,
    companyUsers: 0,
  }));
  for (const [role, users] of [
    ["creators", creators],
    ["companyUsers", companyUsers],
  ] as const) {
    for (const user of users.slice(0, SIGNUP_CAP)) {
      const week = weeks[Math.floor((user._creationTime - from) / WEEK_MS)];
      if (week) week[role] += 1;
    }
  }
  return {
    weeks,
    isCapped: creators.length > SIGNUP_CAP || companyUsers.length > SIGNUP_CAP,
  };
}

/**
 * Active assignments read before the ranking says it is a floor. The ranking
 * only needs enough rows to separate the leaders, so this is deliberately
 * lower than a full scan.
 */
export const ACTIVITY_CAP = 2000;

export const companyActivity = v.object({
  companies: v.array(
    v.object({
      companyId: v.id("companies"),
      name: v.string(),
      activeAssignments: v.number(),
    }),
  ),
  /** The scan stopped at `ACTIVITY_CAP`, so the counts are lower bounds. */
  isCapped: v.boolean(),
});

/** The `limit` companies running the most active assignments, busiest first. */
export async function getCompanyActivity(
  ctx: QueryCtx,
  limit: number,
): Promise<Infer<typeof companyActivity>> {
  const read = await ctx.db
    .query("assignments")
    .withIndex("by_status", (q) => q.eq("status", "active"))
    .take(ACTIVITY_CAP + 1);

  const counts = new Map<Id<"companies">, number>();
  for (const assignment of read.slice(0, ACTIVITY_CAP)) {
    counts.set(assignment.companyId, (counts.get(assignment.companyId) ?? 0) + 1);
  }
  // Only the leaders are needed, so names are fetched for those alone.
  const leaders = [...counts].sort(([, a], [, b]) => b - a).slice(0, limit);
  const named = await Promise.all(
    leaders.map(async ([companyId, activeAssignments]) => {
      const company = await ctx.db.get("companies", companyId);
      return company === null ? null : { companyId, name: company.name, activeAssignments };
    }),
  );
  return {
    // A company deleted since its assignments were written has no name to show.
    companies: named.filter((row) => row !== null),
    isCapped: read.length > ACTIVITY_CAP,
  };
}
