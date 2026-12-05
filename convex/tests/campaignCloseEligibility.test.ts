/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import { campaignArgs, expectApiError, seedCampaign, seedUser } from "./helpers";

const modules = import.meta.glob("../**/*.ts");

describe("campaigns.closeEligibility", () => {
  test("allows company members to read only timing for an owned campaign", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, asCompany } = await seedCampaign(t, { subject: "owner" });
    expect(await asCompany.query(api.campaigns.closeEligibility, { campaignId })).toEqual({
      closeAvailableAt: null,
      hasUnknownVerificationTime: false,
    });
  });

  test("rejects other companies and missing campaigns without disclosing timing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, asCompany } = await seedCampaign(t, { subject: "owner" });
    const asOther = await seedUser(t, {
      subject: "other",
      org: { id: "org_other", role: "admin" },
    });
    await expectApiError(
      () => asOther.query(api.campaigns.closeEligibility, { campaignId }),
      "not_found",
    );
    await t.run((ctx) => ctx.db.delete("campaigns", campaignId));
    await expectApiError(
      () => asCompany.query(api.campaigns.closeEligibility, { campaignId }),
      "not_found",
    );
  });

  test("rejects signed-out and creator callers", async () => {
    const t = convexTest(schema, modules);
    const { campaignId } = await seedCampaign(t, { subject: "owner" });
    const creator = await seedUser(t, { subject: "creator" });
    await expectApiError(
      () => t.query(api.campaigns.closeEligibility, { campaignId }),
      "not_authenticated",
    );
    await expectApiError(
      () => creator.query(api.campaigns.closeEligibility, { campaignId }),
      "forbidden",
    );
  });
});

describe("campaign dates are no longer editable", () => {
  test.each(["startsAt", "endsAt"] as const)("rejects %s on create and update", async (field) => {
    const t = convexTest(schema, modules);
    const { campaignId, asCompany } = await seedCampaign(t, { subject: "owner", role: "admin" });
    const date = Math.ceil(Date.now() / 1_800_000) * 1_800_000 + 86_400_000;
    const createArgs = { ...campaignArgs(), [field]: date };
    await expect(asCompany.mutation(api.campaigns.create, createArgs)).rejects.toThrow();
    const updateArgs = { campaignId, [field]: date };
    await expect(asCompany.mutation(api.campaigns.update, updateArgs)).rejects.toThrow();
  });
});
