/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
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

  type Role = "admin" | "member";
  type Seeded = Awaited<ReturnType<typeof seedMembership>>;

  const T1 = "2026-12-01T00:00:00.000Z";
  const T2 = "2026-12-02T00:00:00.000Z";
  const T3 = "2026-12-05T00:00:00.000Z";

  /** What WorkOS returns after changing a membership's role. */
  function membershipResponse(userId: string, role: Role, updatedAt = T1, id = `om_${userId}`) {
    return {
      id,
      userId,
      organizationId: "org_acme",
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

  function setRole(actor: Seeded, target: Seeded, role: Role) {
    return actor.asMember.action(api.companyUsers.update, {
      membershipId: target.membership._id,
      role,
    });
  }

  function demote(actor: Seeded, target: Seeded) {
    return setRole(actor, target, "member");
  }

  function removeMember(actor: Seeded, target: Seeded) {
    return actor.asMember.action(api.companyUsers.remove, {
      membershipId: target.membership._id,
    });
  }

  describe("companyUsers.update", () => {
    test("promotes a member using the membership id WorkOS reports for them", async () => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { upd_admin: "admin", upd_target: "member" });
      workos.updateOrganizationMembership.mockResolvedValueOnce(
        membershipResponse("upd_target", "admin", T1, "om_target"),
      );

      await setRole(team.upd_admin, team.upd_target, "admin");

      expect(workos.updateOrganizationMembership).toHaveBeenCalledWith("om_target", {
        roleSlug: "admin",
      });
      expect(await storedMembership(t, team.upd_target.membership._id)).toMatchObject({
        role: "admin",
        workosMembershipId: "om_target",
        workosUpdatedAt: Date.parse(T1),
      });
    });

    test("treats another company's member as not found", async () => {
      const t = convexTest(schema, modules);
      const { asMember: asAdmin } = await seedMembership(t, "xco_admin", "org_acme", "admin");
      const { membership: outsider } = await seedMembership(t, "xco_target", "org_other", "member");

      await expectApiError(
        () =>
          asAdmin.action(api.companyUsers.update, { membershipId: outsider._id, role: "admin" }),
        "not_found",
      );

      expect(workos.updateOrganizationMembership).not.toHaveBeenCalled();
    });
  });

  describe("companyUsers.remove", () => {
    test("removes the member from WorkOS and from the company", async () => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { rem_admin: "admin", rem_target: "member" });

      await removeMember(team.rem_admin, team.rem_target);

      expect(workos.deleteOrganizationMembership).toHaveBeenCalledWith("om_target");
      expect((await storedMembership(t, team.rem_target.membership._id))?.isActive).toBe(false);
      expect(await requireSeededUser(t, "rem_target")).toMatchObject({
        isActive: false,
        deactivatedReason: "left_company",
      });
      const { page } = await team.rem_admin.asMember.query(api.companyUsers.list, firstPage);
      expect(page.map((member) => member.userId)).not.toContain(team.rem_target.membership.userId);
    });

    test("treats a WorkOS 404 as already removed and still removes them locally", async () => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { rem_404_admin: "admin", rem_404_target: "member" });
      workos.deleteOrganizationMembership.mockRejectedValueOnce(workosError(404));

      await removeMember(team.rem_404_admin, team.rem_404_target);

      expect((await storedMembership(t, team.rem_404_target.membership._id))?.isActive).toBe(false);
    });
  });

  test.each(["cannot_change_own_role", "cannot_remove_self"] as const)(
    "refuses an admin acting on their own membership with %s",
    async (reason) => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { other: "admin", self: "admin" });

      await expectApiError(
        () =>
          reason === "cannot_change_own_role"
            ? demote(team.self, team.self)
            : removeMember(team.self, team.self),
        "invalid_state",
        reason,
      );

      expect(workos.updateOrganizationMembership).not.toHaveBeenCalled();
      expect(workos.deleteOrganizationMembership).not.toHaveBeenCalled();
    },
  );

  test("a removal that lands while a promotion waits on WorkOS is not undone, even by a late webhook", async () => {
    const t = convexTest(schema, modules);
    const team = await seedTeam(t, { a: "admin", b: "admin", c: "member" });
    mockMembershipIdPerUser();
    workos.updateOrganizationMembership.mockImplementationOnce((async () => {
      await removeMember(team.b, team.c);
      return membershipResponse("c", "admin");
    }) as never);

    await setRole(team.a, team.c, "admin");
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

  test("an older promotion response does not restore admin after a newer demotion", async () => {
    const t = convexTest(schema, modules);
    const team = await seedTeam(t, { a: "admin", b: "admin", m: "member" });
    mockMembershipIdPerUser();
    workos.updateOrganizationMembership
      .mockImplementationOnce((async () => {
        await demote(team.b, team.m);
        await deliverMembershipEvent(t, "organization_membership.updated", {
          id: "om_m",
          userId: "m",
          role: "member",
          updatedAt: T2,
        });
        return membershipResponse("m", "admin", T1);
      }) as never)
      .mockResolvedValueOnce(membershipResponse("m", "member", T2));

    await setRole(team.a, team.m, "admin");

    expect(await storedMembership(t, team.m.membership._id)).toMatchObject({
      role: "member",
      workosUpdatedAt: Date.parse(T2),
    });
  });

  test("a removal whose own write-through lands last does not undo the member's rejoin", async () => {
    const t = convexTest(schema, modules);
    const team = await seedTeam(t, { a: "admin", c: "member" });
    mockMembershipIdPerUser();
    workos.deleteOrganizationMembership.mockImplementationOnce((async () => {
      await t.mutation(internal.auth.authKitEvent, {
        event: "organization_membership.deleted",
        data: {
          id: "om_c",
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
          return membershipResponse("b", "member");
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
        expect(
          workos.updateOrganizationMembership.mock.calls.length +
            workos.deleteOrganizationMembership.mock.calls.length,
        ).toBe(1);
      },
    );
  });

  describe("reservations", () => {
    test("an admin drop another admin has reserved is refused as change_in_progress, and the holder can retry", async () => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { a: "admin", b: "admin", c: "admin" });
      workos.deleteOrganizationMembership.mockRejectedValueOnce(workosError(500));
      await expectApiError(() => removeMember(team.a, team.b), "upstream_failure");
      workos.deleteOrganizationMembership.mockClear();

      await expectApiError(
        () => removeMember(team.c, team.b),
        "invalid_state",
        "change_in_progress",
      );
      expect(workos.deleteOrganizationMembership).not.toHaveBeenCalled();

      await removeMember(team.a, team.b);

      expect((await storedMembership(t, team.b.membership._id))?.isActive).toBe(false);
    });

    test.each([
      [422, false],
      [408, true],
      [500, true],
    ])("after a %i from WorkOS on removal the reservation is held: %s", async (status, held) => {
      const t = convexTest(schema, modules);
      const team = await seedTeam(t, { a: "admin", b: "admin" });
      workos.deleteOrganizationMembership.mockRejectedValueOnce(workosError(status));

      await expectApiError(() => removeMember(team.a, team.b), "upstream_failure");

      const row = await storedMembership(t, team.b.membership._id);
      expect(row).toMatchObject({ role: "admin", isActive: true });
      expect(row?.adminDropClaimedBy).toBe(held ? team.a.membership._id : undefined);
    });

    describe("expiry", () => {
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

        await t.finishAllScheduledFunctions(vi.runAllTimers);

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
      });
    });
  });
});
