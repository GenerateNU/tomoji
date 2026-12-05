/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Doc } from "../../_generated/dataModel";
import { closeCampaign } from "../../models/campaigns";
import { getCampaignCloseEligibility } from "../../models/campaignClosure";
import schema from "../../schema";
import { seedCampaign, seedOneSubmission, type TestConvex } from "../helpers";

const modules = import.meta.glob("../../**/*.ts");
const DAY = 24 * 60 * 60 * 1000;
const FIRST_VERIFIED_AT = Date.UTC(2026, 11, 5, 12);

afterEach(() => vi.restoreAllMocks());

async function seedCampaignPost(t: TestConvex, fields: Partial<Doc<"posts">> = {}) {
  const { fixture, submissionId } = await seedOneSubmission(t, "approved");
  const result = await t.run(async (ctx) => {
    const assignment = (await ctx.db.get("assignments", fixture.assignmentId))!;
    const postId = await ctx.db.insert("posts", {
      campaignId: assignment.campaignId,
      submissionId,
      url: "https://x.com/creator/status/123",
      xPostId: "123",
      isActive: true,
      isVerified: true,
      firstVerifiedAt: FIRST_VERIFIED_AT,
      ...fields,
    });
    return { campaignId: assignment.campaignId, postId };
  });
  return { ...result, ...fixture, submissionId };
}

describe("campaign closure waiting period", () => {
  test("rejects closing one millisecond before 32 elapsed days and allows the exact boundary", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(FIRST_VERIFIED_AT);
    const t = convexTest(schema, modules);
    const fixture = await seedCampaignPost(t);
    const closeAvailableAt = FIRST_VERIFIED_AT + 32 * DAY;
    clock.mockReturnValue(closeAvailableAt - 1);

    await expect(
      t.run((ctx) => closeCampaign(ctx, fixture.campaignId, fixture.membership.companyId)),
    ).rejects.toMatchObject({
      data: { code: "invalid_state", reason: "campaign_close_too_early", closeAvailableAt },
    });
    expect((await t.run((ctx) => ctx.db.get("campaigns", fixture.campaignId)))?.status).toBe(
      "open",
    );

    clock.mockReturnValue(closeAvailableAt);
    expect(
      await t.run((ctx) => closeCampaign(ctx, fixture.campaignId, fixture.membership.companyId)),
    ).toMatchObject({ status: "closed", closedAt: closeAvailableAt });
  });

  test("uses the latest original verification in this campaign, including removed and replaced history", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(FIRST_VERIFIED_AT);
    const t = convexTest(schema, modules);
    const fixture = await seedCampaignPost(t);
    const other = await seedCampaign(t, { subject: "other-campaign", orgId: "org_other" });
    const latestFirstVerifiedAt = FIRST_VERIFIED_AT + 5 * DAY;
    await t.run(async (ctx) => {
      const post = (await ctx.db.get("posts", fixture.postId))!;
      const { _id: _id, _creationTime: _creationTime, ...fields } = post;
      await ctx.db.insert("posts", {
        ...fields,
        xPostId: "124",
        firstVerifiedAt: latestFirstVerifiedAt,
        isActive: false,
        isVerified: false,
        removedAt: latestFirstVerifiedAt + DAY,
      });
      // A replacement retains the original time rather than starting another 32 days.
      await ctx.db.insert("posts", {
        ...fields,
        xPostId: "125",
        firstVerifiedAt: latestFirstVerifiedAt,
      });
      await ctx.db.insert("posts", {
        ...fields,
        campaignId: other.campaignId,
        xPostId: "126",
        firstVerifiedAt: latestFirstVerifiedAt + 20 * DAY,
      });
    });
    const closeAvailableAt = latestFirstVerifiedAt + 32 * DAY;
    expect(await t.run((ctx) => getCampaignCloseEligibility(ctx, fixture.campaignId))).toEqual({
      closeAvailableAt,
      hasUnknownVerificationTime: false,
    });
    clock.mockReturnValue(FIRST_VERIFIED_AT + 32 * DAY);
    await expect(
      t.run((ctx) => closeCampaign(ctx, fixture.campaignId, fixture.membership.companyId)),
    ).rejects.toMatchObject({ data: { reason: "campaign_close_too_early", closeAvailableAt } });
    clock.mockReturnValue(closeAvailableAt);
    expect(
      await t.run((ctx) => closeCampaign(ctx, fixture.campaignId, fixture.membership.companyId)),
    ).toMatchObject({ status: "closed", closedAt: closeAvailableAt });
  });

  test.each([
    { isVerified: true, earningsTimingUnknown: undefined },
    { isVerified: false, earningsTimingUnknown: true },
  ])("fails closed for unknown original verification time: %j", async (fields) => {
    vi.spyOn(Date, "now").mockReturnValue(FIRST_VERIFIED_AT + 100 * DAY);
    const t = convexTest(schema, modules);
    const fixture = await seedCampaignPost(t, {
      ...fields,
      firstVerifiedAt: undefined,
      isActive: false,
      removedAt: FIRST_VERIFIED_AT,
    });
    expect(await t.run((ctx) => getCampaignCloseEligibility(ctx, fixture.campaignId))).toEqual({
      closeAvailableAt: null,
      hasUnknownVerificationTime: true,
    });
    await expect(
      t.run((ctx) => closeCampaign(ctx, fixture.campaignId, fixture.membership.companyId)),
    ).rejects.toMatchObject({ data: { reason: "campaign_verification_time_unknown" } });
    expect((await t.run((ctx) => ctx.db.get("campaigns", fixture.campaignId)))?.status).toBe(
      "open",
    );
  });

  test("keeps known timing visible even when another historical post has unknown timing", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedCampaignPost(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("posts", {
        campaignId: fixture.campaignId,
        submissionId: fixture.submissionId,
        url: "https://x.com/creator/status/127",
        xPostId: "127",
        isActive: false,
        isVerified: false,
        earningsTimingUnknown: true,
      });
    });
    expect(await t.run((ctx) => getCampaignCloseEligibility(ctx, fixture.campaignId))).toEqual({
      closeAvailableAt: FIRST_VERIFIED_AT + 32 * DAY,
      hasUnknownVerificationTime: true,
    });
  });

  test("never-verified posts and another campaign's history do not block closing", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedCampaignPost(t, { isVerified: false, firstVerifiedAt: undefined });
    const other = await seedCampaign(t, { subject: "other", orgId: "org_other" });
    await t.run(async (ctx) => {
      await ctx.db.insert("posts", {
        campaignId: other.campaignId,
        submissionId: fixture.submissionId,
        url: "https://x.com/creator/status/128",
        xPostId: "128",
        isActive: true,
        isVerified: true,
        earningsTimingUnknown: true,
      });
    });
    expect(await t.run((ctx) => getCampaignCloseEligibility(ctx, fixture.campaignId))).toEqual({
      closeAvailableAt: null,
      hasUnknownVerificationTime: false,
    });
    expect(
      await t.run((ctx) => closeCampaign(ctx, fixture.campaignId, fixture.membership.companyId)),
    ).toHaveProperty("status", "closed");
  });

  test("already-closed legacy campaigns remain unchanged even with unknown history", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedCampaignPost(t, { firstVerifiedAt: undefined });
    const before = await t.run(async (ctx) => {
      await ctx.db.patch("campaigns", fixture.campaignId, { status: "closed" });
      return await ctx.db.get("campaigns", fixture.campaignId);
    });
    expect(
      await t.run((ctx) => closeCampaign(ctx, fixture.campaignId, fixture.membership.companyId)),
    ).toEqual(before);
    expect(await t.run((ctx) => ctx.db.get("campaigns", fixture.campaignId))).toEqual(before);
  });
});
