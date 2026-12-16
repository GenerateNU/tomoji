/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Doc } from "../../_generated/dataModel";
import { closeCampaign } from "../../models/campaigns";
import schema from "../../schema";
import { seedOneSubmission, type TestConvex } from "../helpers";

const modules = import.meta.glob("../../**/*.ts");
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

describe("campaign closure preserves accepted work", () => {
  test("closes immediately with a recently verified post without changing its assignment or clock", async () => {
    vi.spyOn(Date, "now").mockReturnValue(FIRST_VERIFIED_AT);
    const t = convexTest(schema, modules);
    const fixture = await seedCampaignPost(t);
    const before = await t.run(async (ctx) => ({
      post: await ctx.db.get("posts", fixture.postId),
      assignment: await ctx.db.get("assignments", fixture.assignmentId),
    }));

    expect(
      await t.run((ctx) => closeCampaign(ctx, fixture.campaignId, fixture.membership.companyId)),
    ).toMatchObject({ status: "closed", closedAt: FIRST_VERIFIED_AT });
    expect(
      await t.run(async (ctx) => ({
        post: await ctx.db.get("posts", fixture.postId),
        assignment: await ctx.db.get("assignments", fixture.assignmentId),
      })),
    ).toEqual(before);
    expect(before.assignment).toHaveProperty("status", "active");
  });

  test.each([
    { isVerified: true, earningsTimingUnknown: undefined },
    { isVerified: false, earningsTimingUnknown: true },
  ])("allows closing with unknown verification history: %j", async (fields) => {
    vi.spyOn(Date, "now").mockReturnValue(FIRST_VERIFIED_AT);
    const t = convexTest(schema, modules);
    const fixture = await seedCampaignPost(t, {
      ...fields,
      firstVerifiedAt: undefined,
      isActive: false,
      removedAt: FIRST_VERIFIED_AT,
    });
    const post = await t.run((ctx) => ctx.db.get("posts", fixture.postId));

    expect(
      await t.run((ctx) => closeCampaign(ctx, fixture.campaignId, fixture.membership.companyId)),
    ).toMatchObject({ status: "closed", closedAt: FIRST_VERIFIED_AT });
    expect(await t.run((ctx) => ctx.db.get("posts", fixture.postId))).toEqual(post);
  });
});
