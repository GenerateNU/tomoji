/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Id } from "../../_generated/dataModel";
import type { AssignmentViewer } from "../../models/assignments";
import {
  claimDispute,
  createDispute,
  listDisputes,
  requireDispute,
  resolveDispute,
  type DisputeCreate,
  type DisputeListFilters,
  type DisputeResolution,
} from "../../models/disputes";
import schema from "../../schema";
import { companyDisputeReasons, creatorDisputeReasons } from "../../schemas/disputes.schema";
import {
  creatorNotifications,
  expectApiError,
  memberNotifications,
  notificationsForUser,
  seedAssignment,
  seedAssignmentFixture,
  seedCreatorId,
  seedDispute,
  seedMembership,
  seedOneSubmission,
  seedOperatorId,
  seedOpportunity,
  seedSubmission,
  storedDisputes,
  type AssignmentFixture,
  type TestConvex,
} from "../helpers";

const modules = import.meta.glob("../../**/*.ts");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-08T12:00:00Z"));
});

afterEach(() => vi.useRealTimers());

const firstPage = { numItems: 10, cursor: null };

function creatorOf(fixture: AssignmentFixture): AssignmentViewer {
  return { role: "creator", creatorId: fixture.creatorId };
}

function companyOf(fixture: AssignmentFixture): AssignmentViewer {
  return { role: "company", companyId: fixture.membership.companyId };
}

const operator: AssignmentViewer = { role: "operator" };

// Only an operator's `actionNeeded` depends on who's signed in; list tests don't check it.
const unusedCaller = "users_unused" as Id<"users">;

/** Opens a dispute on the fixture's assignment, as its creator unless `viewer` says otherwise. */
async function open(
  t: TestConvex,
  fixture: AssignmentFixture,
  overrides: Partial<DisputeCreate> = {},
  viewer: AssignmentViewer = creatorOf(fixture),
) {
  const input: DisputeCreate = {
    assignmentId: fixture.assignmentId,
    reason: "paymentNotReceived",
    description: "  The video went live on Oct 1 and the fixed fee hasn't arrived.  ",
    ...overrides,
  };
  return await t.run(async (ctx) => await createDispute(ctx, viewer, fixture.creatorUserId, input));
}

/** Claims a dispute as the operator `reviewerId`. */
async function claim(t: TestConvex, reviewerId: Id<"users">, disputeId: Id<"disputes">) {
  return await t.run(async (ctx) => await claimDispute(ctx, reviewerId, disputeId));
}

/** Resolves a dispute as its reviewer, approved with a note unless `overrides` says otherwise. */
async function resolve(
  t: TestConvex,
  resolvedBy: Id<"users">,
  disputeId: Id<"disputes">,
  overrides: Partial<DisputeResolution> = {},
) {
  const resolution: DisputeResolution = {
    outcome: "approved",
    note: "  Paid over email on Oct 9.  ",
    ...overrides,
  };
  return await t.run(async (ctx) => await resolveDispute(ctx, resolvedBy, disputeId, resolution));
}

/** A dispute as `viewer` sees it, with `callerId` as the signed-in user. */
async function view(
  t: TestConvex,
  viewer: AssignmentViewer,
  callerId: Id<"users">,
  disputeId: Id<"disputes">,
) {
  return await t.run(async (ctx) => await requireDispute(ctx, viewer, callerId, disputeId));
}

async function list(t: TestConvex, viewer: AssignmentViewer, filters: Partial<DisputeListFilters>) {
  const { page } = await t.run(
    async (ctx) =>
      await listDisputes(ctx, viewer, unusedCaller, {
        status: "open",
        paginationOpts: firstPage,
        ...filters,
      }),
  );
  return page.map((dispute) => dispute._id);
}

async function insertPost(t: TestConvex, submissionId: Id<"submissions">) {
  return await t.run(async (ctx) => {
    const submission = await ctx.db.get("submissions", submissionId);
    const assignment = submission && (await ctx.db.get("assignments", submission.assignmentId));
    if (assignment === null) throw new Error("expected seeded assignment");
    return await ctx.db.insert("posts", {
      submissionId,
      campaignId: assignment.campaignId,
      creatorId: assignment.creatorId,
      url: "https://x.com/julia/status/1",
      xPostId: "1",
      isActive: true,
      postedAt: Date.now(),
      isVerified: true,
    });
  });
}

/** A ruling from an earlier day, for seeding disputes that are already resolved. */
const pastRuling = {
  resolvedAt: Date.parse("2026-10-07T12:00:00Z"),
  outcome: "approved",
  note: "Sorted over email.",
} as const;

describe("createDispute", () => {
  test("stores the opener's evidence files, deduplicated", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const evidence = await t.run((ctx) =>
      ctx.db.insert("mediaUploads", {
        ownerUserId: fixture.creatorUserId,
        assignmentId: fixture.assignmentId,
        kind: "dispute-evidence" as const,
        status: "complete" as const,
        contentType: "image/png",
        stagingKey: "staging/dispute-evidence/test",
        permanentKey: "media/dispute-evidence/test",
        sizeBytes: 1024,
        grantExpiresAt: Date.now() + 60_000,
      }),
    );

    const disputeId = await open(t, fixture, {
      evidenceMediaIds: [evidence, evidence],
    });

    expect(await t.run((ctx) => ctx.db.get("disputes", disputeId))).toMatchObject({
      evidenceMediaIds: [evidence],
    });
  });

  test("refuses evidence the opener does not own", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const theirs = await t.run((ctx) =>
      ctx.db.insert("mediaUploads", {
        ownerUserId: fixture.membership.userId,
        assignmentId: fixture.assignmentId,
        kind: "dispute-evidence" as const,
        status: "complete" as const,
        contentType: "image/png",
        stagingKey: "staging/dispute-evidence/other",
        permanentKey: "media/dispute-evidence/other",
        sizeBytes: 1024,
        grantExpiresAt: Date.now() + 60_000,
      }),
    );

    await expectApiError(() => open(t, fixture, { evidenceMediaIds: [theirs] }), "not_found");
    expect(await storedDisputes(t)).toEqual([]);
  });

  test("stores an open dispute with the assignment's owners and trimmed text", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const assignment = await t.run(
      async (ctx) => await ctx.db.get("assignments", fixture.assignmentId),
    );

    const disputeId = await open(t, fixture);

    expect(await storedDisputes(t)).toEqual([
      {
        _id: disputeId,
        _creationTime: expect.any(Number),
        assignmentId: fixture.assignmentId,
        companyId: assignment!.companyId,
        creatorId: fixture.creatorId,
        campaignId: assignment!.campaignId,
        openedBy: fixture.creatorUserId,
        openedByRole: "creator",
        reason: "paymentNotReceived",
        description: "The video went live on Oct 1 and the fixed fee hasn't arrived.",
        status: "open",
      },
    ]);
  });

  test("links the post it's about, which both sides then see", async () => {
    const t = convexTest(schema, modules);
    const { fixture, submissionId } = await seedOneSubmission(t, "approved");
    const postId = await insertPost(t, submissionId);

    const disputeId = await open(
      t,
      fixture,
      { reason: "missingDisclosure", postId },
      companyOf(fixture),
    );

    expect((await storedDisputes(t))[0].postId).toBe(postId);
    const creatorView = await view(t, creatorOf(fixture), fixture.creatorUserId, disputeId);
    expect(creatorView.postId).toBe(postId);
  });

  test("conceals a post from another assignment without writing", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const opportunityId = await t.run(
      async (ctx) => (await ctx.db.get("assignments", fixture.assignmentId))!.opportunityId,
    );
    const otherAssignmentId = await seedAssignment(t, {
      opportunityId,
      creatorId: await seedCreatorId(t, "other-creator"),
      status: "active",
    });
    const otherSubmissionId = await seedSubmission(
      t,
      { ...fixture, assignmentId: otherAssignmentId },
      "approved",
    );
    const postId = await insertPost(t, otherSubmissionId);

    await expect(open(t, fixture, { postId })).rejects.toMatchObject({
      data: { code: "not_found", resource: "post" },
    });
    expect(await storedDisputes(t)).toEqual([]);
  });

  test.each(["termsPending", "active", "completed", "cancelled"] as const)(
    "allows a %s assignment",
    async (status) => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t, { status });

      await open(t, fixture);

      expect(await storedDisputes(t)).toHaveLength(1);
    },
  );

  test("allows several disputes on one assignment", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);

    await open(t, fixture);
    await open(t, fixture);

    expect(await storedDisputes(t)).toHaveLength(2);
  });

  test.each(creatorDisputeReasons.filter((reason) => reason !== "other"))(
    "accepts the creator reason %s from a creator",
    async (reason) => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);

      await open(t, fixture, { reason });

      expect(await storedDisputes(t)).toHaveLength(1);
    },
  );

  test.each(companyDisputeReasons.filter((reason) => reason !== "other"))(
    "accepts the company reason %s from a company",
    async (reason) => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);

      await open(t, fixture, { reason }, companyOf(fixture));

      expect(await storedDisputes(t)).toHaveLength(1);
    },
  );

  test("refuses an operator, since Tomoji reviews disputes rather than opening them", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);

    await expect(open(t, fixture, { reason: "missingDisclosure" }, operator)).rejects.toMatchObject(
      {
        data: { code: "forbidden", reason: "operator_cannot_open" },
      },
    );
    expect(await storedDisputes(t)).toEqual([]);
  });

  test.each(["creator", "company"] as const)(
    "stores a trimmed custom reason when a %s picks other",
    async (side) => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);
      const viewer = side === "creator" ? creatorOf(fixture) : companyOf(fixture);

      await open(
        t,
        fixture,
        {
          reason: "other",
          customReason: "  Posted outside the agreed window  ",
        },
        viewer,
      );

      const [stored] = await storedDisputes(t);
      expect(stored).toMatchObject({
        reason: "other",
        customReason: "Posted outside the agreed window",
      });
    },
  );

  test.each([
    ["no custom reason", undefined, "customReason_blank"],
    ["a blank custom reason", "   ", "customReason_blank"],
    ["a custom reason over 200 characters", "x".repeat(201), "customReason_too_long"],
  ])("refuses other with %s without writing", async (_case, customReason, reason) => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);

    await expect(open(t, fixture, { reason: "other", customReason })).rejects.toMatchObject({
      data: { code: "invalid_state", reason },
    });
    expect(await storedDisputes(t)).toEqual([]);
  });

  test("refuses a custom reason with any reason but other", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);

    await expect(
      open(t, fixture, { reason: "paymentNotReceived", customReason: "Late" }),
    ).rejects.toMatchObject({
      data: { code: "invalid_state", reason: "custom_reason_not_allowed" },
    });
    expect(await storedDisputes(t)).toEqual([]);
  });

  test.each([
    ["a creator giving a company reason", "missingDisclosure", "creator"],
    ["a company giving a creator reason", "payoutAmount", "company"],
  ] as const)("refuses %s without writing", async (_case, reason, side) => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const viewer = side === "creator" ? creatorOf(fixture) : companyOf(fixture);

    await expect(open(t, fixture, { reason }, viewer)).rejects.toMatchObject({
      data: { code: "invalid_state", reason: "dispute_reason_not_allowed" },
    });
    expect(await storedDisputes(t)).toEqual([]);
  });

  test.each([
    ["a blank description", "   ", "description_blank"],
    ["a description over 5000 characters", "x".repeat(5001), "description_too_long"],
  ])("refuses %s without writing", async (_case, description, reason) => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);

    await expect(open(t, fixture, { description })).rejects.toMatchObject({
      data: { code: "invalid_state", reason },
    });
    expect(await storedDisputes(t)).toEqual([]);
  });

  test("conceals another creator's assignment", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const otherCreatorId = await seedCreatorId(t, "other-creator");

    await expectApiError(
      () => open(t, fixture, {}, { role: "creator", creatorId: otherCreatorId }),
      "not_found",
    );
  });
});

describe("claimDispute", () => {
  test("makes the operator the reviewer of an open dispute", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const disputeId = await seedDispute(t, fixture);
    const operatorId = await seedOperatorId(t, "operator");

    const result = await claim(t, operatorId, disputeId);

    expect((await storedDisputes(t))[0]).toMatchObject({
      status: "open",
      reviewerId: operatorId,
    });
    expect(result).toMatchObject({
      reviewerId: operatorId,
      actionNeeded: true,
    });
  });

  test("lets another operator take over, replacing the reviewer", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const first = await seedOperatorId(t, "operator");
    const second = await seedOperatorId(t, "other-operator");
    const disputeId = await seedDispute(t, fixture, { reviewerId: first });

    await claim(t, second, disputeId);

    expect((await storedDisputes(t))[0]).toMatchObject({ reviewerId: second });
  });

  test("refuses a resolved dispute without changing it", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const operatorId = await seedOperatorId(t, "operator");
    const disputeId = await seedDispute(t, fixture, {}, { ...pastRuling, resolvedBy: operatorId });
    const before = await storedDisputes(t);

    await expect(claim(t, operatorId, disputeId)).rejects.toMatchObject({
      data: { code: "invalid_state", reason: "already_resolved" },
    });
    expect(await storedDisputes(t)).toEqual(before);
  });

  test("reports a missing dispute as not found", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const disputeId = await seedDispute(t, fixture);
    const operatorId = await seedOperatorId(t, "operator");
    await t.run(async (ctx) => await ctx.db.delete("disputes", disputeId));

    await expectApiError(() => claim(t, operatorId, disputeId), "not_found");
  });
});

describe("resolveDispute", () => {
  test("lets the reviewer end it with an outcome and a trimmed note", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const operatorId = await seedOperatorId(t, "operator");
    const disputeId = await seedDispute(t, fixture, { reviewerId: operatorId });

    await resolve(t, operatorId, disputeId);

    const [stored] = await storedDisputes(t);
    expect(stored).toMatchObject({
      status: "resolved",
      resolvedBy: operatorId,
      resolvedAt: Date.now(),
      outcome: "approved",
      note: "Paid over email on Oct 9.",
    });
    expect(stored).not.toHaveProperty("reviewerId");
  });

  test.each(["denied", "closed"] as const)("records %s", async (outcome) => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const operatorId = await seedOperatorId(t, "operator");
    const disputeId = await seedDispute(t, fixture, { reviewerId: operatorId });

    await resolve(t, operatorId, disputeId, { outcome });

    expect((await storedDisputes(t))[0]).toMatchObject({ outcome });
  });

  test("leaves a blank note out", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const operatorId = await seedOperatorId(t, "operator");
    const disputeId = await seedDispute(t, fixture, { reviewerId: operatorId });

    await resolve(t, operatorId, disputeId, { note: "   " });

    expect((await storedDisputes(t))[0]).not.toHaveProperty("note");
  });

  test.each([
    ["an unclaimed dispute", undefined],
    ["another operator's dispute", "other-operator"],
  ] as const)("refuses %s without changing it", async (_case, reviewer) => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const operatorId = await seedOperatorId(t, "operator");
    const reviewerId = reviewer && (await seedOperatorId(t, reviewer));
    const disputeId = await seedDispute(t, fixture, { reviewerId });
    const before = await storedDisputes(t);

    await expect(resolve(t, operatorId, disputeId)).rejects.toMatchObject({
      data: { code: "forbidden", reason: "not_reviewer" },
    });
    expect(await storedDisputes(t)).toEqual(before);
  });

  test("refuses a resolved dispute without changing it", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const operatorId = await seedOperatorId(t, "operator");
    const disputeId = await seedDispute(t, fixture, {}, { ...pastRuling, resolvedBy: operatorId });
    const before = await storedDisputes(t);

    await expect(resolve(t, operatorId, disputeId, { outcome: "denied" })).rejects.toMatchObject({
      data: { code: "invalid_state", reason: "already_resolved" },
    });
    expect(await storedDisputes(t)).toEqual(before);
  });

  test("refuses a note over 2000 characters", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const operatorId = await seedOperatorId(t, "operator");
    const disputeId = await seedDispute(t, fixture, { reviewerId: operatorId });

    await expect(
      resolve(t, operatorId, disputeId, { note: "x".repeat(2001) }),
    ).rejects.toMatchObject({
      data: { code: "invalid_state", reason: "note_too_long" },
    });
  });
});

describe("requireDispute", () => {
  test("gives company users and operators the IDs, the creator's name and email", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("companies", fixture.membership.companyId, {
        name: "Datadog",
      });
      await ctx.db.patch("users", fixture.creatorUserId, {
        firstName: "Riley",
        lastName: "Chen",
        email: "riley@example.com",
      });
    });
    const disputeId = await seedDispute(t, fixture);
    const [stored] = await storedDisputes(t);
    const operatorId = await seedOperatorId(t, "operator");

    for (const [viewer, callerId] of [
      [companyOf(fixture), fixture.membership.userId],
      [operator, operatorId],
    ] as const) {
      expect(await view(t, viewer, callerId, disputeId)).toEqual({
        ...stored,
        companyName: "Datadog",
        creatorName: "Riley Chen",
        creatorEmail: "riley@example.com",
        actionNeeded: false,
      });
    }
  });

  test("gives creators the dispute's evidence", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const evidence = await t.run((ctx) =>
      ctx.db.insert("mediaUploads", {
        ownerUserId: fixture.creatorUserId,
        assignmentId: fixture.assignmentId,
        kind: "dispute-evidence" as const,
        status: "complete" as const,
        contentType: "application/pdf",
        stagingKey: "staging/dispute-evidence/view",
        permanentKey: "media/dispute-evidence/view",
        sizeBytes: 1024,
        grantExpiresAt: Date.now() + 60_000,
      }),
    );
    const disputeId = await seedDispute(t, fixture, {
      evidenceMediaIds: [evidence],
    });

    const result = await view(t, creatorOf(fixture), fixture.creatorUserId, disputeId);

    expect(result.evidenceMediaIds).toEqual([evidence]);
  });

  test("gives creators the reviewer's email and the outcome, but no user IDs", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const operatorId = await seedOperatorId(t, "operator");
    await t.run(async (ctx) => ctx.db.patch("users", operatorId, { email: "sam@ohani.com" }));
    const disputeId = await seedDispute(
      t,
      fixture,
      {
        openedBy: fixture.membership.userId,
        openedByRole: "company",
        reason: "missingDisclosure",
      },
      { ...pastRuling, resolvedBy: operatorId, outcome: "denied" },
    );

    const result = await view(t, creatorOf(fixture), fixture.creatorUserId, disputeId);

    for (const hidden of ["openedBy", "resolvedBy", "creatorEmail"]) {
      expect(result).not.toHaveProperty(hidden);
    }
    expect(result).toMatchObject({
      openedByRole: "company",
      status: "resolved",
      outcome: "denied",
      reviewerEmail: "sam@ohani.com",
    });
  });

  test("shows a claimed dispute's reviewer email to every side, and none before", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const operatorId = await seedOperatorId(t, "operator");
    await t.run(async (ctx) => ctx.db.patch("users", operatorId, { email: "sam@ohani.com" }));
    const disputeId = await seedDispute(t, fixture);
    const sides = [
      [creatorOf(fixture), fixture.creatorUserId],
      [companyOf(fixture), fixture.membership.userId],
      [operator, operatorId],
    ] as const;

    for (const [viewer, callerId] of sides) {
      expect(await view(t, viewer, callerId, disputeId)).not.toHaveProperty("reviewerEmail");
    }
    await claim(t, operatorId, disputeId);
    for (const [viewer, callerId] of sides) {
      expect(await view(t, viewer, callerId, disputeId)).toMatchObject({
        reviewerEmail: "sam@ohani.com",
      });
    }
  });

  test("reports another company's dispute and a missing one the same way", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const disputeId = await seedDispute(t, fixture);
    const { membership } = await seedMembership(t, "outsider");
    const outsider: AssignmentViewer = {
      role: "company",
      companyId: membership.companyId,
    };
    const missingId = await seedDispute(t, fixture);
    await t.run(async (ctx) => await ctx.db.delete("disputes", missingId));

    for (const [viewer, id] of [
      [outsider, disputeId],
      [companyOf(fixture), missingId],
    ] as const) {
      await expect(view(t, viewer, membership.userId, id)).rejects.toMatchObject({
        data: { code: "not_found", resource: "dispute" },
      });
    }
  });
});

describe("actionNeeded", () => {
  /** Who sees "Action needed" for a dispute `opener` opened, before and after a claim. */
  async function actionsFor(opener: "creator" | "company") {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const reviewerId = await seedOperatorId(t, "operator");
    const otherOperatorId = await seedOperatorId(t, "other-operator");
    const disputeId = await seedDispute(
      t,
      fixture,
      opener === "company"
        ? {
            openedBy: fixture.membership.userId,
            openedByRole: "company",
            reason: "missingDisclosure",
          }
        : {},
    );
    const read = async () => ({
      creator: (await view(t, creatorOf(fixture), fixture.creatorUserId, disputeId)).actionNeeded,
      company: (await view(t, companyOf(fixture), fixture.membership.userId, disputeId))
        .actionNeeded,
      reviewer: (await view(t, operator, reviewerId, disputeId)).actionNeeded,
      otherOperator: (await view(t, operator, otherOperatorId, disputeId)).actionNeeded,
    });
    const before = await read();
    await claim(t, reviewerId, disputeId);
    const claimed = await read();
    await resolve(t, reviewerId, disputeId);
    const resolved = await read();
    return { before, claimed, resolved };
  }

  const nobody = {
    creator: false,
    company: false,
    reviewer: false,
    otherOperator: false,
  };

  test("a creator's dispute needs the company and the reviewer once claimed", async () => {
    const { before, claimed, resolved } = await actionsFor("creator");

    expect(before).toEqual(nobody);
    expect(claimed).toEqual({ ...nobody, company: true, reviewer: true });
    expect(resolved).toEqual(nobody);
  });

  test("a company's dispute needs every side but other operators once claimed", async () => {
    const { before, claimed, resolved } = await actionsFor("company");

    expect(before).toEqual(nobody);
    expect(claimed).toEqual({
      creator: true,
      company: true,
      reviewer: true,
      otherOperator: false,
    });
    expect(resolved).toEqual(nobody);
  });
});

describe("listDisputes", () => {
  test("lists the company's open disputes newest first", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const older = await seedDispute(t, fixture);
    vi.advanceTimersByTime(1000);
    const newer = await seedDispute(t, fixture);
    const operatorId = await seedOperatorId(t, "operator");
    await seedDispute(t, fixture, {}, { ...pastRuling, resolvedBy: operatorId });

    expect(await list(t, companyOf(fixture), {})).toEqual([newer, older]);
  });

  test("lists resolved disputes most recently closed first", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const operatorId = await seedOperatorId(t, "operator");
    const closedFirst = await seedDispute(t, fixture, {
      reviewerId: operatorId,
    });
    const closedLast = await seedDispute(t, fixture, {
      reviewerId: operatorId,
    });
    await resolve(t, operatorId, closedLast);
    vi.advanceTimersByTime(1000);
    await resolve(t, operatorId, closedFirst);

    expect(await list(t, companyOf(fixture), { status: "resolved" })).toEqual([
      closedFirst,
      closedLast,
    ]);
  });

  test("keeps only one side's disputes when asked", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const byCreator = await seedDispute(t, fixture);
    const byCompany = await seedDispute(t, fixture, {
      openedBy: fixture.membership.userId,
      openedByRole: "company",
      reason: "missingDisclosure",
    });

    expect(await list(t, companyOf(fixture), { openedByRole: "creator" })).toEqual([byCreator]);
    expect(await list(t, creatorOf(fixture), { openedByRole: "company" })).toEqual([byCompany]);
    expect(await list(t, operator, { openedByRole: "company" })).toEqual([byCompany]);
  });

  test("lists the creator's disputes and nobody else's", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const disputeId = await seedDispute(t, fixture);
    const otherCreatorId = await seedCreatorId(t, "other-creator");

    expect(await list(t, creatorOf(fixture), {})).toEqual([disputeId]);
    expect(await list(t, { role: "creator", creatorId: otherCreatorId }, {})).toEqual([]);
  });

  test("gives operators every company's open disputes, oldest first", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const first = await seedDispute(t, fixture);
    vi.advanceTimersByTime(1000);
    const other = await seedOpportunity(t, {
      subject: "other-owner",
      orgId: "org_other",
    });
    const otherAssignmentId = await seedAssignment(t, {
      opportunityId: other.opportunityId,
      creatorId: await seedCreatorId(t, "other-creator"),
      status: "active",
    });
    const second = await seedDispute(t, {
      ...fixture,
      assignmentId: otherAssignmentId,
    });

    expect(await list(t, operator, {})).toEqual([first, second]);
    expect(await list(t, companyOf(fixture), {})).toEqual([first]);
  });

  test("gives each row the same view as requireDispute", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const disputeId = await seedDispute(t, fixture);

    const operatorId = await seedOperatorId(t, "operator");
    await claim(t, operatorId, disputeId);

    for (const [viewer, callerId] of [
      [creatorOf(fixture), fixture.creatorUserId],
      [companyOf(fixture), fixture.membership.userId],
      [operator, operatorId],
    ] as const) {
      const { page, single } = await t.run(async (ctx) => ({
        page: (
          await listDisputes(ctx, viewer, callerId, {
            status: "open",
            paginationOpts: firstPage,
          })
        ).page,
        single: await requireDispute(ctx, viewer, callerId, disputeId),
      }));
      expect(page).toEqual([single]);
    }
  });
});

describe("notifications", () => {
  const title = "Moisturizer launch video";

  /** The fixture plus two operators, one of them inactive, so recipients can be checked. */
  async function seedParties(t: TestConvex) {
    const fixture = await seedAssignmentFixture(t);
    const operatorId = await seedOperatorId(t, "operator");
    const inactiveOperatorId = await seedOperatorId(t, "retired-operator");
    await t.run(async (ctx) => ctx.db.patch("users", inactiveOperatorId, { isActive: false }));
    return { fixture, operatorId, inactiveOperatorId };
  }

  test("opening notifies the company's opportunity owner and Tomoji, not the opener", async () => {
    const t = convexTest(schema, modules);
    const { fixture, operatorId, inactiveOperatorId } = await seedParties(t);

    const disputeId = await open(t, fixture);

    const opened = {
      type: "disputeOpened",
      title: `A dispute was opened on ${title}`,
      target: { kind: "dispute", disputeId },
    };
    expect(await memberNotifications(t, fixture.membership)).toEqual([opened]);
    expect(await notificationsForUser(t, operatorId)).toEqual([opened]);
    expect(await creatorNotifications(t, fixture.creatorId)).toEqual([]);
    expect(await notificationsForUser(t, inactiveOperatorId)).toEqual([]);
  });

  test("a company member opening notifies the creator and the opportunity owner", async () => {
    const t = convexTest(schema, modules);
    const { fixture } = await seedParties(t);
    const teammate = await seedMembership(t, "teammate", "org_fixture");

    const disputeId = await t.run(
      async (ctx) =>
        await createDispute(ctx, companyOf(fixture), teammate.membership.userId, {
          assignmentId: fixture.assignmentId,
          reason: "missingDisclosure",
          description: "The post never mentions it's sponsored.",
        }),
    );

    const opened = {
      type: "disputeOpened",
      title: `A dispute was opened on ${title}`,
      target: { kind: "dispute", disputeId },
    };
    expect(await creatorNotifications(t, fixture.creatorId)).toEqual([opened]);
    expect(await memberNotifications(t, fixture.membership)).toEqual([opened]);
    expect(await memberNotifications(t, teammate.membership)).toEqual([]);
  });

  test("claiming tells both sides who's reviewing, but no operators", async () => {
    const t = convexTest(schema, modules);
    const { fixture, operatorId } = await seedParties(t);
    const otherOperatorId = await seedOperatorId(t, "other-operator");
    const disputeId = await seedDispute(t, fixture);

    await claim(t, operatorId, disputeId);

    const claimed = {
      type: "disputeClaimed",
      title: `A Tomoji admin is reviewing the dispute on ${title}`,
      target: { kind: "dispute", disputeId },
    };
    expect(await creatorNotifications(t, fixture.creatorId)).toEqual([claimed]);
    expect(await memberNotifications(t, fixture.membership)).toEqual([claimed]);
    expect(await notificationsForUser(t, operatorId)).toEqual([]);
    expect(await notificationsForUser(t, otherOperatorId)).toEqual([]);
  });

  test("claiming a dispute you already review sends nothing new", async () => {
    const t = convexTest(schema, modules);
    const { fixture, operatorId } = await seedParties(t);
    const disputeId = await seedDispute(t, fixture);

    await claim(t, operatorId, disputeId);
    await claim(t, operatorId, disputeId);

    expect(await creatorNotifications(t, fixture.creatorId)).toHaveLength(1);
  });

  test("notifies a company member who is both opener and opportunity owner once", async () => {
    const t = convexTest(schema, modules);
    const { fixture, operatorId } = await seedParties(t);
    const disputeId = await seedDispute(t, fixture, {
      openedBy: fixture.membership.userId,
      openedByRole: "company",
      reason: "missingDisclosure",
      reviewerId: operatorId,
    });

    await resolve(t, operatorId, disputeId, {
      outcome: "denied",
      note: undefined,
    });

    const resolved = {
      type: "disputeResolved",
      title: `Tomoji denied the dispute on ${title}`,
      target: { kind: "dispute", disputeId },
    };
    expect(await memberNotifications(t, fixture.membership)).toEqual([resolved]);
    expect(await creatorNotifications(t, fixture.creatorId)).toEqual([resolved]);
  });

  test("resolving tells both sides the outcome and note, but no operators", async () => {
    const t = convexTest(schema, modules);
    const { fixture, operatorId } = await seedParties(t);
    const otherOperatorId = await seedOperatorId(t, "other-operator");
    const disputeId = await seedDispute(t, fixture, { reviewerId: operatorId });

    await resolve(t, operatorId, disputeId, { outcome: "closed" });

    const ruled = {
      type: "disputeResolved",
      title: `Tomoji closed the dispute on ${title}`,
      body: "Paid over email on Oct 9.",
      target: { kind: "dispute", disputeId },
    };
    expect(await creatorNotifications(t, fixture.creatorId)).toEqual([ruled]);
    expect(await memberNotifications(t, fixture.membership)).toEqual([ruled]);
    expect(await notificationsForUser(t, operatorId)).toEqual([]);
    expect(await notificationsForUser(t, otherOperatorId)).toEqual([]);
  });

  test("sends nothing when the opportunity is missing", async () => {
    const t = convexTest(schema, modules);
    const { fixture, operatorId } = await seedParties(t);
    await t.run(async (ctx) => {
      const assignment = await ctx.db.get("assignments", fixture.assignmentId);
      if (assignment === null) throw new Error("expected seeded assignment");
      await ctx.db.delete("opportunities", assignment.opportunityId);
    });

    await open(t, fixture);

    expect(await storedDisputes(t)).toHaveLength(1);
    expect(await memberNotifications(t, fixture.membership)).toEqual([]);
    expect(await notificationsForUser(t, operatorId)).toEqual([]);
  });

  test("skips an opportunity owner who has left the company", async () => {
    const t = convexTest(schema, modules);
    const { fixture, operatorId } = await seedParties(t);
    await t.run(async (ctx) =>
      ctx.db.patch("companyUsers", fixture.membership._id, { isActive: false }),
    );

    await open(t, fixture);

    expect(await memberNotifications(t, fixture.membership)).toEqual([]);
    expect(await notificationsForUser(t, operatorId)).toHaveLength(1);
  });

  test("skips a company opener who has left the company", async () => {
    const t = convexTest(schema, modules);
    const { fixture, operatorId } = await seedParties(t);
    const teammate = await seedMembership(t, "teammate", "org_fixture");
    const disputeId = await seedDispute(t, fixture, {
      openedBy: teammate.membership.userId,
      openedByRole: "company",
      reason: "missingDisclosure",
    });
    await t.run(async (ctx) =>
      ctx.db.patch("companyUsers", teammate.membership._id, {
        isActive: false,
      }),
    );

    await claim(t, operatorId, disputeId);

    expect(await memberNotifications(t, teammate.membership)).toEqual([]);
    expect(await memberNotifications(t, fixture.membership)).toHaveLength(1);
    expect(await creatorNotifications(t, fixture.creatorId)).toHaveLength(1);
  });

  test("a refused resolve sends nothing", async () => {
    const t = convexTest(schema, modules);
    const { fixture, operatorId } = await seedParties(t);
    const disputeId = await seedDispute(t, fixture);

    await expectApiError(() => resolve(t, operatorId, disputeId), "forbidden");

    expect(await memberNotifications(t, fixture.membership)).toEqual([]);
    expect(await creatorNotifications(t, fixture.creatorId)).toEqual([]);
  });
});
