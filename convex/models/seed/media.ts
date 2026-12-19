import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { apiError } from "../../lib/errors";
import { mediaKind } from "../../schemas/mediaUploads.schema";
import { receiptsFor, SEED_RUN, track } from "./registry";

/**
 * One file already in S3, named by the permanent key the uploader wrote it to.
 * The browser upload path grants a staging key and promotes it after
 * inspection; a seed has no browser to grant one to, so the row is written
 * complete and the file is put straight at its permanent key.
 */
export const seedMedia = v.object({
  kind: mediaKind,
  permanentKey: v.string(),
  contentType: v.string(),
  sizeBytes: v.number(),
  /** Which slot this file fills: a company domain, a creator handle, or `video`. */
  slot: v.string(),
});
export type SeedMedia = Infer<typeof seedMedia>;

/** Only the current seed's records can supply media slots. */
async function mediaRows<T extends "campaigns" | "xAccounts" | "submissions" | "deliverables">(
  ctx: MutationCtx,
  table: T,
): Promise<Doc<T>[]> {
  const { docIds, hasMore } = await receiptsFor(ctx, table, 0, 500);
  if (hasMore) throw apiError("invalid_state", { reason: "seed_media_limit", table });
  const rows: Doc<T>[] = [];
  for (const docId of docIds) {
    const row = await ctx.db.get(table, docId as Id<T>);
    if (row !== null) rows.push(row);
  }
  return rows;
}

/** Inserts the finished media row and records it. */
async function attach(
  ctx: MutationCtx,
  ownerUserId: Id<"users">,
  file: SeedMedia,
  companyId?: Id<"companies">,
): Promise<Id<"mediaUploads">> {
  const now = Date.now();
  const id = await ctx.db.insert("mediaUploads", {
    ownerUserId,
    kind: file.kind,
    companyId,
    stagingKey: file.permanentKey,
    contentType: file.contentType,
    grantExpiresAt: now,
    status: "complete",
    permanentKey: file.permanentKey,
    sizeBytes: file.sizeBytes,
  });
  await track(ctx, "mediaUploads", id);
  return id;
}

/**
 * Hangs uploaded files on the world: company logos and banners, creator
 * pictures, and one video per submission and deliverable example.
 *
 * `creators.bannerMediaId` and `deliverables.exampleMediaIds` have no write
 * path of their own, so those two are patched directly.
 */
export async function attachSeedMedia(
  ctx: MutationCtx,
  files: SeedMedia[],
): Promise<{ companies: number; creators: number; videos: number }> {
  const videos = files.filter((file) => file.kind === "video-submission");
  // A linked host company has no company receipt, but its demo campaigns do.
  const campaigns = await mediaRows(ctx, "campaigns");
  const companyIds = new Set(campaigns.map((campaign) => campaign.companyId));
  const byDomain = new Map<string, Id<"companies">>();
  for (const companyId of companyIds) {
    const company = await ctx.db.get("companies", companyId);
    if (company?.website) byDomain.set(new URL(company.website).hostname, companyId);
  }
  const accounts = await mediaRows(ctx, "xAccounts");
  const byHandle = new Map(accounts.map((account) => [account.username, account.creatorId]));
  let companies = 0;
  let creators = 0;

  for (const file of files) {
    if (file.kind === "company-profile-picture" || file.kind === "company-banner") {
      const company = byDomain.get(file.slot);
      if (company === undefined) continue;
      const admin = await ctx.db
        .query("companyUsers")
        .withIndex("by_companyId", (q) => q.eq("companyId", company))
        .first();
      if (admin === null) continue;
      await replacePrevious(ctx, company, file.kind);
      const mediaId = await attach(ctx, admin.userId, file, company);
      await ctx.db.patch(
        "companies",
        company,
        file.kind === "company-banner"
          ? { bannerMediaId: mediaId }
          : { profilePictureMediaId: mediaId },
      );
      companies++;
      continue;
    }
    if (file.kind === "profile-picture") {
      const creatorId = byHandle.get(file.slot);
      if (creatorId === undefined) continue;
      const creator = await ctx.db.get("creators", creatorId);
      if (creator === null) continue;
      const mediaId = await attach(ctx, creator.userId, file);
      // The picture hangs on the user, not the creator row; the banner is the
      // one that lives on the creator and has no write path of its own.
      await ctx.db.patch("users", creator.userId, { profilePictureMediaId: mediaId });
      creators++;
    }
  }

  if (videos.length > 0) await attachVideos(ctx, videos);
  return { companies, creators, videos: videos.length };
}

/**
 * Drops the media row a previous media run attached to this slot. Without it,
 * re-uploading a replacement logo leaves the old one behind as an orphan that
 * the clear still has to carry.
 */
async function replacePrevious(
  ctx: MutationCtx,
  companyId: Id<"companies">,
  kind: SeedMedia["kind"],
): Promise<void> {
  const company = await ctx.db.get("companies", companyId);
  const previous =
    kind === "company-banner" ? company?.bannerMediaId : company?.profilePictureMediaId;
  if (previous === undefined) return;
  const receipt = await ctx.db
    .query("seedReceipts")
    .withIndex("by_docId", (q) => q.eq("docId", previous))
    .first();
  if (receipt?.runId !== SEED_RUN || receipt.table !== "mediaUploads") return;
  await ctx.db.delete("mediaUploads", previous);
  await ctx.db.delete("seedReceipts", receipt._id);
}

/**
 * Gives every submission a video to play and every deliverable an example to
 * compare against, cycling through the clips on hand.
 */
async function attachVideos(ctx: MutationCtx, videos: SeedMedia[]): Promise<void> {
  const submissions = await mediaRows(ctx, "submissions");
  for (const [index, submission] of submissions.entries()) {
    if (submission.mediaId !== undefined) continue;
    const assignment = await ctx.db.get("assignments", submission.assignmentId);
    const creator = assignment && (await ctx.db.get("creators", assignment.creatorId));
    if (creator === null || creator === undefined) continue;
    const mediaId = await attach(ctx, creator.userId, {
      ...videos[index % videos.length],
      // A submission video belongs to its assignment, which is how the review
      // modal authorizes playing it.
      kind: "video-submission",
    });
    await ctx.db.patch("mediaUploads", mediaId, { assignmentId: submission.assignmentId });
    await ctx.db.patch("submissions", submission._id, { mediaId });
  }

  const deliverables = await mediaRows(ctx, "deliverables");
  for (const [index, deliverable] of deliverables.entries()) {
    if (deliverable.exampleMediaIds !== undefined) continue;
    const opportunity = await ctx.db.get("opportunities", deliverable.opportunityId);
    const admin = opportunity && (await ctx.db.get("companyUsers", opportunity.createdBy));
    if (admin === null || admin === undefined) continue;
    const mediaId = await attach(
      ctx,
      admin.userId,
      { ...videos[(index + 1) % videos.length], kind: "deliverable-example" },
      admin.companyId,
    );
    await ctx.db.patch("deliverables", deliverable._id, { exampleMediaIds: [mediaId] });
  }
}

/** Refuses a file whose key is not where the seeder puts its uploads. */
export function requireSeedKey(file: SeedMedia): SeedMedia {
  if (!file.permanentKey.startsWith(`media/${file.kind}/`)) {
    throw apiError("invalid_state", {
      reason: "seed_media_key_invalid",
      key: file.permanentKey,
    });
  }
  return file;
}
