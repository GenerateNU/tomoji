/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { getCompanyByWorkosId } from "../models/companies";
import { recordInvite } from "../models/invites";
import schema from "../schema";
import {
  expectApiError,
  seedOperator,
  seedUser,
  stubWorkos,
  workosError,
  type TestConvex,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

let workos: ReturnType<typeof stubWorkos>;

beforeEach(() => {
  vi.stubEnv("WORKOS_API_KEY", "sk_test_tomoji");
  vi.stubEnv("WORKOS_OPERATOR_ORG_ID", "org_tomoji");
  workos = stubWorkos();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const EXPIRES_AT = Date.parse("2026-11-01T00:00:00Z");

async function seedCompany(t: TestConvex, orgId: string): Promise<Id<"companies">> {
  await seedUser(t, { subject: `member_${orgId}`, org: { id: orgId } });
  return await t.run(async (ctx) => {
    const company = await getCompanyByWorkosId(ctx, orgId);
    if (company === null) throw new Error(`expected seeded company ${orgId}`);
    return company._id;
  });
}

/** Records a pending invite the way the `invitation.created` webhook would. */
async function seedInvite(
  t: TestConvex,
  workosId: string,
  organizationId?: string,
  options: { roleSlug?: string; expiresAt?: number; email?: string } = {},
): Promise<Doc<"invites">> {
  await t.run(
    async (ctx) =>
      await recordInvite(
        ctx,
        {
          workosId,
          email: options.email ?? `${workosId}@example.com`,
          organizationId,
          roleSlug: options.roleSlug,
          expiresAt: options.expiresAt ?? EXPIRES_AT,
        },
        organizationId === "org_tomoji",
      ),
  );
  const invite = await t.run(
    async (ctx) =>
      await ctx.db
        .query("invites")
        .withIndex("by_workosId", (q) => q.eq("workosId", workosId))
        .unique(),
  );
  if (invite === null) throw new Error(`expected seeded invite ${workosId}`);
  return invite;
}

describe("inviteCreator", () => {
  test("sends an invitation with no organization", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op1");

    await asOperator.action(api.invites.inviteCreator, { email: "creator@example.com" });

    expect(workos.sendInvitation).toHaveBeenCalledWith({
      email: "creator@example.com",
      organizationId: undefined,
      roleSlug: undefined,
      expiresInDays: 7,
    });
  });

  test("writes nothing itself: the webhook records the invite", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op2");

    await asOperator.action(api.invites.inviteCreator, { email: "creator@example.com" });

    expect(await t.run(async (ctx) => await ctx.db.query("invites").collect())).toEqual([]);
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator1" });

    await expectApiError(
      () => asCreator.action(api.invites.inviteCreator, { email: "x@example.com" }),
      "forbidden",
    );
    expect(workos.sendInvitation).not.toHaveBeenCalled();
  });

  test("rejects a company admin", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "admin1",
      org: { id: "org_acme", role: "admin" },
    });

    await expectApiError(
      () => asAdmin.action(api.invites.inviteCreator, { email: "x@example.com" }),
      "forbidden",
    );
  });

  test("rejects a blank email before calling WorkOS", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op3");

    await expectApiError(
      () => asOperator.action(api.invites.inviteCreator, { email: "   " }),
      "invalid_state",
    );
    expect(workos.sendInvitation).not.toHaveBeenCalled();
  });

  // WorkOS uses a different code once the person has accepted an earlier invite
  // and has a real account, and the operator needs to tell those apart.
  test("reports an email that already has an account as a conflict", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op18");
    workos.sendInvitation.mockRejectedValueOnce(workosError(400, "user_already_exists"));

    await expectApiError(
      () => asOperator.action(api.invites.inviteCreator, { email: "taken@example.com" }),
      "conflict",
      "already_registered",
    );
  });

  test("reports an already pending invitation as a conflict", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op4");
    workos.sendInvitation.mockRejectedValueOnce(workosError(400, "email_already_invited"));

    await expectApiError(
      () => asOperator.action(api.invites.inviteCreator, { email: "dupe@example.com" }),
      "conflict",
      "invite_already_pending",
    );
  });

  test("reports any other WorkOS failure as upstream_failure", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op5");
    workos.sendInvitation.mockRejectedValueOnce(Object.assign(new Error("boom"), { status: 500 }));

    await expectApiError(
      () => asOperator.action(api.invites.inviteCreator, { email: "x@example.com" }),
      "upstream_failure",
    );
  });

  test("fails loudly when the deployment has no WorkOS key", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op6");
    vi.stubEnv("WORKOS_API_KEY", "");

    await expectApiError(
      () => asOperator.action(api.invites.inviteCreator, { email: "x@example.com" }),
      "misconfigured",
      "workos_api_key_missing",
    );
  });
});

describe("inviteOperator", () => {
  test("sends an invitation into the operator organization", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op16");

    await asOperator.action(api.invites.inviteOperator, { email: "staff@ohani.com" });

    expect(workos.sendInvitation).toHaveBeenCalledWith({
      email: "staff@ohani.com",
      organizationId: "org_tomoji",
      // The operator role comes from the organization, not the invitation.
      roleSlug: undefined,
      expiresInDays: 7,
    });
  });

  test("refuses when the deployment names no operator organization", async () => {
    vi.stubEnv("WORKOS_OPERATOR_ORG_ID", "");
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op17");

    await expectApiError(
      () => asOperator.action(api.invites.inviteOperator, { email: "staff@ohani.com" }),
      "misconfigured",
    );
    expect(workos.sendInvitation).not.toHaveBeenCalled();
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator9" });

    await expectApiError(
      () => asCreator.action(api.invites.inviteOperator, { email: "staff@ohani.com" }),
      "forbidden",
    );
  });
});

describe("inviteCompany", () => {
  test("creates the organization, the company row, and the first admin's invite", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op7");

    const companyId = await asOperator.action(api.invites.inviteCompany, {
      companyName: "Acme",
      email: "founder@acme.com",
    });

    expect(workos.createOrganization).toHaveBeenCalledWith({ name: "Acme" });
    expect(await t.run(async (ctx) => await ctx.db.get("companies", companyId))).toMatchObject({
      workosId: "org_created",
      name: "Acme",
      isActive: true,
    });
    expect(workos.sendInvitation).toHaveBeenCalledWith({
      email: "founder@acme.com",
      organizationId: "org_created",
      roleSlug: "admin",
      expiresInDays: 7,
    });
  });

  // The webhook needs the company row to attribute the invite, so it has to
  // be written before the invitation is sent.
  test("writes the company before sending the invitation", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op8");

    await asOperator.action(api.invites.inviteCompany, {
      companyName: "Acme",
      email: "founder@acme.com",
    });

    expect(workos.createOrganization.mock.invocationCallOrder[0]).toBeLessThan(
      workos.sendInvitation.mock.invocationCallOrder[0],
    );
    expect(
      await t.run(async (ctx) => await getCompanyByWorkosId(ctx, "org_created")),
    ).not.toBeNull();
  });

  // A naive retry would make a second organization and a second company, so
  // the failure has to hand back the one that already exists.
  test("reports the company it created when the invitation fails", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op17");
    workos.sendInvitation.mockRejectedValueOnce(workosError(400, "email_already_invited"));

    await expect(
      asOperator.action(api.invites.inviteCompany, {
        companyName: "Acme",
        email: "founder@acme.com",
      }),
    ).rejects.toMatchObject({
      data: { code: "conflict", reason: "invite_already_pending", companyCreated: true },
    });

    const company = await t.run(async (ctx) => await getCompanyByWorkosId(ctx, "org_created"));
    expect(company).not.toBeNull();
  });

  test("rejects a blank company name before creating anything", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op9");

    await expectApiError(
      () => asOperator.action(api.invites.inviteCompany, { companyName: " ", email: "a@b.com" }),
      "invalid_state",
    );
    expect(workos.createOrganization).not.toHaveBeenCalled();
  });

  test("rejects a company admin", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "admin2",
      org: { id: "org_acme", role: "admin" },
    });

    await expectApiError(
      () =>
        asAdmin.action(api.invites.inviteCompany, { companyName: "Rival", email: "a@rival.com" }),
      "forbidden",
    );
  });
});

describe("inviteCompanyUser", () => {
  test("invites into an existing company's organization", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op10");
    const companyId = await seedCompany(t, "org_acme");

    await asOperator.action(api.invites.inviteCompanyUser, {
      companyId,
      email: "new@acme.com",
      role: "admin",
    });

    expect(workos.sendInvitation).toHaveBeenCalledWith({
      email: "new@acme.com",
      organizationId: "org_acme",
      roleSlug: "admin",
      expiresInDays: 7,
    });
  });

  test("rejects a company that does not exist", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op11");
    const companyId = await seedCompany(t, "org_gone");
    await t.run(async (ctx) => await ctx.db.delete(companyId));

    await expectApiError(
      () =>
        asOperator.action(api.invites.inviteCompanyUser, {
          companyId,
          email: "a@b.com",
          role: "member",
        }),
      "not_found",
    );
    expect(workos.sendInvitation).not.toHaveBeenCalled();
  });
});

describe("inviteTeammate", () => {
  test("invites into the caller's own organization", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "admin3",
      org: { id: "org_acme", role: "admin" },
    });

    await asAdmin.action(api.invites.inviteTeammate, { email: "new@acme.com", role: "member" });

    expect(workos.sendInvitation).toHaveBeenCalledWith({
      email: "new@acme.com",
      organizationId: "org_acme",
      roleSlug: "member",
      expiresInDays: 7,
    });
  });

  test("rejects a company member", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, {
      subject: "mem1",
      org: { id: "org_acme", role: "member" },
    });

    await expectApiError(
      () => asMember.action(api.invites.inviteTeammate, { email: "x@acme.com", role: "member" }),
      "forbidden",
      "company_admin_required",
    );
    expect(workos.sendInvitation).not.toHaveBeenCalled();
  });

  test("rejects an operator, who has no company of their own", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op12");

    await expectApiError(
      () => asOperator.action(api.invites.inviteTeammate, { email: "x@acme.com", role: "member" }),
      "forbidden",
    );
  });
});

describe("listMine", () => {
  test("returns only the caller's company's invites", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "admin4",
      org: { id: "org_acme", role: "admin" },
    });
    await seedCompany(t, "org_other");
    await seedInvite(t, "i_acme", "org_acme");
    await seedInvite(t, "i_other", "org_other");

    const { page } = await asAdmin.query(api.invites.listMine, {
      paginationOpts: { cursor: null, numItems: 10 },
    });

    expect(page.map((invite) => invite.workosId)).toEqual(["i_acme"]);
  });

  test("rejects a company member", async () => {
    const t = convexTest(schema, modules);
    const asMember = await seedUser(t, {
      subject: "mem2",
      org: { id: "org_acme", role: "member" },
    });

    await expectApiError(
      () =>
        asMember.query(api.invites.listMine, { paginationOpts: { cursor: null, numItems: 10 } }),
      "forbidden",
    );
  });
});

describe("list", () => {
  test("returns only invites of the requested kind", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op13");
    await seedCompany(t, "org_acme");
    await seedInvite(t, "i_creator");
    await seedInvite(t, "i_company", "org_acme");

    const { page } = await asOperator.query(api.invites.list, {
      kind: "creator",
      paginationOpts: { cursor: null, numItems: 10 },
    });

    expect(page.map((invite) => invite.workosId)).toEqual(["i_creator"]);
  });

  test("names the company a company-user invite is for", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op14");
    const companyId = await seedCompany(t, "org_acme");
    await seedInvite(t, "i_company", "org_acme", { roleSlug: "admin" });

    const { page } = await asOperator.query(api.invites.list, {
      kind: "companyUser",
      paginationOpts: { cursor: null, numItems: 10 },
    });

    expect(page).toHaveLength(1);
    expect(page[0].company).toEqual({ companyId, name: "Acme" });
  });

  test("a creator invite belongs to no company", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op15");
    await seedInvite(t, "i_creator");

    const { page } = await asOperator.query(api.invites.list, {
      kind: "creator",
      paginationOpts: { cursor: null, numItems: 10 },
    });

    expect(page[0].company).toBeUndefined();
  });

  test("rejects a company admin", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "admin5",
      org: { id: "org_acme", role: "admin" },
    });

    await expectApiError(
      () =>
        asAdmin.query(api.invites.list, {
          kind: "creator",
          paginationOpts: { cursor: null, numItems: 10 },
        }),
      "forbidden",
    );
  });
});

describe("revokeMine", () => {
  test("revokes the caller's company's invite", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "admin6",
      org: { id: "org_acme", role: "admin" },
    });
    const invite = await seedInvite(t, "i_acme", "org_acme");

    await asAdmin.action(api.invites.revokeMine, { inviteId: invite._id });

    expect(workos.revokeInvitation).toHaveBeenCalledWith("i_acme");
  });

  // The row clears on `invitation.revoked`, not here, so a dropped webhook
  // leaves a stale row rather than a revoked invite that still looks pending.
  test("leaves the row for the webhook to clear", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "admin7",
      org: { id: "org_acme", role: "admin" },
    });
    const invite = await seedInvite(t, "i_acme", "org_acme");

    await asAdmin.action(api.invites.revokeMine, { inviteId: invite._id });

    expect(await t.run(async (ctx) => await ctx.db.get("invites", invite._id))).not.toBeNull();
  });

  test("clears the row when WorkOS refuses because the invite is no longer pending", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "admin_expired",
      org: { id: "org_acme", role: "admin" },
    });
    const invite = await seedInvite(t, "i_acme", "org_acme");
    workos.revokeInvitation.mockRejectedValueOnce(workosError(400));
    workos.getInvitation.mockResolvedValueOnce({
      id: "i_acme",
      state: "expired",
    } as never);

    await asAdmin.action(api.invites.revokeMine, { inviteId: invite._id });

    expect(workos.getInvitation).toHaveBeenCalledWith("i_acme");
    expect(await t.run(async (ctx) => await ctx.db.get("invites", invite._id))).toBeNull();
  });

  test("clears the row when WorkOS no longer has the invite", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "admin_missing",
      org: { id: "org_acme", role: "admin" },
    });
    const invite = await seedInvite(t, "i_acme", "org_acme");
    workos.revokeInvitation.mockRejectedValueOnce(workosError(404));

    await asAdmin.action(api.invites.revokeMine, { inviteId: invite._id });

    expect(workos.getInvitation).not.toHaveBeenCalled();
    expect(await t.run(async (ctx) => await ctx.db.get("invites", invite._id))).toBeNull();
  });

  test.each([
    ["a 500", () => workosError(500)],
    ["an error with no status", () => new Error("boom")],
  ])("keeps the row and reports upstream_failure on %s", async (_name, makeError) => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "admin_outage",
      org: { id: "org_acme", role: "admin" },
    });
    const invite = await seedInvite(t, "i_acme", "org_acme");
    workos.revokeInvitation.mockRejectedValueOnce(makeError());

    await expectApiError(
      () => asAdmin.action(api.invites.revokeMine, { inviteId: invite._id }),
      "upstream_failure",
      "workos_revoke_failed",
    );

    expect(workos.getInvitation).not.toHaveBeenCalled();
    expect(await t.run(async (ctx) => await ctx.db.get("invites", invite._id))).not.toBeNull();
  });

  test("keeps the row when WorkOS refuses but the invite is still pending", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "admin_pending",
      org: { id: "org_acme", role: "admin" },
    });
    const invite = await seedInvite(t, "i_acme", "org_acme");
    workos.revokeInvitation.mockRejectedValueOnce(workosError(400));

    await expectApiError(
      () => asAdmin.action(api.invites.revokeMine, { inviteId: invite._id }),
      "upstream_failure",
      "workos_revoke_failed",
    );

    expect(await t.run(async (ctx) => await ctx.db.get("invites", invite._id))).not.toBeNull();
  });

  test("keeps the row when the state lookup after a refusal fails", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "admin_lookup_fail",
      org: { id: "org_acme", role: "admin" },
    });
    const invite = await seedInvite(t, "i_acme", "org_acme");
    workos.revokeInvitation.mockRejectedValueOnce(workosError(400));
    workos.getInvitation.mockRejectedValueOnce(workosError(500));

    await expectApiError(
      () => asAdmin.action(api.invites.revokeMine, { inviteId: invite._id }),
      "upstream_failure",
    );

    expect(await t.run(async (ctx) => await ctx.db.get("invites", invite._id))).not.toBeNull();
  });

  test("rejects another company's invite", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "admin8",
      org: { id: "org_acme", role: "admin" },
    });
    await seedCompany(t, "org_other");
    const invite = await seedInvite(t, "i_other", "org_other");

    await expectApiError(
      () => asAdmin.action(api.invites.revokeMine, { inviteId: invite._id }),
      "not_found",
    );
    expect(workos.revokeInvitation).not.toHaveBeenCalled();
  });
});

describe("revoke", () => {
  test("an operator revokes a creator invite", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op14");
    const invite = await seedInvite(t, "i_creator");

    await asOperator.action(api.invites.revoke, { inviteId: invite._id });

    expect(workos.revokeInvitation).toHaveBeenCalledWith("i_creator");
  });

  test("an operator revokes any company's invite", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op15");
    await seedCompany(t, "org_acme");
    const invite = await seedInvite(t, "i_acme", "org_acme");

    await asOperator.action(api.invites.revoke, { inviteId: invite._id });

    expect(workos.revokeInvitation).toHaveBeenCalledWith("i_acme");
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator2" });
    const invite = await seedInvite(t, "i_creator");

    await expectApiError(
      () => asCreator.action(api.invites.revoke, { inviteId: invite._id }),
      "forbidden",
    );
  });

  test("an operator clears an expired creator invite WorkOS will not revoke", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op_expired");
    const invite = await seedInvite(t, "i_creator");
    workos.revokeInvitation.mockRejectedValueOnce(workosError(400));
    workos.getInvitation.mockResolvedValueOnce({
      id: "i_creator",
      state: "expired",
    } as never);

    await asOperator.action(api.invites.revoke, { inviteId: invite._id });

    expect(workos.getInvitation).toHaveBeenCalledWith("i_creator");
    expect(await t.run(async (ctx) => await ctx.db.get("invites", invite._id))).toBeNull();
  });

  test("reports a WorkOS revoke failure as upstream_failure", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "op16");
    const invite = await seedInvite(t, "i_creator");
    workos.revokeInvitation.mockRejectedValueOnce(new Error("boom"));

    await expectApiError(
      () => asOperator.action(api.invites.revoke, { inviteId: invite._id }),
      "upstream_failure",
      "workos_revoke_failed",
    );
  });
});

describe("resendMine", () => {
  test("resends the caller's company's invite and applies the new expiry from WorkOS", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "resend_admin",
      org: { id: "org_acme", role: "admin" },
    });
    const invite = await seedInvite(t, "i_acme", "org_acme");
    const resentExpiresAt = "2026-11-08T00:00:00.000Z";
    workos.resendInvitation.mockResolvedValueOnce({
      id: "i_acme",
      email: "i_acme@example.com",
      state: "pending",
      expiresAt: resentExpiresAt,
      organizationId: "org_acme",
    } as never);

    const result = await asAdmin.action(api.invites.resendMine, {
      inviteId: invite._id,
    });

    expect(result).toBe("resent");
    expect(workos.getInvitation).not.toHaveBeenCalled();
    expect(workos.sendInvitation).not.toHaveBeenCalled();
    expect(workos.resendInvitation).toHaveBeenCalledOnce();
    expect(workos.resendInvitation.mock.calls[0][0]).toBe("i_acme");
    const stored = await t.run(async (ctx) => await ctx.db.get("invites", invite._id));
    expect(stored?.expiresAt).toBe(Date.parse(resentExpiresAt));
  });

  describe("when the invite is expired", () => {
    const NEW_EXPIRES_AT = "2026-12-12T00:00:00.000Z";

    async function seedExpired(subject: string, email = "late@acme.com") {
      const t = convexTest(schema, modules);
      const asAdmin = await seedUser(t, {
        subject,
        org: { id: "org_acme", role: "admin" },
      });
      const invite = await seedInvite(t, "i_old", "org_acme", {
        roleSlug: "admin",
        email,
      });
      workos.resendInvitation.mockRejectedValueOnce(workosError(400));
      workos.getInvitation.mockResolvedValueOnce({
        id: "i_old",
        state: "expired",
      } as never);
      return { t, asAdmin, invite };
    }

    function companyInvites(t: TestConvex) {
      return t.run(async (ctx) => await ctx.db.query("invites").collect());
    }

    test("issues a fresh invitation and swaps the local row", async () => {
      const { t, asAdmin, invite } = await seedExpired("reissue_admin");
      workos.sendInvitation.mockResolvedValueOnce({
        id: "i_new",
        email: "late@acme.com",
        organizationId: "org_acme",
        roleSlug: "admin",
        state: "pending",
        expiresAt: NEW_EXPIRES_AT,
      } as never);

      const result = await asAdmin.action(api.invites.resendMine, {
        inviteId: invite._id,
      });

      expect(result).toBe("reissued");
      expect(workos.sendInvitation).toHaveBeenCalledWith({
        email: "late@acme.com",
        organizationId: "org_acme",
        roleSlug: "admin",
        expiresInDays: 7,
      });
      expect(await t.run(async (ctx) => await ctx.db.get("invites", invite._id))).toBeNull();
      const rows = await companyInvites(t);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        workosId: "i_new",
        email: "late@acme.com",
        kind: "companyUser",
        role: "admin",
        expiresAt: Date.parse(NEW_EXPIRES_AT),
      });
    });

    test("a later invitation.created webhook for the new invite does not duplicate it", async () => {
      const { t, asAdmin, invite } = await seedExpired("reissue_webhook_admin");
      workos.sendInvitation.mockResolvedValueOnce({
        id: "i_new",
        email: "late@acme.com",
        organizationId: "org_acme",
        roleSlug: "admin",
        state: "pending",
        expiresAt: NEW_EXPIRES_AT,
      } as never);
      await asAdmin.action(api.invites.resendMine, { inviteId: invite._id });

      await t.run(
        async (ctx) =>
          await recordInvite(
            ctx,
            {
              workosId: "i_new",
              email: "late@acme.com",
              organizationId: "org_acme",
              roleSlug: "admin",
              expiresAt: Date.parse(NEW_EXPIRES_AT),
            },
            false,
          ),
      );

      expect(await companyInvites(t)).toHaveLength(1);
    });

    test("refuses an email that now has an account and keeps the row", async () => {
      const { t, asAdmin, invite } = await seedExpired("taken_admin");
      await seedUser(t, { subject: "taken_creator", email: "late@acme.com" });

      await expectApiError(
        () => asAdmin.action(api.invites.resendMine, { inviteId: invite._id }),
        "conflict",
        "already_registered",
      );

      expect(workos.sendInvitation).not.toHaveBeenCalled();
      expect(await t.run(async (ctx) => await ctx.db.get("invites", invite._id))).not.toBeNull();
    });

    test("refuses an email already on the team and keeps the row", async () => {
      const { t, asAdmin, invite } = await seedExpired("team_admin");
      await seedUser(t, {
        subject: "team_member",
        email: "late@acme.com",
        org: { id: "org_acme", role: "member" },
      });

      await expectApiError(
        () => asAdmin.action(api.invites.resendMine, { inviteId: invite._id }),
        "conflict",
        "already_in_company",
      );

      expect(workos.sendInvitation).not.toHaveBeenCalled();
      expect(await t.run(async (ctx) => await ctx.db.get("invites", invite._id))).not.toBeNull();
    });

    test("drops the old row and reports a conflict when a pending invite already exists", async () => {
      const { t, asAdmin, invite } = await seedExpired("dup_admin");
      workos.sendInvitation.mockRejectedValueOnce(workosError(400, "email_already_invited"));

      await expectApiError(
        () => asAdmin.action(api.invites.resendMine, { inviteId: invite._id }),
        "conflict",
        "invite_already_pending",
      );

      expect(await t.run(async (ctx) => await ctx.db.get("invites", invite._id))).toBeNull();
    });
  });

  test.each(["revoked", "accepted"])(
    "drops the row and reports not_found when the invite was %s in WorkOS",
    async (state) => {
      const t = convexTest(schema, modules);
      const asAdmin = await seedUser(t, {
        subject: `gone_admin_${state}`,
        org: { id: "org_acme", role: "admin" },
      });
      const invite = await seedInvite(t, "i_acme", "org_acme");
      workos.resendInvitation.mockRejectedValueOnce(workosError(400));
      workos.getInvitation.mockResolvedValueOnce({
        id: "i_acme",
        state,
      } as never);

      await expectApiError(
        () => asAdmin.action(api.invites.resendMine, { inviteId: invite._id }),
        "not_found",
      );

      expect(workos.sendInvitation).not.toHaveBeenCalled();
      expect(await t.run(async (ctx) => await ctx.db.get("invites", invite._id))).toBeNull();
    },
  );

  test("reports a WorkOS resend outage without looking up or reissuing", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "outage_admin",
      org: { id: "org_acme", role: "admin" },
    });
    const invite = await seedInvite(t, "i_acme", "org_acme");
    workos.resendInvitation.mockRejectedValueOnce(workosError(500));

    await expectApiError(
      () => asAdmin.action(api.invites.resendMine, { inviteId: invite._id }),
      "upstream_failure",
      "workos_resend_failed",
    );

    expect(workos.getInvitation).not.toHaveBeenCalled();
    expect(workos.sendInvitation).not.toHaveBeenCalled();
  });

  test("reports invite_not_resendable when WorkOS refuses but the invite is still pending", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "pending_refusal_admin",
      org: { id: "org_acme", role: "admin" },
    });
    const invite = await seedInvite(t, "i_acme", "org_acme");
    workos.resendInvitation.mockRejectedValueOnce(workosError(400));

    await expectApiError(
      () => asAdmin.action(api.invites.resendMine, { inviteId: invite._id }),
      "invalid_state",
      "invite_not_resendable",
    );

    expect(workos.sendInvitation).not.toHaveBeenCalled();
  });

  test("rejects another company's invite without calling WorkOS", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "other_resend_admin",
      org: { id: "org_acme", role: "admin" },
    });
    await seedCompany(t, "org_other");
    const invite = await seedInvite(t, "i_other", "org_other");

    await expectApiError(
      () => asAdmin.action(api.invites.resendMine, { inviteId: invite._id }),
      "not_found",
    );

    expect(workos.resendInvitation).not.toHaveBeenCalled();
    expect(workos.getInvitation).not.toHaveBeenCalled();
    expect(workos.sendInvitation).not.toHaveBeenCalled();
  });
});

describe("inviteTeammates", () => {
  test("reports a result per address and invites only the valid new ones", async () => {
    const t = convexTest(schema, modules);
    const asAdmin = await seedUser(t, {
      subject: "bulk_admin",
      org: { id: "org_acme", role: "admin" },
    });
    await seedUser(t, { subject: "bulk_creator", email: "creator@example.com" });
    await seedUser(t, {
      subject: "bulk_teammate",
      email: "teammate@acme.com",
      org: { id: "org_acme", role: "member" },
    });
    workos.sendInvitation.mockImplementation((async ({ email }: { email: string }) => {
      if (email === "pending@acme.com") throw workosError(400, "email_already_invited");
      return { id: "invitation_sent" };
    }) as never);

    const results = await asAdmin.action(api.invites.inviteTeammates, {
      emails: [
        "  New@Acme.com ",
        "pending@acme.com",
        "creator@example.com",
        "teammate@acme.com",
        "not-an-email",
      ],
      role: "admin",
    });

    expect(results).toEqual([
      { email: "new@acme.com", result: "sent" },
      { email: "pending@acme.com", result: "invite_already_pending" },
      { email: "creator@example.com", result: "already_registered" },
      { email: "teammate@acme.com", result: "already_in_company" },
      { email: "not-an-email", result: "invalid_email" },
    ]);
    expect(workos.sendInvitation).toHaveBeenCalledWith({
      email: "new@acme.com",
      organizationId: "org_acme",
      roleSlug: "admin",
      expiresInDays: 7,
    });
    expect(workos.sendInvitation).toHaveBeenCalledTimes(2);
  });
});
