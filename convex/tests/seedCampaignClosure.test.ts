/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { CAMPAIGN_CLOSE_WAIT_MS } from "../lib/campaignClosure";
import schema from "../schema";
import { expectApiError, seedUser } from "./helpers";

const modules = import.meta.glob("../**/*.ts");
const args = { companyAdminEmail: "closure_owner@example.com" };
const run = makeFunctionReference<
  "mutation",
  typeof args,
  {
    created: boolean;
    campaignId: Id<"campaigns">;
    companyId: Id<"companies">;
    postId: Id<"posts">;
    firstVerifiedAt: number;
    closeAvailableAt: number;
  }
>("seedCampaignClosure:run");

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function setup() {
  vi.stubEnv("TOMOJI_DEV_SEED", "true");
  vi.stubEnv("X_METRICS_SYNC_ENABLED", "false");
  const t = convexTest(schema, modules);
  const owner = await seedUser(t, {
    subject: "closure_owner",
    org: { id: "org_closure_owner", role: "admin" },
  });
  return { t, owner };
}

test("requires the dev seed flag, a company admin, and disabled provider sync", async () => {
  const { t } = await setup();
  vi.stubEnv("TOMOJI_DEV_SEED", "false");
  await expectApiError(() => t.mutation(run, args), "invalid_state", "dev_seed_disabled");
  vi.stubEnv("TOMOJI_DEV_SEED", "true");
  vi.stubEnv("X_METRICS_SYNC_ENABLED", "true");
  await expectApiError(() => t.mutation(run, args), "invalid_state", "closure_demo_sync_enabled");
  vi.stubEnv("X_METRICS_SYNC_ENABLED", "false");
  await expectApiError(
    () => t.mutation(run, { companyAdminEmail: "missing@example.com" }),
    "invalid_state",
    "seed_company_admin_required",
  );
  await seedUser(t, { subject: "member", org: { id: "org_closure_owner", role: "member" } });
  await expectApiError(
    () => t.mutation(run, { companyAdminEmail: "member@example.com" }),
    "invalid_state",
    "seed_company_admin_required",
  );
  expect(await t.run((ctx) => ctx.db.query("campaigns").take(1))).toEqual([]);
});

test("creates a recent verified post that the real campaign close endpoint refuses", async () => {
  const { t, owner } = await setup();
  const seeded = await t.mutation(run, args);
  expect(seeded.created).toBe(true);
  expect(seeded.closeAvailableAt - seeded.firstVerifiedAt).toBe(CAMPAIGN_CLOSE_WAIT_MS);
  const records = await t.run(async (ctx) => {
    const post = await ctx.db.get("posts", seeded.postId);
    const submission = await ctx.db.get("submissions", post!.submissionId);
    const assignment = await ctx.db.get("assignments", submission!.assignmentId);
    return {
      campaign: await ctx.db.get("campaigns", seeded.campaignId),
      post,
      submission,
      assignment,
      opportunity: await ctx.db.get("opportunities", assignment!.opportunityId),
      deliverable: await ctx.db.get("deliverables", submission!.deliverableId),
      creator: await ctx.db.get("creators", assignment!.creatorId),
      earnings: await ctx.db.query("deliverableEarnings").take(1),
      schedules: await ctx.db.query("earningsSchedules").take(1),
      payouts: await ctx.db.query("payouts").take(1),
      payments: await ctx.db.query("payments").take(1),
      xAccounts: await ctx.db.query("xAccounts").take(1),
      jobs: await ctx.db.system.query("_scheduled_functions").take(1),
    };
  });
  expect(records.campaign).toMatchObject({ title: "[Demo] 32-day closing rule", status: "open" });
  expect(records.post).toMatchObject({
    isActive: true,
    isVerified: true,
    firstVerifiedAt: seeded.firstVerifiedAt,
  });
  expect(records.submission).toMatchObject({ status: "approved" });
  expect(records.assignment).toMatchObject({ status: "active", fixedFeeCents: 0, cpmRateCents: 0 });
  expect(records.opportunity).toMatchObject({ status: "paused", numFilledSlots: 1 });
  expect(records.deliverable?.opportunityId).toBe(records.opportunity?._id);
  expect(records.creator).not.toBeNull();
  for (const key of ["earnings", "schedules", "payouts", "payments", "xAccounts", "jobs"] as const)
    expect(records[key]).toEqual([]);
  await expect(
    owner.mutation(api.campaigns.close, { campaignId: seeded.campaignId }),
  ).rejects.toMatchObject({
    data: {
      code: "invalid_state",
      reason: "campaign_close_too_early",
      closeAvailableAt: seeded.closeAvailableAt,
    },
  });
  expect(
    await owner.query(api.campaigns.closeEligibility, { campaignId: seeded.campaignId }),
  ).toMatchObject({
    closeAvailableAt: seeded.closeAvailableAt,
    hasUnknownVerificationTime: false,
  });
});

test("retry preserves verification time, deadline, and records instead of restarting the clock", async () => {
  const { t } = await setup();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-05T18:00:00Z"));
  const first = await t.mutation(run, args);
  vi.setSystemTime(Date.now() + 86_400_000);
  const again = await t.mutation(run, args);
  expect(again).toEqual({ ...first, created: false });
  expect(await t.run((ctx) => ctx.db.query("campaigns").take(2))).toHaveLength(1);
  expect(await t.run((ctx) => ctx.db.query("posts").take(2))).toHaveLength(1);
});

test("refuses a title collision or a changed fixture", async () => {
  const { t } = await setup();
  const first = await t.mutation(run, args);
  await t.run((ctx) => ctx.db.patch("posts", first.postId, { isVerified: false }));
  await expectApiError(() => t.mutation(run, args), "invalid_state", "closure_demo_changed");
  await t.run((ctx) =>
    ctx.db.patch("campaigns", first.campaignId, { description: "A different campaign" }),
  );
  await expectApiError(() => t.mutation(run, args), "invalid_state", "closure_demo_title_conflict");
});
