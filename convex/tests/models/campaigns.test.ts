/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import type { WithoutSystemFields } from "convex/server";
import { describe, expect, test, vi } from "vitest";
import type { Doc, Id } from "../../_generated/dataModel";
import {
  closeCampaign,
  continuePausingCampaignOpportunities,
  createCampaign,
  listCampaigns,
  pauseCampaign,
  publishCampaign,
  removeCampaign,
  requireCampaign,
  resumeCampaign,
  updateCampaign,
} from "../../models/campaigns";
import { closeExpiredOpportunities } from "../../models/opportunities";
import schema from "../../schema";
import {
  expectApiError,
  campaignArgs,
  seedMembership,
  memberNotifications,
  seedCreatorId,
  type TestConvex,
} from "../helpers";

const modules = import.meta.glob("../../**/*.ts");

const HOUR = 60 * 60 * 1000;
const opportunityFields = {
  title: "Product launch post",
  description: "Introduce the moisturizer to your audience.",
  isGated: false,
  usesAiReviewDefault: false,
  maxSlots: 5,
  numFilledSlots: 0,
  deadline: 2000,
  fixedFeeCents: 1000,
  cpmRateCents: 100,
  paymentCapCents: 2000,
  contentRequirements: "Share your experience with the product.",
  reviewPolicy: "Disclose the sponsorship. No medical claims. Organic reposting only.",
};

/** Resolves shared membership fixtures into owner fields for raw campaign inserts. */
async function seedOwner(t: TestConvex, subject: string, orgId = "org_acme") {
  const { membership } = await seedMembership(t, subject, orgId);
  return { companyId: membership.companyId, createdBy: membership._id };
}

/** Composes shared brief defaults with raw state overrides, including invalid legacy data. */
function campaignDoc(
  owner: { companyId: Id<"companies">; createdBy: Id<"companyUsers"> },
  overrides: Partial<WithoutSystemFields<Doc<"campaigns">>> = {},
): WithoutSystemFields<Doc<"campaigns">> {
  return {
    ...owner,
    ...campaignArgs(),
    ...overrides,
  };
}

describe("requireCampaign", () => {
  test.each(["draft", "open", "paused", "closed"] as const)(
    "returns an owned campaign with status %s",
    async (status) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cg-owned");
      const doc = campaignDoc(owner, { status });
      const campaignId = await t.run(async (ctx) => await ctx.db.insert("campaigns", doc));

      const campaign = await t.run(
        async (ctx) => await requireCampaign(ctx, campaignId, owner.companyId),
      );

      expect(campaign).toMatchObject({ ...doc, _id: campaignId });
      expect(campaign.endsAt).toBeUndefined();
    },
  );

  test("throws not_found for a missing campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cg-missing");
    const campaignId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("campaigns", campaignDoc(owner));
      await ctx.db.delete("campaigns", id);
      return id;
    });

    await expect(
      t.run(async (ctx) => await requireCampaign(ctx, campaignId, owner.companyId)),
    ).rejects.toHaveProperty("data", { code: "not_found", message: "Not found", campaignId });
  });

  test("uses the same not_found error for another company's campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cg-owner", "org_acme");
    const other = await seedOwner(t, "cg-other", "org_other");
    const campaignId = await t.run(
      async (ctx) => await ctx.db.insert("campaigns", campaignDoc(owner)),
    );

    await expect(
      t.run(async (ctx) => await requireCampaign(ctx, campaignId, other.companyId)),
    ).rejects.toHaveProperty("data", { code: "not_found", message: "Not found", campaignId });
  });
});

describe("listCampaigns", () => {
  test("lists only the company's campaigns across all statuses, newest first", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cl-owner");
    const other = await seedOwner(t, "cl-other", "org_other");
    const campaignIds = await t.run(async (ctx) => {
      const ids: Id<"campaigns">[] = [];
      for (const status of ["open", "closed", "draft", "paused"] as const) {
        ids.push(await ctx.db.insert("campaigns", campaignDoc(owner, { status })));
        await ctx.db.insert("campaigns", campaignDoc(other, { status }));
      }
      return ids;
    });

    const result = await t.run(async (ctx) =>
      listCampaigns(ctx, owner.companyId, { paginationOpts: { cursor: null, numItems: 10 } }),
    );

    expect(result.page.map((campaign) => campaign._id)).toEqual(campaignIds.toReversed());
    expect(result.isDone).toBe(true);
  });

  test.each(["draft", "open", "paused", "closed"] as const)(
    "filters by %s within the company",
    async (status) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cl-filter-owner");
      const other = await seedOwner(t, "cl-filter-other", "org_other");
      const matchingIds = await t.run(async (ctx) => {
        const ids: Id<"campaigns">[] = [];
        for (const candidate of ["draft", "open", "paused", "closed"] as const) {
          const id = await ctx.db.insert("campaigns", campaignDoc(owner, { status: candidate }));
          if (candidate === status) ids.push(id);
        }
        await ctx.db.insert("campaigns", campaignDoc(other, { status }));
        return ids;
      });

      const result = await t.run(async (ctx) =>
        listCampaigns(ctx, owner.companyId, {
          status,
          paginationOpts: { cursor: null, numItems: 10 },
        }),
      );

      expect(result.page.map((campaign) => campaign._id)).toEqual(matchingIds);
      expect(result.isDone).toBe(true);
    },
  );

  test.each([undefined, "closed"] as const)(
    "returns a completed empty page when no campaigns match status %s",
    async (status) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cl-empty-owner");
      const other = await seedOwner(t, "cl-empty-other", "org_other");
      await t.run(async (ctx) => {
        await ctx.db.insert("campaigns", campaignDoc(other, { status: "closed" }));
        if (status !== undefined) await ctx.db.insert("campaigns", campaignDoc(owner));
      });

      const result = await t.run(async (ctx) =>
        listCampaigns(ctx, owner.companyId, {
          status,
          paginationOpts: { cursor: null, numItems: 2 },
        }),
      );

      expect(result.page).toEqual([]);
      expect(result.isDone).toBe(true);
    },
  );

  test.each([undefined, "open"] as const)(
    "pages through status %s without duplicates, omissions, or another company's campaigns",
    async (status) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cl-page-owner");
      const other = await seedOwner(t, "cl-page-other", "org_other");
      const matchingIds = await t.run(async (ctx) => {
        const ids: Id<"campaigns">[] = [];
        for (const candidate of ["open", "draft", "open", "paused", "open"] as const) {
          const id = await ctx.db.insert("campaigns", campaignDoc(owner, { status: candidate }));
          if (status === undefined || candidate === status) ids.push(id);
          await ctx.db.insert("campaigns", campaignDoc(other, { status: candidate }));
        }
        return ids.toReversed();
      });
      const receivedIds: Id<"campaigns">[] = [];
      let cursor: string | null = null;
      let isDone = false;

      for (let page = 0; page < 3 && !isDone; page++) {
        const result = await t.run(async (ctx) =>
          listCampaigns(ctx, owner.companyId, {
            status,
            paginationOpts: { cursor, numItems: 2 },
          }),
        );
        receivedIds.push(...result.page.map((campaign) => campaign._id));
        cursor = result.continueCursor;
        isDone = result.isDone;
      }

      expect(isDone).toBe(true);
      expect(receivedIds).toEqual(matchingIds);
    },
  );

  test("preserves the optional pagination read limit and continuation cursor", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cl-limit");
    const campaignIds = await t.run(async (ctx) => {
      const ids: Id<"campaigns">[] = [];
      for (let n = 0; n < 3; n++) {
        ids.push(await ctx.db.insert("campaigns", campaignDoc(owner)));
      }
      return ids.toReversed();
    });

    const first = await t.run(async (ctx) =>
      listCampaigns(ctx, owner.companyId, {
        paginationOpts: { cursor: null, numItems: 10, maximumRowsRead: 2 },
      }),
    );
    const second = await t.run(async (ctx) =>
      listCampaigns(ctx, owner.companyId, {
        paginationOpts: { cursor: first.continueCursor, numItems: 10 },
      }),
    );

    expect(first.page.map((campaign) => campaign._id)).toEqual(campaignIds.slice(0, 2));
    expect(first.isDone).toBe(false);
    expect(second.page.map((campaign) => campaign._id)).toEqual(campaignIds.slice(2));
    expect(second.isDone).toBe(true);
  });
});

describe("updateCampaign", () => {
  test.each(["draft", "open", "paused"] as const)(
    "ignores retired schedule dates when editing a legacy %s campaign",
    async (status) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "legacy-date-edit");
      const campaignId = await t.run((ctx) =>
        ctx.db.insert("campaigns", campaignDoc(owner, { status, startsAt: 2000, endsAt: 1001 })),
      );
      expect(
        await t.run((ctx) =>
          updateCampaign(ctx, campaignId, owner.companyId, { title: "Updated" }),
        ),
      ).toMatchObject({ status, title: "Updated", startsAt: 2000, endsAt: 1001 });
    },
  );

  test.each(["draft", "open", "paused"] as const)(
    "updates a %s campaign while preserving ownership and omitted fields",
    async (status) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cu-owner");
      const campaignId = await t.run(async (ctx) =>
        ctx.db.insert("campaigns", campaignDoc(owner, { status })),
      );
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      const result = await t.run(async (ctx) =>
        updateCampaign(ctx, campaignId, owner.companyId, {
          title: "  Updated title  ",
          budgetCents: 0,
        }),
      );

      const after = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));
      expect(after).toEqual({ ...before, title: "Updated title", budgetCents: 0 });
      expect(result).toStrictEqual(after);
    },
  );

  test.each([{ title: "Changed" }, {}, { title: "", budgetCents: -1 }])(
    "rejects a closed campaign update %j without changing it",
    async (fields) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cu-closed");
      const campaignId = await t.run(async (ctx) =>
        ctx.db.insert("campaigns", campaignDoc(owner, { status: "closed" })),
      );
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await expect(
        t.run(async (ctx) => updateCampaign(ctx, campaignId, owner.companyId, fields)),
      ).rejects.toMatchObject({
        data: { code: "invalid_state", reason: "campaign_closed" },
      });

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );

  test("trims each provided brief field while preserving internal whitespace", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cu-trim");
    const campaignId = await t.run(async (ctx) => ctx.db.insert("campaigns", campaignDoc(owner)));

    await t.run(async (ctx) =>
      updateCampaign(ctx, campaignId, owner.companyId, {
        title: "  Updated launch  ",
        description: "\nFirst paragraph.\n\nSecond paragraph.\n",
      }),
    );

    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toMatchObject({
      title: "Updated launch",
      description: "First paragraph.\n\nSecond paragraph.",
    });
  });

  test.each(["title", "description"] as const)(
    "rejects blank updates to %s without changing the campaign",
    async (field) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cu-blank");
      const campaignId = await t.run(async (ctx) => ctx.db.insert("campaigns", campaignDoc(owner)));
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      for (const value of ["", " \t\n "]) {
        await expect(
          t.run(async (ctx) =>
            updateCampaign(ctx, campaignId, owner.companyId, { budgetCents: 1, [field]: value }),
          ),
        ).rejects.toHaveProperty("data.reason", `campaign_${field}_blank`);
      }

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );

  test("does not revalidate omitted legacy brief fields", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cu-legacy");
    const campaignId = await t.run(async (ctx) =>
      ctx.db.insert(
        "campaigns",
        campaignDoc(owner, {
          title: "",
          description: "",
        }),
      ),
    );
    const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

    await t.run(async (ctx) =>
      updateCampaign(ctx, campaignId, owner.companyId, { budgetCents: 100 }),
    );

    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual({
      ...before,
      budgetCents: 100,
    });
  });

  test("accepts an empty update without changing any fields", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cu-empty");
    const campaignId = await t.run(async (ctx) => ctx.db.insert("campaigns", campaignDoc(owner)));
    const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

    const result = await t.run(async (ctx) => updateCampaign(ctx, campaignId, owner.companyId, {}));

    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    expect(result).toStrictEqual(before);
  });

  test.each(["missing", "foreign"] as const)(
    "rejects a %s campaign before checking its status or validating fields",
    async (kind) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cu-owner");
      const caller = await seedOwner(t, "cu-caller", "org_other");
      const campaignId = await t.run(async (ctx) => {
        const id = await ctx.db.insert("campaigns", campaignDoc(owner, { status: "closed" }));
        if (kind === "missing") await ctx.db.delete("campaigns", id);
        return id;
      });
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await expect(
        t.run(async (ctx) =>
          updateCampaign(ctx, campaignId, caller.companyId, { title: "", budgetCents: -1 }),
        ),
      ).rejects.toHaveProperty("data", { code: "not_found", message: "Not found", campaignId });

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );
});

describe("publishCampaign", () => {
  test("publishes without enforcing retired legacy schedule dates", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "legacy-date-publish");
    const campaignId = await t.run((ctx) =>
      ctx.db.insert(
        "campaigns",
        campaignDoc(owner, { status: "draft", startsAt: 2000, endsAt: 1001 }),
      ),
    );
    expect(await t.run((ctx) => publishCampaign(ctx, campaignId, owner.companyId))).toMatchObject({
      status: "open",
      startsAt: 2000,
      endsAt: 1001,
    });
  });

  test.each(["past", "future"] as const)(
    "publishes an empty draft with a %s start and no end, changing only status",
    async (start) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cp-owner");
      const campaignId = await t.run(async (ctx) =>
        ctx.db.insert(
          "campaigns",
          campaignDoc(owner, {
            status: "draft",
            startsAt: start === "past" ? 0 : Date.now() + HOUR,
            budgetCents: 0,
            title: "  Spring launch  ",
            description: "\nFirst paragraph.\n\nSecond paragraph.\n",
          }),
        ),
      );
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await t.run(async (ctx) => publishCampaign(ctx, campaignId, owner.companyId));

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual({
        ...before,
        status: "open",
      });
    },
  );

  test("preserves all existing opportunity statuses and details", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cp-opportunities");
    const { campaignId, opportunityIds } = await t.run(async (ctx) => {
      const campaignId = await ctx.db.insert("campaigns", campaignDoc(owner, { status: "draft" }));
      const opportunityIds: Id<"opportunities">[] = [];
      for (const status of ["draft", "open", "paused", "closed"] as const) {
        opportunityIds.push(
          await ctx.db.insert("opportunities", {
            ...opportunityFields,
            campaignId,
            companyId: owner.companyId,
            createdBy: owner.createdBy,
            status,
          }),
        );
      }
      return { campaignId, opportunityIds };
    });
    const before = await t.run(async (ctx) =>
      Promise.all(opportunityIds.map((id) => ctx.db.get("opportunities", id))),
    );

    await t.run(async (ctx) => publishCampaign(ctx, campaignId, owner.companyId));

    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
      "status",
      "open",
    );
    expect(
      await t.run(async (ctx) =>
        Promise.all(opportunityIds.map((id) => ctx.db.get("opportunities", id))),
      ),
    ).toEqual(before);
  });

  test.each(["open", "paused", "closed"] as const)(
    "rejects publishing a %s campaign without changing it",
    async (status) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cp-status");
      const campaignId = await t.run(async (ctx) =>
        ctx.db.insert("campaigns", campaignDoc(owner, { status })),
      );
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await expect(
        t.run(async (ctx) => publishCampaign(ctx, campaignId, owner.companyId)),
      ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "campaign_not_draft" } });

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );

  test.each(["title", "description"] as const)(
    "rejects a draft whose %s is blank without changing it",
    async (field) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cp-blank");
      const campaignId = await t.run(async (ctx) =>
        ctx.db.insert("campaigns", campaignDoc(owner, { status: "draft", [field]: " \t\n " })),
      );
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await expect(
        t.run(async (ctx) => publishCampaign(ctx, campaignId, owner.companyId)),
      ).rejects.toMatchObject({
        data: { code: "invalid_state", reason: `campaign_${field}_blank` },
      });

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );

  test.each([{ fields: { budgetCents: 0.5 }, reason: "invalid_budget" }])(
    "rejects an invalid stored draft with $reason",
    async ({ fields, reason }) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cp-invalid");
      const campaignId = await t.run(async (ctx) =>
        ctx.db.insert("campaigns", campaignDoc(owner, { status: "draft", ...fields })),
      );
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await expect(
        t.run(async (ctx) => publishCampaign(ctx, campaignId, owner.companyId)),
      ).rejects.toMatchObject({ data: { code: "invalid_state", reason } });

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );

  test.each(["missing", "foreign"] as const)(
    "rejects a %s campaign before inspecting its status or details",
    async (kind) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cp-owner");
      const caller = await seedOwner(t, "cp-caller", "org_other");
      const campaignId = await t.run(async (ctx) => {
        const id = await ctx.db.insert(
          "campaigns",
          campaignDoc(owner, { status: "closed", title: "" }),
        );
        if (kind === "missing") await ctx.db.delete("campaigns", id);
        return id;
      });
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await expect(
        t.run(async (ctx) => publishCampaign(ctx, campaignId, caller.companyId)),
      ).rejects.toHaveProperty("data", { code: "not_found", message: "Not found", campaignId });

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );
});

describe("pauseCampaign", () => {
  test("pauses only this campaign's open opportunities, preserving other states and assignment terms", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cpause-owner");
    const other = await seedOwner(t, "cpause-other", "org_other");
    const creatorId = await seedCreatorId(t, "cpause-creator");
    const { campaignId, opportunityIds, assignmentId, otherCampaignId, otherOpportunityId } =
      await t.run(async (ctx) => {
        const campaignId = await ctx.db.insert("campaigns", campaignDoc(owner));
        const opportunityIds: Id<"opportunities">[] = [];
        for (const status of ["draft", "open", "paused", "closed"] as const) {
          opportunityIds.push(
            await ctx.db.insert("opportunities", {
              ...opportunityFields,
              campaignId,
              companyId: owner.companyId,
              createdBy: owner.createdBy,
              status,
            }),
          );
        }
        const assignmentId = await ctx.db.insert("assignments", {
          companyId: owner.companyId,
          campaignId,
          opportunityId: opportunityIds[1],
          creatorId,
          fixedFeeCents: 1500,
          cpmRateCents: 200,
          paymentCapCents: 3000,
          usesAiReview: false,
          status: "active",
        });
        const otherCampaignId = await ctx.db.insert("campaigns", campaignDoc(other));
        const otherOpportunityId = await ctx.db.insert("opportunities", {
          ...opportunityFields,
          campaignId: otherCampaignId,
          companyId: other.companyId,
          createdBy: other.createdBy,
          status: "open",
        });
        return { campaignId, opportunityIds, assignmentId, otherCampaignId, otherOpportunityId };
      });
    const before = await t.run(async (ctx) => ({
      campaign: await ctx.db.get("campaigns", campaignId),
      opportunities: await Promise.all(opportunityIds.map((id) => ctx.db.get("opportunities", id))),
      assignment: await ctx.db.get("assignments", assignmentId),
      otherCampaign: await ctx.db.get("campaigns", otherCampaignId),
      otherOpportunity: await ctx.db.get("opportunities", otherOpportunityId),
    }));

    const paused = await t.run(async (ctx) => pauseCampaign(ctx, campaignId, owner.companyId));
    expect(paused).toStrictEqual(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId)));
    expect(paused).toHaveProperty("isPausingOpportunities", false);

    expect(
      await t.run(async (ctx) => ({
        campaign: await ctx.db.get("campaigns", campaignId),
        opportunities: await Promise.all(
          opportunityIds.map((id) => ctx.db.get("opportunities", id)),
        ),
        assignment: await ctx.db.get("assignments", assignmentId),
        otherCampaign: await ctx.db.get("campaigns", otherCampaignId),
        otherOpportunity: await ctx.db.get("opportunities", otherOpportunityId),
      })),
    ).toEqual({
      ...before,
      campaign: { ...before.campaign, status: "paused", isPausingOpportunities: false },
      opportunities: before.opportunities.map((opportunity) =>
        opportunity?.status === "open" ? { ...opportunity, status: "paused" } : opportunity,
      ),
    });
  });

  test.each([50, 51])(
    "pauses %i opportunities in bounded batches and allows resume only once the cascade finishes",
    async (count) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cpause-batch");
      const { campaignId, opportunityIds } = await t.run(async (ctx) => {
        const campaignId = await ctx.db.insert("campaigns", campaignDoc(owner));
        const opportunityIds: Id<"opportunities">[] = [];
        for (let i = 0; i < count; i++) {
          opportunityIds.push(
            await ctx.db.insert("opportunities", {
              ...opportunityFields,
              campaignId,
              companyId: owner.companyId,
              createdBy: owner.createdBy,
              status: "open",
            }),
          );
        }
        return { campaignId, opportunityIds };
      });
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      const paused = await t.run(async (ctx) => pauseCampaign(ctx, campaignId, owner.companyId));

      const afterFirst = await t.run(async (ctx) => ({
        campaign: await ctx.db.get("campaigns", campaignId),
        opportunities: await Promise.all(
          opportunityIds.map((id) => ctx.db.get("opportunities", id)),
        ),
      }));
      expect(afterFirst.campaign).toEqual({
        ...before,
        status: "paused",
        isPausingOpportunities: count > 50,
      });
      expect(paused).toStrictEqual(afterFirst.campaign);
      expect(afterFirst.opportunities.map((opportunity) => opportunity?.status)).toEqual(
        opportunityIds.map((_, index) => (index < 50 ? "paused" : "open")),
      );
      if (count > 50) {
        await expect(
          t.run(async (ctx) => resumeCampaign(ctx, campaignId, owner.companyId)),
        ).rejects.toMatchObject({
          data: { code: "invalid_state", reason: "campaign_pause_in_progress" },
        });
        expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(
          afterFirst.campaign,
        );
      }

      expect(
        await t.run(async (ctx) => continuePausingCampaignOpportunities(ctx, campaignId)),
      ).toBe(false);
      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual({
        ...before,
        status: "paused",
        isPausingOpportunities: false,
      });

      await t.run(async (ctx) => resumeCampaign(ctx, campaignId, owner.companyId));

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual({
        ...before,
        isPausingOpportunities: false,
      });
      expect(
        await t.run(async (ctx) =>
          Promise.all(opportunityIds.map((id) => ctx.db.get("opportunities", id))),
        ),
      ).toEqual(
        afterFirst.opportunities.map((opportunity) => ({ ...opportunity, status: "paused" })),
      );
    },
  );

  test("allows pausing an open campaign without revalidating legacy details", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cpause-legacy");
    const campaignId = await t.run(async (ctx) =>
      ctx.db.insert(
        "campaigns",
        campaignDoc(owner, { title: "", budgetCents: -1, startsAt: 2000, endsAt: 1000 }),
      ),
    );
    const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

    await t.run(async (ctx) => pauseCampaign(ctx, campaignId, owner.companyId));

    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual({
      ...before,
      status: "paused",
      isPausingOpportunities: false,
    });
  });

  test.each(["draft", "paused", "closed"] as const)(
    "rejects pausing a %s campaign without changing it",
    async (status) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cpause-status");
      const campaignId = await t.run(async (ctx) =>
        ctx.db.insert("campaigns", campaignDoc(owner, { status })),
      );
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await expect(
        t.run(async (ctx) => pauseCampaign(ctx, campaignId, owner.companyId)),
      ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "campaign_not_open" } });

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );

  test.each(["missing", "foreign"] as const)(
    "rejects a %s campaign before inspecting its status",
    async (kind) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cpause-owner");
      const caller = await seedOwner(t, "cpause-caller", "org_other");
      const campaignId = await t.run(async (ctx) => {
        const id = await ctx.db.insert("campaigns", campaignDoc(owner, { status: "closed" }));
        if (kind === "missing") await ctx.db.delete("campaigns", id);
        return id;
      });
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await expect(
        t.run(async (ctx) => pauseCampaign(ctx, campaignId, caller.companyId)),
      ).rejects.toHaveProperty("data", { code: "not_found", message: "Not found", campaignId });

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );
});

describe("continuePausingCampaignOpportunities", () => {
  test("does not reopen opportunities that expire between pause batches", async () => {
    const cutoff = Date.UTC(2026, 9, 1, 12);
    const clock = vi.spyOn(Date, "now").mockReturnValue(cutoff - 1);
    try {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cpause-expiry");
      const { campaignId, opportunityIds } = await t.run(async (ctx) => {
        const campaignId = await ctx.db.insert(
          "campaigns",
          campaignDoc(owner, { startsAt: cutoff - HOUR }),
        );
        const opportunityIds: Id<"opportunities">[] = [];
        for (let i = 0; i < 52; i++) {
          opportunityIds.push(
            await ctx.db.insert("opportunities", {
              ...opportunityFields,
              campaignId,
              companyId: owner.companyId,
              createdBy: owner.createdBy,
              status: "open",
              deadline: i === 50 ? cutoff : cutoff + HOUR,
            }),
          );
        }
        return { campaignId, opportunityIds };
      });

      expect(
        await t.run(async (ctx) => pauseCampaign(ctx, campaignId, owner.companyId)),
      ).toHaveProperty("isPausingOpportunities", true);
      const afterFirst = await t.run(async (ctx) =>
        Promise.all(opportunityIds.map((id) => ctx.db.get("opportunities", id))),
      );
      expect(afterFirst.map((opportunity) => opportunity?.status)).toEqual(
        opportunityIds.map((_, index) => (index < 50 ? "paused" : "open")),
      );

      clock.mockReturnValue(cutoff);
      expect((await t.run(async (ctx) => closeExpiredOpportunities(ctx))).hasMore).toBe(false);
      expect(await t.run(async (ctx) => ctx.db.get("opportunities", opportunityIds[50]))).toEqual({
        ...afterFirst[50],
        status: "closed",
      });

      expect(
        await t.run(async (ctx) => continuePausingCampaignOpportunities(ctx, campaignId)),
      ).toBe(false);

      const campaign = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));
      expect(campaign).toHaveProperty("status", "paused");
      expect(campaign).toHaveProperty("isPausingOpportunities", false);
      expect(
        await t.run(async (ctx) =>
          Promise.all(opportunityIds.map((id) => ctx.db.get("opportunities", id))),
        ),
      ).toEqual(
        afterFirst.map((opportunity, index) => ({
          ...opportunity,
          status: index === 50 ? "closed" : "paused",
        })),
      );
    } finally {
      clock.mockRestore();
    }
  });

  test("finishes a flagged cascade after the campaign closes", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cpause-closed");
    const campaignId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("campaigns", campaignDoc(owner));
      for (let i = 0; i < 51; i++) {
        await ctx.db.insert("opportunities", {
          ...opportunityFields,
          campaignId: id,
          companyId: owner.companyId,
          createdBy: owner.createdBy,
          status: "open",
        });
      }
      return id;
    });
    expect(
      await t.run(async (ctx) => pauseCampaign(ctx, campaignId, owner.companyId)),
    ).toHaveProperty("isPausingOpportunities", true);
    await t.run(async (ctx) => closeCampaign(ctx, campaignId, owner.companyId));

    expect(await t.run(async (ctx) => continuePausingCampaignOpportunities(ctx, campaignId))).toBe(
      false,
    );

    const campaign = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));
    expect(campaign).toHaveProperty("status", "closed");
    expect(campaign).toHaveProperty("isPausingOpportunities", false);
    const opportunities = await t.run(async (ctx) =>
      ctx.db
        .query("opportunities")
        .withIndex("by_campaignId_and_status", (q) => q.eq("campaignId", campaignId))
        .take(51),
    );
    expect(opportunities).toHaveLength(51);
    expect(opportunities.every((opportunity) => opportunity.status === "paused")).toBe(true);
  });

  test.each(["missing", "unflagged", "explicit false"] as const)(
    "does nothing for a %s campaign even when an open opportunity exists",
    async (kind) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cpause-noop");
      const { campaignId, opportunityId } = await t.run(async (ctx) => {
        const campaignId = await ctx.db.insert(
          "campaigns",
          campaignDoc(owner, {
            status: "paused",
            ...(kind === "explicit false" ? { isPausingOpportunities: false } : {}),
          }),
        );
        const opportunityId = await ctx.db.insert("opportunities", {
          ...opportunityFields,
          campaignId,
          companyId: owner.companyId,
          createdBy: owner.createdBy,
          status: "open",
        });
        if (kind === "missing") await ctx.db.delete("campaigns", campaignId);
        return { campaignId, opportunityId };
      });
      const before = await t.run(async (ctx) => ({
        campaign: await ctx.db.get("campaigns", campaignId),
        opportunity: await ctx.db.get("opportunities", opportunityId),
      }));

      expect(
        await t.run(async (ctx) => continuePausingCampaignOpportunities(ctx, campaignId)),
      ).toBe(false);

      expect(
        await t.run(async (ctx) => ({
          campaign: await ctx.db.get("campaigns", campaignId),
          opportunity: await ctx.db.get("opportunities", opportunityId),
        })),
      ).toEqual(before);
    },
  );
});

describe("resumeCampaign", () => {
  test("resumes without enforcing retired legacy schedule dates", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "legacy-date-resume");
    const campaignId = await t.run((ctx) =>
      ctx.db.insert(
        "campaigns",
        campaignDoc(owner, { status: "paused", startsAt: 2000, endsAt: 1001 }),
      ),
    );
    expect(await t.run((ctx) => resumeCampaign(ctx, campaignId, owner.companyId))).toMatchObject({
      status: "open",
      startsAt: 2000,
      endsAt: 1001,
    });
  });

  test.each(["past", "future"] as const)(
    "resumes a paused campaign with a %s start and no end, changing only status",
    async (start) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cres-owner");
      const campaignId = await t.run(async (ctx) =>
        ctx.db.insert(
          "campaigns",
          campaignDoc(owner, {
            status: "paused",
            startsAt: start === "past" ? 0 : Date.now() + HOUR,
            title: "  Original title  ",
            description: "\nOriginal paragraph.\n\nAnother paragraph.\n",
          }),
        ),
      );
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await t.run(async (ctx) => resumeCampaign(ctx, campaignId, owner.companyId));

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual({
        ...before,
        status: "open",
      });
    },
  );

  test("preserves every opportunity status and the existing assignment", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cres-children");
    const creatorId = await seedCreatorId(t, "cres-creator");
    const { campaignId, opportunityIds, assignmentId } = await t.run(async (ctx) => {
      const campaignId = await ctx.db.insert("campaigns", campaignDoc(owner, { status: "paused" }));
      const opportunityIds: Id<"opportunities">[] = [];
      for (const status of ["draft", "open", "paused", "closed"] as const) {
        opportunityIds.push(
          await ctx.db.insert("opportunities", {
            ...opportunityFields,
            campaignId,
            companyId: owner.companyId,
            createdBy: owner.createdBy,
            status,
          }),
        );
      }
      const assignmentId = await ctx.db.insert("assignments", {
        companyId: owner.companyId,
        campaignId,
        opportunityId: opportunityIds[1],
        creatorId,
        fixedFeeCents: 1500,
        cpmRateCents: 200,
        paymentCapCents: 3000,
        usesAiReview: false,
        status: "active",
      });
      return { campaignId, opportunityIds, assignmentId };
    });
    const before = await t.run(async (ctx) => ({
      campaign: await ctx.db.get("campaigns", campaignId),
      opportunities: await Promise.all(opportunityIds.map((id) => ctx.db.get("opportunities", id))),
      assignment: await ctx.db.get("assignments", assignmentId),
    }));

    await t.run(async (ctx) => resumeCampaign(ctx, campaignId, owner.companyId));

    expect(
      await t.run(async (ctx) => ({
        campaign: await ctx.db.get("campaigns", campaignId),
        opportunities: await Promise.all(
          opportunityIds.map((id) => ctx.db.get("opportunities", id)),
        ),
        assignment: await ctx.db.get("assignments", assignmentId),
      })),
    ).toEqual({ ...before, campaign: { ...before.campaign, status: "open" } });
  });

  test.each(["draft", "open", "closed"] as const)(
    "rejects resuming a %s campaign without changing it",
    async (status) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cres-status");
      const campaignId = await t.run(async (ctx) =>
        ctx.db.insert("campaigns", campaignDoc(owner, { status })),
      );
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await expect(
        t.run(async (ctx) => resumeCampaign(ctx, campaignId, owner.companyId)),
      ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "campaign_not_paused" } });

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );

  test.each([
    { fields: { title: " \t\n " }, reason: "campaign_title_blank" },
    { fields: { budgetCents: 0.5 }, reason: "invalid_budget" },
  ])("rejects invalid paused campaign details with $reason", async ({ fields, reason }) => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cres-invalid");
    const campaignId = await t.run(async (ctx) =>
      ctx.db.insert("campaigns", campaignDoc(owner, { status: "paused", ...fields })),
    );
    const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

    await expect(
      t.run(async (ctx) => resumeCampaign(ctx, campaignId, owner.companyId)),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason } });

    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
  });

  test.each(["missing", "foreign"] as const)(
    "rejects a %s campaign before inspecting its status or details",
    async (kind) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cres-owner");
      const caller = await seedOwner(t, "cres-caller", "org_other");
      const campaignId = await t.run(async (ctx) => {
        const id = await ctx.db.insert(
          "campaigns",
          campaignDoc(owner, { status: "closed", title: "" }),
        );
        if (kind === "missing") await ctx.db.delete("campaigns", id);
        return id;
      });
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await expect(
        t.run(async (ctx) => resumeCampaign(ctx, campaignId, caller.companyId)),
      ).rejects.toHaveProperty("data", { code: "not_found", message: "Not found", campaignId });

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );
});

describe("closeCampaign", () => {
  test.each(["draft", "open", "paused"] as const)(
    "closes a %s campaign without changing its details or ownership",
    async (status) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cclose-owner");
      const campaignId = await t.run(async (ctx) =>
        ctx.db.insert("campaigns", campaignDoc(owner, { status, title: "  Original title  " })),
      );
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await t.run(async (ctx) => closeCampaign(ctx, campaignId, owner.companyId));

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual({
        ...before,
        status: "closed",
        closedAt: expect.any(Number),
      });
    },
  );

  test("preserves all opportunity statuses and the active assignment", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cclose-children");
    const creatorId = await seedCreatorId(t, "cclose-creator");
    const { campaignId, opportunityIds, assignmentId } = await t.run(async (ctx) => {
      const campaignId = await ctx.db.insert("campaigns", campaignDoc(owner));
      const opportunityIds: Id<"opportunities">[] = [];
      for (const status of ["draft", "open", "paused", "closed"] as const) {
        opportunityIds.push(
          await ctx.db.insert("opportunities", {
            ...opportunityFields,
            campaignId,
            companyId: owner.companyId,
            createdBy: owner.createdBy,
            status,
          }),
        );
      }
      const assignmentId = await ctx.db.insert("assignments", {
        companyId: owner.companyId,
        campaignId,
        opportunityId: opportunityIds[1],
        creatorId,
        fixedFeeCents: 1500,
        cpmRateCents: 200,
        paymentCapCents: 3000,
        usesAiReview: false,
        status: "active",
      });
      return { campaignId, opportunityIds, assignmentId };
    });
    const before = await t.run(async (ctx) => ({
      campaign: await ctx.db.get("campaigns", campaignId),
      opportunities: await Promise.all(opportunityIds.map((id) => ctx.db.get("opportunities", id))),
      assignment: await ctx.db.get("assignments", assignmentId),
    }));

    await t.run(async (ctx) => closeCampaign(ctx, campaignId, owner.companyId));

    expect(
      await t.run(async (ctx) => ({
        campaign: await ctx.db.get("campaigns", campaignId),
        opportunities: await Promise.all(
          opportunityIds.map((id) => ctx.db.get("opportunities", id)),
        ),
        assignment: await ctx.db.get("assignments", assignmentId),
      })),
    ).toEqual({
      ...before,
      campaign: { ...before.campaign, status: "closed", closedAt: expect.any(Number) },
    });
  });

  test("closing an already closed campaign succeeds without further changes", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cclose-repeat");
    const campaignId = await t.run(async (ctx) => ctx.db.insert("campaigns", campaignDoc(owner)));
    await t.run(async (ctx) => closeCampaign(ctx, campaignId, owner.companyId));
    const closed = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

    await t.run(async (ctx) => closeCampaign(ctx, campaignId, owner.companyId));

    expect(closed?.status).toBe("closed");
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(closed);
  });

  test("stores the first manual close time and never invents one for legacy closed campaigns", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "close-clock-owner");
    const campaignId = await t.run((ctx) => ctx.db.insert("campaigns", campaignDoc(owner)));
    const legacyId = await t.run((ctx) =>
      ctx.db.insert("campaigns", campaignDoc(owner, { status: "closed" })),
    );
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    try {
      expect(await t.run((ctx) => closeCampaign(ctx, campaignId, owner.companyId))).toHaveProperty(
        "closedAt",
        1_800_000_000_000,
      );
      clock.mockReturnValue(1_800_001_000_000);
      expect(await t.run((ctx) => closeCampaign(ctx, campaignId, owner.companyId))).toHaveProperty(
        "closedAt",
        1_800_000_000_000,
      );
      expect(
        await t.run((ctx) => closeCampaign(ctx, legacyId, owner.companyId)),
      ).not.toHaveProperty("closedAt");
    } finally {
      clock.mockRestore();
    }
  });

  test("can close an expired campaign with invalid legacy details", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cclose-legacy");
    const campaignId = await t.run(async (ctx) =>
      ctx.db.insert(
        "campaigns",
        campaignDoc(owner, { title: "", budgetCents: -1, startsAt: 2000, endsAt: 1000 }),
      ),
    );
    const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

    await t.run(async (ctx) => closeCampaign(ctx, campaignId, owner.companyId));

    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual({
      ...before,
      status: "closed",
      closedAt: expect.any(Number),
    });
  });

  test.each(["missing", "foreign-open", "foreign-closed"] as const)(
    "rejects a %s campaign before deciding whether it is already closed",
    async (kind) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cclose-owner");
      const caller = await seedOwner(t, "cclose-caller", "org_other");
      const campaignId = await t.run(async (ctx) => {
        const id = await ctx.db.insert(
          "campaigns",
          campaignDoc(owner, { status: kind === "foreign-open" ? "open" : "closed" }),
        );
        if (kind === "missing") await ctx.db.delete("campaigns", id);
        return id;
      });
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await expect(
        t.run(async (ctx) => closeCampaign(ctx, campaignId, caller.companyId)),
      ).rejects.toHaveProperty("data", { code: "not_found", message: "Not found", campaignId });

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );
});

describe("removeCampaign", () => {
  test("removes an empty draft while preserving another campaign and its opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "cr-owner");
    const { campaignId, otherCampaignId, opportunityId } = await t.run(async (ctx) => {
      const campaignId = await ctx.db.insert("campaigns", campaignDoc(owner, { status: "draft" }));
      const otherCampaignId = await ctx.db.insert("campaigns", campaignDoc(owner));
      const opportunityId = await ctx.db.insert("opportunities", {
        ...opportunityFields,
        campaignId: otherCampaignId,
        companyId: owner.companyId,
        createdBy: owner.createdBy,
        status: "open",
      });
      return { campaignId, otherCampaignId, opportunityId };
    });
    const before = await t.run(async (ctx) => ({
      otherCampaign: await ctx.db.get("campaigns", otherCampaignId),
      opportunity: await ctx.db.get("opportunities", opportunityId),
    }));

    await t.run(async (ctx) => removeCampaign(ctx, campaignId, owner.companyId));

    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toBeNull();
    expect(
      await t.run(async (ctx) => ({
        otherCampaign: await ctx.db.get("campaigns", otherCampaignId),
        opportunity: await ctx.db.get("opportunities", opportunityId),
      })),
    ).toEqual(before);
  });

  test.each(["open", "paused", "closed"] as const)(
    "rejects removal of a %s campaign even without opportunities",
    async (status) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cr-status");
      const campaignId = await t.run(async (ctx) =>
        ctx.db.insert("campaigns", campaignDoc(owner, { status })),
      );
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await expect(
        t.run(async (ctx) => removeCampaign(ctx, campaignId, owner.companyId)),
      ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "campaign_not_draft" } });

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );

  test.each(["draft", "open", "paused", "closed"] as const)(
    "rejects removal when a %s opportunity exists and preserves both records",
    async (status) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cr-child");
      const { campaignId, opportunityId } = await t.run(async (ctx) => {
        const campaignId = await ctx.db.insert(
          "campaigns",
          campaignDoc(owner, { status: "draft" }),
        );
        const opportunityId = await ctx.db.insert("opportunities", {
          ...opportunityFields,
          campaignId,
          companyId: owner.companyId,
          createdBy: owner.createdBy,
          status,
        });
        return { campaignId, opportunityId };
      });
      const before = await t.run(async (ctx) => ({
        campaign: await ctx.db.get("campaigns", campaignId),
        opportunity: await ctx.db.get("opportunities", opportunityId),
      }));

      await expect(
        t.run(async (ctx) => removeCampaign(ctx, campaignId, owner.companyId)),
      ).rejects.toMatchObject({
        data: { code: "invalid_state", reason: "campaign_has_opportunities" },
      });

      expect(
        await t.run(async (ctx) => ({
          campaign: await ctx.db.get("campaigns", campaignId),
          opportunity: await ctx.db.get("opportunities", opportunityId),
        })),
      ).toEqual(before);
    },
  );

  test.each(["missing", "foreign"] as const)(
    "rejects a %s campaign before checking its state",
    async (kind) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "cr-owner");
      const caller = await seedOwner(t, "cr-caller", "org_other");
      const campaignId = await t.run(async (ctx) => {
        const id = await ctx.db.insert("campaigns", campaignDoc(owner, { status: "open" }));
        if (kind === "missing") await ctx.db.delete("campaigns", id);
        return id;
      });
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      await expect(
        t.run(async (ctx) => removeCampaign(ctx, campaignId, caller.companyId)),
      ).rejects.toHaveProperty("data", { code: "not_found", message: "Not found", campaignId });

      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );
});

describe("createCampaign", () => {
  test.each(["title", "description"] as const)(
    "rejects blank %s in drafts and open campaigns without writing",
    async (field) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "ca-blank");

      for (const status of ["draft", "open"] as const) {
        for (const value of ["", " \t\n "]) {
          const doc = campaignDoc(owner, { status, [field]: value });

          await expect(t.run(async (ctx) => await createCampaign(ctx, doc))).rejects.toMatchObject({
            data: { code: "invalid_state", reason: `campaign_${field}_blank` },
          });
        }
      }
      expect(await t.run(async (ctx) => await ctx.db.query("campaigns").first())).toBeNull();
    },
  );

  test("trims brief fields while preserving internal whitespace", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "ca-trim");
    const doc = campaignDoc(owner, {
      title: "  Spring launch  ",
      description: "\nFirst paragraph.\n\nSecond paragraph.\n",
    });

    const id = await t.run(async (ctx) => await createCampaign(ctx, doc));
    const stored = await t.run(async (ctx) => await ctx.db.get("campaigns", id));

    expect(stored).toMatchObject({
      title: "Spring launch",
      description: "First paragraph.\n\nSecond paragraph.",
    });
  });

  test("stores the campaign brief and budget without dates", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "ca1");
    const doc = campaignDoc(owner);

    const id = await t.run(async (ctx) => await createCampaign(ctx, doc));
    const stored = await t.run(async (ctx) => await ctx.db.get("campaigns", id));

    expect(stored).toMatchObject(doc);
    expect(stored?.endsAt).toBeUndefined();
    expect(stored?.startsAt).toBeUndefined();
  });

  test("allows a campaign with a zero budget", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, "ca3");
    const doc = campaignDoc(owner, { budgetCents: 0 });

    const id = await t.run(async (ctx) => await createCampaign(ctx, doc));
    const stored = await t.run(async (ctx) => await ctx.db.get("campaigns", id));

    expect(stored).toMatchObject(doc);
  });

  test.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid budget %s without writing a campaign",
    async (budgetCents) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, "ca5");
      const doc = campaignDoc(owner, { budgetCents });

      await expectApiError(
        () => t.run(async (ctx) => await createCampaign(ctx, doc)),
        "invalid_state",
      );

      const campaigns = await t.run(async (ctx) => await ctx.db.query("campaigns").collect());
      expect(campaigns).toHaveLength(0);
    },
  );

  test.each(["draft", "open"] as const)("creates a campaign with status %s", async (status) => {
    const t = convexTest(schema, modules);
    const owner = await seedOwner(t, `ca-status-ok-${status}`);
    const doc = campaignDoc(owner, { status });

    const id = await t.run(async (ctx) => await createCampaign(ctx, doc));
    const stored = await t.run(async (ctx) => await ctx.db.get("campaigns", id));

    expect(stored?.status).toBe(status);
  });

  test.each(["paused", "closed"] as const)(
    "rejects status %s without writing a campaign",
    async (status) => {
      const t = convexTest(schema, modules);
      const owner = await seedOwner(t, `ca-status-bad-${status}`);
      const doc = campaignDoc(owner, { status });

      await expect(t.run(async (ctx) => await createCampaign(ctx, doc))).rejects.toMatchObject({
        data: { code: "invalid_state", reason: "invalid_status" },
      });

      const campaigns = await t.run(async (ctx) => await ctx.db.query("campaigns").collect());
      expect(campaigns).toHaveLength(0);
    },
  );
});

describe("notifications", () => {
  async function seedEndedCampaign(t: TestConvex) {
    const owner = await seedOwner(t, "notify-owner");
    const campaignId = await t.run(
      async (ctx) =>
        await ctx.db.insert(
          "campaigns",
          campaignDoc(owner, { startsAt: Date.now() - 2 * HOUR, endsAt: Date.now() - 1 }),
        ),
    );
    const membership = await t.run(
      async (ctx) => await ctx.db.get("companyUsers", owner.createdBy),
    );
    if (membership === null) throw new Error("expected seeded membership");
    return { owner, campaignId, membership };
  }

  test("closing it manually sends nothing", async () => {
    const t = convexTest(schema, modules);
    const { owner, campaignId, membership } = await seedEndedCampaign(t);

    await t.run(async (ctx) => await closeCampaign(ctx, campaignId, owner.companyId));

    expect(await memberNotifications(t, membership)).toEqual([]);
  });
});
