/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Id } from "../../_generated/dataModel";
import { getCompanyByWorkosId } from "../../models/companies";
import {
  claimAdminDrop,
  getCompanyUser,
  getCompanyUserByUserId,
  hasOtherActiveAdmin,
  isStaleMembershipEvent,
  listCompanyUsers,
  releaseAdminDrop,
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

  test("ignores an admin whose own removal or demotion is reserved", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "adm_asker", org: { id: "org_acme", role: "admin" } });
    await seedUser(t, { subject: "adm_reserved", org: { id: "org_acme", role: "admin" } });
    const asker = await membershipOf(t, "adm_asker", "org_acme");
    const reserved = await membershipOf(t, "adm_reserved", "org_acme");
    await t.run(async (ctx) => {
      await ctx.db.patch("companyUsers", reserved._id, {
        adminDropClaimedAt: Date.now(),
        adminDropClaimedBy: asker._id,
      });
    });

    expect(await check(t, "adm_asker", "org_acme")).toBe(false);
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

  test("allows a member regardless of how many admins there are", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "last_member",
      org: { id: "org_acme", role: "member" },
    });

    await expect(run(t, "last_member", "org_acme")).resolves.toBeUndefined();
  });
});

describe("claimAdminDrop and releaseAdminDrop", () => {
  const CLAIM_MS = 10 * 60_000;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function seedAdmins(t: TestConvex, subjects: string[]) {
    for (const subject of subjects) {
      await seedUser(t, { subject, org: { id: "org_acme", role: "admin" } });
    }
  }

  async function membershipOf(t: TestConvex, subject: string) {
    const { userId, companyId } = await idsFor(t, subject, "org_acme");
    const membership = await t.run(async (ctx) => await getCompanyUser(ctx, userId, companyId));
    if (membership === null) throw new Error(`expected seeded membership ${subject}`);
    return membership;
  }

  async function claim(t: TestConvex, target: string, actor: string) {
    const targetRow = await membershipOf(t, target);
    const actorRow = await membershipOf(t, actor);
    return await t.run(async (ctx) => await claimAdminDrop(ctx, targetRow, actorRow._id));
  }

  async function scheduledReleases(t: TestConvex) {
    return await t.run(async (ctx) => {
      const scheduled = await ctx.db.system.query("_scheduled_functions").collect();
      return scheduled.filter((job) => job.name.includes("releaseAdminDrop"));
    });
  }

  test("refuses when the only other admin is reserved", async () => {
    const t = convexTest(schema, modules);
    await seedAdmins(t, ["mutual_a", "mutual_b"]);
    await claim(t, "mutual_b", "mutual_a");

    await expectApiError(() => claim(t, "mutual_a", "mutual_b"), "invalid_state", "last_admin");

    expect((await membershipOf(t, "mutual_a")).adminDropClaimedAt).toBeUndefined();
  });

  test("refuses a different actor with change_in_progress and keeps the first claim", async () => {
    const t = convexTest(schema, modules);
    await seedAdmins(t, ["busy_a", "busy_b", "busy_c"]);
    const claimedAt = await claim(t, "busy_b", "busy_a");
    vi.advanceTimersByTime(1000);

    await expectApiError(() => claim(t, "busy_b", "busy_c"), "invalid_state", "change_in_progress");

    expect(await membershipOf(t, "busy_b")).toMatchObject({
      adminDropClaimedAt: claimedAt,
      adminDropClaimedBy: (await membershipOf(t, "busy_a"))._id,
    });
  });

  test("lets the same actor re-claim, refreshing the claim time and scheduling a new expiry", async () => {
    const t = convexTest(schema, modules);
    await seedAdmins(t, ["again_a", "again_b"]);
    const first = await claim(t, "again_b", "again_a");
    vi.advanceTimersByTime(60_000);

    const second = await claim(t, "again_b", "again_a");

    expect(second).toBe(first + 60_000);
    expect((await membershipOf(t, "again_b")).adminDropClaimedAt).toBe(second);
    const times = (await scheduledReleases(t)).map((job) => job.scheduledTime).sort();
    expect(times).toEqual([first + CLAIM_MS, second + CLAIM_MS]);
  });

  test("releasing with a different token leaves the reservation alone", async () => {
    const t = convexTest(schema, modules);
    await seedAdmins(t, ["stale_a", "stale_b"]);
    const claimedAt = await claim(t, "stale_b", "stale_a");
    const target = await membershipOf(t, "stale_b");

    await t.run(async (ctx) => await releaseAdminDrop(ctx, target._id, claimedAt - 1));

    expect(await membershipOf(t, "stale_b")).toMatchObject({
      adminDropClaimedAt: claimedAt,
      adminDropClaimedBy: (await membershipOf(t, "stale_a"))._id,
    });
  });
});

describe("isStaleMembershipEvent", () => {
  type Row = Parameters<typeof isStaleMembershipEvent>[0];
  type Event = Parameters<typeof isStaleMembershipEvent>[1];
  const stored = { workosMembershipId: "om_x", workosUpdatedAt: 5_000 };

  test.each([
    {
      name: "an upsert for a membership recorded as deleted, however new",
      row: { ...stored, workosMembershipDeleted: true },
      event: { workosMembershipId: "om_x", workosUpdatedAt: 9_000 },
      kind: "upsert",
      stale: true,
    },
    {
      name: "a repeated delete of a deleted membership",
      row: { ...stored, workosMembershipDeleted: true },
      event: { workosMembershipId: "om_x", workosUpdatedAt: 9_000 },
      kind: "delete",
      stale: false,
    },
    {
      name: "an upsert under a new id after a delete (a rejoin)",
      row: { ...stored, workosMembershipDeleted: true },
      event: { workosMembershipId: "om_y", workosUpdatedAt: 9_000 },
      kind: "upsert",
      stale: false,
    },
    {
      name: "an upsert older than the stored timestamp",
      row: stored,
      event: { workosMembershipId: "om_x", workosUpdatedAt: 4_000 },
      kind: "upsert",
      stale: true,
    },
    {
      name: "an upsert with an equal timestamp",
      row: stored,
      event: { workosMembershipId: "om_x", workosUpdatedAt: 5_000 },
      kind: "upsert",
      stale: false,
    },
    {
      name: "a delete of a different membership that is newer than the stored timestamp",
      row: stored,
      event: { workosMembershipId: "om_y", workosUpdatedAt: 9_000 },
      kind: "delete",
      stale: false,
    },
    {
      name: "a delete of a different membership that is older than the stored timestamp",
      row: stored,
      event: { workosMembershipId: "om_y", workosUpdatedAt: 4_000 },
      kind: "delete",
      stale: true,
    },
    {
      name: "an event for a row with no recorded fields",
      row: {},
      event: { workosMembershipId: "om_x", workosUpdatedAt: 1_000 },
      kind: "upsert",
      stale: false,
    },
  ] as const)("$name is stale: $stale", ({ row, event, kind, stale }) => {
    expect(isStaleMembershipEvent(row as Row, event as Event, kind)).toBe(stale);
  });
});
