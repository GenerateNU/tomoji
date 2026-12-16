/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { ACTIVITY_CAP, COUNT_CAP, SIGNUP_WEEKS } from "../models/operators";
import schema from "../schema";
import {
  expectApiError,
  seedAssignment,
  seedAssignmentFixture,
  seedCreatorId,
  seedDispute,
  seedOperator,
  seedOpportunity,
  seedUser,
  type TestConvex,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

const zero = { value: 0, capped: false };

describe("operators.overview", () => {
  test("counts an empty deployment as zero everywhere", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "overview_empty");

    expect(await asOperator.query(api.operators.overview, {})).toEqual({
      companies: zero,
      activeCompanies: zero,
      activeCreators: zero,
      openDisputes: zero,
      openOpportunities: zero,
      activeAssignments: zero,
    });
  });

  test("counts creators, companies and open briefs", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "overview_counts");
    await seedCreatorId(t, "overview_creator_a");
    await seedCreatorId(t, "overview_creator_b");
    await seedOpportunity(t, {
      subject: "overview_owner",
      orgId: "org_overview",
    });

    const overview = await asOperator.query(api.operators.overview, {});

    expect(overview.activeCreators).toEqual({ value: 2, capped: false });
    expect(overview.companies).toEqual({ value: 1, capped: false });
    expect(overview.activeCompanies).toEqual({ value: 1, capped: false });
    expect(overview.openOpportunities).toEqual({ value: 1, capped: false });
  });

  test("leaves deactivated creators and inactive companies out of the active counts", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "overview_inactive");
    await seedCreatorId(t, "overview_retired");
    await seedUser(t, {
      subject: "overview_member",
      org: { id: "org_dormant", name: "Dormant", role: "admin" },
    });
    await deactivate(t, "overview_retired");
    await t.run(async (ctx) => {
      const company = await ctx.db
        .query("companies")
        .withIndex("by_workosId", (q) => q.eq("workosId", "org_dormant"))
        .unique();
      if (company === null) throw new Error("expected seeded company");
      await ctx.db.patch("companies", company._id, { isActive: false });
    });

    const overview = await asOperator.query(api.operators.overview, {});

    expect(overview.activeCreators).toEqual(zero);
    expect(overview.companies).toEqual({ value: 1, capped: false });
    expect(overview.activeCompanies).toEqual(zero);
  });

  test("counts only open disputes and active assignments", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "overview_work");
    const fixture = await seedAssignmentFixture(t);
    await seedDispute(t, fixture);
    await seedDispute(
      t,
      fixture,
      {},
      {
        resolvedBy: fixture.creatorUserId,
        resolvedAt: Date.now(),
        outcome: "closed",
      },
    );
    await t.run(async (ctx) => {
      await ctx.db.patch("assignments", fixture.assignmentId, {
        status: "active",
      });
    });
    const otherCreator = await seedCreatorId(t, "overview_other_creator");
    const assignment = await t.run(
      async (ctx) => await ctx.db.get("assignments", fixture.assignmentId),
    );
    if (assignment === null) throw new Error("expected seeded assignment");
    await seedAssignment(t, {
      opportunityId: assignment.opportunityId,
      creatorId: otherCreator,
      status: "completed",
    });

    const overview = await asOperator.query(api.operators.overview, {});

    expect(overview.openDisputes).toEqual({ value: 1, capped: false });
    expect(overview.activeAssignments).toEqual({ value: 1, capped: false });
  });

  test("stops at the cap and says the real total is higher", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "overview_capped");
    await t.run(async (ctx) => {
      for (let index = 0; index <= COUNT_CAP; index++) {
        await ctx.db.insert("companies", {
          workosId: `org_bulk_${index}`,
          name: `Bulk ${index}`,
          isActive: true,
        });
      }
    });

    const { companies } = await asOperator.query(api.operators.overview, {});

    expect(companies).toEqual({ value: COUNT_CAP, capped: true });
  });

  test.each([
    {
      who: "a creator",
      seed: (t: TestConvex) => seedUser(t, { subject: "overview_creator" }),
    },
    {
      who: "a company user",
      seed: (t: TestConvex) =>
        seedUser(t, {
          subject: "overview_company",
          org: { id: "org_deny", role: "admin" },
        }),
    },
  ])("rejects $who", async ({ seed }) => {
    const t = convexTest(schema, modules);
    const caller = await seed(t);

    await expectApiError(() => caller.query(api.operators.overview, {}), "forbidden");
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(() => t.query(api.operators.overview, {}), "not_authenticated");
  });
});

async function deactivate(t: TestConvex, subject: string) {
  await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_workosId", (q) => q.eq("workosId", subject))
      .unique();
    if (user === null) throw new Error("expected seeded user");
    await ctx.db.patch("users", user._id, { isActive: false });
  });
}

const WEEK_MS = 7 * 86_400_000;
// A Monday, so the weeks read as weeks.
const START = Date.UTC(2026, 8, 7);

afterEach(() => {
  vi.useRealTimers();
});

/** Seeds rows at a chosen week, since `_creationTime` is the clock at insert. */
function atWeek(week: number) {
  vi.setSystemTime(START + week * WEEK_MS);
}

describe("operators.signups", () => {
  test("buckets creators and company users into their own weeks", async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers();
    atWeek(0);
    const asOperator = await seedOperator(t, "signups_operator");
    await seedCreatorId(t, "signups_a");
    await seedCreatorId(t, "signups_b");
    atWeek(2);
    await seedCreatorId(t, "signups_c");
    await seedUser(t, { subject: "signups_company", org: { id: "org_signups" } });

    const { weeks, isCapped } = await asOperator.query(api.operators.signups, { from: START });

    expect(isCapped).toBe(false);
    expect(weeks).toHaveLength(SIGNUP_WEEKS);
    expect(weeks[0]).toEqual({ startsAt: START, creators: 2, companyUsers: 0 });
    expect(weeks[1]).toEqual({ startsAt: START + WEEK_MS, creators: 0, companyUsers: 0 });
    expect(weeks[2]).toEqual({
      startsAt: START + 2 * WEEK_MS,
      creators: 1,
      companyUsers: 1,
    });
  });

  test("leaves out signups from before the window and operators entirely", async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers();
    atWeek(-3);
    await seedCreatorId(t, "signups_old");
    atWeek(0);
    // An operator is neither a creator nor a company user, so it is in no bucket.
    const asOperator = await seedOperator(t, "signups_excluded_operator");
    await seedCreatorId(t, "signups_new");

    const { weeks } = await asOperator.query(api.operators.signups, { from: START });

    expect(weeks[0]).toEqual({ startsAt: START, creators: 1, companyUsers: 0 });
    expect(weeks.reduce((sum, week) => sum + week.creators + week.companyUsers, 0)).toBe(1);
  });

  test("reports every week even on an empty deployment", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "signups_empty");

    const { weeks, isCapped } = await asOperator.query(api.operators.signups, { from: START });

    expect(isCapped).toBe(false);
    expect(weeks.every((week) => week.creators === 0 && week.companyUsers === 0)).toBe(true);
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const caller = await seedUser(t, { subject: "signups_creator" });

    await expectApiError(() => caller.query(api.operators.signups, { from: START }), "forbidden");
  });
});

describe("operators.companiesByActivity", () => {
  /** One company named `label`, with `count` active assignments under it. */
  async function seedBusyCompany(t: TestConvex, label: string, count: number) {
    const { opportunityId } = await seedOpportunity(t, {
      subject: `${label}_owner`,
      orgId: `org_${label}`,
    });
    await t.run(async (ctx) => {
      const opportunity = await ctx.db.get("opportunities", opportunityId);
      if (opportunity === null) throw new Error("expected seeded opportunity");
      await ctx.db.patch("companies", opportunity.companyId, {
        name: label,
        nameKey: label.toLowerCase(),
      });
    });
    for (let index = 0; index < count; index++) {
      await seedAssignment(t, {
        opportunityId,
        creatorId: await seedCreatorId(t, `${label}_creator_${index}`),
        status: "active",
      });
    }
    return opportunityId;
  }

  test("ranks companies by their active assignments, busiest first", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "activity_operator");
    await seedBusyCompany(t, "quiet", 1);
    await seedBusyCompany(t, "busy", 3);

    const { companies, isCapped } = await asOperator.query(api.operators.companiesByActivity, {
      limit: 5,
    });

    expect(isCapped).toBe(false);
    expect(companies.map(({ name, activeAssignments }) => [name, activeAssignments])).toEqual([
      ["busy", 3],
      ["quiet", 1],
    ]);
  });

  test("counts only active assignments", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "activity_statuses");
    const opportunityId = await seedBusyCompany(t, "Mixed", 0);
    for (const status of ["active", "completed", "termsPending"] as const) {
      await seedAssignment(t, {
        opportunityId,
        creatorId: await seedCreatorId(t, `activity_${status}`),
        status,
      });
    }

    const { companies } = await asOperator.query(api.operators.companiesByActivity, { limit: 5 });

    expect(companies).toMatchObject([{ name: "Mixed", activeAssignments: 1 }]);
  });

  test("returns only as many companies as asked for", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "activity_limit");
    for (const label of ["one", "two", "three"]) {
      await seedBusyCompany(t, label, 1);
    }

    const { companies } = await asOperator.query(api.operators.companiesByActivity, { limit: 2 });

    expect(companies).toHaveLength(2);
  });

  test("says so when the scan stopped at the cap", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "activity_capped");
    const opportunityId = await seedBusyCompany(t, "Bulk", 0);
    const creatorId = await seedCreatorId(t, "activity_bulk_creator");
    await t.run(async (ctx) => {
      const opportunity = await ctx.db.get("opportunities", opportunityId);
      if (opportunity === null) throw new Error("expected seeded opportunity");
      for (let index = 0; index <= ACTIVITY_CAP; index++) {
        await ctx.db.insert("assignments", {
          opportunityId,
          creatorId,
          companyId: opportunity.companyId,
          campaignId: opportunity.campaignId,
          fixedFeeCents: 10_000,
          cpmRateCents: 500,
          paymentCapCents: 25_000,
          usesAiReview: true,
          status: "active",
        });
      }
    });

    const { companies, isCapped } = await asOperator.query(api.operators.companiesByActivity, {
      limit: 5,
    });

    expect(isCapped).toBe(true);
    expect(companies).toMatchObject([{ activeAssignments: ACTIVITY_CAP }]);
  });

  test("is empty when nothing is in flight", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "activity_empty");

    expect(await asOperator.query(api.operators.companiesByActivity, { limit: 5 })).toEqual({
      companies: [],
      isCapped: false,
    });
  });

  test("rejects a company user", async () => {
    const t = convexTest(schema, modules);
    const caller = await seedUser(t, {
      subject: "activity_company",
      org: { id: "org_activity_deny", role: "admin" },
    });

    await expectApiError(
      () => caller.query(api.operators.companiesByActivity, { limit: 5 }),
      "forbidden",
    );
  });
});
