/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import { deactivateUser } from "../models/users";
import schema from "../schema";
import {
  expectApiError,
  seedCreatorId,
  seedOperator,
  seedUser,
  seedWrongOrgCaller,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

describe("authorize.creator", () => {
  test("resolves a signed-in creator to their own creator profile", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "authorize_creator");
    const asCreator = await seedUser(t, { subject: "authorize_creator" });

    const caller = await asCreator.query(internal.authorize.creator, {});

    expect(caller.creatorId).toBe(creatorId);
    expect(caller.user.workosId).toBe("authorize_creator");
  });

  test("refuses a company user", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "authorize_company",
      org: { id: "org_acme", role: "admin" },
    });

    await expectApiError(() => asCompany.query(internal.authorize.creator, {}), "forbidden");
  });

  test("refuses an operator", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "authorize_operator");

    await expectApiError(() => asOperator.query(internal.authorize.creator, {}), "forbidden");
  });

  test("refuses a caller who is not signed in", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(() => t.query(internal.authorize.creator, {}), "not_authenticated");
  });
});

describe("authorize.user", () => {
  test("resolves a signed-in creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "authorize_user_creator" });

    const user = await asCreator.query(internal.authorize.user, {});

    expect(user.workosId).toBe("authorize_user_creator");
    expect(user.role).toBe("creator");
  });

  test("resolves a company user", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "authorize_user_company",
      org: { id: "org_acme" },
    });

    const user = await asCompany.query(internal.authorize.user, {});

    expect(user.workosId).toBe("authorize_user_company");
    expect(user.role).toBe("company");
  });

  test("resolves an operator", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "authorize_user_operator");

    const user = await asOperator.query(internal.authorize.user, {});

    expect(user.role).toBe("operator");
  });

  test("refuses a caller who is not signed in", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(() => t.query(internal.authorize.user, {}), "not_authenticated");
  });

  test("refuses a deactivated account", async () => {
    const t = convexTest(schema, modules);
    const asUser = await seedUser(t, { subject: "authorize_user_gone" });
    await t.run(async (ctx) => await deactivateUser(ctx, "authorize_user_gone"));

    await expectApiError(() => asUser.query(internal.authorize.user, {}), "account_deactivated");
  });
});

describe("authorize.company", () => {
  test.each(["member", "admin"] as const)(
    "resolves a company %s with their membership and org",
    async (role) => {
      const t = convexTest(schema, modules);
      const asCompany = await seedUser(t, {
        subject: `authorize_company_${role}`,
        org: { id: "org_acme", role },
      });

      const caller = await asCompany.query(internal.authorize.company, {});

      expect(caller.user.workosId).toBe(`authorize_company_${role}`);
      expect(caller.membership).toMatchObject({
        userId: caller.user._id,
        role,
        isActive: true,
      });
      expect(caller.orgId).toBe("org_acme");
    },
  );

  test("refuses a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, {
      subject: "authorize_company_creator",
    });

    await expectApiError(() => asCreator.query(internal.authorize.company, {}), "forbidden");
  });

  test("refuses an operator", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "authorize_company_operator");

    await expectApiError(() => asOperator.query(internal.authorize.company, {}), "forbidden");
  });

  test("refuses a caller acting on an org they do not belong to", async () => {
    const t = convexTest(schema, modules);
    const asWrongOrg = await seedWrongOrgCaller(t);

    await expectApiError(() => asWrongOrg.query(internal.authorize.company, {}), "forbidden");
  });

  test("refuses a caller who is not signed in", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(() => t.query(internal.authorize.company, {}), "not_authenticated");
  });

  test("refuses a deactivated account", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "authorize_company_gone",
      org: { id: "org_acme" },
    });
    await t.run(async (ctx) => await deactivateUser(ctx, "authorize_company_gone"));

    await expectApiError(
      () => asCompany.query(internal.authorize.company, {}),
      "account_deactivated",
    );
  });
});
