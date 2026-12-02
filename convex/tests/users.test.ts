/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { deactivateUser, getUserByWorkosId, removeMembership } from "../models/users";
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
  workosIdentity,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

function synced<T extends { synced: boolean }>(me: T): Extract<T, { synced: true }> {
  if (!me.synced) throw new Error("expected the caller to be synced");
  return me as Extract<T, { synced: true }>;
}

function asCompany<T extends { synced: boolean }>(
  me: T,
): Extract<T, { synced: true; role: "company" }> {
  const s = synced(me);
  if (!("orgId" in s)) throw new Error("expected a company account");
  return s as unknown as Extract<T, { synced: true; role: "company" }>;
}

describe("users.me", () => {
  test.each([
    { firstName: "Ada", lastName: "" },
    { firstName: "Ada", lastName: "Lovelace" },
  ])("returns a synced user with separate name parts %j", async (names) => {
    const t = convexTest(schema, modules);
    const asUser = await seedUser(t, { subject: "user_names", ...names });
    const userId = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "user_names");
      if (user === null) throw new Error("expected seeded user");
      return user._id;
    });

    expect(await asUser.query(api.users.me, {})).toEqual({
      synced: true,
      userId,
      role: "creator",
      email: "user_names@example.com",
      ...names,
    });
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    await expectApiError(() => t.query(api.users.me, {}), "not_authenticated");
  });

  test("reports synced: false before the webhook has landed", async () => {
    const t = convexTest(schema, modules);
    const asUser = t.withIdentity(workosIdentity({ subject: "user_1" }));

    expect(await asUser.query(api.users.me, {})).toEqual({ synced: false });
  });

  test("returns a creator once synced", async () => {
    const t = convexTest(schema, modules);
    const asUser = await seedUser(t, {
      subject: "user_2",
      email: "dev@example.com",
      firstName: "Ada",
      lastName: "Lovelace",
    });

    const me = synced(await asUser.query(api.users.me, {}));

    expect(me.role).toBe("creator");
    expect(me.email).toBe("dev@example.com");
    expect(me).not.toHaveProperty("name");
    expect(me.firstName).toBe("Ada");
    expect(me.lastName).toBe("Lovelace");
  });

  test("surfaces the org and company role for a company account", async () => {
    const t = convexTest(schema, modules);
    const asUser = await seedUser(t, { subject: "user_3", org: { id: "org_acme", role: "admin" } });

    const me = asCompany(await asUser.query(api.users.me, {}));

    expect(me.orgId).toBe("org_acme");
    expect(me.companyRole).toBe("admin");
  });

  test("reports synced: false while a new company's session has no org yet", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "user_fresh_co", org: { id: "org_fresh", role: "admin" } });
    // A self-serve signup holds a token minted before its membership existed.
    const beforeSwitch = t.withIdentity(workosIdentity({ subject: "user_fresh_co" }));

    expect(await beforeSwitch.query(api.users.me, {})).toEqual({ synced: false });
  });

  test("rejects a deactivated account", async () => {
    const t = convexTest(schema, modules);
    const asUser = await seedUser(t, { subject: "me_deactivated" });
    await t.run(async (ctx) => await deactivateUser(ctx, "me_deactivated"));

    await expectApiError(() => asUser.query(api.users.me, {}), "account_deactivated");
  });

  test("rejects an account locked for a duplicate email", async () => {
    const t = convexTest(schema, modules);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await seedUser(t, { subject: "me_dup_owner", email: "me-dup@example.com" });
    const asDuplicate = await seedUser(t, {
      subject: "me_dup_claimant",
      email: "me-dup@example.com",
    });

    await expectApiError(() => asDuplicate.query(api.users.me, {}), "account_deactivated");
  });
});

describe("users.list", () => {
  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(
      () => t.query(api.users.list, { paginationOpts: { cursor: null, numItems: 10 } }),
      "not_authenticated",
    );
  });

  test("rejects a creator caller", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "list_creator" });

    await expectApiError(
      () => asCreator.query(api.users.list, { paginationOpts: { cursor: null, numItems: 10 } }),
      "forbidden",
    );
  });

  test("rejects a company caller", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "list_company",
      org: { id: "org_list" },
    });

    await expectApiError(
      () => asCompany.query(api.users.list, { paginationOpts: { cursor: null, numItems: 10 } }),
      "forbidden",
    );
  });

  test("lists users across cursor-based pages", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "list_operator");
    await seedUser(t, { subject: "list_creator_1" });
    await seedUser(t, { subject: "list_creator_2" });

    const firstPage = await asOperator.query(api.users.list, {
      paginationOpts: { cursor: null, numItems: 2 },
    });
    const secondPage = await asOperator.query(api.users.list, {
      paginationOpts: { cursor: firstPage.continueCursor, numItems: 2 },
    });

    expect(firstPage.page).toHaveLength(2);
    expect(firstPage.isDone).toBe(false);
    expect(secondPage.page).toHaveLength(1);
    expect(secondPage.isDone).toBe(true);
    expect([...firstPage.page, ...secondPage.page].map((user) => user.workosId).sort()).toEqual([
      "list_creator_1",
      "list_creator_2",
      "list_operator",
    ]);
  });

  test("excludes inactive accounts by default", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "active_default_operator");
    await seedUser(t, { subject: "active_default_creator" });
    await seedUser(t, { subject: "inactive_default_creator" });
    await t.run(async (ctx) => await deactivateUser(ctx, "inactive_default_creator"));

    const result = await asOperator.query(api.users.list, {
      paginationOpts: { cursor: null, numItems: 10 },
    });

    expect(result.page.map((user) => user.workosId).sort()).toEqual([
      "active_default_creator",
      "active_default_operator",
    ]);
  });

  test("includes inactive accounts when requested", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "include_inactive_operator");
    await seedUser(t, { subject: "include_inactive_creator" });
    await t.run(async (ctx) => await deactivateUser(ctx, "include_inactive_creator"));

    const result = await asOperator.query(api.users.list, {
      includeInactive: true,
      paginationOpts: { cursor: null, numItems: 10 },
    });

    expect(result.page.map((user) => user.workosId).sort()).toEqual([
      "include_inactive_creator",
      "include_inactive_operator",
    ]);
  });

  test("returns complete user documents from later pages using only the cursor", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "later_page_operator");
    await seedUser(t, {
      subject: "later_page_creator",
      email: "later-page@example.com",
    });

    const { continueCursor } = await asOperator.query(api.users.list, {
      paginationOpts: { cursor: null, numItems: 1 },
    });
    const secondPage = await asOperator.query(api.users.list, {
      paginationOpts: { cursor: continueCursor, numItems: 1 },
    });

    expect(secondPage.page).toEqual([
      expect.objectContaining({
        workosId: "later_page_creator",
        firstName: "Test",
        lastName: "",
        email: "later-page@example.com",
        role: "creator",
        isActive: true,
      }),
    ]);
    expect(secondPage.isDone).toBe(true);
  });

  test("matches a search term against names and email", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "search_operator");
    await seedUser(t, {
      subject: "search_ada",
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@example.com",
    });
    await seedUser(t, {
      subject: "search_grace",
      firstName: "Grace",
      lastName: "Hopper",
      email: "grace@navy.example.com",
    });

    const byFirstName = await asOperator.query(api.users.list, {
      role: "creator",
      search: "ada",
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(byFirstName.page.map((user) => user.workosId)).toEqual(["search_ada"]);

    const byFullName = await asOperator.query(api.users.list, {
      role: "creator",
      search: "grace hopper",
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(byFullName.page.map((user) => user.workosId)).toEqual(["search_grace"]);

    const byEmailDomain = await asOperator.query(api.users.list, {
      role: "creator",
      search: "NAVY",
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(byEmailDomain.page.map((user) => user.workosId)).toEqual(["search_grace"]);

    const noMatch = await asOperator.query(api.users.list, {
      role: "creator",
      search: "turing",
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(noMatch.page).toEqual([]);
  });

  test("leaves deactivated accounts out of a search unless they are asked for", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "search_inactive_operator");
    await seedUser(t, { subject: "search_retired", firstName: "Retired" });
    await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "search_retired");
      if (user === null) throw new Error("expected seeded user");
      await ctx.db.patch("users", user._id, { isActive: false });
    });

    const hidden = await asOperator.query(api.users.list, {
      search: "retired",
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(hidden.page).toEqual([]);

    const shown = await asOperator.query(api.users.list, {
      search: "retired",
      includeInactive: true,
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(shown.page.map((user) => user.workosId)).toEqual(["search_retired"]);
  });

  test("joins the company a company user belongs to", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "join_operator");
    await seedMembership(t, "join_member", "org_join", "admin");
    await seedUser(t, { subject: "join_creator" });

    const { page } = await asOperator.query(api.users.list, {
      role: "company",
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(page).toHaveLength(1);
    expect(page[0].company).toEqual({
      companyId: expect.any(String),
      name: "Acme",
      role: "admin",
    });

    const creators = await asOperator.query(api.users.list, {
      role: "creator",
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(creators.page.every((user) => user.company === undefined)).toBe(true);
  });

  test("optionally filters users by role", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "filter_operator");
    await seedUser(t, { subject: "filter_creator" });
    await seedUser(t, { subject: "filter_inactive_creator" });
    await t.run(async (ctx) => await deactivateUser(ctx, "filter_inactive_creator"));
    await seedUser(t, { subject: "filter_company", org: { id: "org_filter" } });

    const result = await asOperator.query(api.users.list, {
      role: "creator",
      paginationOpts: { cursor: null, numItems: 10 },
    });

    expect(result.page.map((user) => user.workosId)).toEqual(["filter_creator"]);
    expect(result.isDone).toBe(true);
  });

  test("includes inactive accounts within a role filter when requested", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "filter_inactive_operator");
    await seedUser(t, { subject: "filter_active_creator" });
    await seedUser(t, { subject: "filter_requested_inactive_creator" });
    await t.run(async (ctx) => await deactivateUser(ctx, "filter_requested_inactive_creator"));

    const result = await asOperator.query(api.users.list, {
      role: "creator",
      includeInactive: true,
      paginationOpts: { cursor: null, numItems: 10 },
    });

    expect(result.page.map((user) => user.workosId).sort()).toEqual([
      "filter_active_creator",
      "filter_requested_inactive_creator",
    ]);
  });
});

describe("users.list duplicate-email accounts", () => {
  test("excludes a duplicate-email account by default and includes it when requested", async () => {
    const t = convexTest(schema, modules);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const asOperator = await seedOperator(t, "dup_list_operator");
    await seedUser(t, {
      subject: "dup_list_owner",
      email: "dup-list@example.com",
    });
    await seedUser(t, {
      subject: "dup_list_claimant",
      email: "dup-list@example.com",
    });

    const byDefault = await asOperator.query(api.users.list, {
      paginationOpts: { cursor: null, numItems: 10 },
    });
    const withInactive = await asOperator.query(api.users.list, {
      includeInactive: true,
      paginationOpts: { cursor: null, numItems: 10 },
    });

    expect(byDefault.page.map((user) => user.workosId).sort()).toEqual([
      "dup_list_operator",
      "dup_list_owner",
    ]);
    expect(withInactive.page.map((user) => user.workosId).sort()).toEqual([
      "dup_list_claimant",
      "dup_list_operator",
      "dup_list_owner",
    ]);
  });
});

describe("users.setActive", () => {
  test("rejects a non-operator caller", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "set_active_creator" });
    const userId = (await requireSeededUser(t, "set_active_creator"))._id;

    await expectApiError(
      () => asCreator.mutation(api.users.setActive, { userId, isActive: false }),
      "forbidden",
    );
  });

  test("lets an operator deactivate an account and records operator as the reason", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "set_active_operator");
    await seedUser(t, { subject: "set_active_target" });
    const userId = (await requireSeededUser(t, "set_active_target"))._id;

    const result = await asOperator.mutation(api.users.setActive, {
      userId,
      isActive: false,
    });

    expect(result).toMatchObject({
      _id: userId,
      isActive: false,
      deactivatedReason: "operator",
    });
    expect(await requireSeededUser(t, "set_active_target")).toMatchObject({
      isActive: false,
      deactivatedReason: "operator",
    });
  });

  test("rejects reactivating a company user with no active membership", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "no_membership_operator");
    await seedUser(t, {
      subject: "no_membership_target",
      org: { id: "org_acme" },
    });
    await t.run(async (ctx) => {
      await removeMembership(ctx, {
        workosUserId: "no_membership_target",
        organizationId: "org_acme",
      });
    });
    const userId = (await requireSeededUser(t, "no_membership_target"))._id;

    await expectApiError(
      () => asOperator.mutation(api.users.setActive, { userId, isActive: true }),
      "invalid_state",
      "no_active_membership",
    );
  });

  test("rejects reactivating a duplicate-email account while the email is taken", async () => {
    const t = convexTest(schema, modules);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const asOperator = await seedOperator(t, "email_in_use_operator");
    await seedUser(t, {
      subject: "email_in_use_owner",
      email: "in-use@example.com",
    });
    await seedUser(t, {
      subject: "email_in_use_claimant",
      email: "in-use@example.com",
    });
    const userId = (await requireSeededUser(t, "email_in_use_claimant"))._id;

    await expectApiError(
      () => asOperator.mutation(api.users.setActive, { userId, isActive: true }),
      "invalid_state",
      "email_in_use",
    );
  });

  test("reports not_found for a user ID that no longer exists", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "not_found_operator");
    await seedUser(t, { subject: "not_found_target" });
    const userId = (await requireSeededUser(t, "not_found_target"))._id;
    await t.run(async (ctx) => {
      const creator = await ctx.db
        .query("creators")
        .withIndex("by_userId", (q) => q.eq("userId", userId))
        .unique();
      if (creator !== null) await ctx.db.delete("creators", creator._id);
      await ctx.db.delete("users", userId);
    });

    await expectApiError(
      () => asOperator.mutation(api.users.setActive, { userId, isActive: true }),
      "not_found",
    );
  });
});

describe("users.updateMe", () => {
  let workos: ReturnType<typeof stubWorkos>;

  beforeEach(() => {
    vi.stubEnv("WORKOS_API_KEY", "sk_test_tomoji");
    workos = stubWorkos();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  test("updates the name in WorkOS and in the user row", async () => {
    const t = convexTest(schema, modules);
    const asUser = await seedUser(t, {
      subject: "upd_ada",
      firstName: "Old",
      lastName: "Name",
    });

    await asUser.action(api.users.updateMe, { name: "Ada Lovelace" });

    expect(workos.updateUser).toHaveBeenCalledWith({
      userId: "upd_ada",
      firstName: "Ada",
      lastName: "Lovelace",
    });
    expect(await requireSeededUser(t, "upd_ada")).toMatchObject({
      firstName: "Ada",
      lastName: "Lovelace",
    });
    expect(synced(await asUser.query(api.users.me, {}))).toMatchObject({
      firstName: "Ada",
      lastName: "Lovelace",
    });
  });

  test("stores the names WorkOS returns rather than the ones requested", async () => {
    const t = convexTest(schema, modules);
    const asUser = await seedUser(t, { subject: "upd_response" });
    workos.updateUser.mockResolvedValueOnce({
      id: "upd_response",
      email: "upd_response@example.com",
      firstName: "Ada",
      lastName: "Byron-Lovelace",
    } as never);

    await asUser.action(api.users.updateMe, { name: "Ada Lovelace" });

    expect(await requireSeededUser(t, "upd_response")).toMatchObject({
      firstName: "Ada",
      lastName: "Byron-Lovelace",
    });
  });

  test("sends everything after the first word as the last name", async () => {
    const t = convexTest(schema, modules);
    const asUser = await seedUser(t, { subject: "upd_multi" });

    await asUser.action(api.users.updateMe, { name: "Ada Augusta King" });

    expect(workos.updateUser).toHaveBeenCalledWith({
      userId: "upd_multi",
      firstName: "Ada",
      lastName: "Augusta King",
    });
  });

  test("sends an empty last name for a single-word name", async () => {
    const t = convexTest(schema, modules);
    const asUser = await seedUser(t, {
      subject: "upd_single",
      lastName: "Previous",
    });

    await asUser.action(api.users.updateMe, { name: "Cher" });

    expect(workos.updateUser).toHaveBeenCalledWith({
      userId: "upd_single",
      firstName: "Cher",
      lastName: "",
    });
    expect(await requireSeededUser(t, "upd_single")).toMatchObject({
      firstName: "Cher",
      lastName: "",
    });
  });

  test.each([
    { label: "blank", name: "   ", reason: "name_blank" },
    { label: "too long", name: "a".repeat(101), reason: "name_too_long" },
  ])("rejects a $label name before calling WorkOS", async ({ name, reason }) => {
    const t = convexTest(schema, modules);
    const asUser = await seedUser(t, {
      subject: "upd_invalid",
      firstName: "Keep",
    });

    await expectApiError(
      () => asUser.action(api.users.updateMe, { name }),
      "invalid_state",
      reason,
    );

    expect(workos.updateUser).not.toHaveBeenCalled();
    expect((await requireSeededUser(t, "upd_invalid")).firstName).toBe("Keep");
  });

  test("reports a WorkOS failure as upstream_failure and leaves the row unchanged", async () => {
    const t = convexTest(schema, modules);
    const asUser = await seedUser(t, {
      subject: "upd_fail",
      firstName: "Keep",
      lastName: "Me",
    });
    workos.updateUser.mockRejectedValueOnce(workosError(500));

    await expectApiError(
      () => asUser.action(api.users.updateMe, { name: "Ada Lovelace" }),
      "upstream_failure",
      "workos_user_update_failed",
    );

    expect(await requireSeededUser(t, "upd_fail")).toMatchObject({
      firstName: "Keep",
      lastName: "Me",
    });
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(() => t.action(api.users.updateMe, { name: "Ada" }), "not_authenticated");
    expect(workos.updateUser).not.toHaveBeenCalled();
  });
});

describe("users.removeMeStatus", () => {
  test("allows a member", async () => {
    const t = convexTest(schema, modules);
    await seedMembership(t, "rms_boss", "org_rms", "admin");
    const { asMember } = await seedMembership(t, "rms_member", "org_rms", "member");

    expect(await asMember.query(api.users.removeMeStatus, {})).toEqual({
      allowed: true,
      reason: null,
    });
  });

  test("allows an admin while another active admin remains", async () => {
    const t = convexTest(schema, modules);
    await seedMembership(t, "rms_other_admin", "org_rms", "admin");
    const { asMember: asAdmin } = await seedMembership(t, "rms_admin", "org_rms", "admin");

    expect(await asAdmin.query(api.users.removeMeStatus, {})).toEqual({
      allowed: true,
      reason: null,
    });
  });

  test("refuses the company's only admin", async () => {
    const t = convexTest(schema, modules);
    await seedMembership(t, "rms_only_member", "org_rms", "member");
    const { asMember: asAdmin } = await seedMembership(t, "rms_only_admin", "org_rms", "admin");

    expect(await asAdmin.query(api.users.removeMeStatus, {})).toEqual({
      allowed: false,
      reason: "last_admin",
    });
  });

  test("does not count an admin whose account is deactivated", async () => {
    const t = convexTest(schema, modules);
    await seedMembership(t, "rms_gone_admin", "org_rms", "admin");
    await t.run(async (ctx) => await deactivateUser(ctx, "rms_gone_admin"));
    const { asMember: asAdmin } = await seedMembership(t, "rms_last_admin", "org_rms", "admin");

    expect(await asAdmin.query(api.users.removeMeStatus, {})).toEqual({
      allowed: false,
      reason: "last_admin",
    });
  });

  test("refuses a caller without a company", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "rms_operator");

    await expectApiError(() => asOperator.query(api.users.removeMeStatus, {}), "forbidden");
  });
});

describe("users.removeMe", () => {
  let workos: ReturnType<typeof stubWorkos>;

  beforeEach(() => {
    vi.stubEnv("WORKOS_API_KEY", "sk_test_tomoji");
    workos = stubWorkos();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  test("deletes a member's WorkOS user and deactivates the account as deleted", async () => {
    const t = convexTest(schema, modules);
    await seedMembership(t, "rm_boss", "org_rm", "admin");
    const { asMember } = await seedMembership(t, "rm_member", "org_rm", "member");

    await asMember.action(api.users.removeMe, {});

    expect(workos.deleteUser).toHaveBeenCalledWith("rm_member");
    expect(await requireSeededUser(t, "rm_member")).toMatchObject({
      isActive: false,
      deactivatedReason: "deleted",
    });
  });

  test("lets an admin delete their account while another active admin remains", async () => {
    const t = convexTest(schema, modules);
    await seedMembership(t, "rm_other_admin", "org_rm", "admin");
    const { asMember: asAdmin } = await seedMembership(t, "rm_admin", "org_rm", "admin");

    await asAdmin.action(api.users.removeMe, {});

    expect(workos.deleteUser).toHaveBeenCalledWith("rm_admin");
    expect(await requireSeededUser(t, "rm_admin")).toMatchObject({
      isActive: false,
      deactivatedReason: "deleted",
    });
    expect((await requireSeededUser(t, "rm_other_admin")).isActive).toBe(true);
  });

  test("refuses the company's only admin, even with members left", async () => {
    const t = convexTest(schema, modules);
    await seedMembership(t, "rm_only_member", "org_rm", "member");
    const { asMember: asAdmin } = await seedMembership(t, "rm_only_admin", "org_rm", "admin");

    await expectApiError(
      () => asAdmin.action(api.users.removeMe, {}),
      "invalid_state",
      "last_admin",
    );

    expect(workos.deleteUser).not.toHaveBeenCalled();
    expect((await requireSeededUser(t, "rm_only_admin")).isActive).toBe(true);
  });

  test("does not count an admin whose account is already deactivated", async () => {
    const t = convexTest(schema, modules);
    await seedMembership(t, "rm_gone_admin", "org_rm", "admin");
    await t.run(async (ctx) => await deactivateUser(ctx, "rm_gone_admin"));
    const { asMember: asAdmin } = await seedMembership(t, "rm_last_admin", "org_rm", "admin");

    await expectApiError(
      () => asAdmin.action(api.users.removeMe, {}),
      "invalid_state",
      "last_admin",
    );

    expect(workos.deleteUser).not.toHaveBeenCalled();
  });

  test("treats a WorkOS 404 as already deleted and still deactivates the account", async () => {
    const t = convexTest(schema, modules);
    await seedMembership(t, "rm_boss_404", "org_rm", "admin");
    const { asMember } = await seedMembership(t, "rm_member_404", "org_rm", "member");
    workos.deleteUser.mockRejectedValueOnce(workosError(404));

    await asMember.action(api.users.removeMe, {});

    expect(await requireSeededUser(t, "rm_member_404")).toMatchObject({
      isActive: false,
      deactivatedReason: "deleted",
    });
  });

  test("reports a WorkOS failure as upstream_failure and leaves the account active", async () => {
    const t = convexTest(schema, modules);
    await seedMembership(t, "rm_boss_500", "org_rm", "admin");
    const { asMember } = await seedMembership(t, "rm_member_500", "org_rm", "member");
    workos.deleteUser.mockRejectedValueOnce(workosError(500));

    await expectApiError(
      () => asMember.action(api.users.removeMe, {}),
      "upstream_failure",
      "workos_user_delete_failed",
    );

    expect((await requireSeededUser(t, "rm_member_500")).isActive).toBe(true);
  });

  test("rejects a retry once the account is gone", async () => {
    const t = convexTest(schema, modules);
    await seedMembership(t, "rm_boss_retry", "org_rm", "admin");
    const { asMember } = await seedMembership(t, "rm_member_retry", "org_rm", "member");
    await asMember.action(api.users.removeMe, {});

    await expectApiError(() => asMember.action(api.users.removeMe, {}), "account_deactivated");
    expect(workos.deleteUser).toHaveBeenCalledOnce();
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "rm_creator" });

    await expectApiError(() => asCreator.action(api.users.removeMe, {}), "forbidden");
    expect(workos.deleteUser).not.toHaveBeenCalled();
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "rm_operator");

    await expectApiError(() => asOperator.action(api.users.removeMe, {}), "forbidden");
    expect(workos.deleteUser).not.toHaveBeenCalled();
  });

  test("rejects a caller acting on an org they do not belong to", async () => {
    const t = convexTest(schema, modules);
    const asWrongOrg = await seedWrongOrgCaller(t);

    await expectApiError(() => asWrongOrg.action(api.users.removeMe, {}), "forbidden");
    expect(workos.deleteUser).not.toHaveBeenCalled();
  });
});
