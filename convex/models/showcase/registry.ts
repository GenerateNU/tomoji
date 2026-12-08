import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { apiError } from "../../lib/errors";

/** One world. Bump it when the shape of the seeded data changes enough to matter. */
export const SHOWCASE_RUN = "showcase-v1";

/**
 * Every synthetic account the seeder creates carries this on its `workosId`.
 * Nothing real can, because WorkOS issues those ids, so it tells a seeded
 * account apart from a person's even if a receipt is wrong.
 */
export const SHOWCASE_WORKOS_PREFIX = "showcase_";

/**
 * Tables the seeder may write, in roughly the order it writes them. The clear
 * deletes in reverse, and refuses any table that is not on this list, so a
 * receipt naming something unexpected stops the whole teardown rather than
 * deleting it.
 */
export const SEEDED_TABLES = [
  "users",
  "companies",
  "companyUsers",
  "creators",
  "creatorNiches",
  "creatorLanguages",
  "creatorSkills",
  "stripeCustomers",
  "stripeAccounts",
  "xAccounts",
  "campaigns",
  "opportunities",
  "opportunityNiches",
  "opportunityLanguages",
  "opportunitySkills",
  "opportunityStars",
  "opportunityScores",
  "deliverables",
  "mediaUploads",
  "mediaTranscripts",
  "applications",
  "assignments",
  "submissions",
  "aiReviewAttempts",
  "posts",
  "postVerifications",
  "postViewSnapshots",
  "postMetricSnapshots",
  "deliverableEarnings",
  "earningCalculations",
  "earningsSchedules",
  "payouts",
  "payments",
  "disputes",
  "notifications",
] as const;

export type SeededTable = (typeof SEEDED_TABLES)[number];

const SEEDED = new Set<string>(SEEDED_TABLES);

/**
 * Tables where a row can be a real person or a real customer. A receipt is not
 * enough to delete from these: the row itself has to still look synthetic.
 */
const ACCOUNT_TABLES = new Set<string>(["users", "companies"]);

/** Records that the seeder created `docId` in `table`, so the clear can find it. */
export async function track<T extends SeededTable>(
  ctx: MutationCtx,
  table: T,
  docId: Id<T>,
): Promise<Id<T>> {
  await ctx.db.insert("showcaseSeeds", { runId: SHOWCASE_RUN, table, docId });
  return docId;
}

/**
 * The receipts for the current run, newest first. `isPartial` says the world
 * is larger than one read may return, which is a fact about the count rather
 * than a fault: a run big enough to fill every screen passes it routinely.
 */
export async function receipts(
  ctx: QueryCtx,
  limit: number,
): Promise<{ rows: Doc<"showcaseSeeds">[]; isPartial: boolean }> {
  const rows = await ctx.db
    .query("showcaseSeeds")
    .withIndex("by_runId", (q) => q.eq("runId", SHOWCASE_RUN))
    .order("desc")
    .take(limit + 1);
  return { rows: rows.slice(0, limit), isPartial: rows.length > limit };
}

/**
 * The run's receipts for one table, oldest first, from `offset`. The metric
 * phase walks the seeded posts this way: there are far more of them than one
 * transaction can give history to, so it runs in slices.
 */
export async function receiptsFor(
  ctx: QueryCtx,
  table: SeededTable,
  offset: number,
  limit: number,
): Promise<{ docIds: string[]; hasMore: boolean }> {
  const rows = await ctx.db
    .query("showcaseSeeds")
    .withIndex("by_runId_and_table", (q) => q.eq("runId", SHOWCASE_RUN).eq("table", table))
    .take(offset + limit + 1);
  return {
    docIds: rows.slice(offset, offset + limit).map((row) => row.docId),
    hasMore: rows.length > offset + limit,
  };
}

/** How many rows the current run holds, by table. Empty when nothing is seeded. */
export async function showcaseStatus(
  ctx: QueryCtx,
  limit: number,
): Promise<{ total: number; byTable: Record<string, number>; isPartial: boolean }> {
  const { rows, isPartial } = await receipts(ctx, limit);
  const byTable: Record<string, number> = {};
  for (const row of rows) byTable[row.table] = (byTable[row.table] ?? 0) + 1;
  return { total: rows.length, byTable, isPartial };
}

/**
 * Records the notifications the run's model calls wrote on their own. They are
 * swept at the end rather than tracked one by one: notifications are a side
 * effect of a dozen different model functions, and a sweep cannot miss one the
 * way a hand-placed `track` can.
 *
 * `_creationTime` is the whole transaction's time, so `since` has to be the
 * moment before the run began, not a timestamp taken inside it.
 */
export async function trackNotifications(
  ctx: MutationCtx,
  since: number,
  offset: number,
  limit: number,
): Promise<{ tracked: number; hasMore: boolean }> {
  const rows = await ctx.db
    .query("notifications")
    .withIndex("by_creation_time", (q) => q.gte("_creationTime", since))
    .take(offset + limit + 1);
  for (const row of rows.slice(offset, offset + limit)) await track(ctx, "notifications", row._id);
  return {
    tracked: Math.max(Math.min(rows.length, offset + limit) - offset, 0),
    hasMore: rows.length > offset + limit,
  };
}

/**
 * Whether a seeded account row still looks like the seeder's own work. A real
 * person's row cannot pass this, so a wrong receipt deletes nothing.
 */
async function isSynthetic(ctx: MutationCtx, table: string, docId: string): Promise<boolean> {
  if (table === "users") {
    const user = await ctx.db.get("users", docId as Id<"users">);
    return user !== null && user.workosId.startsWith(SHOWCASE_WORKOS_PREFIX);
  }
  const company = await ctx.db.get("companies", docId as Id<"companies">);
  return company !== null && company.workosId.startsWith(SHOWCASE_WORKOS_PREFIX);
}

/**
 * Deletes up to `limit` of the current run's rows, newest receipt first, and
 * the receipts with them. Rows already gone are skipped. An account row that no
 * longer looks synthetic is left alone and counted, because the alternative is
 * deleting someone real on the strength of a bad receipt.
 *
 * `isDone` is false when receipts remain: the world is bigger than one
 * transaction may delete, so the caller runs this until it says otherwise.
 */
export async function clearShowcase(
  ctx: MutationCtx,
  limit: number,
): Promise<{ deleted: number; keptAccounts: number; isDone: boolean }> {
  const all = await ctx.db
    .query("showcaseSeeds")
    .withIndex("by_runId", (q) => q.eq("runId", SHOWCASE_RUN))
    .order("desc")
    .take(limit + 1);
  const rows = all.slice(0, limit);
  let deleted = 0;
  let keptAccounts = 0;
  for (const row of rows) {
    if (!SEEDED.has(row.table))
      throw apiError("invalid_state", { reason: "showcase_unknown_table" });
    if (ACCOUNT_TABLES.has(row.table) && !(await isSynthetic(ctx, row.table, row.docId))) {
      keptAccounts++;
      continue;
    }
    // The table name is checked against SEEDED_TABLES above; the cast only
    // tells TypeScript that the pair belongs together, which the receipt is.
    const table = row.table as SeededTable;
    const docId = row.docId as Id<SeededTable>;
    // Deleting a user takes its creator row with it, so a receipt can name a
    // row that is already gone. Convex throws on that, and the receipt still
    // has to go or the next pass reads it again and the teardown never ends.
    if ((await ctx.db.get(table, docId)) !== null) {
      await ctx.db.delete(table, docId);
      deleted++;
    }
    await ctx.db.delete("showcaseSeeds", row._id);
  }
  return { deleted, keptAccounts, isDone: all.length <= limit };
}
