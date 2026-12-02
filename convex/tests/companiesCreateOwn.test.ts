/// <reference types="vite/client" />
import { WorkOS } from "@workos-inc/node";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { createCompany, getCompanyByWorkosId } from "../models/companies";
import schema from "../schema";
import { expectApiError, seedCreatorId, seedOpportunity, seedOperator, seedUser } from "./helpers";

const modules = import.meta.glob("../**/*.ts");

const client = new WorkOS("sk_test_tomoji");
const userManagement = Object.getPrototypeOf(client.userManagement);
const organizations = Object.getPrototypeOf(client.organizations);

function stubWorkos() {
  return {
    createOrganization: vi
      .spyOn(organizations, "createOrganization")
      .mockResolvedValue({ id: "org_selfserve" } as never),
    createOrganizationMembership: vi
      .spyOn(userManagement, "createOrganizationMembership")
      .mockResolvedValue({ id: "om_selfserve" } as never),
  };
}

beforeEach(() => {
  vi.stubEnv("WORKOS_API_KEY", "sk_test_tomoji");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("companies.createOwn", () => {
  test("creates the organization, the company, then the membership", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "founder" });
    const workos = stubWorkos();

    const { companyId } = await asCreator.action(api.companies.createOwn, {
      name: "  Selfserve Co  ",
    });

    const company = await t.run(async (ctx) => await ctx.db.get("companies", companyId));
    expect(company?.name).toBe("Selfserve Co");
    expect(company?.workosId).toBe("org_selfserve");
    expect(company?.isActive).toBe(true);
    expect(workos.createOrganization).toHaveBeenCalledWith({ name: "Selfserve Co" });
    expect(workos.createOrganizationMembership).toHaveBeenCalledWith({
      organizationId: "org_selfserve",
      userId: "founder",
      roleSlug: "admin",
    });
  });

  /**
   * The order is the point: the webhook that follows carries no organization
   * name, so it can only attach the caller to a company that already exists.
   */
  test("writes the company row before asking WorkOS for the membership", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "ordered" });
    stubWorkos();
    let companyExistedAtMembership = false;
    vi.spyOn(userManagement, "createOrganizationMembership").mockImplementation(async () => {
      companyExistedAtMembership =
        (await t.run(async (ctx) => await getCompanyByWorkosId(ctx, "org_selfserve"))) !== null;
      return { id: "om_selfserve" } as never;
    });

    await asCreator.action(api.companies.createOwn, { name: "Ordered Co" });

    expect(companyExistedAtMembership).toBe(true);
  });

  test("reports the company it already made when the membership fails", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "half_done" });
    stubWorkos();
    vi.spyOn(userManagement, "createOrganizationMembership").mockRejectedValue(
      new Error("workos is down") as never,
    );

    // Not safe to retry, so the error has to name the company that exists.
    const error = await asCreator
      .action(api.companies.createOwn, { name: "Half Done Co" })
      .catch((caught: unknown) => caught);
    const data = (error as { data?: Record<string, unknown> }).data ?? {};
    expect(data.companyCreated).toBe(true);
    expect(data.companyId).toBeTruthy();
  });

  test.each([
    ["blank", "   "],
    ["too long", "x".repeat(121)],
  ])("refuses a %s name without creating anything", async (_label, name) => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: `bad_name_${_label.replace(" ", "_")}` });
    const workos = stubWorkos();

    await expectApiError(
      () => asCreator.action(api.companies.createOwn, { name }),
      "invalid_state",
    );
    expect(workos.createOrganization).not.toHaveBeenCalled();
  });

  test.each(["Taken Co", "taken co", "  TAKEN   CO "])(
    "refuses %j once a company goes by that name, before making an organization",
    async (name) => {
      const t = convexTest(schema, modules);
      await t.run(
        async (ctx) => await createCompany(ctx, { workosId: "org_taken", name: "Taken Co" }),
      );
      const asCreator = await seedUser(t, { subject: "late_founder" });
      const workos = stubWorkos();

      await expectApiError(
        () => asCreator.action(api.companies.createOwn, { name }),
        "conflict",
        "company_name_taken",
      );
      expect(workos.createOrganization).not.toHaveBeenCalled();
    },
  );

  /**
   * Converting a creator with work in flight would strand creator-scoped rows,
   * so this refuses before anything is made rather than leaving an
   * organization nobody can reach.
   */
  test("refuses a creator whose work would be stranded", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "busy_founder");
    const { opportunityId, membership } = await seedOpportunity(t, {
      subject: "busy_owner",
      orgId: "org_owner",
    });
    await t.run(
      async (ctx) =>
        await ctx.db.insert("applications", {
          opportunityId,
          creatorId,
          companyId: membership.companyId,
          status: "declined",
        }),
    );
    const asBusyCreator = await seedUser(t, { subject: "busy_founder" });
    const workos = stubWorkos();

    await expectApiError(
      () => asBusyCreator.action(api.companies.createOwn, { name: "Busy Co" }),
      "invalid_state",
    );
    expect(workos.createOrganization).not.toHaveBeenCalled();
  });

  test.each([
    ["an operator", (t: ReturnType<typeof convexTest>) => seedOperator(t, "op_caller")],
    [
      "a company user",
      (t: ReturnType<typeof convexTest>) =>
        seedUser(t, { subject: "company_caller", org: { id: "org_other", role: "admin" } }),
    ],
  ])("rejects %s", async (_label, seed) => {
    const t = convexTest(schema, modules);
    const caller = await seed(t);
    stubWorkos();

    await expectApiError(
      () => caller.action(api.companies.createOwn, { name: "Nope Co" }),
      "forbidden",
    );
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    stubWorkos();

    await expectApiError(
      () => t.action(api.companies.createOwn, { name: "Nope Co" }),
      "not_authenticated",
    );
  });
});
