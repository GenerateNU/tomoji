/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import type { Id } from "../../_generated/dataModel";
import { getCompanyByWorkosId } from "../../models/companies";
import {
  getCompanyUser,
  getCompanyUserByUserId,
  hasOtherActiveAdmin,
  listCompanyUsers,
  requireMembership,
  requireNotLastAdmin,
} from "../../models/companyUsers";
import { deactivateUser, getUserByWorkosId, removeMembership } from "../../models/users";
import schema from "../../schema";
import { expectApiError, seedProfilePictureUpload, seedUser, type TestConvex } from "../helpers";

const modules = import.meta.glob("../../**/*.ts");

test("company member profiles expose the S3 picture ID without a legacy URL", async () => {
  const t = convexTest(schema, modules);
  const { uploadId } = await seedProfilePictureUpload(t, "member_picture", "complete");
  await seedUser(t, { subject: "member_picture", org: { id: "org_member_picture" } });
  const { companyId } = await idsFor(t, "member_picture", "org_member_picture");

  const members = await listPage(t, companyId);

  expect(members.page[0]).toMatchObject({ profilePictureMediaId: uploadId });
  expect(members.page[0]).not.toHaveProperty("profilePicture");
});

async function idsFor(t: TestConvex, subject: string, orgId: string) {
  return await t.run(async (ctx) => {
    const user = await getUserByWorkosId(ctx, subject);
    if (user === null) throw new Error(`expected seeded user ${subject}`);
    const company = await getCompanyByWorkosId(ctx, orgId);
    if (company === null) throw new Error(`expected seeded company ${orgId}`);
    return { userId: user._id, companyId: company._id };
  });
}

async function companyIdFor(t: TestConvex, orgId: string) {
  return await t.run(async (ctx) => {
    const company = await getCompanyByWorkosId(ctx, orgId);
    if (company === null) throw new Error(`expected seeded company ${orgId}`);
    return company._id;
  });
}

/** Reads one page the way the route does: a fresh transaction per page. */
async function listPage(
  t: TestConvex,
  companyId: Id<"companies">,
  cursor: string | null = null,
  numItems = 10,
) {
  return await t.run(async (ctx) => await listCompanyUsers(ctx, companyId, { cursor, numItems }));
}

describe("getCompanyUser", () => {
  test("returns the membership row for a member", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu1", org: { id: "org_acme" } });
    const { userId, companyId } = await idsFor(t, "cu1", "org_acme");

    const membership = await t.run(async (ctx) => await getCompanyUser(ctx, userId, companyId));

    expect(membership?.userId).toBe(userId);
    expect(membership?.companyId).toBe(companyId);
    expect(membership?.role).toBe("member");
  });

  test("returns null when the user has no row for that company", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu2", org: { id: "org_acme" } });
    await seedUser(t, { subject: "cu3", org: { id: "org_other" } });
    const { userId } = await idsFor(t, "cu2", "org_acme");
    const { companyId: otherCompanyId } = await idsFor(t, "cu3", "org_other");

    const membership = await t.run(
      async (ctx) => await getCompanyUser(ctx, userId, otherCompanyId),
    );

    expect(membership).toBeNull();
  });

  test("still finds the row after the membership ends, now marked inactive", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu4", org: { id: "org_acme" } });
    const { userId, companyId } = await idsFor(t, "cu4", "org_acme");
    await t.run(
      async (ctx) =>
        await removeMembership(ctx, { workosUserId: "cu4", organizationId: "org_acme" }),
    );

    const membership = await t.run(async (ctx) => await getCompanyUser(ctx, userId, companyId));

    expect(membership).not.toBeNull();
    expect(membership?.isActive).toBe(false);
  });

  test("keeps the old company's row inactive while the new one is current", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu5", org: { id: "org_acme" } });
    await t.run(
      async (ctx) =>
        await removeMembership(ctx, {
          workosUserId: "cu5",
          organizationId: "org_acme",
        }),
    );
    await seedUser(t, { subject: "cu5", org: { id: "org_other" } });
    const { userId, companyId: previousCompanyId } = await idsFor(t, "cu5", "org_acme");
    const { companyId: otherCompanyId } = await idsFor(t, "cu5", "org_other");

    const membership = await t.run(
      async (ctx) => await getCompanyUser(ctx, userId, otherCompanyId),
    );

    expect(membership?.companyId).toBe(otherCompanyId);
    expect(membership?.isActive).toBe(true);
    const previous = await t.run(
      async (ctx) => await getCompanyUser(ctx, userId, previousCompanyId),
    );
    expect(previous?.isActive).toBe(false);
    // Only the current one answers "which company is this user in?".
    expect(await t.run(async (ctx) => await getCompanyUserByUserId(ctx, userId))).toMatchObject({
      companyId: otherCompanyId,
    });
  });
});

describe("requireMembership", () => {
  test("rejects membership in an inactive company", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu_inactive", org: { id: "org_inactive" } });
    const { userId, companyId } = await idsFor(t, "cu_inactive", "org_inactive");
    await t.run(async (ctx) => await ctx.db.patch("companies", companyId, { isActive: false }));

    await expectApiError(
      () => t.run(async (ctx) => await requireMembership(ctx, userId, "org_inactive")),
      "forbidden",
    );
  });

  test("returns the membership that proves access to the org", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu6", org: { id: "org_acme", role: "admin" } });
    const { userId, companyId } = await idsFor(t, "cu6", "org_acme");

    const membership = await t.run(async (ctx) => await requireMembership(ctx, userId, "org_acme"));
    const expected = await t.run(async (ctx) => await getCompanyUser(ctx, userId, companyId));

    expect(membership.companyId).toBe(companyId);
    expect(membership.role).toBe("admin");
    expect(membership._id).toBe(expected?._id);
  });

  test("rejects an org whose company row has not synced", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu7" });
    const user = await t.run(async (ctx) => await getUserByWorkosId(ctx, "cu7"));

    await expectApiError(
      () => t.run(async (ctx) => await requireMembership(ctx, user!._id, "org_ghost")),
      "not_synced",
    );
  });

  test("rejects a user who is not a member of the org", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu8", org: { id: "org_acme" } });
    await seedUser(t, { subject: "cu9", org: { id: "org_other" } });
    const { userId } = await idsFor(t, "cu8", "org_acme");

    await expectApiError(
      () => t.run(async (ctx) => await requireMembership(ctx, userId, "org_other")),
      "forbidden",
    );
  });

  test("uses the new company role after the previous membership is removed", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu10", org: { id: "org_acme", role: "member" } });
    await t.run(
      async (ctx) =>
        await removeMembership(ctx, {
          workosUserId: "cu10",
          organizationId: "org_acme",
        }),
    );
    await seedUser(t, { subject: "cu10", org: { id: "org_other", role: "admin" } });
    const { userId } = await idsFor(t, "cu10", "org_other");

    const membership = await t.run(
      async (ctx) => await requireMembership(ctx, userId, "org_other"),
    );

    expect(membership.role).toBe("admin");
    await expectApiError(
      () => t.run(async (ctx) => await requireMembership(ctx, userId, "org_acme")),
      "forbidden",
    );
  });
});

describe("listCompanyUsers", () => {
  test("excludes a former member after a company switch and continues past the empty page", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "directory_moved",
      email: "moved@example.com",
      org: { id: "org_directory_a" },
    });
    await t.run((ctx) =>
      removeMembership(ctx, {
        workosUserId: "directory_moved",
        organizationId: "org_directory_a",
      }),
    );
    await seedUser(t, {
      subject: "directory_moved",
      email: "moved@example.com",
      org: { id: "org_directory_b" },
    });
    await seedUser(t, {
      subject: "directory_remaining",
      email: "remaining@example.com",
      org: { id: "org_directory_a", role: "admin" },
    });
    await seedUser(t, {
      subject: "directory_other",
      org: { id: "org_directory_b" },
    });
    const { userId, companyId } = await idsFor(t, "directory_remaining", "org_directory_a");
    const membership = await t.run((ctx) => getCompanyUser(ctx, userId, companyId));
    const movedUser = await t.run((ctx) => getUserByWorkosId(ctx, "directory_moved"));
    expect(movedUser?.isActive).toBe(true);
    expect(await t.run((ctx) => getCompanyUser(ctx, movedUser!._id, companyId))).toMatchObject({
      isActive: false,
    });

    const first = await listPage(t, companyId, null, 1);
    expect(first.page).toEqual([]);
    expect(first.isDone).toBe(false);
    const second = await listPage(t, companyId, first.continueCursor, 1);
    expect(second.page).toEqual([
      {
        membershipId: membership!._id,
        userId,
        role: "admin",
        firstName: "Test",
        lastName: "",
        email: "remaining@example.com",
      },
    ]);
    expect(second.isDone).toBe(true);
    const otherCompany = await listPage(t, await companyIdFor(t, "org_directory_b"));
    expect(otherCompany.page.map((member) => member.email).sort()).toEqual([
      "directory_other@example.com",
      "moved@example.com",
    ]);
  });

  test("returns only that company's members", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu11", email: "a@acme.com", org: { id: "org_acme" } });
    await seedUser(t, { subject: "cu12", email: "b@acme.com", org: { id: "org_acme" } });
    await seedUser(t, { subject: "cu13", email: "x@other.com", org: { id: "org_other" } });

    const { page } = await listPage(t, await companyIdFor(t, "org_acme"));

    expect(page.map((m) => m.email).sort()).toEqual(["a@acme.com", "b@acme.com"]);
  });

  test("joins each membership with its user and keeps the company role", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "cu14",
      email: "admin@acme.com",
      org: { id: "org_acme", role: "admin" },
    });
    const { userId, companyId } = await idsFor(t, "cu14", "org_acme");
    await t.run(async (ctx) =>
      ctx.db.patch("users", userId, { firstName: "Company", lastName: "Admin" }),
    );
    const membership = await t.run(async (ctx) => await getCompanyUser(ctx, userId, companyId));

    const { page } = await listPage(t, companyId);

    // Exact shape: proves `workosId`, `isActive` and the account-level role
    // are not leaked along with the membership.
    expect(page).toEqual([
      {
        membershipId: membership!._id,
        userId,
        role: "admin",
        firstName: "Company",
        lastName: "Admin",
        email: "admin@acme.com",
      },
    ]);
  });

  test("returns an empty page for a company with no members", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu15", org: { id: "org_acme" } });
    const { companyId } = await idsFor(t, "cu15", "org_acme");
    await t.run(
      async (ctx) =>
        await removeMembership(ctx, { workosUserId: "cu15", organizationId: "org_acme" }),
    );

    const result = await listPage(t, companyId);

    expect(result.page).toEqual([]);
    expect(result.isDone).toBe(true);
  });

  test("pages through every member", async () => {
    const t = convexTest(schema, modules);
    for (const n of [16, 17, 18]) {
      await seedUser(t, { subject: `cu${n}`, org: { id: "org_page" } });
    }
    const companyId = await companyIdFor(t, "org_page");

    const first = await listPage(t, companyId, null, 2);
    const second = await listPage(t, companyId, first.continueCursor, 2);

    expect(first.page).toHaveLength(2);
    expect(first.isDone).toBe(false);
    expect(second.page).toHaveLength(1);
    expect(second.isDone).toBe(true);
    expect(new Set([...first.page, ...second.page].map((m) => m.userId)).size).toBe(3);
  });

  test("skips a membership whose user row no longer exists and logs it", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu19", email: "kept@acme.com", org: { id: "org_acme" } });
    await seedUser(t, { subject: "cu20", org: { id: "org_acme" } });
    const { userId: deletedId, companyId } = await idsFor(t, "cu20", "org_acme");
    await t.run(async (ctx) => await ctx.db.delete(deletedId));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const { page } = await listPage(t, companyId);

    expect(page.map((m) => m.email)).toEqual(["kept@acme.com"]);
    // Pins the log: it is the only signal that a dangling row was skipped.
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  test("leaves out a deactivated member", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "cu21", email: "active@acme.com", org: { id: "org_acme" } });
    await seedUser(t, { subject: "cu22", org: { id: "org_acme" } });
    const { userId, companyId } = await idsFor(t, "cu22", "org_acme");
    await t.run(async (ctx) => await ctx.db.patch(userId, { isActive: false }));

    const { page } = await listPage(t, companyId);

    expect(page.map((m) => m.email)).toEqual(["active@acme.com"]);
  });
});

describe("hasOtherActiveAdmin", () => {
  async function membershipOf(t: TestConvex, subject: string, orgId: string) {
    const { userId, companyId } = await idsFor(t, subject, orgId);
    const membership = await t.run(async (ctx) => await getCompanyUser(ctx, userId, companyId));
    if (membership === null) throw new Error(`expected seeded membership ${subject}`);
    return membership;
  }

  async function check(t: TestConvex, subject: string, orgId: string) {
    const target = await membershipOf(t, subject, orgId);
    return await t.run(async (ctx) => await hasOtherActiveAdmin(ctx, target.companyId, target._id));
  }

  test("is false when the excluded admin is the only admin", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "adm_sole",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, {
      subject: "adm_plain_member",
      org: { id: "org_acme", role: "member" },
    });

    expect(await check(t, "adm_sole", "org_acme")).toBe(false);
  });

  test("is true when another active admin exists", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "adm_first",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, {
      subject: "adm_second",
      org: { id: "org_acme", role: "admin" },
    });

    expect(await check(t, "adm_first", "org_acme")).toBe(true);
  });

  test("ignores an admin whose membership has ended", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "adm_stays",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, {
      subject: "adm_left",
      org: { id: "org_acme", role: "admin" },
    });
    await t.run(
      async (ctx) =>
        await removeMembership(ctx, {
          workosUserId: "adm_left",
          organizationId: "org_acme",
        }),
    );

    expect(await check(t, "adm_stays", "org_acme")).toBe(false);
  });

  test("ignores an admin whose account is deactivated", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "adm_active",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, {
      subject: "adm_deactivated",
      org: { id: "org_acme", role: "admin" },
    });
    await t.run(async (ctx) => await deactivateUser(ctx, "adm_deactivated"));

    expect(await check(t, "adm_active", "org_acme")).toBe(false);
  });

  test("finds an active admin past a deactivated one", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "adm_target",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, {
      subject: "adm_skipped",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, {
      subject: "adm_found",
      org: { id: "org_acme", role: "admin" },
    });
    await t.run(async (ctx) => await deactivateUser(ctx, "adm_skipped"));

    expect(await check(t, "adm_target", "org_acme")).toBe(true);
  });

  test("does not count members or another company's admins", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "adm_mine",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, {
      subject: "adm_member_only",
      org: { id: "org_acme", role: "member" },
    });
    await seedUser(t, {
      subject: "adm_elsewhere",
      org: { id: "org_other", role: "admin" },
    });

    expect(await check(t, "adm_mine", "org_acme")).toBe(false);
  });
});

describe("requireNotLastAdmin", () => {
  async function run(t: TestConvex, subject: string, orgId: string) {
    const { userId, companyId } = await idsFor(t, subject, orgId);
    await t.run(async (ctx) => {
      const membership = await getCompanyUser(ctx, userId, companyId);
      if (membership === null) throw new Error(`expected seeded membership ${subject}`);
      await requireNotLastAdmin(ctx, membership);
    });
  }

  test("refuses the company's only admin", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "last_sole",
      org: { id: "org_acme", role: "admin" },
    });

    await expectApiError(() => run(t, "last_sole", "org_acme"), "invalid_state", "last_admin");
  });

  test("allows an admin when another active admin remains", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "last_one",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, {
      subject: "last_two",
      org: { id: "org_acme", role: "admin" },
    });

    await expect(run(t, "last_one", "org_acme")).resolves.toBeUndefined();
  });

  test("allows a member regardless of how many admins there are", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "last_member",
      org: { id: "org_acme", role: "member" },
    });

    await expect(run(t, "last_member", "org_acme")).resolves.toBeUndefined();
  });
});
