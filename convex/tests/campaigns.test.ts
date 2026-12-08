/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { companyContext } from "../lib/functions";
import { CAMPAIGN_COUNT_CAP, createCampaign } from "../models/campaigns";
import { getCompanyByWorkosId } from "../models/companies";
import { getCompanyUser } from "../models/companyUsers";
import { getUserByWorkosId, upsertUser } from "../models/users";
import schema from "../schema";
import {
  expectApiError,
  campaignArgs,
  opportunityArgs,
  seedAssignmentFixture,
  seedOperator,
  seedPayout,
  seedPost,
  seedSavedCardForOrg,
  seedUser,
  workosIdentity,
  type TestConvex,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

const HOUR = 60 * 60 * 1000;
const firstPage = { paginationOpts: { cursor: null, numItems: 10 } };
async function seedOrphanedCompanyUser(t: TestConvex, subject: string, orgId: string) {
  await t.run(async (ctx) => {
    await upsertUser(ctx, {
      workosId: subject,
      email: `${subject}@example.com`,
      firstName: "Test",
    });
    const user = await getUserByWorkosId(ctx, subject);
    await ctx.db.patch("users", user!._id, { role: "company" });
  });
  return t.withIdentity(workosIdentity({ subject, org_id: orgId }));
}

describe("campaigns.get", () => {
  test.each(["admin", "member"] as const)(
    "lets a company %s read a campaign created by a teammate",
    async (role) => {
      const t = convexTest(schema, modules);
      const asAuthor = await seedUser(t, {
        subject: "cg-author",
        org: { id: "org_acme", role: "admin" },
      });
      const asTeammate = await seedUser(t, {
        subject: "cg-teammate",
        org: { id: "org_acme", role },
      });
      const campaignId = await asAuthor.mutation(
        api.campaigns.create,
        campaignArgs({ endsAt: Math.floor(Date.now() / HOUR) * HOUR + 2 * HOUR }),
      );

      const campaign = await asTeammate.query(api.campaigns.get, { campaignId });
      const stored = await t.run(async (ctx) => await ctx.db.get("campaigns", campaignId));

      expect(campaign).toEqual(stored);
    },
  );

  test("rejects access to another company's campaign", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cg-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "cg-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());

    await expectApiError(() => asOther.query(api.campaigns.get, { campaignId }), "not_found");
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cg-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());

    await expectApiError(() => t.query(api.campaigns.get, { campaignId }), "not_authenticated");
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cg-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asCreator = await seedUser(t, { subject: "cg-creator" });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());

    await expectApiError(() => asCreator.query(api.campaigns.get, { campaignId }), "forbidden");
  });

  test("rejects a caller whose token claims the campaign's org without membership", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cg-owner",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, { subject: "cg-outsider", org: { id: "org_other", role: "admin" } });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    const asWrongOrg = t.withIdentity(
      workosIdentity({ subject: "cg-outsider", org_id: "org_acme" }),
    );

    await expectApiError(() => asWrongOrg.query(api.campaigns.get, { campaignId }), "forbidden");
  });
});

describe("campaigns.list", () => {
  test.each(["admin", "member"] as const)(
    "lets a company %s list and filter their teammates' campaigns",
    async (role) => {
      const t = convexTest(schema, modules);
      const asAuthor = await seedUser(t, {
        subject: "cl-author",
        org: { id: "org_acme", role: "admin" },
      });
      const asTeammate = await seedUser(t, {
        subject: "cl-teammate",
        org: { id: "org_acme", role },
      });
      const asOther = await seedUser(t, {
        subject: "cl-other",
        org: { id: "org_other", role: "admin" },
      });
      const openId = await asAuthor.mutation(api.campaigns.create, campaignArgs());
      await asOther.mutation(api.campaigns.create, campaignArgs());
      const draftId = await asAuthor.mutation(
        api.campaigns.create,
        campaignArgs({ status: "draft" }),
      );

      const all = await asTeammate.query(api.campaigns.list, firstPage);
      const open = await asTeammate.query(api.campaigns.list, { ...firstPage, status: "open" });

      expect(all.page.map((campaign) => campaign._id)).toEqual([draftId, openId]);
      expect(all.isDone).toBe(true);
      expect(open.page.map((campaign) => campaign._id)).toEqual([openId]);
    },
  );

  test("accepts a continuation cursor for the next page", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, {
      subject: "cl-pages",
      org: { id: "org_acme", role: "admin" },
    });
    const olderId = await asMember.mutation(api.campaigns.create, campaignArgs());
    const newerId = await asMember.mutation(api.campaigns.create, campaignArgs());

    const first = await asMember.query(api.campaigns.list, {
      paginationOpts: { cursor: null, numItems: 1 },
    });
    const second = await asMember.query(api.campaigns.list, {
      paginationOpts: { cursor: first.continueCursor, numItems: 1 },
    });

    expect(first.page.map((campaign) => campaign._id)).toEqual([newerId]);
    expect(first.isDone).toBe(false);
    expect(second.page.map((campaign) => campaign._id)).toEqual([olderId]);
    expect(second.isDone).toBe(true);
  });

  test("rejects a client-supplied company filter", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, {
      subject: "cl-member",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, { subject: "cl-other", org: { id: "org_other", role: "admin" } });
    const company = await t.run(async (ctx) => await getCompanyByWorkosId(ctx, "org_other"));
    const args = { ...firstPage, companyId: company!._id };

    await expect(asMember.query(api.campaigns.list, args)).rejects.toThrow(
      "Unexpected field `companyId`",
    );
  });

  test("rejects an invalid status filter", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, {
      subject: "cl-status",
      org: { id: "org_acme", role: "admin" },
    });
    const args = { ...firstPage, status: "archived" };
    // @ts-expect-error Clients can send invalid statuses despite the generated argument types.
    const result = asMember.query(api.campaigns.list, args);

    await expect(result).rejects.toThrow("Validator error");
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(() => t.query(api.campaigns.list, firstPage), "not_authenticated");
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "cl-creator" });

    await expectApiError(() => asCreator.query(api.campaigns.list, firstPage), "forbidden");
  });

  test("rejects a company caller acting on an org they are not a member of", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cl-outsider", org: { id: "org_acme", role: "admin" } });
    await seedUser(t, { subject: "cl-insider", org: { id: "org_other", role: "admin" } });
    const asWrongOrg = t.withIdentity(
      workosIdentity({ subject: "cl-outsider", org_id: "org_other" }),
    );

    await expectApiError(() => asWrongOrg.query(api.campaigns.list, firstPage), "forbidden");
  });
});

describe("campaigns.counts", () => {
  test.each(["admin", "member"] as const)(
    "counts a company %s's campaigns by status, ignoring other companies",
    async (role) => {
      const t = convexTest(schema, modules);
      const asAuthor = await seedUser(t, {
        subject: "cc-author",
        org: { id: "org_acme", role: "admin" },
      });
      const asTeammate = await seedUser(t, {
        subject: "cc-teammate",
        org: { id: "org_acme", role },
      });
      const asOther = await seedUser(t, {
        subject: "cc-other",
        org: { id: "org_other", role: "admin" },
      });
      await asAuthor.mutation(api.campaigns.create, campaignArgs());
      await asAuthor.mutation(api.campaigns.create, campaignArgs({ status: "draft" }));
      await asOther.mutation(api.campaigns.create, campaignArgs());

      const counts = await asTeammate.query(api.campaigns.counts, {});

      expect(counts).toEqual({
        draft: { value: 1, capped: false },
        open: { value: 1, capped: false },
        closed: { value: 0, capped: false },
      });
    },
  );

  test("stops counting a status at the cap and says so", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "cc-cap",
      org: { id: "org_acme", role: "admin" },
    });
    await asAdmin.run(async (ctx) => {
      const { membership } = await companyContext(ctx);
      for (let i = 0; i <= CAMPAIGN_COUNT_CAP; i++) {
        await createCampaign(ctx, {
          companyId: membership.companyId,
          createdBy: membership._id,
          ...campaignArgs({ status: "draft" }),
        });
      }
    });

    const counts = await asAdmin.query(api.campaigns.counts, {});

    expect(counts.draft).toEqual({ value: CAMPAIGN_COUNT_CAP, capped: true });
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "cc-creator" });

    await expectApiError(() => asCreator.query(api.campaigns.counts, {}), "forbidden");
  });
});

describe("campaigns.metrics", () => {
  test("totals verified active post views and transferred spend for one campaign", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const synced = await seedPost(t, fixture.assignmentId);
    await seedPost(t, fixture.assignmentId); // Verified, not synced from X yet.
    const unverified = await seedPost(t, fixture.assignmentId);
    const replaced = await seedPost(t, fixture.assignmentId);
    const campaignId = await t.run(async (ctx) => {
      await ctx.db.patch("posts", synced, { views: 1_200 });
      await ctx.db.patch("posts", unverified, { isVerified: false, views: 50_000 });
      await ctx.db.patch("posts", replaced, { isActive: false, views: 50_000 });
      return (await ctx.db.get("posts", synced))!.campaignId;
    });
    await seedPayout(t, fixture.assignmentId, {
      postId: synced,
      amount: 3_000,
      paymentStatus: "transferred",
    });
    await seedPayout(t, fixture.assignmentId, { postId: synced, amount: 9_999 });

    const metrics = await fixture.asCompany.query(api.campaigns.metrics, { campaignId });

    expect(metrics).toEqual({
      views: 1_200,
      postsWithoutMetrics: 1,
      spendCents: 3_000,
      isPartial: false,
    });
  });

  test("reports zeros for a campaign with no posts or payouts", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "cm-empty",
      org: { id: "org_acme", role: "admin" },
    });
    const campaignId = await asAdmin.mutation(api.campaigns.create, campaignArgs());

    expect(await asAdmin.query(api.campaigns.metrics, { campaignId })).toEqual({
      views: 0,
      postsWithoutMetrics: 0,
      spendCents: 0,
      isPartial: false,
    });
  });

  test("rejects another company's campaign", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cm-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "cm-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());

    await expectApiError(() => asOther.query(api.campaigns.metrics, { campaignId }), "not_found");
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cm-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asCreator = await seedUser(t, { subject: "cm-creator" });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());

    await expectApiError(() => asCreator.query(api.campaigns.metrics, { campaignId }), "forbidden");
  });
});

describe("campaigns.update", () => {
  test.each(["admin"] as const)("lets a company %s update a teammate's campaign", async (role) => {
    const t = convexTest(schema, modules);
    const asAuthor = await seedUser(t, {
      subject: "cu-author",
      org: { id: "org_acme", role: "admin" },
    });
    const asTeammate = await seedUser(t, {
      subject: "cu-teammate",
      org: { id: "org_acme", role },
    });
    const campaignId = await asAuthor.mutation(api.campaigns.create, campaignArgs());
    const before = await t.run(async (ctx) => await ctx.db.get("campaigns", campaignId));

    const result = await asTeammate.mutation(api.campaigns.update, {
      campaignId,
      title: "  Revised launch  ",
      budgetCents: 0,
    });

    const stored = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));
    expect(stored).toEqual({
      ...before,
      title: "Revised launch",
      budgetCents: 0,
    });
    expect(result).toStrictEqual(stored);
  });

  test("rejects another company's campaign without modifying it", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cu-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "cu-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    const before = await t.run(async (ctx) => await ctx.db.get("campaigns", campaignId));

    await expectApiError(
      () => asOther.mutation(api.campaigns.update, { campaignId, title: "Changed" }),
      "not_found",
    );
    expect(await t.run(async (ctx) => await ctx.db.get("campaigns", campaignId))).toEqual(before);
  });

  test.each(["companyId", "createdBy", "status"] as const)(
    "rejects changes to %s without applying any edits",
    async (field) => {
      const t = convexTest(schema, modules);
      const asMember = await seedUser(t, {
        subject: "cu-member",
        org: { id: "org_acme", role: "admin" },
      });
      await seedUser(t, { subject: "cu-other", org: { id: "org_other", role: "admin" } });
      const campaignId = await asMember.mutation(api.campaigns.create, campaignArgs());
      const before = await t.run(async (ctx) => await ctx.db.get("campaigns", campaignId));
      const forbiddenFields = await t.run(async (ctx) => {
        const user = await getUserByWorkosId(ctx, "cu-other");
        const company = await getCompanyByWorkosId(ctx, "org_other");
        const membership = await getCompanyUser(ctx, user!._id, company!._id);
        return { companyId: company!._id, createdBy: membership!._id, status: "closed" };
      });
      const args = { campaignId, title: "Changed", [field]: forbiddenFields[field] };

      await expect(asMember.mutation(api.campaigns.update, args)).rejects.toThrow(
        `Unexpected field \`${field}\``,
      );
      expect(await t.run(async (ctx) => await ctx.db.get("campaigns", campaignId))).toEqual(before);
    },
  );

  test("accepts null to remove the optional end date", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, {
      subject: "cu-clear",
      org: { id: "org_acme", role: "admin" },
    });
    const campaignId = await asMember.mutation(
      api.campaigns.create,
      campaignArgs({ endsAt: Math.floor(Date.now() / HOUR) * HOUR + 2 * HOUR }),
    );

    const result = await asMember.mutation(api.campaigns.update, { campaignId, endsAt: null });

    const stored = await t.run(async (ctx) => await ctx.db.get("campaigns", campaignId));
    expect(stored).not.toHaveProperty("endsAt");
    expect(result).toStrictEqual(stored);
  });

  test("rejects an off-grid end date without applying other updates", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, {
      subject: "cu-end-time",
      org: { id: "org_acme", role: "admin" },
    });
    const campaignId = await asMember.mutation(api.campaigns.create, campaignArgs());
    const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

    await expect(
      asMember.mutation(api.campaigns.update, {
        campaignId,
        title: "Changed",
        endsAt: Math.floor(Date.now() / HOUR) * HOUR + 2 * HOUR + 1,
      }),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "invalid_end_time" } });

    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
  });

  test("rejects updates to a closed campaign without changing it", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, {
      subject: "cu-closed",
      org: { id: "org_acme", role: "admin" },
    });
    const campaignId = await asMember.mutation(api.campaigns.create, campaignArgs());
    const before = await t.run(async (ctx) => {
      await ctx.db.patch("campaigns", campaignId, { status: "closed" });
      return await ctx.db.get("campaigns", campaignId);
    });

    await expect(
      asMember.mutation(api.campaigns.update, { campaignId, title: "Changed" }),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "campaign_closed" } });

    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cu-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());

    await expectApiError(
      () => t.mutation(api.campaigns.update, { campaignId, title: "Changed" }),
      "not_authenticated",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cu-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asCreator = await seedUser(t, { subject: "cu-creator" });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());

    await expectApiError(
      () => asCreator.mutation(api.campaigns.update, { campaignId, title: "Changed" }),
      "forbidden",
    );
  });

  test("rejects a caller claiming the owner's org without membership", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cu-owner",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, { subject: "cu-outsider", org: { id: "org_other", role: "admin" } });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    const asWrongOrg = t.withIdentity(
      workosIdentity({ subject: "cu-outsider", org_id: "org_acme" }),
    );

    await expectApiError(
      () => asWrongOrg.mutation(api.campaigns.update, { campaignId, title: "Changed" }),
      "forbidden",
    );
  });
});

describe("campaigns.remove", () => {
  test.each(["admin"] as const)(
    "lets a company %s remove a teammate's empty draft",
    async (role) => {
      const t = convexTest(schema, modules);
      const asAuthor = await seedUser(t, {
        subject: "cr-author",
        org: { id: "org_acme", role: "admin" },
      });
      const asTeammate = await seedUser(t, {
        subject: "cr-teammate",
        org: { id: "org_acme", role },
      });
      const campaignId = await asAuthor.mutation(
        api.campaigns.create,
        campaignArgs({ status: "draft" }),
      );

      const result = await asTeammate.mutation(api.campaigns.remove, { campaignId });

      expect(result).toBe(campaignId);
      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toBeNull();
    },
  );

  test("rejects another company's draft without deleting it", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cr-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "cr-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(
      api.campaigns.create,
      campaignArgs({ status: "draft" }),
    );
    const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

    await expectApiError(() => asOther.mutation(api.campaigns.remove, { campaignId }), "not_found");

    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
  });

  test("rejects a client-supplied company identity", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cr-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "cr-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(
      api.campaigns.create,
      campaignArgs({ status: "draft" }),
    );
    const campaign = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));
    const args = { campaignId, companyId: campaign!.companyId };

    await expect(asOther.mutation(api.campaigns.remove, args)).rejects.toThrow(
      "Unexpected field `companyId`",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(campaign);
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cr-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const campaignId = await asOwner.mutation(
      api.campaigns.create,
      campaignArgs({ status: "draft" }),
    );

    await expectApiError(
      () => t.mutation(api.campaigns.remove, { campaignId }),
      "not_authenticated",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).not.toBeNull();
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cr-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asCreator = await seedUser(t, { subject: "cr-creator" });
    const campaignId = await asOwner.mutation(
      api.campaigns.create,
      campaignArgs({ status: "draft" }),
    );

    await expectApiError(
      () => asCreator.mutation(api.campaigns.remove, { campaignId }),
      "forbidden",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).not.toBeNull();
  });

  test("rejects a caller claiming the owner's org without membership", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cr-owner",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, { subject: "cr-outsider", org: { id: "org_other", role: "admin" } });
    const campaignId = await asOwner.mutation(
      api.campaigns.create,
      campaignArgs({ status: "draft" }),
    );
    const asWrongOrg = t.withIdentity(
      workosIdentity({ subject: "cr-outsider", org_id: "org_acme" }),
    );

    await expectApiError(
      () => asWrongOrg.mutation(api.campaigns.remove, { campaignId }),
      "forbidden",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).not.toBeNull();
  });
});

describe("campaigns.publish", () => {
  test.each(["admin", "member"] as const)(
    "lets a company %s publish a teammate's draft",
    async (role) => {
      const t = convexTest(schema, modules);
      const asAuthor = await seedUser(t, {
        subject: "cp-author",
        org: { id: "org_acme", role: "admin" },
      });
      const asTeammate = await seedUser(t, {
        subject: "cp-teammate",
        org: { id: "org_acme", role },
      });
      const campaignId = await asAuthor.mutation(
        api.campaigns.create,
        campaignArgs({ status: "draft" }),
      );
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      const result = await asTeammate.mutation(api.campaigns.publish, { campaignId });

      const stored = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));
      expect(stored).toEqual({
        ...before,
        status: "open",
      });
      expect(result).toStrictEqual(stored);
    },
  );

  test("rejects another company's draft without changing it", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cp-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "cp-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(
      api.campaigns.create,
      campaignArgs({ status: "draft" }),
    );
    const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

    await expectApiError(
      () => asOther.mutation(api.campaigns.publish, { campaignId }),
      "not_found",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
  });

  test("rejects a client-supplied company identity", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cp-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "cp-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(
      api.campaigns.create,
      campaignArgs({ status: "draft" }),
    );
    const campaign = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));
    const args = { campaignId, companyId: campaign!.companyId };

    await expect(asOther.mutation(api.campaigns.publish, args)).rejects.toThrow(
      "Unexpected field `companyId`",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(campaign);
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cp-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const campaignId = await asOwner.mutation(
      api.campaigns.create,
      campaignArgs({ status: "draft" }),
    );

    await expectApiError(
      () => t.mutation(api.campaigns.publish, { campaignId }),
      "not_authenticated",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
      "status",
      "draft",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cp-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asCreator = await seedUser(t, { subject: "cp-creator" });
    const campaignId = await asOwner.mutation(
      api.campaigns.create,
      campaignArgs({ status: "draft" }),
    );

    await expectApiError(
      () => asCreator.mutation(api.campaigns.publish, { campaignId }),
      "forbidden",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
      "status",
      "draft",
    );
  });

  test("rejects a caller claiming the owner's org without membership", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cp-owner",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, { subject: "cp-outsider", org: { id: "org_other", role: "admin" } });
    const campaignId = await asOwner.mutation(
      api.campaigns.create,
      campaignArgs({ status: "draft" }),
    );
    const asWrongOrg = t.withIdentity(
      workosIdentity({ subject: "cp-outsider", org_id: "org_acme" }),
    );

    await expectApiError(
      () => asWrongOrg.mutation(api.campaigns.publish, { campaignId }),
      "forbidden",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
      "status",
      "draft",
    );
  });
});

describe("campaigns.pause", () => {
  test("pauses in batches and requires explicit opportunity resume after campaign resume", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    try {
      const asOwner = await seedUser(t, {
        subject: "cascade-owner",
        org: { id: "org_acme", role: "admin" },
      });
      const asOther = await seedUser(t, {
        subject: "cascade-other",
        org: { id: "org_other", role: "admin" },
      });
      await seedSavedCardForOrg(t, "org_acme");
      const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
      const opportunityIds: Id<"opportunities">[] = [];
      for (let i = 0; i < 105; i++) {
        opportunityIds.push(
          await asOwner.mutation(
            api.opportunities.create,
            opportunityArgs(campaignId, { title: `Product launch post ${i}`, isGated: true }),
          ),
        );
      }
      const manuallyPausedId = await asOwner.mutation(
        api.opportunities.create,
        opportunityArgs(campaignId),
      );
      await asOwner.mutation(api.opportunities.pause, { opportunityId: manuallyPausedId });

      const asApplicant = await seedUser(t, { subject: "cascade-applicant" });
      const asNewApplicant = await seedUser(t, { subject: "cascade-new-applicant" });
      const lastOpportunityId = opportunityIds[104];
      const applicationId = await asApplicant.mutation(api.applications.create, {
        opportunityId: lastOpportunityId,
      });
      const applicationBefore = await t.run(async (ctx) =>
        ctx.db.get("applications", applicationId),
      );

      await expectApiError(
        () => asOther.mutation(api.campaigns.pause, { campaignId }),
        "not_found",
      );
      expect(
        await t.run(async (ctx) =>
          Promise.all(
            opportunityIds.map(async (id) => (await ctx.db.get("opportunities", id))?.status),
          ),
        ),
      ).toEqual(opportunityIds.map(() => "open"));

      const paused = await asOwner.mutation(api.campaigns.pause, { campaignId });
      expect(paused).toStrictEqual(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId)));
      expect(paused).toMatchObject({
        status: "paused",
        isPausingOpportunities: true,
      });
      const firstBatch = await t.run(async (ctx) =>
        Promise.all(
          opportunityIds.map(async (id) => (await ctx.db.get("opportunities", id))?.status),
        ),
      );
      expect(firstBatch.filter((status) => status === "paused")).toHaveLength(50);
      expect(firstBatch[104]).toBe("open");
      await expect(
        asNewApplicant.mutation(api.applications.create, { opportunityId: lastOpportunityId }),
      ).rejects.toThrow("campaign_not_open");
      await expect(asOwner.mutation(api.applications.offer, { applicationId })).rejects.toThrow(
        "campaign_not_open",
      );
      await expect(asOwner.mutation(api.applications.reject, { applicationId })).rejects.toThrow(
        "campaign_not_open",
      );
      expect(
        await t.run(async (ctx) =>
          ctx.db
            .query("applications")
            .withIndex("by_opportunityId_and_status", (q) =>
              q.eq("opportunityId", lastOpportunityId),
            )
            .take(2),
        ),
      ).toEqual([applicationBefore]);
      await expect(asOwner.mutation(api.campaigns.resume, { campaignId })).rejects.toThrow(
        "campaign_pause_in_progress",
      );
      await expect(
        asOwner.mutation(api.opportunities.resume, { opportunityId: opportunityIds[0] }),
      ).rejects.toThrow("campaign_not_open");

      await t.finishAllScheduledFunctions(() => vi.runAllTimers());
      expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
        "isPausingOpportunities",
        false,
      );
      const resumed = await asOwner.mutation(api.campaigns.resume, { campaignId });
      expect(resumed).toStrictEqual(
        await t.run(async (ctx) => ctx.db.get("campaigns", campaignId)),
      );
      expect(resumed.status).toBe("open");
      expect(resumed).toHaveProperty("isPausingOpportunities", false);
      expect(
        await t.run(async (ctx) =>
          Promise.all(
            opportunityIds.map(async (id) => (await ctx.db.get("opportunities", id))?.status),
          ),
        ),
      ).toEqual(opportunityIds.map(() => "paused"));
      expect(
        await asOwner.mutation(api.opportunities.resume, { opportunityId: opportunityIds[0] }),
      ).toHaveProperty("status", "open");
      expect(
        await t.run(async (ctx) =>
          Promise.all(
            [...opportunityIds.slice(1), manuallyPausedId].map(
              async (id) => (await ctx.db.get("opportunities", id))?.status,
            ),
          ),
        ),
      ).toEqual(opportunityIds.map(() => "paused"));
      const jobs = await t.run(async (ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      );
      expect(jobs).toHaveLength(2);
      expect(jobs.every((job) => job.state.kind === "success")).toBe(true);
    } finally {
      try {
        await t.finishAllScheduledFunctions(() => vi.runAllTimers());
      } finally {
        vi.useRealTimers();
      }
    }
  });

  test("does not let clients set or clear the pause progress flag", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cascade-flag",
      org: { id: "org_acme", role: "admin" },
    });
    const createWithFlag = { ...campaignArgs(), isPausingOpportunities: true };
    await expect(asOwner.mutation(api.campaigns.create, createWithFlag)).rejects.toThrow(
      "Unexpected field `isPausingOpportunities`",
    );
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    const updateWithFlag = { campaignId, isPausingOpportunities: false };
    await expect(asOwner.mutation(api.campaigns.update, updateWithFlag)).rejects.toThrow(
      "Unexpected field `isPausingOpportunities`",
    );
  });

  test.each([
    { role: "admin", opportunityCount: 0 },
    { role: "member", opportunityCount: 0 },
    { role: "admin", opportunityCount: 50 },
    { role: "member", opportunityCount: 50 },
  ] as const)(
    "lets a company $role pause a teammate's campaign with $opportunityCount opportunities without scheduling",
    async ({ role, opportunityCount }) => {
      const t = convexTest(schema, modules);
      const asAuthor = await seedUser(t, {
        subject: "cpa-author",
        org: { id: "org_acme", role: "admin" },
      });
      const asTeammate = await seedUser(t, {
        subject: "cpa-teammate",
        org: { id: "org_acme", role },
      });
      await seedSavedCardForOrg(t, "org_acme");
      const campaignId = await asAuthor.mutation(api.campaigns.create, campaignArgs());
      const opportunityIds: Id<"opportunities">[] = [];
      for (let i = 0; i < opportunityCount; i++) {
        opportunityIds.push(
          await asAuthor.mutation(api.opportunities.create, opportunityArgs(campaignId)),
        );
      }
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      const result = await asTeammate.mutation(api.campaigns.pause, { campaignId });

      const stored = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));
      expect(stored).toEqual({
        ...before,
        status: "paused",
        isPausingOpportunities: false,
      });
      expect(result).toStrictEqual(stored);
      expect(result).toHaveProperty("isPausingOpportunities", false);
      expect(
        await t.run(async (ctx) =>
          Promise.all(
            opportunityIds.map(async (id) => (await ctx.db.get("opportunities", id))?.status),
          ),
        ),
      ).toEqual(opportunityIds.map(() => "paused"));
      expect(
        await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").first()),
      ).toBeNull();
    },
  );

  test("rejects another company's campaign without changing it", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cpa-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "cpa-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

    await expectApiError(() => asOther.mutation(api.campaigns.pause, { campaignId }), "not_found");
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
  });

  test("rejects a client-supplied company identity", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cpa-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "cpa-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    const campaign = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));
    const args = { campaignId, companyId: campaign!.companyId };

    await expect(asOther.mutation(api.campaigns.pause, args)).rejects.toThrow(
      "Unexpected field `companyId`",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(campaign);
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cpa-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());

    await expectApiError(
      () => t.mutation(api.campaigns.pause, { campaignId }),
      "not_authenticated",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
      "status",
      "open",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cpa-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asCreator = await seedUser(t, { subject: "cpa-creator" });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());

    await expectApiError(
      () => asCreator.mutation(api.campaigns.pause, { campaignId }),
      "forbidden",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
      "status",
      "open",
    );
  });

  test("rejects a caller claiming the owner's org without membership", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cpa-owner",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, { subject: "cpa-outsider", org: { id: "org_other", role: "admin" } });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    const asWrongOrg = t.withIdentity(
      workosIdentity({ subject: "cpa-outsider", org_id: "org_acme" }),
    );

    await expectApiError(
      () => asWrongOrg.mutation(api.campaigns.pause, { campaignId }),
      "forbidden",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
      "status",
      "open",
    );
  });
});

describe("campaigns.resume", () => {
  test.each(["admin", "member"] as const)(
    "lets a company %s resume a teammate's paused campaign",
    async (role) => {
      const t = convexTest(schema, modules);
      const asAuthor = await seedUser(t, {
        subject: "cre-author",
        org: { id: "org_acme", role: "admin" },
      });
      const asTeammate = await seedUser(t, {
        subject: "cre-teammate",
        org: { id: "org_acme", role },
      });
      const campaignId = await asAuthor.mutation(api.campaigns.create, campaignArgs());
      await asAuthor.mutation(api.campaigns.pause, { campaignId });
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      const result = await asTeammate.mutation(api.campaigns.resume, { campaignId });

      const stored = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));
      expect(stored).toEqual({
        ...before,
        status: "open",
      });
      expect(result).toStrictEqual(stored);
    },
  );

  test("rejects another company's campaign without changing it", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cre-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "cre-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    await asOwner.mutation(api.campaigns.pause, { campaignId });
    const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

    await expectApiError(() => asOther.mutation(api.campaigns.resume, { campaignId }), "not_found");
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
  });

  test("rejects a client-supplied company identity", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cre-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "cre-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    await asOwner.mutation(api.campaigns.pause, { campaignId });
    const campaign = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));
    const args = { campaignId, companyId: campaign!.companyId };

    await expect(asOther.mutation(api.campaigns.resume, args)).rejects.toThrow(
      "Unexpected field `companyId`",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(campaign);
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cre-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    await asOwner.mutation(api.campaigns.pause, { campaignId });

    await expectApiError(
      () => t.mutation(api.campaigns.resume, { campaignId }),
      "not_authenticated",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
      "status",
      "paused",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cre-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asCreator = await seedUser(t, { subject: "cre-creator" });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    await asOwner.mutation(api.campaigns.pause, { campaignId });

    await expectApiError(
      () => asCreator.mutation(api.campaigns.resume, { campaignId }),
      "forbidden",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
      "status",
      "paused",
    );
  });

  test("rejects a caller claiming the owner's org without membership", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "cre-owner",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, { subject: "cre-outsider", org: { id: "org_other", role: "admin" } });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    await asOwner.mutation(api.campaigns.pause, { campaignId });
    const asWrongOrg = t.withIdentity(
      workosIdentity({ subject: "cre-outsider", org_id: "org_acme" }),
    );

    await expectApiError(
      () => asWrongOrg.mutation(api.campaigns.resume, { campaignId }),
      "forbidden",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
      "status",
      "paused",
    );
  });
});

describe("campaigns.close", () => {
  test.each(["admin", "member"] as const)(
    "lets a company %s close a teammate's campaign and safely repeat the request",
    async (role) => {
      const t = convexTest(schema, modules);
      const asAuthor = await seedUser(t, {
        subject: "ccl-author",
        org: { id: "org_acme", role: "admin" },
      });
      const asTeammate = await seedUser(t, {
        subject: "ccl-teammate",
        org: { id: "org_acme", role },
      });
      const campaignId = await asAuthor.mutation(api.campaigns.create, campaignArgs());
      const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

      const result = await asTeammate.mutation(api.campaigns.close, { campaignId });
      const repeated = await asTeammate.mutation(api.campaigns.close, { campaignId });
      const stored = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));
      expect(stored).toEqual({
        ...before,
        status: "closed",
      });
      expect(result).toStrictEqual(stored);
      expect(repeated).toStrictEqual(stored);
    },
  );

  test("rejects another company's campaign without changing it", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "ccl-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "ccl-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    const before = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));

    await expectApiError(() => asOther.mutation(api.campaigns.close, { campaignId }), "not_found");
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(before);
  });

  test("rejects a client-supplied company identity", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "ccl-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "ccl-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    const campaign = await t.run(async (ctx) => ctx.db.get("campaigns", campaignId));
    const args = { campaignId, companyId: campaign!.companyId };

    await expect(asOther.mutation(api.campaigns.close, args)).rejects.toThrow(
      "Unexpected field `companyId`",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toEqual(campaign);
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "ccl-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());

    await expectApiError(
      () => t.mutation(api.campaigns.close, { campaignId }),
      "not_authenticated",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
      "status",
      "open",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "ccl-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asCreator = await seedUser(t, { subject: "ccl-creator" });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());

    await expectApiError(
      () => asCreator.mutation(api.campaigns.close, { campaignId }),
      "forbidden",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
      "status",
      "open",
    );
  });

  test("rejects a caller claiming the owner's org without membership", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "ccl-owner",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, { subject: "ccl-outsider", org: { id: "org_other", role: "admin" } });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());
    const asWrongOrg = t.withIdentity(
      workosIdentity({ subject: "ccl-outsider", org_id: "org_acme" }),
    );

    await expectApiError(
      () => asWrongOrg.mutation(api.campaigns.close, { campaignId }),
      "forbidden",
    );
    expect(await t.run(async (ctx) => ctx.db.get("campaigns", campaignId))).toHaveProperty(
      "status",
      "open",
    );
  });
});

describe("campaigns.closeExpired", () => {
  test("does not schedule more work when there are no expired campaigns", async () => {
    const t = convexTest(schema, modules);

    expect(await t.mutation(internal.campaigns.closeExpired, {})).toBeNull();

    expect(
      await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect()),
    ).toEqual([]);
  });

  test("drains a backlog and rechecks dates changed before the next batch", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    const t = convexTest(schema, modules);
    try {
      const asOwner = await seedUser(t, {
        subject: "ce-owner",
        org: { id: "org_acme", role: "admin" },
      });
      const campaignIds: Id<"campaigns">[] = [];
      for (let i = 0; i < 105; i++) {
        campaignIds.push(
          await asOwner.mutation(
            api.campaigns.create,
            campaignArgs({ startsAt: 0, endsAt: Date.now() - HOUR / 2 }),
          ),
        );
      }

      expect(await t.mutation(internal.campaigns.closeExpired, {})).toBeNull();
      const afterFirst = await t.run(async (ctx) =>
        Promise.all(campaignIds.map((id) => ctx.db.get("campaigns", id))),
      );
      expect(afterFirst.filter((campaign) => campaign?.status === "closed")).toHaveLength(50);
      expect(afterFirst.filter((campaign) => campaign?.status === "open")).toHaveLength(55);

      const extendedId = campaignIds[103];
      const clearedId = campaignIds[104];
      await asOwner.mutation(api.campaigns.update, {
        campaignId: extendedId,
        endsAt: Date.now() + HOUR,
      });
      await asOwner.mutation(api.campaigns.update, { campaignId: clearedId, endsAt: null });
      await t.finishAllScheduledFunctions(() => vi.runAllTimers());

      const after = await t.run(async (ctx) =>
        Promise.all(campaignIds.map((id) => ctx.db.get("campaigns", id))),
      );
      expect(after.filter((campaign) => campaign?.status === "closed")).toHaveLength(103);
      expect(after[103]).toMatchObject({ status: "open", endsAt: Date.now() + HOUR });
      expect(after[104]).toHaveProperty("status", "open");
      expect(after[104]).not.toHaveProperty("endsAt");
      const jobs = await t.run(async (ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      );
      expect(jobs).toHaveLength(2);
      expect(jobs.every((job) => job.state.kind === "success")).toBe(true);

      await t.mutation(internal.campaigns.closeExpired, {});
      expect(
        await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect()),
      ).toEqual(jobs);
    } finally {
      await t.finishAllScheduledFunctions(() => vi.runAllTimers());
      vi.useRealTimers();
    }
  });
});

describe("campaigns.create", () => {
  test.each([
    { role: "admin", status: "draft" },
    { role: "admin", status: "open" },
  ] as const)("lets a company $role create a $status campaign", async ({ role, status }) => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, { subject: "cc1", org: { id: "org_acme", role } });
    const args = campaignArgs({ status });

    const id = await asMember.mutation(api.campaigns.create, args);
    const stored = await t.run(async (ctx) => await ctx.db.get("campaigns", id));

    expect(stored?.title).toBe(args.title);
    expect(stored?.description).toBe(args.description);
    expect(stored?.budgetCents).toBe(args.budgetCents);
    expect(stored?.startsAt).toBe(args.startsAt);
    expect(stored?.status).toBe(args.status);
  });

  test("derives the company from the caller's membership, not the client", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, { subject: "cc2", org: { id: "org_acme", role: "admin" } });
    await seedUser(t, { subject: "cc3", org: { id: "org_other", role: "admin" } });

    // companyId/createdBy aren't in the arg validator, so a client cannot
    // supply them — this pins that the route derives them server-side.
    const id = await asMember.mutation(api.campaigns.create, campaignArgs());
    const stored = await t.run(async (ctx) => await ctx.db.get("campaigns", id));
    const { companyId, membershipId } = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "cc2");
      const company = await getCompanyByWorkosId(ctx, "org_acme");
      const membership = await getCompanyUser(ctx, user!._id, company!._id);
      return { companyId: company!._id, membershipId: membership!._id };
    });

    expect(stored?.companyId).toBe(companyId);
    expect(stored?.createdBy).toBe(membershipId);
  });

  test.each(["companyId", "createdBy"] as const)(
    "rejects client-supplied %s without creating a campaign",
    async (field) => {
      const t = convexTest(schema, modules);
      const asMember = await seedUser(t, {
        subject: "cc-owner",
        org: { id: "org_acme", role: "admin" },
      });
      await seedUser(t, { subject: "cc-other", org: { id: "org_other", role: "admin" } });
      const otherOwner = await t.run(async (ctx) => {
        const user = await getUserByWorkosId(ctx, "cc-other");
        const company = await getCompanyByWorkosId(ctx, "org_other");
        const membership = await getCompanyUser(ctx, user!._id, company!._id);
        return { companyId: company!._id, createdBy: membership!._id };
      });
      const args = { ...campaignArgs(), [field]: otherOwner[field] };

      await expect(asMember.mutation(api.campaigns.create, args)).rejects.toThrow(
        `Unexpected field \`${field}\``,
      );
      expect(await t.run(async (ctx) => await ctx.db.query("campaigns").first())).toBeNull();
    },
  );

  test.each(["paused", "closed"] as const)(
    "rejects initial status %s at the argument boundary",
    async (status) => {
      const t = convexTest(schema, modules);
      const asMember = await seedUser(t, {
        subject: "cc-status",
        org: { id: "org_acme", role: "admin" },
      });
      const args = { ...campaignArgs(), status };
      // @ts-expect-error Clients can send invalid statuses despite the generated argument types.
      const result = asMember.mutation(api.campaigns.create, args);

      await expect(result).rejects.toThrow("Validator error");
      expect(await t.run(async (ctx) => await ctx.db.query("campaigns").first())).toBeNull();
    },
  );

  test.each([0, 30])("persists an optional campaign end time at :%i UTC", async (minute) => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, { subject: "cc4", org: { id: "org_acme", role: "admin" } });
    const args = campaignArgs({
      endsAt: Math.floor(Date.now() / HOUR) * HOUR + 2 * HOUR + minute * 60_000,
    });

    const id = await asMember.mutation(api.campaigns.create, args);
    const stored = await t.run(async (ctx) => await ctx.db.get("campaigns", id));

    expect(stored?.endsAt).toBe(args.endsAt);
  });

  test("rejects an off-grid end date without creating a campaign", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, {
      subject: "cc-end-time",
      org: { id: "org_acme", role: "admin" },
    });
    const args = campaignArgs({ endsAt: Math.floor(Date.now() / HOUR) * HOUR + 2 * HOUR + 1 });

    await expect(asMember.mutation(api.campaigns.create, args)).rejects.toMatchObject({
      data: { code: "invalid_state", reason: "invalid_end_time" },
    });

    expect(await t.run(async (ctx) => ctx.db.query("campaigns").first())).toBeNull();
  });

  test("rejects a fractional budget without creating a campaign", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, { subject: "cc6", org: { id: "org_acme", role: "admin" } });
    const args = campaignArgs({ budgetCents: 0.5 });

    await expectApiError(() => asMember.mutation(api.campaigns.create, args), "invalid_state");

    const campaigns = await t.run(async (ctx) => await ctx.db.query("campaigns").collect());
    expect(campaigns).toHaveLength(0);
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(
      () => t.mutation(api.campaigns.create, campaignArgs()),
      "not_authenticated",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "cc7" });

    await expectApiError(
      () => asCreator.mutation(api.campaigns.create, campaignArgs()),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "cc8");

    await expectApiError(
      () => asOperator.mutation(api.campaigns.create, campaignArgs()),
      "forbidden",
    );
  });

  test("rejects a company caller whose org has not synced", async () => {
    const t = convexTest(schema, modules);
    const asOrphan = await seedOrphanedCompanyUser(t, "cc9", "org_ghost");

    await expectApiError(
      () => asOrphan.mutation(api.campaigns.create, campaignArgs()),
      "not_synced",
    );
  });

  test("rejects a company caller acting on an org they are not a member of", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cc10", org: { id: "org_acme", role: "admin" } });
    await seedUser(t, { subject: "cc11", org: { id: "org_other", role: "admin" } });
    const asWrongOrg = t.withIdentity(workosIdentity({ subject: "cc10", org_id: "org_other" }));

    await expectApiError(
      () => asWrongOrg.mutation(api.campaigns.create, campaignArgs()),
      "forbidden",
    );

    const campaigns = await t.run(async (ctx) => await ctx.db.query("campaigns").collect());
    expect(campaigns).toHaveLength(0);
  });

  test("rejects a company caller whose token carries no organization", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cc12", org: { id: "org_acme", role: "admin" } });
    const asNoOrg = t.withIdentity(workosIdentity({ subject: "cc12" }));

    await expectApiError(
      () => asNoOrg.mutation(api.campaigns.create, campaignArgs()),
      "misconfigured",
    );
  });
});

describe("company admin gating", () => {
  async function seedMemberAndCampaign(t: ReturnType<typeof convexTest>) {
    const asAdmin = await seedUser(t, {
      subject: "gate-admin",
      org: { id: "org_acme", role: "admin" },
    });
    const asMember = await seedUser(t, {
      subject: "gate-member",
      org: { id: "org_acme", role: "member" },
    });
    const campaignId = await asAdmin.mutation(api.campaigns.create, campaignArgs());
    return { asMember, campaignId };
  }

  test("refuses a member creating a campaign", async () => {
    const t = convexTest(schema, modules);
    const { asMember } = await seedMemberAndCampaign(t);

    await expectApiError(
      () => asMember.mutation(api.campaigns.create, campaignArgs()),
      "forbidden",
      "company_admin_required",
    );
  });

  test("refuses a member updating a campaign", async () => {
    const t = convexTest(schema, modules);
    const { asMember, campaignId } = await seedMemberAndCampaign(t);

    await expectApiError(
      () => asMember.mutation(api.campaigns.update, { campaignId, title: "Renamed" }),
      "forbidden",
      "company_admin_required",
    );
  });

  test("refuses a member removing a campaign", async () => {
    const t = convexTest(schema, modules);
    const { asMember, campaignId } = await seedMemberAndCampaign(t);

    await expectApiError(
      () => asMember.mutation(api.campaigns.remove, { campaignId }),
      "forbidden",
      "company_admin_required",
    );
  });

  test("still lets a member read and list campaigns", async () => {
    const t = convexTest(schema, modules);
    const { asMember, campaignId } = await seedMemberAndCampaign(t);

    expect(await asMember.query(api.campaigns.get, { campaignId })).toMatchObject({
      _id: campaignId,
    });
    const page = await asMember.query(api.campaigns.list, firstPage);
    expect(page.page).toHaveLength(1);
  });
});
