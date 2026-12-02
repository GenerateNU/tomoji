/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { getUserByWorkosId, removeMembership } from "../models/users";
import schema from "../schema";
import {
  expectApiError,
  requireSeededUser,
  seedMembership,
  seedOperator,
  seedUser,
  seedWrongOrgCaller,
  stubWorkos,
  workosError,
  type TestConvex,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

const firstPage = { paginationOpts: { cursor: null, numItems: 10 } };

describe("companyUsers.list", () => {
  test.each([
    { firstName: "Ada", lastName: "" },
    { firstName: "Ada", lastName: "Lovelace" },
  ])("returns a company member with separate name parts %j", async (names) => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "member_names",
      org: { id: "org_names" },
      ...names,
    });
    const userId = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "member_names");
      if (user === null) throw new Error("expected seeded user");
      return user._id;
    });

    const { page } = await asCompany.query(api.companyUsers.list, firstPage);
    expect(page).toEqual([
      {
        membershipId: expect.any(String),
        userId,
        role: "member",
        email: "member_names@example.com",
        ...names,
      },
    ]);
  });

  test("lists the members of the caller's company and no one else", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "cu1",
      email: "admin@acme.com",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, { subject: "cu2", email: "member@acme.com", org: { id: "org_acme" } });
    await seedUser(t, { subject: "cu3", email: "someone@other.com", org: { id: "org_other" } });

    const { page } = await asAdmin.query(api.companyUsers.list, firstPage);

    expect(page.map((m) => `${m.email}:${m.role}`).sort()).toEqual([
      "admin@acme.com:admin",
      "member@acme.com:member",
    ]);
  });

  test("lists the new company's members after the previous membership is removed", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu4", org: { id: "org_a" } });
    await t.run(
      async (ctx) =>
        await removeMembership(ctx, {
          workosUserId: "cu4",
          organizationId: "org_a",
        }),
    );
    await seedUser(t, { subject: "cu5", email: "b@b.com", org: { id: "org_b" } });
    const asB = await seedUser(t, { subject: "cu4", org: { id: "org_b" } });

    const { page } = await asB.query(api.companyUsers.list, firstPage);

    expect(page.map((m) => m.email).sort()).toEqual(["b@b.com", "cu4@example.com"]);
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "cu6" });

    await expectApiError(() => asCreator.query(api.companyUsers.list, firstPage), "forbidden");
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "cu7");

    await expectApiError(() => asOperator.query(api.companyUsers.list, firstPage), "forbidden");
  });

  test("rejects a caller acting on an org they are not a member of", async () => {
    const t = convexTest(schema, modules);
    const asWrongOrg = await seedWrongOrgCaller(t);

    await expectApiError(() => asWrongOrg.query(api.companyUsers.list, firstPage), "forbidden");
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(() => t.query(api.companyUsers.list, firstPage), "not_authenticated");
  });
});

describe("team management", () => {
  let workos: ReturnType<typeof stubWorkos>;

  beforeEach(() => {
    vi.stubEnv("WORKOS_API_KEY", "sk_test_tomoji");
    workos = stubWorkos();
    workos.listOrganizationMemberships.mockResolvedValue({
      data: [{ id: "om_target" }],
    } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  /** What WorkOS returns after changing a membership's role. */
  function membershipResponse(userId: string, orgId: string, role: "admin" | "member") {
    return {
      id: "om_target",
      userId,
      organizationId: orgId,
      role: { slug: role },
      status: "active",
    } as never;
  }

  function storedMembership(t: TestConvex, membershipId: Id<"companyUsers">) {
    return t.run(async (ctx) => await ctx.db.get("companyUsers", membershipId));
  }

  function expectNoWorkosWrites() {
    expect(workos.updateOrganizationMembership).not.toHaveBeenCalled();
    expect(workos.deleteOrganizationMembership).not.toHaveBeenCalled();
  }

  describe("companyUsers.update", () => {
    test("promotes a member using the membership id WorkOS reports for them", async () => {
      const t = convexTest(schema, modules);
      const { asMember: asAdmin } = await seedMembership(t, "upd_admin", "org_acme", "admin");
      const { membership: target } = await seedMembership(t, "upd_target", "org_acme", "member");
      workos.updateOrganizationMembership.mockResolvedValueOnce(
        membershipResponse("upd_target", "org_acme", "admin"),
      );

      await asAdmin.action(api.companyUsers.update, {
        membershipId: target._id,
        role: "admin",
      });

      expect(workos.listOrganizationMemberships).toHaveBeenCalledWith({
        organizationId: "org_acme",
        userId: "upd_target",
        statuses: ["active"],
      });
      expect(workos.updateOrganizationMembership).toHaveBeenCalledWith("om_target", {
        roleSlug: "admin",
      });
      expect((await storedMembership(t, target._id))?.role).toBe("admin");
    });

    test("demotes another admin to member", async () => {
      const t = convexTest(schema, modules);
      const { asMember: asAdmin } = await seedMembership(t, "dem_admin", "org_acme", "admin");
      const { membership: target } = await seedMembership(t, "dem_target", "org_acme", "admin");
      workos.updateOrganizationMembership.mockResolvedValueOnce(
        membershipResponse("dem_target", "org_acme", "member"),
      );

      await asAdmin.action(api.companyUsers.update, {
        membershipId: target._id,
        role: "member",
      });

      expect(workos.updateOrganizationMembership).toHaveBeenCalledWith("om_target", {
        roleSlug: "member",
      });
      expect((await storedMembership(t, target._id))?.role).toBe("member");
    });

    test("does nothing, and calls nothing, when the role is unchanged", async () => {
      const t = convexTest(schema, modules);
      const { asMember: asAdmin } = await seedMembership(t, "same_admin", "org_acme", "admin");
      const { membership: target } = await seedMembership(t, "same_target", "org_acme", "member");

      await asAdmin.action(api.companyUsers.update, {
        membershipId: target._id,
        role: "member",
      });

      expect(workos.listOrganizationMemberships).not.toHaveBeenCalled();
      expectNoWorkosWrites();
      expect((await storedMembership(t, target._id))?.role).toBe("member");
    });

    test("refuses an admin changing their own role", async () => {
      const t = convexTest(schema, modules);
      await seedMembership(t, "self_other_admin", "org_acme", "admin");
      const { asMember: asAdmin, membership } = await seedMembership(
        t,
        "self_admin",
        "org_acme",
        "admin",
      );

      await expectApiError(
        () =>
          asAdmin.action(api.companyUsers.update, {
            membershipId: membership._id,
            role: "member",
          }),
        "invalid_state",
        "cannot_change_own_role",
      );

      expectNoWorkosWrites();
      expect((await storedMembership(t, membership._id))?.role).toBe("admin");
    });

    test("rejects a company member", async () => {
      const t = convexTest(schema, modules);
      const { asMember } = await seedMembership(t, "mem_caller", "org_acme", "member");
      const { membership: target } = await seedMembership(t, "mem_target", "org_acme", "member");

      await expectApiError(
        () =>
          asMember.action(api.companyUsers.update, {
            membershipId: target._id,
            role: "admin",
          }),
        "forbidden",
      );

      expectNoWorkosWrites();
    });

    test("rejects a caller acting on an org they do not belong to", async () => {
      const t = convexTest(schema, modules);
      const asWrongOrg = await seedWrongOrgCaller(t);
      const { membership: target } = await seedMembership(t, "wo_target", "org_acme", "member");

      await expectApiError(
        () =>
          asWrongOrg.action(api.companyUsers.update, {
            membershipId: target._id,
            role: "admin",
          }),
        "forbidden",
      );

      expectNoWorkosWrites();
    });

    test("treats another company's member as not found", async () => {
      const t = convexTest(schema, modules);
      const { asMember: asAdmin } = await seedMembership(t, "xco_admin", "org_acme", "admin");
      const { membership: outsider } = await seedMembership(t, "xco_target", "org_other", "member");

      await expectApiError(
        () =>
          asAdmin.action(api.companyUsers.update, {
            membershipId: outsider._id,
            role: "admin",
          }),
        "not_found",
      );

      expectNoWorkosWrites();
      expect((await storedMembership(t, outsider._id))?.role).toBe("member");
    });

    test("reports not_found when WorkOS has no active membership for the member", async () => {
      const t = convexTest(schema, modules);
      const { asMember: asAdmin } = await seedMembership(t, "nom_admin", "org_acme", "admin");
      const { membership: target } = await seedMembership(t, "nom_target", "org_acme", "member");
      workos.listOrganizationMemberships.mockResolvedValue({
        data: [],
      } as never);

      await expectApiError(
        () =>
          asAdmin.action(api.companyUsers.update, {
            membershipId: target._id,
            role: "admin",
          }),
        "not_found",
      );

      expectNoWorkosWrites();
    });

    test("reports a WorkOS failure as upstream_failure and leaves the role unchanged", async () => {
      const t = convexTest(schema, modules);
      const { asMember: asAdmin } = await seedMembership(t, "fail_admin", "org_acme", "admin");
      const { membership: target } = await seedMembership(t, "fail_target", "org_acme", "member");
      workos.updateOrganizationMembership.mockRejectedValueOnce(workosError(500));

      await expectApiError(
        () =>
          asAdmin.action(api.companyUsers.update, {
            membershipId: target._id,
            role: "admin",
          }),
        "upstream_failure",
        "workos_membership_failed",
      );

      expect((await storedMembership(t, target._id))?.role).toBe("member");
    });
  });

  describe("companyUsers.remove", () => {
    test("removes the member from WorkOS and from the company", async () => {
      const t = convexTest(schema, modules);
      const { asMember: asAdmin } = await seedMembership(t, "rem_admin", "org_acme", "admin");
      const { membership: target } = await seedMembership(t, "rem_target", "org_acme", "member");

      await asAdmin.action(api.companyUsers.remove, {
        membershipId: target._id,
      });

      expect(workos.listOrganizationMemberships).toHaveBeenCalledWith({
        organizationId: "org_acme",
        userId: "rem_target",
        statuses: ["active"],
      });
      expect(workos.deleteOrganizationMembership).toHaveBeenCalledWith("om_target");
      expect((await storedMembership(t, target._id))?.isActive).toBe(false);
      expect(await requireSeededUser(t, "rem_target")).toMatchObject({
        isActive: false,
        deactivatedReason: "left_company",
      });
      const { page } = await asAdmin.query(api.companyUsers.list, firstPage);
      expect(page.map((member) => member.userId)).not.toContain(target.userId);
    });

    test("refuses an admin removing themselves", async () => {
      const t = convexTest(schema, modules);
      await seedMembership(t, "rem_self_other", "org_acme", "admin");
      const { asMember: asAdmin, membership } = await seedMembership(
        t,
        "rem_self",
        "org_acme",
        "admin",
      );

      await expectApiError(
        () =>
          asAdmin.action(api.companyUsers.remove, {
            membershipId: membership._id,
          }),
        "invalid_state",
        "cannot_remove_self",
      );

      expectNoWorkosWrites();
      expect((await storedMembership(t, membership._id))?.isActive).toBe(true);
    });

    test("rejects a company member", async () => {
      const t = convexTest(schema, modules);
      const { asMember } = await seedMembership(t, "rem_mem_caller", "org_acme", "member");
      const { membership: target } = await seedMembership(
        t,
        "rem_mem_target",
        "org_acme",
        "member",
      );

      await expectApiError(
        () =>
          asMember.action(api.companyUsers.remove, {
            membershipId: target._id,
          }),
        "forbidden",
      );

      expectNoWorkosWrites();
    });

    test("treats another company's member as not found", async () => {
      const t = convexTest(schema, modules);
      const { asMember: asAdmin } = await seedMembership(t, "rem_xco_admin", "org_acme", "admin");
      const { membership: outsider } = await seedMembership(
        t,
        "rem_xco_target",
        "org_other",
        "member",
      );

      await expectApiError(
        () =>
          asAdmin.action(api.companyUsers.remove, {
            membershipId: outsider._id,
          }),
        "not_found",
      );

      expectNoWorkosWrites();
      expect((await storedMembership(t, outsider._id))?.isActive).toBe(true);
    });

    test("reports not_found when retried after the member was removed", async () => {
      const t = convexTest(schema, modules);
      const { asMember: asAdmin } = await seedMembership(t, "rem_retry_admin", "org_acme", "admin");
      const { membership: target } = await seedMembership(
        t,
        "rem_retry_target",
        "org_acme",
        "member",
      );
      await asAdmin.action(api.companyUsers.remove, {
        membershipId: target._id,
      });

      await expectApiError(
        () => asAdmin.action(api.companyUsers.remove, { membershipId: target._id }),
        "not_found",
      );
      expect(workos.deleteOrganizationMembership).toHaveBeenCalledOnce();
    });

    test("treats a WorkOS 404 as already removed and still removes them locally", async () => {
      const t = convexTest(schema, modules);
      const { asMember: asAdmin } = await seedMembership(t, "rem_404_admin", "org_acme", "admin");
      const { membership: target } = await seedMembership(
        t,
        "rem_404_target",
        "org_acme",
        "member",
      );
      workos.deleteOrganizationMembership.mockRejectedValueOnce(workosError(404));

      await asAdmin.action(api.companyUsers.remove, {
        membershipId: target._id,
      });

      expect((await storedMembership(t, target._id))?.isActive).toBe(false);
    });

    test("reports a WorkOS failure as upstream_failure and keeps the member", async () => {
      const t = convexTest(schema, modules);
      const { asMember: asAdmin } = await seedMembership(t, "rem_500_admin", "org_acme", "admin");
      const { membership: target } = await seedMembership(
        t,
        "rem_500_target",
        "org_acme",
        "member",
      );
      workos.deleteOrganizationMembership.mockRejectedValueOnce(workosError(500));

      await expectApiError(
        () => asAdmin.action(api.companyUsers.remove, { membershipId: target._id }),
        "upstream_failure",
        "workos_membership_failed",
      );

      expect((await storedMembership(t, target._id))?.isActive).toBe(true);
      expect((await requireSeededUser(t, "rem_500_target")).isActive).toBe(true);
    });
  });
});
