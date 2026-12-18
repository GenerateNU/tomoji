/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { createCampaign } from "../models/campaigns";
import { createOpportunity } from "../models/opportunities";
import { deactivateUser } from "../models/users";
import schema from "../schema";
import {
  campaignArgs,
  expectApiError,
  opportunityArgs,
  removeSavedCard,
  seedCampaign,
  seedAssignment,
  seedAssignmentFixture,
  seedCreatorId,
  seedOperator,
  seedOpportunity,
  seedOpportunityHistory,
  seedPayout,
  seedPost,
  seedSavedCard,
  seedUser,
  seedWrongOrgCaller,
  withoutDeliverables,
  workosIdentity,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-27T12:00:00Z"));
});

afterEach(() => vi.useRealTimers());

describe("opportunities.close", () => {
  test("lets a company member close an opportunity and hides its brief from creators", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_member", role: "member" });
    const asCreator = await seedUser(t, { subject: "close_creator" });
    const before = await owner.asCompany.query(api.opportunities.get, {
      opportunityId: owner.opportunityId,
    });
    expect(
      await asCreator.query(api.opportunities.get, { opportunityId: owner.opportunityId }),
    ).toMatchObject({ _id: owner.opportunityId, companyName: "Acme" });
    const result = await owner.asCompany.mutation(api.opportunities.close, {
      opportunityId: owner.opportunityId,
    });
    expect(result).toEqual({ ...before, status: "closed" });
    await expectApiError(
      () => asCreator.query(api.opportunities.get, { opportunityId: owner.opportunityId }),
      "not_found",
    );
    const feed = await asCreator.query(api.opportunities.discover, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(feed.page).toEqual([]);
    expect(feed.isDone).toBe(true);
  });

  test("lets a company admin close a paused opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_admin", role: "admin" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" }),
    );
    const result = await owner.asCompany.mutation(api.opportunities.close, {
      opportunityId: owner.opportunityId,
    });
    expect(result.status).toBe("closed");
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual({ ...result, niches: undefined, skills: undefined, languages: undefined });
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" });
    await expectApiError(
      () => t.mutation(api.opportunities.close, { opportunityId: owner.opportunityId }),
      "not_authenticated",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" });
    const asCreator = await seedUser(t, { subject: "close_creator" });
    await expectApiError(
      () => asCreator.mutation(api.opportunities.close, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" });
    const asOperator = await seedOperator(t, "close_operator");
    await expectApiError(
      () => asOperator.mutation(api.opportunities.close, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("conceals another company's opportunity and leaves it unchanged", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" });
    const other = await seedCampaign(t, { subject: "close_other", orgId: "org_other" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    await expectApiError(
      () =>
        other.asCompany.mutation(api.opportunities.close, { opportunityId: owner.opportunityId }),
      "not_found",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("rejects a forged organization claim", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner", orgId: "org_other" });
    const asWrongOrg = await seedWrongOrgCaller(t);
    await expectApiError(
      () => asWrongOrg.mutation(api.opportunities.close, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("rejects a deactivated company member", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" });
    await t.run(async (ctx) => await deactivateUser(ctx, "close_owner"));
    await expectApiError(
      () =>
        owner.asCompany.mutation(api.opportunities.close, { opportunityId: owner.opportunityId }),
      "account_deactivated",
    );
  });

  test("rejects edits bundled into a close request", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" });
    const args = { opportunityId: owner.opportunityId, title: "Changed title" };
    await expect(owner.asCompany.mutation(api.opportunities.close, args)).rejects.toThrow(
      "Unexpected field `title`",
    );
  });
});

describe("opportunities.closeExpired", () => {
  test("continues a full batch through scheduled mutations until all overdue rows are closed", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const owner = await seedCampaign(t, { subject: "deadline_owner" });
    const ids = await t.run(async (ctx) => {
      const result = [];
      for (const status of ["open", "paused"] as const) {
        for (let i = 0; i < 51; i++) {
          const id = await ctx.db.insert("opportunities", {
            ...withoutDeliverables(opportunityArgs(owner.campaignId, { deadline: Date.now() - 1 })),
            companyId: owner.membership.companyId,
            createdBy: owner.membership._id,
            numFilledSlots: 0,
            status,
          });
          result.push(id);
        }
      }
      return result;
    });

    expect(await t.mutation(internal.opportunities.closeExpired, {})).toBeNull();
    const firstPass = await t.run(async (ctx) =>
      Promise.all(ids.map(async (id) => await ctx.db.get("opportunities", id))),
    );
    expect(firstPass.filter((opportunity) => opportunity?.status === "closed")).toHaveLength(100);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const finalPass = await t.run(async (ctx) =>
      Promise.all(ids.map(async (id) => await ctx.db.get("opportunities", id))),
    );
    expect(finalPass.every((opportunity) => opportunity?.status === "closed")).toBe(true);
    // Each close also enqueues its own notifyClosed sweep, so filter to the drain's continuation.
    const jobs = await t.run(
      async (ctx) => await ctx.db.system.query("_scheduled_functions").take(200),
    );
    const continuations = jobs.filter((job) => job.name.includes("closeExpired"));
    expect(continuations).toHaveLength(1);
    expect(jobs.every((job) => job.state.kind === "success")).toBe(true);
  });

  test("does not schedule continuation when no opportunities are overdue", async () => {
    const t = convexTest(schema, modules);
    await seedOpportunity(t, { subject: "deadline_owner" });
    expect(await t.mutation(internal.opportunities.closeExpired, {})).toBeNull();
    expect(
      await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").take(1)),
    ).toEqual([]);
  });

  test("deadline closure removes an opportunity from creator get and discovery", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "deadline_owner" });
    const asCreator = await seedUser(t, { subject: "deadline_creator" });
    vi.advanceTimersByTime(86_400_000);
    await t.mutation(internal.opportunities.closeExpired, {});
    await expectApiError(
      () => asCreator.query(api.opportunities.get, { opportunityId: owner.opportunityId }),
      "not_found",
    );
    const feed = await asCreator.query(api.opportunities.discover, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(feed.page).toEqual([]);
    expect(feed.isDone).toBe(true);
  });
});

describe("opportunities.pause", () => {
  test("lets a company member pause a brief and hides it from creator get and discovery", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_member", role: "member" });
    const asCreator = await seedUser(t, { subject: "pause_creator" });
    const before = await owner.asCompany.query(api.opportunities.get, {
      opportunityId: owner.opportunityId,
    });
    expect(
      await asCreator.query(api.opportunities.get, { opportunityId: owner.opportunityId }),
    ).toMatchObject({ _id: owner.opportunityId, companyName: "Acme" });

    const result = await owner.asCompany.mutation(api.opportunities.pause, {
      opportunityId: owner.opportunityId,
    });

    expect(result).toEqual({ ...before, status: "paused" });
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual({ ...result, niches: undefined, skills: undefined, languages: undefined });
    await expectApiError(
      () => asCreator.query(api.opportunities.get, { opportunityId: owner.opportunityId }),
      "not_found",
    );
    const feed = await asCreator.query(api.opportunities.discover, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(feed.page).toEqual([]);
    expect(feed.isDone).toBe(true);
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_owner" });
    await expectApiError(
      () => t.mutation(api.opportunities.pause, { opportunityId: owner.opportunityId }),
      "not_authenticated",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_owner" });
    const asCreator = await seedUser(t, { subject: "pause_creator" });
    await expectApiError(
      () => asCreator.mutation(api.opportunities.pause, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_owner" });
    const asOperator = await seedOperator(t, "pause_operator");
    await expectApiError(
      () => asOperator.mutation(api.opportunities.pause, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("conceals another company's opportunity without changing it", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_owner" });
    const other = await seedCampaign(t, { subject: "pause_other", orgId: "org_other" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    await expectApiError(
      () =>
        other.asCompany.mutation(api.opportunities.pause, { opportunityId: owner.opportunityId }),
      "not_found",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("rejects a forged organization claim", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_owner", orgId: "org_other" });
    const asWrongOrg = await seedWrongOrgCaller(t);
    await expectApiError(
      () => asWrongOrg.mutation(api.opportunities.pause, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });
});

describe("opportunities.resume", () => {
  test("lets a company admin resume a brief and restores creator get and discovery visibility", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_admin", role: "admin" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" }),
    );
    const asCreator = await seedUser(t, { subject: "resume_creator" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );

    const result = await owner.asCompany.mutation(api.opportunities.resume, {
      opportunityId: owner.opportunityId,
    });

    expect(result).toEqual({ ...before, status: "open", niches: [], skills: [], languages: [] });
    const creatorView = await asCreator.query(api.opportunities.get, {
      opportunityId: owner.opportunityId,
    });
    expect(creatorView).toMatchObject({
      _id: owner.opportunityId,
      status: "open",
      companyName: "Acme",
    });
    expect(creatorView).not.toHaveProperty("createdBy");
    const feed = await asCreator.query(api.opportunities.discover, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(feed.page).toEqual([creatorView]);
    expect(feed.isDone).toBe(true);
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    await expectApiError(
      () => t.mutation(api.opportunities.resume, { opportunityId: owner.opportunityId }),
      "not_authenticated",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    const asCreator = await seedUser(t, { subject: "resume_creator" });
    await expectApiError(
      () => asCreator.mutation(api.opportunities.resume, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    const asOperator = await seedOperator(t, "resume_operator");
    await expectApiError(
      () => asOperator.mutation(api.opportunities.resume, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("conceals another company's paused opportunity without changing it", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" }),
    );
    const other = await seedCampaign(t, { subject: "resume_other", orgId: "org_other" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    await expectApiError(
      () =>
        other.asCompany.mutation(api.opportunities.resume, { opportunityId: owner.opportunityId }),
      "not_found",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("rejects a forged organization claim", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner", orgId: "org_other" });
    const asWrongOrg = await seedWrongOrgCaller(t);
    await expectApiError(
      () => asWrongOrg.mutation(api.opportunities.resume, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });
});

describe("opportunities.publish", () => {
  test("lets a company member publish a draft, making its brief visible to creators", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "publish_member", role: "member" },
      { status: "draft" },
    );
    const asCreator = await seedUser(t, { subject: "publish_creator" });
    await expectApiError(
      () => asCreator.query(api.opportunities.get, { opportunityId: owner.opportunityId }),
      "not_found",
    );
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );

    const result = await owner.asCompany.mutation(api.opportunities.publish, {
      opportunityId: owner.opportunityId,
    });

    expect(result).toEqual({ ...before, status: "open", niches: [], skills: [], languages: [] });
    const creatorView = await asCreator.query(api.opportunities.get, {
      opportunityId: owner.opportunityId,
    });
    expect(creatorView).toMatchObject({
      _id: owner.opportunityId,
      status: "open",
      companyName: "Acme",
    });
    expect(creatorView).not.toHaveProperty("createdBy");
    const feed = await asCreator.query(api.opportunities.discover, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(feed.page).toEqual([creatorView]);
    expect(feed.isDone).toBe(true);
  });

  test("lets a company admin publish a draft", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "publish_admin", role: "admin" },
      { status: "draft" },
    );
    const result = await owner.asCompany.mutation(api.opportunities.publish, {
      opportunityId: owner.opportunityId,
    });
    expect(result.status).toBe("open");
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual({ ...result, niches: undefined, skills: undefined, languages: undefined });
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    await expectApiError(
      () => t.mutation(api.opportunities.publish, { opportunityId: owner.opportunityId }),
      "not_authenticated",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    const asCreator = await seedUser(t, { subject: "publish_creator" });
    await expectApiError(
      () => asCreator.mutation(api.opportunities.publish, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    const asOperator = await seedOperator(t, "publish_operator");
    await expectApiError(
      () => asOperator.mutation(api.opportunities.publish, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("conceals another company's draft and leaves it unchanged", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    const other = await seedCampaign(t, { subject: "publish_other", orgId: "org_other" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    await expectApiError(
      () =>
        other.asCompany.mutation(api.opportunities.publish, { opportunityId: owner.opportunityId }),
      "not_found",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("rejects a forged organization claim", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "publish_owner", orgId: "org_other" },
      { status: "draft" },
    );
    const asWrongOrg = await seedWrongOrgCaller(t);
    await expectApiError(
      () => asWrongOrg.mutation(api.opportunities.publish, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("rejects a deactivated company member", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    await t.run(async (ctx) => await deactivateUser(ctx, "publish_owner"));
    await expectApiError(
      () =>
        owner.asCompany.mutation(api.opportunities.publish, { opportunityId: owner.opportunityId }),
      "account_deactivated",
    );
  });

  test("rejects fields that try to edit the draft while publishing", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    const args = { opportunityId: owner.opportunityId, deadline: Date.now() + 172_800_000 };
    await expect(owner.asCompany.mutation(api.opportunities.publish, args)).rejects.toThrow(
      "Unexpected field `deadline`",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ status: "draft" });
  });
});

describe("opportunities.remove", () => {
  test("lets a company member remove an unused draft and returns null", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "remove_member", role: "member" },
      { status: "draft" },
    );
    expect(
      await owner.asCompany.mutation(api.opportunities.remove, {
        opportunityId: owner.opportunityId,
      }),
    ).toBeNull();
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toBeNull();
  });

  test("lets a company admin remove an unused draft", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "remove_admin", role: "admin" },
      { status: "draft" },
    );
    await owner.asCompany.mutation(api.opportunities.remove, {
      opportunityId: owner.opportunityId,
    });
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toBeNull();
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" }, { status: "draft" });
    await expectApiError(
      () => t.mutation(api.opportunities.remove, { opportunityId: owner.opportunityId }),
      "not_authenticated",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" }, { status: "draft" });
    const asCreator = await seedUser(t, { subject: "remove_creator" });
    await expectApiError(
      () => asCreator.mutation(api.opportunities.remove, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" }, { status: "draft" });
    const asOperator = await seedOperator(t, "remove_operator");
    await expectApiError(
      () => asOperator.mutation(api.opportunities.remove, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("conceals another company's draft and leaves it unchanged", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" }, { status: "draft" });
    const other = await seedCampaign(t, { subject: "remove_other", orgId: "org_other" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    await expectApiError(
      () =>
        other.asCompany.mutation(api.opportunities.remove, { opportunityId: owner.opportunityId }),
      "not_found",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("rejects a forged organization claim", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "remove_owner", orgId: "org_other" },
      { status: "draft" },
    );
    const asWrongOrg = await seedWrongOrgCaller(t);
    await expectApiError(
      () => asWrongOrg.mutation(api.opportunities.remove, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("rejects a deactivated company member", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" }, { status: "draft" });
    await t.run(async (ctx) => await deactivateUser(ctx, "remove_owner"));
    await expectApiError(
      () =>
        owner.asCompany.mutation(api.opportunities.remove, { opportunityId: owner.opportunityId }),
      "account_deactivated",
    );
  });
});

describe("opportunities.update", () => {
  test("lets a company member update a brief and preserves omitted fields", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "update_member", role: "member" },
      { productAccessLink: "https://example.com/product" },
    );
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );

    const result = await owner.asCompany.mutation(api.opportunities.update, {
      opportunityId: owner.opportunityId,
      title: "  Evening routine  ",
    });

    expect(result).toEqual({
      ...before,
      title: "Evening routine",
      niches: [],
      skills: [],
      languages: [],
    });
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual({ ...result, niches: undefined, skills: undefined, languages: undefined });
  });

  test("sets and clears an opportunity's minimum follower range", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "update_followers" },
      { minFollowerRange: "10k-50k" },
    );

    const raised = await owner.asCompany.mutation(api.opportunities.update, {
      opportunityId: owner.opportunityId,
      minFollowerRange: "50k-100k",
    });
    expect(raised.minFollowerRange).toBe("50k-100k");

    const cleared = await owner.asCompany.mutation(api.opportunities.update, {
      opportunityId: owner.opportunityId,
      minFollowerRange: null,
    });
    expect(cleared).not.toHaveProperty("minFollowerRange");
  });

  test("lets a company admin remove an optional product link", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "update_admin", role: "admin" },
      { productAccessLink: "https://example.com/product" },
    );

    const result = await owner.asCompany.mutation(api.opportunities.update, {
      opportunityId: owner.opportunityId,
      productAccessLink: null,
    });

    expect(result).not.toHaveProperty("productAccessLink");
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual({ ...result, niches: undefined, skills: undefined, languages: undefined });
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    await expectApiError(
      () =>
        t.mutation(api.opportunities.update, {
          opportunityId: owner.opportunityId,
          title: "New title",
        }),
      "not_authenticated",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    const asCreator = await seedUser(t, { subject: "update_creator" });
    await expectApiError(
      () =>
        asCreator.mutation(api.opportunities.update, {
          opportunityId: owner.opportunityId,
          title: "New title",
        }),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    const asOperator = await seedOperator(t, "update_operator");
    await expectApiError(
      () =>
        asOperator.mutation(api.opportunities.update, {
          opportunityId: owner.opportunityId,
          title: "New title",
        }),
      "forbidden",
    );
  });

  test("conceals another company's opportunity and leaves it unchanged", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    const other = await seedCampaign(t, { subject: "update_other", orgId: "org_other" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );

    await expectApiError(
      () =>
        other.asCompany.mutation(api.opportunities.update, {
          opportunityId: owner.opportunityId,
          title: "New title",
        }),
      "not_found",
    );

    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("rejects a forged organization claim", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner", orgId: "org_other" });
    const asWrongOrg = await seedWrongOrgCaller(t);
    await expectApiError(
      () =>
        asWrongOrg.mutation(api.opportunities.update, {
          opportunityId: owner.opportunityId,
          title: "New title",
        }),
      "forbidden",
    );
  });

  test("rejects direct status changes", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    const args = { opportunityId: owner.opportunityId, status: "closed" };
    await expect(owner.asCompany.mutation(api.opportunities.update, args)).rejects.toThrow(
      "Unexpected field `status`",
    );
  });

  test("rejects campaign reassignment", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    const args = { opportunityId: owner.opportunityId, campaignId: owner.campaignId };
    await expect(owner.asCompany.mutation(api.opportunities.update, args)).rejects.toThrow(
      "Unexpected field `campaignId`",
    );
  });
});

describe("opportunities.discover", () => {
  test("searches titles and pages through the matches", async () => {
    const t = convexTest(schema, modules);
    const first = await seedOpportunity(
      t,
      { subject: "search_one" },
      { title: "Agent launch video" },
    );
    const second = await seedOpportunity(t, { subject: "search_two" }, { title: "Agent demo" });
    await seedOpportunity(t, { subject: "search_other" }, { title: "Database tutorial" });
    const asCreator = await seedUser(t, { subject: "search_creator" });

    const page = await asCreator.query(api.opportunities.discover, {
      search: " agent ",
      paginationOpts: { numItems: 1, cursor: null },
    });
    const next = await asCreator.query(api.opportunities.discover, {
      search: " agent ",
      paginationOpts: { numItems: 1, cursor: page.continueCursor },
    });

    expect([...page.page, ...next.page].map((brief) => brief._id).sort()).toEqual(
      [first.opportunityId, second.opportunityId].sort(),
    );
    expect(page.isDone).toBe(false);
    expect(next.isDone).toBe(true);
  });

  test("narrows the feed by niches, skills, type, and the caller's applications", async () => {
    const t = convexTest(schema, modules);
    const llms = await seedOpportunity(t, { subject: "filter_llms" }, { niches: ["llms"] });
    const python = await seedOpportunity(
      t,
      { subject: "filter_python" },
      { skills: ["python"], isGated: true },
    );
    const asCreator = await seedUser(t, { subject: "filter_creator" });
    const creatorId = await seedCreatorId(t, "filter_creator");
    await t.run(
      async (ctx) =>
        await ctx.db.insert("applications", {
          opportunityId: python.opportunityId,
          creatorId,
          companyId: python.membership.companyId,
          status: "pending",
        }),
    );
    const ids = async (
      filters: Omit<FunctionArgs<typeof api.opportunities.discover>, "paginationOpts">,
    ) =>
      (
        await asCreator.query(api.opportunities.discover, {
          ...filters,
          paginationOpts: { numItems: 10, cursor: null },
        })
      ).page.map((brief) => brief._id);

    expect(await ids({ niches: ["LLMs", "databases"] })).toEqual([llms.opportunityId]);
    expect(await ids({ skills: ["python"] })).toEqual([python.opportunityId]);
    expect(await ids({ isGated: false })).toEqual([llms.opportunityId]);
    expect(await ids({ applied: true })).toEqual([python.opportunityId]);
    expect(await ids({ niches: ["llms"], skills: ["python"] })).toEqual([]);
  });

  test("includes only the caller's own application and assignment", async () => {
    const t = convexTest(schema, modules);
    const applied = await seedOpportunity(t, { subject: "progress_applied" });
    const claimed = await seedOpportunity(t, { subject: "progress_claimed" });
    const asCreator = await seedUser(t, { subject: "progress_creator" });
    const creatorId = await seedCreatorId(t, "progress_creator");
    const otherId = await seedCreatorId(t, "progress_other");
    const applicationId = await t.run(
      async (ctx) =>
        await ctx.db.insert("applications", {
          opportunityId: applied.opportunityId,
          creatorId,
          companyId: applied.membership.companyId,
          status: "pending",
        }),
    );
    const assignmentId = await seedAssignment(t, {
      opportunityId: claimed.opportunityId,
      creatorId,
    });
    await seedAssignment(t, { opportunityId: applied.opportunityId, creatorId: otherId });

    const result = await asCreator.query(api.opportunities.discover, {
      paginationOpts: { numItems: 10, cursor: null },
    });

    const byId = new Map(result.page.map((brief) => [brief._id, brief]));
    expect(byId.get(applied.opportunityId)).toMatchObject({
      application: { _id: applicationId, status: "pending" },
      assignment: null,
    });
    expect(byId.get(claimed.opportunityId)).toMatchObject({
      application: null,
      assignment: { _id: assignmentId, status: "termsPending" },
    });
  });

  test("actedOn filters by whether the caller applied to or claimed the brief", async () => {
    const t = convexTest(schema, modules);
    const applied = await seedOpportunity(t, { subject: "acted_applied" });
    const claimed = await seedOpportunity(t, { subject: "acted_claimed" });
    const untouched = await seedOpportunity(t, { subject: "acted_untouched" });
    const asCreator = await seedUser(t, { subject: "acted_creator" });
    const creatorId = await seedCreatorId(t, "acted_creator");
    await t.run(
      async (ctx) =>
        await ctx.db.insert("applications", {
          opportunityId: applied.opportunityId,
          creatorId,
          companyId: applied.membership.companyId,
          status: "pending",
        }),
    );
    await seedAssignment(t, { opportunityId: claimed.opportunityId, creatorId });
    const ids = async (actedOn: boolean) =>
      (
        await asCreator.query(api.opportunities.discover, {
          actedOn,
          paginationOpts: { numItems: 10, cursor: null },
        })
      ).page
        .map((brief) => brief._id)
        .sort();

    expect(await ids(false)).toEqual([untouched.opportunityId]);
    expect(await ids(true)).toEqual([applied.opportunityId, claimed.opportunityId].sort());
  });

  describe("applied filter", () => {
    const discoverIds = async (
      caller: Awaited<ReturnType<typeof seedUser>>,
      filters: Omit<FunctionArgs<typeof api.opportunities.discover>, "paginationOpts">,
    ) =>
      (
        await caller.query(api.opportunities.discover, {
          ...filters,
          paginationOpts: { numItems: 10, cursor: null },
        })
      ).page
        .map((brief) => brief._id)
        .sort();

    test("applied:false keeps only briefs the caller hasn't applied to, in any status", async () => {
      const t = convexTest(schema, modules);
      const pending = await seedOpportunity(t, { subject: "not_applied_pending" });
      const rejected = await seedOpportunity(t, { subject: "not_applied_rejected" });
      const untouched = await seedOpportunity(t, { subject: "not_applied_untouched" });
      const asCreator = await seedUser(t, { subject: "not_applied_creator" });
      const creatorId = await seedCreatorId(t, "not_applied_creator");
      await t.run(async (ctx) => {
        await ctx.db.insert("applications", {
          opportunityId: pending.opportunityId,
          creatorId,
          companyId: pending.membership.companyId,
          status: "pending",
        });
        await ctx.db.insert("applications", {
          opportunityId: rejected.opportunityId,
          creatorId,
          companyId: rejected.membership.companyId,
          status: "rejected",
        });
      });

      expect(await discoverIds(asCreator, { applied: false })).toEqual([untouched.opportunityId]);
      expect(await discoverIds(asCreator, { applied: true })).toEqual(
        [pending.opportunityId, rejected.opportunityId].sort(),
      );
      expect(await discoverIds(asCreator, {})).toEqual(
        [pending.opportunityId, rejected.opportunityId, untouched.opportunityId].sort(),
      );
    });

    test("applied:false ignores other creators' applications", async () => {
      const t = convexTest(schema, modules);
      const brief = await seedOpportunity(t, { subject: "not_applied_others_owner" });
      const asCreator = await seedUser(t, { subject: "not_applied_others_creator" });
      const otherId = await seedCreatorId(t, "not_applied_others_other");
      await t.run(
        async (ctx) =>
          await ctx.db.insert("applications", {
            opportunityId: brief.opportunityId,
            creatorId: otherId,
            companyId: brief.membership.companyId,
            status: "pending",
          }),
      );

      expect(await discoverIds(asCreator, { applied: false })).toEqual([brief.opportunityId]);
      expect(await discoverIds(asCreator, { applied: true })).toEqual([]);
    });

    test("applied:false keeps briefs the caller claimed without applying", async () => {
      const t = convexTest(schema, modules);
      const claimed = await seedOpportunity(
        t,
        { subject: "not_applied_claimed_owner" },
        { isGated: false },
      );
      const asCreator = await seedUser(t, { subject: "not_applied_claimed_creator" });
      const creatorId = await seedCreatorId(t, "not_applied_claimed_creator");
      const applied = await seedOpportunity(t, { subject: "not_applied_claimed_applied" });
      await seedAssignment(t, { opportunityId: claimed.opportunityId, creatorId });
      await t.run(
        async (ctx) =>
          await ctx.db.insert("applications", {
            opportunityId: applied.opportunityId,
            creatorId,
            companyId: applied.membership.companyId,
            status: "accepted",
          }),
      );

      expect(await discoverIds(asCreator, { applied: false })).toEqual([claimed.opportunityId]);
      expect(await discoverIds(asCreator, { applied: true })).toEqual([applied.opportunityId]);
    });

    test("applied:false leaves applied briefs out of matches and every page", async () => {
      const t = convexTest(schema, modules);
      const appliedMatch = await seedOpportunity(t, { subject: "not_applied_page_applied" });
      const openMatch = await seedOpportunity(t, { subject: "not_applied_page_match" });
      const unscored = await seedOpportunity(t, { subject: "not_applied_page_unscored" });
      const asCreator = await seedUser(t, { subject: "not_applied_page_creator" });
      const creatorId = await seedCreatorId(t, "not_applied_page_creator");
      await t.run(async (ctx) => {
        await ctx.db.insert("opportunityScores", {
          creatorId,
          opportunityId: appliedMatch.opportunityId,
          score: 0.9,
        });
        await ctx.db.insert("opportunityScores", {
          creatorId,
          opportunityId: openMatch.opportunityId,
          score: 0.8,
        });
        await ctx.db.insert("applications", {
          opportunityId: appliedMatch.opportunityId,
          creatorId,
          companyId: appliedMatch.membership.companyId,
          status: "pending",
        });
      });

      const shown: string[] = [];
      let cursor: string | null = null;
      for (let request = 0; request < 10; request++) {
        const result: FunctionReturnType<typeof api.opportunities.discover> = await asCreator.query(
          api.opportunities.discover,
          {
            applied: false,
            paginationOpts: { numItems: 1, cursor },
          },
        );
        shown.push(...result.page.map((brief) => brief._id));
        if (result.isDone) break;
        cursor = result.continueCursor;
      }

      expect(shown).toHaveLength(new Set(shown).size);
      expect([...shown].sort()).toEqual([openMatch.opportunityId, unscored.opportunityId].sort());
    });

    test("applied:false combines with search", async () => {
      const t = convexTest(schema, modules);
      const applied = await seedOpportunity(
        t,
        { subject: "not_applied_search_x" },
        { title: "Agent X" },
      );
      const open = await seedOpportunity(
        t,
        { subject: "not_applied_search_y" },
        { title: "Agent Y" },
      );
      const asCreator = await seedUser(t, { subject: "not_applied_search_creator" });
      const creatorId = await seedCreatorId(t, "not_applied_search_creator");
      await t.run(
        async (ctx) =>
          await ctx.db.insert("applications", {
            opportunityId: applied.opportunityId,
            creatorId,
            companyId: applied.membership.companyId,
            status: "pending",
          }),
      );

      expect(await discoverIds(asCreator, { search: "agent", applied: false })).toEqual([
        open.opportunityId,
      ]);
    });
  });

  test("says how well each brief matches the caller's profile", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "match_owner" },
      { skills: ["python", "go"], minFollowerRange: "50k-100k" },
    );
    const asCreator = await seedUser(t, { subject: "match_creator" });
    await asCreator.mutation(api.creators.update, { skills: ["python"], followerRange: "10k-50k" });

    const [brief] = (
      await asCreator.query(api.opportunities.discover, {
        paginationOpts: { numItems: 10, cursor: null },
      })
    ).page;

    expect(brief._id).toBe(owner.opportunityId);
    expect(brief.match).toMatchObject({
      matchedSkills: ["python"],
      missingSkills: ["go"],
      meetsFollowerMinimum: false,
      isEligible: false,
    });
  });

  test("keeps only briefs the caller is eligible for", async () => {
    const t = convexTest(schema, modules);
    const open = await seedOpportunity(t, { subject: "eligible_open" }, { skills: ["python"] });
    await seedOpportunity(t, { subject: "eligible_missing" }, { skills: ["go"] });
    await seedOpportunity(
      t,
      { subject: "eligible_reach" },
      { skills: ["python"], minFollowerRange: "100k-500k" },
    );
    const asCreator = await seedUser(t, { subject: "eligible_creator" });
    await asCreator.mutation(api.creators.update, { skills: ["python"] });

    const result = await asCreator.query(api.opportunities.discover, {
      eligible: true,
      paginationOpts: { numItems: 10, cursor: null },
    });

    expect(result.page.map((brief) => brief._id)).toEqual([open.opportunityId]);
  });

  test("returns public briefs with company names to a creator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "discover_owner" },
      {
        isGated: true,
        productAccessLink: "https://example.com/private-product",
      },
    );
    await t.run(
      async (ctx) =>
        await ctx.db.patch("companies", owner.membership.companyId, { name: "Discovery Brand" }),
    );
    const asCreator = await seedUser(t, { subject: "discover_creator" });

    const result = await asCreator.query(api.opportunities.discover, {
      paginationOpts: { numItems: 10, cursor: null },
    });

    expect(result.page).toMatchObject([
      { _id: owner.opportunityId, companyName: "Discovery Brand", isGated: true },
    ]);
    expect(Object.keys(result.page[0]).sort()).toEqual(
      [
        "_id",
        "_creationTime",
        "companyName",
        "isStarred",
        "application",
        "assignment",
        "match",
        "niches",
        "skills",
        "languages",
        "title",
        "description",
        "isGated",
        "usesAiReviewDefault",
        "maxSlots",
        "numFilledSlots",
        "deadline",
        "status",
        "fixedFeeCents",
        "cpmRateCents",
        "paymentCapCents",
        "contentRequirements",
        "reviewPolicy",
      ].sort(),
    );
    expect(result.isDone).toBe(true);
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    await expectApiError(
      () =>
        t.query(api.opportunities.discover, {
          applied: false,
          paginationOpts: { numItems: 10, cursor: null },
        }),
      "not_authenticated",
    );
  });

  test("rejects a company caller", async () => {
    const t = convexTest(schema, modules);
    const { asCompany } = await seedCampaign(t, { subject: "discover_company" });
    await expectApiError(
      () =>
        asCompany.query(api.opportunities.discover, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "discover_operator");
    await expectApiError(
      () =>
        asOperator.query(api.opportunities.discover, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
      "forbidden",
    );
  });

  test("rejects an unsynced creator", async () => {
    const t = convexTest(schema, modules);
    const asUnsynced = t.withIdentity(workosIdentity({ subject: "discover_unsynced" }));
    await expectApiError(
      () =>
        asUnsynced.query(api.opportunities.discover, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
      "not_synced",
    );
  });

  test("rejects an inactive creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "discover_inactive_creator" });
    await t.run(async (ctx) => await deactivateUser(ctx, "discover_inactive_creator"));
    await expectApiError(
      () =>
        asCreator.query(api.opportunities.discover, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
      "account_deactivated",
    );
  });
});

describe("opportunities.list", () => {
  test("allows a company member to list their company's stored opportunities", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "list_owner", role: "member" });
    await seedOpportunity(t, { subject: "other_owner", orgId: "org_other" });

    const result = await owner.asCompany.query(api.opportunities.list, {
      campaignId: owner.campaignId,
      status: "open",
      paginationOpts: { numItems: 10, cursor: null },
    });

    expect(result.page).toEqual([
      {
        ...(await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId))),
        niches: [],
        skills: [],
        languages: [],
      },
    ]);
    expect(result.isDone).toBe(true);
  });

  test("allows a company admin to list drafts without filters", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "list_admin", role: "admin" },
      { status: "draft" },
    );

    const result = await owner.asCompany.query(api.opportunities.list, {
      paginationOpts: { numItems: 10, cursor: null },
    });

    expect(result.page).toEqual([
      {
        ...(await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId))),
        niches: [],
        skills: [],
        languages: [],
      },
    ]);
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    await expectApiError(
      () =>
        t.query(api.opportunities.list, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
      "not_authenticated",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "list_creator" });
    await expectApiError(
      () =>
        asCreator.query(api.opportunities.list, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "list_operator");
    await expectApiError(
      () =>
        asOperator.query(api.opportunities.list, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
      "forbidden",
    );
  });

  test("rejects a company caller claiming an organization they do not belong to", async () => {
    const t = convexTest(schema, modules);
    const asWrongOrg = await seedWrongOrgCaller(t);
    await expectApiError(
      () =>
        asWrongOrg.query(api.opportunities.list, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
      "forbidden",
    );
  });

  test("rejects an invalid status", async () => {
    const t = convexTest(schema, modules);
    const { asCompany } = await seedCampaign(t, { subject: "list_owner" });
    await expect(
      asCompany.query(api.opportunities.list, {
        // @ts-expect-error Exercise the public argument validator.
        status: "archived",
        paginationOpts: { numItems: 10, cursor: null },
      }),
    ).rejects.toThrow(
      'Validator error: Expected one of literal, literal, literal, literal, got `"archived"`',
    );
  });

  test("rejects a client-supplied company scope", async () => {
    const t = convexTest(schema, modules);
    const { asCompany, membership } = await seedCampaign(t, { subject: "list_owner" });
    await expect(
      asCompany.query(api.opportunities.list, {
        // @ts-expect-error Company scope must come from the authenticated membership.
        companyId: membership.companyId,
        paginationOpts: { numItems: 10, cursor: null },
      }),
    ).rejects.toThrow("Unexpected field `companyId`");
  });
});

describe("opportunities.counts", () => {
  test("counts one campaign's opportunities per status", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "counts_owner", role: "member" });
    await t.run(async (ctx) => {
      await createOpportunity(
        ctx,
        owner.membership,
        opportunityArgs(owner.campaignId, { status: "draft" }),
      );
      const paused = await createOpportunity(
        ctx,
        owner.membership,
        opportunityArgs(owner.campaignId),
      );
      await ctx.db.patch("opportunities", paused, { status: "paused" });
      const otherCampaign = await createCampaign(ctx, {
        companyId: owner.membership.companyId,
        createdBy: owner.membership._id,
        ...campaignArgs(),
      });
      await createOpportunity(ctx, owner.membership, opportunityArgs(otherCampaign));
    });

    const counts = await owner.asCompany.query(api.opportunities.counts, {
      campaignId: owner.campaignId,
    });

    expect(counts).toEqual({
      draft: { value: 1, capped: false },
      open: { value: 1, capped: false },
      paused: { value: 1, capped: false },
      closed: { value: 0, capped: false },
    });
  });

  test("rejects another company's campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "counts_owner" });
    const other = await seedCampaign(t, { subject: "counts_other", orgId: "org_other" });

    await expectApiError(
      () => other.asCompany.query(api.opportunities.counts, { campaignId: owner.campaignId }),
      "not_found",
    );
  });
});

describe("opportunities.applicantCount", () => {
  test("counts only applications still waiting for a decision", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "applicants_owner", role: "member" });
    await seedOpportunityHistory(t, owner.opportunityId);

    expect(
      await owner.asCompany.query(api.opportunities.applicantCount, {
        opportunityId: owner.opportunityId,
      }),
    ).toEqual({ value: 1, capped: false });
  });

  test("rejects another company's opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "applicants_owner" });
    const other = await seedCampaign(t, { subject: "applicants_other", orgId: "org_other" });

    await expectApiError(
      () =>
        other.asCompany.query(api.opportunities.applicantCount, {
          opportunityId: owner.opportunityId,
        }),
      "not_found",
    );
  });
});

describe("opportunities.applicationCount", () => {
  test("counts applications in every status", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, {
      subject: "application_count_owner",
      role: "member",
    });
    await seedOpportunityHistory(t, owner.opportunityId);

    expect(
      await owner.asCompany.query(api.opportunities.applicationCount, {
        opportunityId: owner.opportunityId,
      }),
    ).toEqual({ value: 3, capped: false });
  });

  test("stops at 100 and flags the count as capped", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, {
      subject: "application_count_cap_owner",
    });
    const creatorId = await seedCreatorId(t, "application_count_cap_creator");
    await t.run(async (ctx) => {
      for (let i = 0; i < 101; i++) {
        await ctx.db.insert("applications", {
          opportunityId: owner.opportunityId,
          creatorId,
          companyId: owner.membership.companyId,
          status: "pending",
        });
      }
    });

    expect(
      await owner.asCompany.query(api.opportunities.applicationCount, {
        opportunityId: owner.opportunityId,
      }),
    ).toEqual({ value: 100, capped: true });
  });

  test("rejects another company's opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, {
      subject: "application_count_owner",
    });
    const other = await seedCampaign(t, {
      subject: "application_count_other",
      orgId: "org_other",
    });

    await expectApiError(
      () =>
        other.asCompany.query(api.opportunities.applicationCount, {
          opportunityId: owner.opportunityId,
        }),
      "not_found",
    );
  });
});

describe("opportunities.create", () => {
  test("rejects an inactive company through the shared membership guard", async () => {
    const t = convexTest(schema, modules);
    const { asCompany, campaignId, membership } = await seedCampaign(t, { subject: "op_inactive" });
    await t.run(
      async (ctx) => await ctx.db.patch("companies", membership.companyId, { isActive: false }),
    );

    await expectApiError(
      () => asCompany.mutation(api.opportunities.create, opportunityArgs(campaignId)),
      "forbidden",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("allows a company admin to save a draft", async () => {
    const t = convexTest(schema, modules);
    const { asCompany, campaignId } = await seedCampaign(t, {
      subject: "op_admin",
      role: "admin",
      status: "draft",
    });

    const id = await asCompany.mutation(
      api.opportunities.create,
      opportunityArgs(campaignId, { status: "draft" }),
    );
    expect(await t.run(async (ctx) => await ctx.db.get("opportunities", id))).toMatchObject({
      status: "draft",
      numFilledSlots: 0,
    });
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const { campaignId } = await seedCampaign(t, { subject: "op_owner" });

    await expectApiError(
      () => t.mutation(api.opportunities.create, opportunityArgs(campaignId)),
      "not_authenticated",
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const { campaignId } = await seedCampaign(t, { subject: "op_owner" });
    const asCreator = await seedUser(t, { subject: "op_creator" });

    await expectApiError(
      () => asCreator.mutation(api.opportunities.create, opportunityArgs(campaignId)),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const { campaignId } = await seedCampaign(t, { subject: "op_owner" });
    const asOperator = await seedOperator(t, "op_operator");

    await expectApiError(
      () => asOperator.mutation(api.opportunities.create, opportunityArgs(campaignId)),
      "forbidden",
    );
  });

  test("rejects creating in another company's campaign", async () => {
    const t = convexTest(schema, modules);
    const { campaignId } = await seedCampaign(t, { subject: "op_owner" });
    const asOther = await seedUser(t, { subject: "op_other", org: { id: "org_other" } });

    await expectApiError(
      () => asOther.mutation(api.opportunities.create, opportunityArgs(campaignId)),
      "not_found",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects a forged organization claim", async () => {
    const t = convexTest(schema, modules);
    const { campaignId } = await seedCampaign(t, { subject: "op_owner", orgId: "org_other" });
    const asWrongOrg = await seedWrongOrgCaller(t);

    await expectApiError(
      () => asWrongOrg.mutation(api.opportunities.create, opportunityArgs(campaignId)),
      "forbidden",
    );
  });

  test("rejects a caller-supplied companyId", async () => {
    const t = convexTest(schema, modules);
    const { asCompany, campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = { ...opportunityArgs(campaignId), companyId: membership.companyId };

    await expect(asCompany.mutation(api.opportunities.create, args)).rejects.toThrow(
      "Unexpected field `companyId`",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects caller-supplied attribution", async () => {
    const t = convexTest(schema, modules);
    const { asCompany, campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = { ...opportunityArgs(campaignId), createdBy: membership._id };

    await expect(asCompany.mutation(api.opportunities.create, args)).rejects.toThrow(
      "Unexpected field `createdBy`",
    );
  });

  test("rejects caller-supplied filled slots", async () => {
    const t = convexTest(schema, modules);
    const { asCompany, campaignId } = await seedCampaign(t, { subject: "op_owner" });
    const args = { ...opportunityArgs(campaignId), numFilledSlots: 5 };

    await expect(asCompany.mutation(api.opportunities.create, args)).rejects.toThrow(
      "Unexpected field `numFilledSlots`",
    );
  });

  test("derives ownership and attribution for a company member", async () => {
    const t = convexTest(schema, modules);
    const { asCompany, campaignId, membership } = await seedCampaign(t, { subject: "op_member" });
    const args = opportunityArgs(campaignId);

    const id = await asCompany.mutation(api.opportunities.create, args);
    const stored = await t.run(async (ctx) => await ctx.db.get("opportunities", id));

    expect(stored).toMatchObject({
      ...withoutDeliverables(args),
      companyId: membership.companyId,
      createdBy: membership._id,
      numFilledSlots: 0,
    });
  });
});

describe("opportunities.get", () => {
  // The ID can come from a link (`/opportunities?opportunity=<id>`), so a bad one
  // is an item that isn't there, not a failed request.
  test("reports a malformed or other-table ID as not found", async () => {
    const t = convexTest(schema, modules);
    const { asCompany, campaignId } = await seedOpportunity(t, { subject: "op_owner" });
    const asCreator = await seedUser(t, { subject: "op_creator" });

    for (const caller of [asCreator, asCompany]) {
      for (const opportunityId of ["abc", campaignId]) {
        await expectApiError(
          () => caller.query(api.opportunities.get, { opportunityId }),
          "not_found",
        );
      }
    }
  });

  test("allows a creator to view a gated open opportunity", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "op_owner" }, { isGated: true });
    const asCreator = await seedUser(t, { subject: "op_creator" });

    expect(await asCreator.query(api.opportunities.get, { opportunityId })).toMatchObject({
      _id: opportunityId,
      isGated: true,
    });
  });

  test("allows the owner to read its own draft", async () => {
    const t = convexTest(schema, modules);
    const { asCompany, opportunityId } = await seedOpportunity(
      t,
      { subject: "op_owner" },
      { status: "draft" },
    );

    expect(await asCompany.query(api.opportunities.get, { opportunityId })).toMatchObject({
      _id: opportunityId,
      status: "draft",
    });
  });

  test("allows another member of the same company to read a draft", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(
      t,
      { subject: "op_owner" },
      { status: "draft" },
    );
    const asColleague = await seedUser(t, { subject: "op_colleague", org: { id: "org_acme" } });

    expect(await asColleague.query(api.opportunities.get, { opportunityId })).toMatchObject({
      _id: opportunityId,
      status: "draft",
    });
  });

  test("allows an operator to inspect a closed opportunity", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "op_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", opportunityId, { status: "closed" }),
    );
    const asOperator = await seedOperator(t, "op_operator");

    expect(await asOperator.query(api.opportunities.get, { opportunityId })).toMatchObject({
      _id: opportunityId,
      status: "closed",
    });
  });

  test("hides even open opportunities from another company", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "op_owner" });
    const asOther = await seedUser(t, { subject: "op_other", org: { id: "org_other" } });

    await expectApiError(
      () => asOther.query(api.opportunities.get, { opportunityId }),
      "not_found",
    );
  });

  test("rejects a forged organization claim on reads", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "op_owner", orgId: "org_other" });
    const asWrongOrg = await seedWrongOrgCaller(t);

    await expectApiError(
      () => asWrongOrg.query(api.opportunities.get, { opportunityId }),
      "forbidden",
    );
  });

  test("rejects a company token without an organization", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "op_owner" });
    const asNoOrg = t.withIdentity(workosIdentity({ subject: "op_owner" }));

    await expectApiError(
      () => asNoOrg.query(api.opportunities.get, { opportunityId }),
      "misconfigured",
    );
  });

  test("hides drafts from a creator through the route", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(
      t,
      { subject: "op_owner" },
      { status: "draft" },
    );
    const asCreator = await seedUser(t, { subject: "op_creator" });

    await expectApiError(
      () => asCreator.query(api.opportunities.get, { opportunityId }),
      "not_found",
    );
  });

  test("rejects a signed-out reader", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "op_owner" });

    await expectApiError(
      () => t.query(api.opportunities.get, { opportunityId }),
      "not_authenticated",
    );
  });

  test("rejects an unsynced reader", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "op_owner" });
    const asUnsynced = t.withIdentity(workosIdentity({ subject: "op_missing" }));

    await expectApiError(
      () => asUnsynced.query(api.opportunities.get, { opportunityId }),
      "not_synced",
    );
  });

  test("rejects a deactivated reader", async () => {
    const t = convexTest(schema, modules);
    const { asCompany, opportunityId, membership } = await seedOpportunity(t, {
      subject: "op_owner",
    });
    await t.run(async (ctx) => await ctx.db.patch("users", membership.userId, { isActive: false }));

    await expectApiError(
      () => asCompany.query(api.opportunities.get, { opportunityId }),
      "account_deactivated",
    );
  });

  test("returns only the public brief and company name to a creator", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId, membership } = await seedOpportunity(
      t,
      { subject: "op_owner" },
      { productAccessLink: "https://example.com/private-product" },
    );
    await t.run(
      async (ctx) => await ctx.db.patch("companies", membership.companyId, { name: "New Brand" }),
    );
    const asCreator = await seedUser(t, { subject: "op_creator" });

    const result = await asCreator.query(api.opportunities.get, { opportunityId });
    expect(result).toMatchObject({
      _id: opportunityId,
      companyName: "New Brand",
      title: "Moisturizer launch video",
    });
    expect(Object.keys(result).sort()).toEqual(
      [
        "_id",
        "_creationTime",
        "companyName",
        "isStarred",
        "application",
        "assignment",
        "match",
        "niches",
        "skills",
        "languages",
        "title",
        "description",
        "isGated",
        "usesAiReviewDefault",
        "maxSlots",
        "numFilledSlots",
        "deadline",
        "status",
        "fixedFeeCents",
        "cpmRateCents",
        "paymentCapCents",
        "contentRequirements",
        "reviewPolicy",
      ].sort(),
    );
  });

  test("keeps the complete document for the owning company and operators", async () => {
    const t = convexTest(schema, modules);
    const { asCompany, opportunityId } = await seedOpportunity(
      t,
      { subject: "op_owner" },
      {
        productAccessLink: "https://example.com/private-product",
        niches: ["databases"],
        skills: ["typescript"],
      },
    );
    const asOperator = await seedOperator(t, "op_operator");
    const stored = await t.run(async (ctx) => await ctx.db.get("opportunities", opportunityId));

    expect(await asCompany.query(api.opportunities.get, { opportunityId })).toEqual({
      ...stored,
      niches: ["databases"],
      skills: ["typescript"],
      languages: [],
    });
    expect(await asOperator.query(api.opportunities.get, { opportunityId })).toEqual({
      ...stored,
      niches: ["databases"],
      skills: ["typescript"],
      languages: [],
    });
  });
});

describe("opportunities.star / unstar / listStarred", () => {
  const firstPage = { numItems: 10, cursor: null };

  test("a creator stars, sees it in the feed and starred list, then unstars", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "star_owner" });
    const asCreator = await seedUser(t, { subject: "star_creator" });

    await asCreator.mutation(api.opportunities.star, { opportunityId });

    const feed = await asCreator.query(api.opportunities.discover, { paginationOpts: firstPage });
    expect(feed.page).toMatchObject([{ _id: opportunityId, isStarred: true }]);
    const detail = await asCreator.query(api.opportunities.get, { opportunityId });
    expect(detail).toMatchObject({ isStarred: true });
    const starred = await asCreator.query(api.opportunities.listStarred, {
      paginationOpts: firstPage,
    });
    expect(starred.page.map((opportunity) => opportunity._id)).toEqual([opportunityId]);

    await asCreator.mutation(api.opportunities.unstar, { opportunityId });

    const after = await asCreator.query(api.opportunities.discover, { paginationOpts: firstPage });
    expect(after.page).toMatchObject([{ _id: opportunityId, isStarred: false }]);
  });

  test("another creator's stars don't show as starred", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "star_owner" });
    const asCreator = await seedUser(t, { subject: "star_creator" });
    const asOtherCreator = await seedUser(t, { subject: "other_star_creator" });
    await asOtherCreator.mutation(api.opportunities.star, { opportunityId });

    const feed = await asCreator.query(api.opportunities.discover, { paginationOpts: firstPage });
    const starred = await asCreator.query(api.opportunities.listStarred, {
      paginationOpts: firstPage,
    });

    expect(feed.page).toMatchObject([{ _id: opportunityId, isStarred: false }]);
    expect(starred.page).toEqual([]);
  });

  test("company responses don't include isStarred", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "star_owner" });

    const detail = await owner.asCompany.query(api.opportunities.get, {
      opportunityId: owner.opportunityId,
    });

    expect(detail).not.toHaveProperty("isStarred");
  });

  test("rejects company users and operators", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "star_owner" });
    const asOperator = await seedOperator(t, "star_operator");
    const args = { opportunityId: owner.opportunityId };

    for (const caller of [owner.asCompany, asOperator]) {
      await expectApiError(() => caller.mutation(api.opportunities.star, args), "forbidden");
      await expectApiError(() => caller.mutation(api.opportunities.unstar, args), "forbidden");
      await expectApiError(
        () => caller.query(api.opportunities.listStarred, { paginationOpts: firstPage }),
        "forbidden",
      );
    }
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "star_owner" });
    await expectApiError(
      () => t.mutation(api.opportunities.star, { opportunityId }),
      "not_authenticated",
    );
  });
});

describe("opening an opportunity needs a saved card", () => {
  test("creating an open opportunity is refused without a card; a draft is allowed", async () => {
    const t = convexTest(schema, modules);
    const { asCompany, campaignId } = await seedCampaign(t, {
      subject: "card_create",
      savedCard: false,
    });

    await expectApiError(
      () => asCompany.mutation(api.opportunities.create, opportunityArgs(campaignId)),
      "invalid_state",
      "payment_method_required",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);

    const draftId = await asCompany.mutation(
      api.opportunities.create,
      opportunityArgs(campaignId, { status: "draft" }),
    );
    expect(await t.run(async (ctx) => await ctx.db.get("opportunities", draftId))).toMatchObject({
      status: "draft",
    });
  });

  test.each([
    ["no saved card", null],
    ["an expired card", { expYear: 2020 }],
  ] as const)("publishing a draft is refused with %s", async (_label, card) => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "card_publish" }, { status: "draft" });
    if (card === null) await removeSavedCard(t, owner.membership.companyId);
    else await seedSavedCard(t, owner.membership.companyId, card);

    await expectApiError(
      () =>
        owner.asCompany.mutation(api.opportunities.publish, { opportunityId: owner.opportunityId }),
      "invalid_state",
      "payment_method_required",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ status: "draft" });
  });

  test("resuming a paused opportunity is refused without a card", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "card_resume" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" }),
    );
    await removeSavedCard(t, owner.membership.companyId);

    await expectApiError(
      () =>
        owner.asCompany.mutation(api.opportunities.resume, { opportunityId: owner.opportunityId }),
      "invalid_state",
      "payment_method_required",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ status: "paused" });
  });
});

describe("opportunities.stats", () => {
  test("attributes posts, views and transferred spend to each opportunity", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const { campaignId, opportunityId } = await t.run(async (ctx) => {
      const assignment = (await ctx.db.get("assignments", fixture.assignmentId))!;
      return { campaignId: assignment.campaignId, opportunityId: assignment.opportunityId };
    });
    const synced = await seedPost(t, fixture.assignmentId);
    const removed = await seedPost(t, fixture.assignmentId);
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", synced, { views: 2_000 });
      await ctx.db.patch("posts", removed, { views: 90, removedAt: Date.now() });
    });
    await seedPayout(t, fixture.assignmentId, {
      postId: synced,
      amount: 4_500,
      paymentStatus: "transferred",
    });
    // Not transferred yet, so it is not money the company has spent.
    await seedPayout(t, fixture.assignmentId, { postId: synced, amount: 7_000 });

    const stats = await fixture.asCompany.query(api.opportunities.stats, { campaignId });

    expect(stats.rows).toEqual([
      { opportunityId, posts: 1, views: 2_000, spendCents: 4_500, postsWithoutMetrics: 0 },
    ]);
    expect(stats.isPartial).toBe(false);
  });

  test("keeps each opportunity's figures to itself", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const { campaignId, opportunityId } = await t.run(async (ctx) => {
      const assignment = (await ctx.db.get("assignments", fixture.assignmentId))!;
      return { campaignId: assignment.campaignId, opportunityId: assignment.opportunityId };
    });
    const first = await seedPost(t, fixture.assignmentId);
    await t.run(async (ctx) => await ctx.db.patch("posts", first, { views: 100 }));
    // A second opportunity on the same campaign, with its own creator and post.
    const other = await seedOpportunity(
      t,
      { subject: "op-stats-company", orgId: "org_fixture", role: "member" },
      { campaignId },
    );
    const otherCreator = await seedCreatorId(t, "op-stats-creator");
    const otherAssignment = await seedAssignment(t, {
      opportunityId: other.opportunityId,
      creatorId: otherCreator,
      status: "active",
    });
    const second = await seedPost(t, otherAssignment);
    await t.run(async (ctx) => await ctx.db.patch("posts", second, { views: 7 }));

    const stats = await fixture.asCompany.query(api.opportunities.stats, { campaignId });
    const byId = new Map(stats.rows.map((row) => [row.opportunityId, row]));

    expect(byId.get(opportunityId)).toMatchObject({ posts: 1, views: 100 });
    expect(byId.get(other.opportunityId)).toMatchObject({ posts: 1, views: 7 });
  });

  test("counts a verified post the sync has not measured without guessing its views", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const campaignId = await t.run(
      async (ctx) => (await ctx.db.get("assignments", fixture.assignmentId))!.campaignId,
    );
    await seedPost(t, fixture.assignmentId);

    const stats = await fixture.asCompany.query(api.opportunities.stats, { campaignId });

    expect(stats.rows[0]).toMatchObject({ posts: 1, views: 0, postsWithoutMetrics: 1 });
  });

  test("rejects another company's campaign", async () => {
    const t = convexTest(schema, modules);
    const asOwner = await seedUser(t, {
      subject: "op-stats-owner",
      org: { id: "org_acme", role: "admin" },
    });
    const asOther = await seedUser(t, {
      subject: "op-stats-other",
      org: { id: "org_other", role: "admin" },
    });
    const campaignId = await asOwner.mutation(api.campaigns.create, campaignArgs());

    await expectApiError(() => asOther.query(api.opportunities.stats, { campaignId }), "not_found");
  });
});
