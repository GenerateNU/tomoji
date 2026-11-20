/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import { getCompanyByWorkosId, MAX_DESCRIPTION_LENGTH } from "../models/companies";
import { removeMembership } from "../models/users";
import schema from "../schema";
import {
  expectApiError,
  seedOperator,
  seedUser,
  seedWrongOrgCaller,
  type TestConvex,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

const firstPage = { paginationOpts: { cursor: null, numItems: 10 } };

describe("companies.me", () => {
  test("returns only the current member's company without its WorkOS id", async () => {
    const t = convexTest(schema, modules);
    const member = await seedUser(t, {
      subject: "company-home",
      org: { id: "org_home", name: "Home company" },
    });
    await seedUser(t, {
      subject: "other-home",
      org: { id: "org_other_home", name: "Other company" },
    });
    const company = await member.query(api.companies.me, {});
    expect(company.name).toBe("Home company");
    expect(company).not.toHaveProperty("workosId");
  });

  test("rejects creators", async () => {
    const t = convexTest(schema, modules);
    await expectApiError(
      () =>
        seedUser(t, { subject: "company-home-creator" }).then((c) => c.query(api.companies.me, {})),
      "forbidden",
    );
  });
});

async function companyFor(t: TestConvex, orgId: string) {
  const company = await t.run(async (ctx) => await getCompanyByWorkosId(ctx, orgId));
  if (company === null) throw new Error(`expected a company for ${orgId}`);
  return company;
}

describe("companies.me", () => {
  test("returns the caller's own company without its workos id", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "me_admin",
      org: { id: "org_me", name: "Me Co", role: "admin" },
    });

    const company = await asAdmin.query(api.companies.me, {});

    expect(company.name).toBe("Me Co");
    expect(company.onboardingCompletedAt).toBeUndefined();
    expect("workosId" in company).toBe(false);
  });

  test("a member sees it too", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, {
      subject: "me_member",
      org: { id: "org_me_member", name: "Member Co", role: "member" },
    });

    expect((await asMember.query(api.companies.me, {})).name).toBe("Member Co");
  });

  test.each([
    ["a creator", (t: TestConvex) => seedUser(t, { subject: "me_creator" })],
    ["an operator", (t: TestConvex) => seedOperator(t, "me_operator")],
  ])("rejects %s", async (_label, seed) => {
    const t = convexTest(schema, modules);
    const caller = await seed(t);

    await expectApiError(() => caller.query(api.companies.me, {}), "forbidden");
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(() => t.query(api.companies.me, {}), "not_authenticated");
  });
});

describe("companies.completeOnboarding", () => {
  async function seedAdmin(t: TestConvex, subject: string, orgId: string) {
    return await seedUser(t, { subject, org: { id: orgId, name: "Onboarding Co", role: "admin" } });
  }

  test("refuses until the description is set, naming what is missing", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedAdmin(t, "ob_empty", "org_ob_empty");

    const error = await asAdmin
      .mutation(api.companies.completeOnboarding, {})
      .catch((caught: unknown) => caught);
    const data = (error as { data?: Record<string, unknown> }).data ?? {};
    expect(data.reason).toBe("onboarding_incomplete");
    expect(data.missing).toEqual(["description"]);

    const company = await companyFor(t, "org_ob_empty");
    expect(company.onboardingCompletedAt).toBeUndefined();
  });

  test("stamps the company once the description is set", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedAdmin(t, "ob_ready", "org_ob_ready");
    await asAdmin.mutation(api.companies.update, { description: "We make robots." });

    const company = await asAdmin.mutation(api.companies.completeOnboarding, {});

    expect(company.onboardingCompletedAt).toEqual(expect.any(Number));
  });

  test("keeps the first completion time when called again", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedAdmin(t, "ob_twice", "org_ob_twice");
    await asAdmin.mutation(api.companies.update, { description: "We make robots." });

    const first = await asAdmin.mutation(api.companies.completeOnboarding, {});
    const second = await asAdmin.mutation(api.companies.completeOnboarding, {});

    expect(second.onboardingCompletedAt).toBe(first.onboardingCompletedAt);
  });

  // Clearing a field afterwards must not send the company back through the flow.
  test("stays complete after the description is cleared", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedAdmin(t, "ob_cleared", "org_ob_cleared");
    await asAdmin.mutation(api.companies.update, { description: "We make robots." });
    await asAdmin.mutation(api.companies.completeOnboarding, {});

    await asAdmin.mutation(api.companies.update, { description: null });

    expect((await companyFor(t, "org_ob_cleared")).onboardingCompletedAt).toEqual(
      expect.any(Number),
    );
  });

  test("rejects a member who does not administer the company", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, {
      subject: "ob_member",
      org: { id: "org_ob_member", role: "member" },
    });

    await expectApiError(
      () => asMember.mutation(api.companies.completeOnboarding, {}),
      "forbidden",
    );
  });
});

describe("companies.get", () => {
  test("lets an operator read a company without its workos id", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "g1");
    await seedUser(t, { subject: "g2", org: { id: "org_acme", name: "Acme", role: "admin" } });
    const { _id: companyId } = await companyFor(t, "org_acme");

    const company = await asOperator.query(api.companies.get, { companyId });

    expect(company).toMatchObject({ _id: companyId, name: "Acme", isActive: true });
    expect(company).not.toHaveProperty("workosId");
  });

  test("throws not_found for a company that no longer exists", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "g3");
    const companyId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("companies", {
        workosId: "org_gone",
        name: "Gone",
        isActive: true,
      });
      await ctx.db.delete(id);
      return id;
    });

    await expectApiError(() => asOperator.query(api.companies.get, { companyId }), "not_found");
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "g4", org: { id: "org_acme", role: "admin" } });
    const asCreator = await seedUser(t, { subject: "g5" });
    const { _id: companyId } = await companyFor(t, "org_acme");

    await expectApiError(() => asCreator.query(api.companies.get, { companyId }), "forbidden");
  });

  test("rejects a company user, even for their own company", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, { subject: "g6", org: { id: "org_acme", role: "admin" } });
    const { _id: companyId } = await companyFor(t, "org_acme");

    await expectApiError(() => asMember.query(api.companies.get, { companyId }), "forbidden");
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "g7", org: { id: "org_acme", role: "admin" } });
    const { _id: companyId } = await companyFor(t, "org_acme");

    await expectApiError(() => t.query(api.companies.get, { companyId }), "not_authenticated");
  });
});

describe("companies.update", () => {
  test.each([
    ["accepts a description at the limit", MAX_DESCRIPTION_LENGTH, true],
    ["refuses one past it", MAX_DESCRIPTION_LENGTH + 1, false],
  ])("%s", async (_label, length, allowed) => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: `desc_${length}`,
      org: { id: `org_desc_${length}`, role: "admin" },
    });
    const description = "x".repeat(length);

    if (allowed) {
      await asAdmin.mutation(api.companies.update, { description });
      expect((await companyFor(t, `org_desc_${length}`)).description).toHaveLength(length);
    } else {
      await expectApiError(
        () => asAdmin.mutation(api.companies.update, { description }),
        "invalid_state",
      );
    }
  });

  test("updates the caller's company", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, { subject: "u1", org: { id: "org_acme", role: "admin" } });

    const result = await asMember.mutation(api.companies.update, {
      name: "Acme Rebrand",
      website: "https://acme.com",
      description: "Developer tools.",
      countryOfResidence: "ID",
      industry: "Developer tools",
    });

    expect(result).toBeNull();
    expect(await companyFor(t, "org_acme")).toMatchObject({
      name: "Acme Rebrand",
      website: "https://acme.com/",
      description: "Developer tools.",
      countryOfResidence: "ID",
      industry: "Developer tools",
    });
  });

  test("only updates the new company after the previous membership is removed", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "u2", org: { id: "org_a", name: "A", role: "admin" } });
    await t.run(async (ctx) =>
      removeMembership(ctx, { workosUserId: "u2", organizationId: "org_a" }),
    );
    const asB = await seedUser(t, {
      subject: "u2",
      org: { id: "org_b", name: "B", role: "admin" },
    });

    await asB.mutation(api.companies.update, { name: "B2" });

    expect((await companyFor(t, "org_a")).name).toBe("A");
    expect((await companyFor(t, "org_b")).name).toBe("B2");
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "u3" });

    await expectApiError(
      () => asCreator.mutation(api.companies.update, { name: "X" }),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "u4");

    await expectApiError(
      () => asOperator.mutation(api.companies.update, { name: "X" }),
      "forbidden",
    );
  });

  test("rejects a caller acting on an org they are not a member of", async () => {
    const t = convexTest(schema, modules);
    const asWrongOrg = await seedWrongOrgCaller(t);

    await expectApiError(
      () => asWrongOrg.mutation(api.companies.update, { name: "Hijacked" }),
      "forbidden",
    );
    expect((await companyFor(t, "org_other")).name).toBe("Other");
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(
      () => t.mutation(api.companies.update, { name: "X" }),
      "not_authenticated",
    );
  });
});

describe("companies.create", () => {
  test("lets an operator create an active company", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "c1");

    const companyId = await asOperator.mutation(api.companies.create, {
      workosId: "org_new",
      name: "New Co",
    });

    expect(await companyFor(t, "org_new")).toMatchObject({
      _id: companyId,
      name: "New Co",
      isActive: true,
    });
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "c2" });

    await expectApiError(
      () => asCreator.mutation(api.companies.create, { workosId: "org_x", name: "X" }),
      "forbidden",
    );
  });

  test("rejects a company user", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, { subject: "c3", org: { id: "org_acme", role: "admin" } });

    await expectApiError(
      () => asMember.mutation(api.companies.create, { workosId: "org_x", name: "X" }),
      "forbidden",
    );
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(
      () => t.mutation(api.companies.create, { workosId: "org_x", name: "X" }),
      "not_authenticated",
    );
  });
});

describe("companies.list", () => {
  test("lets an operator list every company without workos ids", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "l1");
    await seedUser(t, { subject: "l2", org: { id: "org_a", name: "A", role: "admin" } });
    await seedUser(t, { subject: "l3", org: { id: "org_b", name: "B", role: "admin" } });

    const result = await asOperator.query(api.companies.list, firstPage);

    expect(result.page.map((c) => c.name).sort()).toEqual(["A", "B"]);
    expect(result.page.every((c) => !("workosId" in c))).toBe(true);
    expect(result.isDone).toBe(true);
  });

  test("passes the isActive filter through to the model", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "l6");
    await seedUser(t, { subject: "l7", org: { id: "org_active", name: "Active", role: "admin" } });
    await seedUser(t, {
      subject: "l8",
      org: { id: "org_inactive", name: "Inactive", role: "admin" },
    });
    const { _id: inactiveId } = await companyFor(t, "org_inactive");
    await t.run(async (ctx) => await ctx.db.patch(inactiveId, { isActive: false }));

    const result = await asOperator.query(api.companies.list, { ...firstPage, isActive: true });

    expect(result.page.map((c) => c.name)).toEqual(["Active"]);
  });

  test("matches a search term against the company name", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "l9");
    await seedUser(t, {
      subject: "l10",
      org: { id: "org_northstar", name: "Northstar Studio", role: "admin" },
    });
    await seedUser(t, {
      subject: "l11",
      org: { id: "org_lumen", name: "Lumen Labs", role: "admin" },
    });

    const matched = await asOperator.query(api.companies.list, {
      ...firstPage,
      search: "northstar",
    });
    expect(matched.page.map((c) => c.name)).toEqual(["Northstar Studio"]);

    const trimmedAndCased = await asOperator.query(api.companies.list, {
      ...firstPage,
      search: "  LUMEN  ",
    });
    expect(trimmedAndCased.page.map((c) => c.name)).toEqual(["Lumen Labs"]);

    const noMatch = await asOperator.query(api.companies.list, {
      ...firstPage,
      search: "parallel",
    });
    expect(noMatch.page).toEqual([]);
  });

  test("keeps the isActive filter while searching", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "l12");
    await seedUser(t, {
      subject: "l13",
      org: { id: "org_acme_live", name: "Acme Live", role: "admin" },
    });
    await seedUser(t, {
      subject: "l14",
      org: { id: "org_acme_dead", name: "Acme Dormant", role: "admin" },
    });
    const { _id: dormantId } = await companyFor(t, "org_acme_dead");
    await t.run(async (ctx) => await ctx.db.patch(dormantId, { isActive: false }));

    const result = await asOperator.query(api.companies.list, {
      ...firstPage,
      isActive: true,
      search: "acme",
    });

    expect(result.page.map((c) => c.name)).toEqual(["Acme Live"]);
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "l4" });

    await expectApiError(() => asCreator.query(api.companies.list, firstPage), "forbidden");
  });

  test("rejects a company user", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, { subject: "l5", org: { id: "org_acme", role: "admin" } });

    await expectApiError(() => asMember.query(api.companies.list, firstPage), "forbidden");
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(() => t.query(api.companies.list, firstPage), "not_authenticated");
  });
});
