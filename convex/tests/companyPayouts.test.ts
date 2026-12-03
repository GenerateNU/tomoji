/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import {
  expectApiError,
  seedAssignment,
  seedAssignmentFixture,
  seedCreatorId,
  seedDispute,
  seedOpportunity,
  seedPayout,
  seedSavedCard,
  type AssignmentFixture,
  type TestConvex,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");
const firstPage = { numItems: 10, cursor: null };
const DAY = 86_400_000;

/** Records the settlement evidence behind a payout: its CPM and fixed-fee parts. */
async function seedCalculation(
  t: TestConvex,
  fixture: AssignmentFixture,
  payoutId: Id<"payouts">,
  parts: { variableCents: number; fixedCents: number },
) {
  await t.run(async (ctx) => {
    const payout = (await ctx.db.get("payouts", payoutId))!;
    const assignment = (await ctx.db.get("assignments", fixture.assignmentId))!;
    const terms = {
      fixedFeeCents: assignment.fixedFeeCents,
      cpmRateCents: assignment.cpmRateCents,
      paymentCapCents: assignment.paymentCapCents,
      currency: "usd" as const,
      policyVersion: 1 as const,
    };
    const earningsId = await ctx.db.insert("deliverableEarnings", {
      assignmentId: fixture.assignmentId,
      deliverableId: fixture.deliverableId,
      postId: payout.postId,
      creatorId: assignment.creatorId,
      companyId: assignment.companyId,
      campaignId: assignment.campaignId,
      ...terms,
      startedAt: Date.now() - 7 * DAY,
      endsAt: Date.now() + 23 * DAY,
    });
    await ctx.db.insert("earningCalculations", {
      earningsId,
      assignmentId: fixture.assignmentId,
      deliverableId: fixture.deliverableId,
      postId: payout.postId,
      periodIndex: 0,
      periodStartsAt: Date.now() - 7 * DAY,
      periodEndsAt: Date.now(),
      isFinal: false,
      component: "combined",
      sourceKey: `calc:${payoutId}`,
      status: "recorded",
      ...terms,
      newVariableCents: parts.variableCents,
      newFixedCents: parts.fixedCents,
      newPayoutCents: parts.variableCents + parts.fixedCents,
      payoutId,
      calculatedAt: Date.now(),
    });
  });
}

/** A second company with its own pending payout, which the fixture company must never see. */
async function seedOtherCompanyPayout(t: TestConvex) {
  const other = await seedOpportunity(t, {
    subject: "other-company",
    orgId: "org_other",
    role: "admin",
  });
  const creatorId = await seedCreatorId(t, "other-creator");
  const assignmentId = await seedAssignment(t, {
    opportunityId: other.opportunityId,
    creatorId,
    status: "active",
  });
  return await seedPayout(t, assignmentId, { amount: 99_900 });
}

describe("company payout list", () => {
  test("lists pending payouts with campaign, CPM rate, and the earnings breakdown", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t, {}, "admin");
    const payoutId = await seedPayout(t, fixture.assignmentId, {
      deliverableId: fixture.deliverableId,
      amount: 25_000,
    });
    await seedCalculation(t, fixture, payoutId, { variableCents: 20_000, fixedCents: 5_000 });
    await seedPayout(t, fixture.assignmentId, {
      approvalStatus: "approved",
      approvedAt: Date.now(),
      approvalSource: "company",
    });
    await seedOtherCompanyPayout(t);
    const { campaignTitle, cpmRateCents } = await t.run(async (ctx) => {
      const assignment = (await ctx.db.get("assignments", fixture.assignmentId))!;
      const campaign = (await ctx.db.get("campaigns", assignment.campaignId))!;
      return { campaignTitle: campaign.title, cpmRateCents: assignment.cpmRateCents };
    });

    const result = await fixture.asCompany.query(api.payouts.listForCompany, {
      tab: "pending",
      paginationOpts: firstPage,
    });

    expect(result.page).toHaveLength(1);
    expect(result.page[0]).toMatchObject({
      _id: payoutId,
      amount: 25_000,
      approvalStatus: "pending",
      campaignTitle,
      cpmRateCents,
      earnings: { variableCents: 20_000, fixedCents: 5_000 },
      review: { hasOpenDispute: false, canApprove: true },
    });
  });

  test("lists approved payouts newest approval first, with payment status", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const older = await seedPayout(t, fixture.assignmentId, {
      approvalStatus: "approved",
      approvalSource: "company",
      approvedAt: Date.now() - 2 * DAY,
      paymentStatus: "transferred",
      transferredAt: Date.now() - DAY,
    });
    const newer = await seedPayout(t, fixture.assignmentId, {
      approvalStatus: "approved",
      approvalSource: "automatic",
      approvedAt: Date.now() - DAY,
      paymentStatus: "processing",
    });
    await seedPayout(t, fixture.assignmentId);

    const result = await fixture.asCompany.query(api.payouts.listForCompany, {
      tab: "approved",
      paginationOpts: firstPage,
    });

    expect(result.page.map((row) => row._id)).toEqual([newer, older]);
    expect(result.page[0]).toMatchObject({ paymentStatus: "processing" });
    expect(result.page[1]).toMatchObject({ paymentStatus: "transferred" });
    expect(result.page[1].transferredAt).toBeTypeOf("number");
  });

  test("shows no breakdown when a payout has no recorded calculation", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    await seedPayout(t, fixture.assignmentId);

    const result = await fixture.asCompany.query(api.payouts.listForCompany, {
      tab: "pending",
      paginationOpts: firstPage,
    });

    expect(result.page[0].earnings).toBeNull();
  });

  test("is for company users only", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    await expectApiError(
      () =>
        fixture.asCreator.query(api.payouts.listForCompany, {
          tab: "pending",
          paginationOpts: firstPage,
        }),
      "forbidden",
    );
  });
});

describe("company payout totals", () => {
  test("totals what was paid out and what is still owed, for this company only", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    await seedPayout(t, fixture.assignmentId, {
      amount: 27_500,
      approvalStatus: "approved",
      approvedAt: Date.now(),
      paymentStatus: "transferred",
      transferredAt: Date.now(),
    });
    await seedPayout(t, fixture.assignmentId, { amount: 10_000 });
    await seedPayout(t, fixture.assignmentId, {
      amount: 3_000,
      approvalStatus: "approved",
      approvedAt: Date.now(),
      paymentStatus: "processing",
    });
    await seedOtherCompanyPayout(t);

    const totals = await fixture.asCompany.query(api.payouts.companyTotals, {});

    expect(totals).toEqual({
      paidOut: [{ currency: "usd", amount: 27_500 }],
      owed: [{ currency: "usd", amount: 13_000 }],
      isPartial: false,
    });
  });
});

describe("paying creators", () => {
  test("Pay All approves pending payouts and reports disputed ones as skipped", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t, {}, "admin");
    await seedSavedCard(t, fixture.membership.companyId);
    const payable = await seedPayout(t, fixture.assignmentId);

    const result = await fixture.asCompany.mutation(api.payouts.approveMany, {
      payoutIds: [payable],
    });

    expect(result).toEqual({ approved: [payable], skipped: [] });
    expect(await t.run((ctx) => ctx.db.get("payouts", payable))).toMatchObject({
      approvalStatus: "approved",
      approvalSource: "company",
      approvedBy: fixture.membership.userId,
    });
  });

  test("Pay All skips disputed, already approved, and other companies' payouts", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t, {}, "admin");
    await seedSavedCard(t, fixture.membership.companyId);
    const approvedAt = Date.now() - DAY;
    const done = await seedPayout(t, fixture.assignmentId, {
      approvalStatus: "approved",
      approvalSource: "automatic",
      approvedAt,
    });
    const foreign = await seedOtherCompanyPayout(t);
    const disputed = await seedPayout(t, fixture.assignmentId);
    await seedDispute(t, fixture);

    const result = await fixture.asCompany.mutation(api.payouts.approveMany, {
      payoutIds: [disputed, done, foreign],
    });

    expect(result).toEqual({
      approved: [],
      skipped: [
        { payoutId: disputed, reason: "payout_disputed" },
        { payoutId: done, reason: "not_pending" },
        { payoutId: foreign, reason: "not_found" },
      ],
    });
    expect(await t.run((ctx) => ctx.db.get("payouts", done))).toMatchObject({
      approvalSource: "automatic",
      approvedAt,
    });
    expect(await t.run((ctx) => ctx.db.get("payouts", foreign))).toMatchObject({
      approvalStatus: "pending",
    });
  });

  test("Pay All is for company admins", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t, {}, "member");
    await seedSavedCard(t, fixture.membership.companyId);
    const payoutId = await seedPayout(t, fixture.assignmentId);
    await expectApiError(
      () => fixture.asCompany.mutation(api.payouts.approveMany, { payoutIds: [payoutId] }),
      "forbidden",
      "company_admin_required",
    );
  });

  test("Pay All takes at most 50 payouts", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t, {}, "admin");
    await seedSavedCard(t, fixture.membership.companyId);
    const payoutId = await seedPayout(t, fixture.assignmentId);
    await expectApiError(
      () =>
        fixture.asCompany.mutation(api.payouts.approveMany, {
          payoutIds: Array.from({ length: 51 }, () => payoutId),
        }),
      "invalid_state",
      "too_many_payouts",
    );
  });

  test.each([
    ["no saved card", null],
    ["an expired card", { expYear: 2020 }],
  ] as const)("paying is refused with %s", async (_label, card) => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t, {}, "admin");
    if (card !== null) await seedSavedCard(t, fixture.membership.companyId, card);
    const payoutId = await seedPayout(t, fixture.assignmentId);

    await expectApiError(
      () => fixture.asCompany.mutation(api.payouts.approve, { payoutId }),
      "invalid_state",
      "payment_method_required",
    );
    await expectApiError(
      () => fixture.asCompany.mutation(api.payouts.approveMany, { payoutIds: [payoutId] }),
      "invalid_state",
      "payment_method_required",
    );
    expect(await t.run((ctx) => ctx.db.get("payouts", payoutId))).toMatchObject({
      approvalStatus: "pending",
    });
  });
});
