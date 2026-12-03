/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { claimAdminDrop } from "../models/companyUsers";
import { getUserByWorkosId, removeMembership } from "../models/users";
import schema from "../schema";
import {
  expectApiError,
  requireSeededUser,
  seedMembership,
  seedUser,
  stubWorkos,
  workosError,
  type TestConvex,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

const firstPage = { paginationOpts: { cursor: null, numItems: 10 } };

describe("companyUsers.list", () => {
  test("returns a company member with separate name parts", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "member_names",
      org: { id: "org_names" },
      firstName: "Ada",
      lastName: "Lovelace",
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
        firstName: "Ada",
        lastName: "Lovelace",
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
    await seedUser(t, {
      subject: "cu2",
      email: "member@acme.com",
      org: { id: "org_acme" },
    });
    await seedUser(t, {
      subject: "cu3",
      email: "someone@other.com",
      org: { id: "org_other" },
    });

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
    await seedUser(t, {
      subject: "cu5",
      email: "b@b.com",
      org: { id: "org_b" },
    });
    const asB = await seedUser(t, { subject: "cu4", org: { id: "org_b" } });

    const { page } = await asB.query(api.companyUsers.list, firstPage);

    expect(page.map((m) => m.email).sort()).toEqual(["b@b.com", "cu4@example.com"]);
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "cu6" });

    await expectApiError(() => asCreator.query(api.companyUsers.list, firstPage), "forbidden");
  });
});

describe("team management", () => {
  let workos: ReturnType<typeof stubWorkos>;

  beforeEach(() => {
    vi.stubEnv("WORKOS_API_KEY", "sk_test_tomoji");
    // Loading convex/auth.ts, which webhook deliveries need, builds an AuthKit client.
    vi.stubEnv("WORKOS_CLIENT_ID", "client_test_tomoji");
    vi.stubEnv("WORKOS_WEBHOOK_SECRET", "whsec_test_tomoji");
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
  function membershipResponse(
    userId: string,
    orgId: string,
    role: "admin" | "member",
    updatedAt = "2026-12-01T00:00:00.000Z",
    id = "om_target",
  ) {
    return {
      id,
      userId,
      organizationId: orgId,
      organizationName: "Acme",
      role: { slug: role },
      status: "active",
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt,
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
      expect(await storedMembership(t, target._id)).toMatchObject({
        role: "admin",
        workosMembershipId: "om_target",
        workosUpdatedAt: Date.parse("2026-12-01T00:00:00.000Z"),
      });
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
  });

  type Role = "admin" | "member";
  type Seeded = Awaited<ReturnType<typeof seedMembership>>;

  const T1 = "2026-12-01T00:00:00.000Z";
  const T2 = "2026-12-02T00:00:00.000Z";
  const T3 = "2026-12-05T00:00:00.000Z";

  async function seedTeam<K extends string>(t: TestConvex, team: Record<K, Role>) {
    const seeded: Partial<Record<K, Seeded>> = {};
    for (const [subject, role] of Object.entries<Role>(team)) {
      seeded[subject as K] = await seedMembership(t, subject, "org_acme", role);
    }
    return seeded as Record<K, Seeded>;
  }

  /** Answers the membership lookup with a distinct WorkOS membership id per user. */
  function mockMembershipIdPerUser() {
    workos.listOrganizationMemberships.mockImplementation((async ({
      userId,
    }: {
      userId: string;
    }) => ({ data: [{ id: `om_${userId}` }] })) as never);
  }

  /** Runs a call to completion and hands back what it threw, or null. */
  async function settle(call: () => Promise<unknown>): Promise<unknown> {
    return await call().then(
      () => null,
      (error: unknown) => error,
    );
  }

  /** Delivers an organization_membership webhook the way the AuthKit component does. */
  async function deliverMembershipEvent(
    t: TestConvex,
    event: "organization_membership.updated" | "organization_membership.created",
    data: { id: string; userId: string; role: Role; updatedAt: string },
  ) {
    await t.mutation(internal.auth.authKitEvent, {
      event,
      data: {
        id: data.id,
        userId: data.userId,
        organizationId: "org_acme",
        organizationName: "Acme",
        role: { slug: data.role },
        status: "active",
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: data.updatedAt,
      },
    });
  }

  function demote(actor: Seeded, target: Seeded) {
    return actor.asMember.action(api.companyUsers.update, {
      membershipId: target.membership._id,
      role: "member",
    });
  }

  function removeMember(actor: Seeded, target: Seeded) {
    return actor.asMember.action(api.companyUsers.remove, {
      membershipId: target.membership._id,
    });
  }

  describe("a role change that lands after the member was removed", () => {
    /** B removes C while A's promotion of C is still waiting on WorkOS. */
    async function removeWhilePromoting(t: TestConvex) {
      const team = await seedTeam(t, { a: "admin", b: "admin", c: "member" });
      mockMembershipIdPerUser();
      workos.updateOrganizationMembership.mockImplementationOnce((async () => {
        await removeMember(team.b, team.c);
        return membershipResponse("c", "org_acme", "admin", T1, "om_c");
      }) as never);
      await team.a.asMember.action(api.companyUsers.update, {
        membershipId: team.c.membership._id,
        role: "admin",
      });
      return team;
    }

    test("does not reinstate the removed member, even when a late webhook arrives", async () => {
      const t = convexTest(schema, modules);
      const team = await removeWhilePromoting(t);

      await deliverMembershipEvent(t, "organization_membership.updated", {
        id: "om_c",
        userId: "c",
        role: "admin",
        updatedAt: T2,
      });

      expect(await storedMembership(t, team.c.membership._id)).toMatchObject({
        isActive: false,
        workosMembershipDeleted: true,
      });
      expect(await requireSeededUser(t, "c")).toMatchObject({
        isActive: false,
        deactivatedReason: "left_company",
      });
    });

    test("accepts a genuine rejoin under a new membership id", async () => {
      const t = convexTest(schema, modules);
      const team = await removeWhilePromoting(t);

      await deliverMembershipEvent(t, "organization_membership.created", {
        id: "om_c_again",
        userId: "c",
        role: "member",
        updatedAt: T3,
      });

      const row = await storedMembership(t, team.c.membership._id);
      expect(row).toMatchObject({
        isActive: true,
        workosMembershipId: "om_c_again",
      });
      expect(row?.workosMembershipDeleted).toBeFalsy();
      expect(await requireSeededUser(t, "c")).toMatchObject({ isActive: true });
    });
  });

  describe("an older role response that lands after a newer change", () => {
    test("does not restore admin after a newer demotion", async () => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { a: "admin", b: "admin", m: "member" });
      mockMembershipIdPerUser();
      workos.updateOrganizationMembership
        .mockImplementationOnce((async () => {
          await deliverMembershipEvent(t, "organization_membership.updated", {
            id: "om_m",
            userId: "m",
            role: "admin",
            updatedAt: T1,
          });
          await demote(team.b, team.m);
          await deliverMembershipEvent(t, "organization_membership.updated", {
            id: "om_m",
            userId: "m",
            role: "member",
            updatedAt: T2,
          });
          return membershipResponse("m", "org_acme", "admin", T1, "om_m");
        }) as never)
        .mockResolvedValueOnce(membershipResponse("m", "org_acme", "member", T2, "om_m"));

      await team.a.asMember.action(api.companyUsers.update, {
        membershipId: team.m.membership._id,
        role: "admin",
      });

      expect(await storedMembership(t, team.m.membership._id)).toMatchObject({
        role: "member",
        workosUpdatedAt: Date.parse(T2),
      });

      await deliverMembershipEvent(t, "organization_membership.updated", {
        id: "om_m",
        userId: "m",
        role: "admin",
        updatedAt: T1,
      });

      expect((await storedMembership(t, team.m.membership._id))?.role).toBe("member");
    });
  });

  describe("a removal whose WorkOS delete races the member rejoining", () => {
    test("does not undo the rejoin when the removal's own write-through lands last", async () => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { a: "admin", c: "member" });
      workos.listOrganizationMemberships.mockImplementation((async ({
        userId,
      }: {
        userId: string;
      }) => ({ data: [{ id: userId === "c" ? "om_old" : `om_${userId}` }] })) as never);
      workos.deleteOrganizationMembership.mockImplementationOnce((async () => {
        await t.mutation(internal.auth.authKitEvent, {
          event: "organization_membership.deleted",
          data: {
            id: "om_old",
            userId: "c",
            organizationId: "org_acme",
            organizationName: "Acme",
            role: { slug: "member" },
            status: "inactive",
            createdAt: "2026-11-01T00:00:00.000Z",
            updatedAt: T1,
          },
        });
        await deliverMembershipEvent(t, "organization_membership.created", {
          id: "om_new",
          userId: "c",
          role: "member",
          updatedAt: T3,
        });
      }) as never);

      await removeMember(team.a, team.c);

      expect(await storedMembership(t, team.c.membership._id)).toMatchObject({
        isActive: true,
        workosMembershipId: "om_new",
      });
      expect((await requireSeededUser(t, "c")).isActive).toBe(true);
    });
  });

  describe("two admins dropping admin at the same time", () => {
    type Drop = "demote" | "remove";

    /** A drops B while, inside A's WorkOS write, B drops A. Returns what B's attempt threw. */
    async function raceAdmins(outer: Drop, inner: Drop) {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { a: "admin", b: "admin" });
      mockMembershipIdPerUser();
      const drop = (kind: Drop, actor: Seeded, target: Seeded) =>
        kind === "demote" ? demote(actor, target) : removeMember(actor, target);
      let nested: unknown = "not attempted";
      const interleave = async () => {
        nested = await settle(() => drop(inner, team.b, team.a));
      };
      if (outer === "demote") {
        workos.updateOrganizationMembership.mockImplementationOnce((async () => {
          await interleave();
          return membershipResponse("b", "org_acme", "member", T1, "om_b");
        }) as never);
      } else {
        workos.deleteOrganizationMembership.mockImplementationOnce((async () => {
          await interleave();
        }) as never);
      }

      await drop(outer, team.a, team.b);

      return { t, team, nested };
    }

    test.each([
      ["remove", "remove"],
      ["demote", "remove"],
      ["demote", "demote"],
    ] as const)(
      "when A's %s of B races B's %s of A, B's attempt is refused as last_admin",
      async (outer, inner) => {
        const { t, team, nested } = await raceAdmins(outer, inner);

        expect(nested).toMatchObject({
          data: { code: "invalid_state", reason: "last_admin" },
        });
        expect(await storedMembership(t, team.a.membership._id)).toMatchObject({
          role: "admin",
          isActive: true,
        });
        expect((await requireSeededUser(t, "a")).isActive).toBe(true);
        expect(
          workos.updateOrganizationMembership.mock.calls.length +
            workos.deleteOrganizationMembership.mock.calls.length,
        ).toBe(1);
      },
    );

    test("when A's demotion of B races B deleting their own account, B's deletion is refused as change_in_progress", async () => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { a: "admin", b: "admin" });
      mockMembershipIdPerUser();
      let nested: unknown = "not attempted";
      workos.updateOrganizationMembership.mockImplementationOnce((async () => {
        nested = await settle(() => team.b.asMember.action(api.users.removeMe, {}));
        return membershipResponse("b", "org_acme", "member", T1, "om_b");
      }) as never);

      await demote(team.a, team.b);

      expect(nested).toMatchObject({
        data: { code: "invalid_state", reason: "change_in_progress" },
      });
      expect((await requireSeededUser(t, "b")).isActive).toBe(true);
    });
  });

  describe("changes to members who are not admins", () => {
    test("removing a member needs no reservation even when every other admin is reserved", async () => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { a: "admin", b: "admin", m: "member" });
      await t.run(async (ctx) => {
        await ctx.db.patch("companyUsers", team.b.membership._id, {
          adminDropClaimedAt: Date.now(),
          adminDropClaimedBy: team.a.membership._id,
        });
      });

      await removeMember(team.a, team.m);

      expect((await storedMembership(t, team.m.membership._id))?.isActive).toBe(false);
    });
  });

  describe("retrying an admin drop that is already reserved", () => {
    async function seedHeldRemoval(t: TestConvex) {
      const team = await seedTeam(t, { a: "admin", b: "admin", c: "admin" });
      await t.run(async (ctx) => {
        await claimAdminDrop(ctx, team.b.membership, team.a.membership._id);
      });
      return team;
    }

    test("lets the admin who holds the reservation retry", async () => {
      const t = convexTest(schema, modules);
      const team = await seedHeldRemoval(t);

      await removeMember(team.a, team.b);

      expect((await storedMembership(t, team.b.membership._id))?.isActive).toBe(false);
    });

    test("refuses a different admin with change_in_progress", async () => {
      const t = convexTest(schema, modules);
      const team = await seedHeldRemoval(t);

      await expectApiError(
        () => removeMember(team.c, team.b),
        "invalid_state",
        "change_in_progress",
      );

      expect(workos.deleteOrganizationMembership).not.toHaveBeenCalled();
    });
  });

  describe("when WorkOS or the lookup fails", () => {
    async function seedAdmins(t: TestConvex) {
      return await seedTeam(t, { a: "admin", b: "admin" });
    }

    test("releases the reservation after a 422 on removal", async () => {
      const t = convexTest(schema, modules);
      const team = await seedAdmins(t);
      workos.deleteOrganizationMembership.mockRejectedValueOnce(workosError(422));

      await expectApiError(() => removeMember(team.a, team.b), "upstream_failure");

      const row = await storedMembership(t, team.b.membership._id);
      expect(row).toMatchObject({ role: "admin", isActive: true });
      expect(row?.adminDropClaimedAt).toBeUndefined();
      expect(row?.adminDropClaimedBy).toBeUndefined();
    });

    test("leaves no reservation when removing an admin WorkOS no longer has", async () => {
      const t = convexTest(schema, modules);
      const team = await seedAdmins(t);
      workos.listOrganizationMemberships.mockResolvedValueOnce({
        data: [],
      } as never);

      await removeMember(team.a, team.b);

      const row = await storedMembership(t, team.b.membership._id);
      expect(row?.isActive).toBe(false);
      expect(row?.adminDropClaimedAt).toBeUndefined();
      expect(row?.adminDropClaimedBy).toBeUndefined();
    });

    test.each([408, 500])(
      "keeps the reservation after a %i on removal, since WorkOS may have applied it",
      async (status) => {
        const t = convexTest(schema, modules);
        const team = await seedAdmins(t);
        workos.deleteOrganizationMembership.mockRejectedValueOnce(workosError(status));

        await expectApiError(() => removeMember(team.a, team.b), "upstream_failure");

        const row = await storedMembership(t, team.b.membership._id);
        expect(row).toMatchObject({ role: "admin", isActive: true });
        expect(row?.adminDropClaimedAt).toEqual(expect.any(Number));
        expect(row?.adminDropClaimedBy).toBe(team.a.membership._id);
      },
    );

    test("releases the reservation when the membership lookup fails on a demotion", async () => {
      const t = convexTest(schema, modules);
      const team = await seedAdmins(t);
      workos.listOrganizationMemberships.mockRejectedValueOnce(workosError(500));

      await expectApiError(() => demote(team.a, team.b), "upstream_failure");

      const row = await storedMembership(t, team.b.membership._id);
      expect(row).toMatchObject({ role: "admin", isActive: true });
      expect(row?.adminDropClaimedAt).toBeUndefined();
      expect(workos.updateOrganizationMembership).not.toHaveBeenCalled();
    });

    test("releases the reservation after a 422 on a demotion", async () => {
      const t = convexTest(schema, modules);
      const team = await seedAdmins(t);
      workos.updateOrganizationMembership.mockRejectedValueOnce(workosError(422));

      await expectApiError(() => demote(team.a, team.b), "upstream_failure");

      const row = await storedMembership(t, team.b.membership._id);
      expect(row).toMatchObject({ role: "admin", isActive: true });
      expect(row?.adminDropClaimedAt).toBeUndefined();
    });

    test("keeps the reservation after a 500 on a demotion, since WorkOS may have applied it", async () => {
      const t = convexTest(schema, modules);
      const team = await seedAdmins(t);
      workos.updateOrganizationMembership.mockRejectedValueOnce(workosError(500));

      await expectApiError(() => demote(team.a, team.b), "upstream_failure");

      const row = await storedMembership(t, team.b.membership._id);
      expect(row?.role).toBe("admin");
      expect(row?.adminDropClaimedBy).toBe(team.a.membership._id);
    });
  });

  describe("removing a member WorkOS no longer lists as active", () => {
    test("ends them without marking the membership deleted, so a newer active event reopens it", async () => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { a: "admin", m: "member" });
      await t.run(async (ctx) => {
        await ctx.db.patch("companyUsers", team.m.membership._id, {
          workosMembershipId: "om_m",
          workosUpdatedAt: Date.parse(T1),
        });
      });
      workos.listOrganizationMemberships.mockResolvedValueOnce({
        data: [],
      } as never);

      await removeMember(team.a, team.m);

      const ended = await storedMembership(t, team.m.membership._id);
      expect(ended?.isActive).toBe(false);
      expect(ended?.workosMembershipDeleted).not.toBe(true);

      await deliverMembershipEvent(t, "organization_membership.updated", {
        id: "om_m",
        userId: "m",
        role: "member",
        updatedAt: T2,
      });

      expect((await storedMembership(t, team.m.membership._id))?.isActive).toBe(true);
      expect(await requireSeededUser(t, "m")).toMatchObject({ isActive: true });
    });
  });

  describe("reservation expiry", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    test("frees a held reservation so another admin can proceed", async () => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { a: "admin", b: "admin", c: "admin" });
      workos.deleteOrganizationMembership.mockRejectedValueOnce(workosError(500));
      await expectApiError(() => removeMember(team.a, team.b), "upstream_failure");
      expect((await storedMembership(t, team.b.membership._id))?.adminDropClaimedAt).toEqual(
        expect.any(Number),
      );

      await t.finishAllScheduledFunctions(vi.runAllTimers);

      expect(
        (await storedMembership(t, team.b.membership._id))?.adminDropClaimedAt,
      ).toBeUndefined();
      await removeMember(team.c, team.b);
      expect((await storedMembership(t, team.b.membership._id))?.isActive).toBe(false);
    });

    test("frees a reservation held by a failed demotion", async () => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { a: "admin", b: "admin" });
      workos.updateOrganizationMembership.mockRejectedValueOnce(workosError(500));
      await expectApiError(() => demote(team.a, team.b), "upstream_failure");

      await t.finishAllScheduledFunctions(vi.runAllTimers);

      expect(
        (await storedMembership(t, team.b.membership._id))?.adminDropClaimedAt,
      ).toBeUndefined();
    });

    test("a refreshed claim is not cleared by the earlier claim's expiry", async () => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { a: "admin", b: "admin" });
      workos.deleteOrganizationMembership.mockRejectedValue(workosError(500));
      await expectApiError(() => removeMember(team.a, team.b), "upstream_failure");
      const first = (await storedMembership(t, team.b.membership._id))?.adminDropClaimedAt;
      vi.advanceTimersByTime(5 * 60_000);
      await expectApiError(() => removeMember(team.a, team.b), "upstream_failure");
      const second = (await storedMembership(t, team.b.membership._id))?.adminDropClaimedAt;
      expect(second).toBeGreaterThan(first ?? Infinity);

      vi.advanceTimersByTime(5 * 60_000 + 1);
      await t.finishInProgressScheduledFunctions();

      expect((await storedMembership(t, team.b.membership._id))?.adminDropClaimedAt).toBe(second);

      await t.finishAllScheduledFunctions(vi.runAllTimers);

      expect(
        (await storedMembership(t, team.b.membership._id))?.adminDropClaimedAt,
      ).toBeUndefined();
    });
  });
});
