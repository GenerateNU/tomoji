import { v, type Infer } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { apiError } from "../../lib/errors";
import { mediaKind } from "../../schemas/mediaUploads.schema";
import { track } from "./registry";

/**
 * One file already in S3, named by the permanent key the uploader wrote it to.
 * The browser upload path grants a staging key and promotes it after
 * inspection; a seed has no browser to grant one to, so the row is written
 * complete and the file is put straight at its permanent key.
 */
export const showcaseMedia = v.object({
  kind: mediaKind,
  permanentKey: v.string(),
  contentType: v.string(),
  sizeBytes: v.number(),
  /** Which slot this file fills: a company domain, a creator handle, or `video`. */
  slot: v.string(),
});
export type ShowcaseMedia = Infer<typeof showcaseMedia>;

/** Inserts the finished media row and records it. */
async function attach(
  ctx: MutationCtx,
  ownerUserId: Id<"users">,
  file: ShowcaseMedia,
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
export async function attachShowcaseMedia(
  ctx: MutationCtx,
  files: ShowcaseMedia[],
): Promise<{ companies: number; creators: number; videos: number }> {
  const videos = files.filter((file) => file.kind === "video-submission");
  let companies = 0;
  let creators = 0;

  for (const file of files) {
    if (file.kind === "company-profile-picture" || file.kind === "company-banner") {
      const company = await companyByWebsite(ctx, file.slot);
      if (company === null) continue;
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
      const creator = await creatorByHandle(ctx, file.slot);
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
  kind: ShowcaseMedia["kind"],
): Promise<void> {
  const company = await ctx.db.get("companies", companyId);
  const previous =
    kind === "company-banner" ? company?.bannerMediaId : company?.profilePictureMediaId;
  if (previous === undefined) return;
  const receipt = await ctx.db
    .query("showcaseSeeds")
    .withIndex("by_docId", (q) => q.eq("docId", previous))
    .first();
  if (receipt === null) return;
  await ctx.db.delete("mediaUploads", previous);
  await ctx.db.delete("showcaseSeeds", receipt._id);
}

/** A company by the website the fetcher pulled its assets from. */
async function companyByWebsite(ctx: MutationCtx, domain: string): Promise<Id<"companies"> | null> {
  for await (const company of ctx.db.query("companies")) {
    if (company.website?.includes(domain) === true) return company._id;
  }
  return null;
}

async function creatorByHandle(ctx: MutationCtx, handle: string) {
  const account = await ctx.db
    .query("xAccounts")
    .withIndex("by_creatorId")
    .filter((q) => q.eq(q.field("username"), handle))
    .first();
  if (account === null) return null;
  return await ctx.db.get("creators", account.creatorId);
}

/**
 * Gives every submission a video to play and every deliverable an example to
 * compare against, cycling through the clips on hand.
 */
async function attachVideos(ctx: MutationCtx, videos: ShowcaseMedia[]): Promise<void> {
  const submissions = await ctx.db.query("submissions").take(500);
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

  const deliverables = await ctx.db.query("deliverables").take(500);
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
export function requireShowcaseKey(file: ShowcaseMedia): ShowcaseMedia {
  if (!file.permanentKey.startsWith(`media/${file.kind}/`)) {
    throw apiError("invalid_state", {
      reason: "showcase_media_key_invalid",
      key: file.permanentKey,
    });
  }
  return file;
}
