/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import type { Doc, Id } from "../_generated/dataModel";
import {
  deliverableArgs,
  expectApiError,
  seedAssignment,
  seedAssignmentFixture,
  seedCreatorId,
  seedDeliverable,
  seedOperator,
  seedOpportunity,
  seedSubmission,
  seedUser,
  workosIdentity,
  type AssignmentFixture,
  type TestConvex,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-27T12:00:00Z"));
});

afterEach(() => vi.useRealTimers());

describe("deliverables routes", () => {
  test("a company member adds, edits, lists, and removes deliverables", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "route_member", role: "member" });
    const { opportunityId } = owner;

    const deliverableId = await owner.asCompany.mutation(api.deliverables.create, {
      opportunityId,
      ...deliverableArgs({ title: "Follow-up thread" }),
    });
    const updated = await owner.asCompany.mutation(api.deliverables.update, {
      deliverableId,
      description: "Three posts on your results after two weeks.",
    });
    expect(updated).toMatchObject({
      _id: deliverableId,
      title: "Follow-up thread",
      description: "Three posts on your results after two weeks.",
      createdBy: owner.membership._id,
    });

    const listed = await owner.asCompany.query(api.deliverables.list, { opportunityId });
    expect(listed.map((row) => row.title)).toEqual(["Launch video", "Follow-up thread"]);

    expect(await owner.asCompany.mutation(api.deliverables.remove, { deliverableId })).toBeNull();
    expect(await owner.asCompany.query(api.deliverables.list, { opportunityId })).toHaveLength(1);
  });

  test("creators and operators can't change deliverables", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "route_owner" });
    const [deliverable] = await owner.asCompany.query(api.deliverables.list, {
      opportunityId: owner.opportunityId,
    });
    await seedCreatorId(t, "route_creator");
    const asCreator = t.withIdentity(workosIdentity({ subject: "route_creator" }));
    const asOperator = await seedOperator(t, "route_operator");

    for (const caller of [asCreator, asOperator]) {
      await expectApiError(
        () =>
          caller.mutation(api.deliverables.create, {
            opportunityId: owner.opportunityId,
            ...deliverableArgs(),
          }),
        "forbidden",
      );
      await expectApiError(
        () => caller.mutation(api.deliverables.update, { deliverableId: deliverable._id }),
        "forbidden",
      );
      await expectApiError(
        () => caller.mutation(api.deliverables.remove, { deliverableId: deliverable._id }),
        "forbidden",
      );
    }
  });

  test("list requires sign-in and hides other companies' opportunities", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "list_route_owner", orgId: "org_owner" });
    const asOther = await seedUser(t, { subject: "list_route_other", org: { id: "org_other" } });

    await expectApiError(
      () => t.query(api.deliverables.list, { opportunityId: owner.opportunityId }),
      "not_authenticated",
    );
    await expectApiError(
      () => asOther.query(api.deliverables.list, { opportunityId: owner.opportunityId }),
      "not_found",
    );
  });

  test("operators get the stored rows; creators get them without who created them", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "view_owner" });
    const stored = await owner.asCompany.query(api.deliverables.list, {
      opportunityId: owner.opportunityId,
    });
    const asOperator = await seedOperator(t, "view_operator");
    await seedCreatorId(t, "view_creator");
    const asCreator = t.withIdentity(workosIdentity({ subject: "view_creator" }));

    expect(
      await asOperator.query(api.deliverables.list, { opportunityId: owner.opportunityId }),
    ).toEqual(stored);
    const creatorRows = await asCreator.query(api.deliverables.list, {
      opportunityId: owner.opportunityId,
    });
    expect(creatorRows).toHaveLength(1);
    expect(creatorRows[0]).not.toHaveProperty("createdBy");
  });
});

/**
 * Adds another creator's assignment to the fixture's opportunity and returns a
 * fixture-shaped handle so `seedSubmission` can draft against it.
 */
async function seedOtherCreator(
  t: TestConvex,
  fixture: AssignmentFixture,
  subject: string,
  status: Doc<"assignments">["status"],
): Promise<AssignmentFixture> {
  const creatorId = await seedCreatorId(t, subject);
  const assignment = await t.run(
    async (ctx) => await ctx.db.get("assignments", fixture.assignmentId),
  );
  if (assignment === null) throw new Error("expected seeded assignment");
  const assignmentId = await seedAssignment(t, {
    opportunityId: assignment.opportunityId,
    creatorId,
    status,
  });
  return { ...fixture, creatorId, assignmentId };
}

async function opportunityIdOf(t: TestConvex, fixture: AssignmentFixture) {
  return await t.run(async (ctx): Promise<Id<"opportunities">> => {
    const assignment = await ctx.db.get("assignments", fixture.assignmentId);
    if (assignment === null) throw new Error("expected seeded assignment");
    return assignment.opportunityId;
  });
}

describe("deliverables.submissionCounts", () => {
  test("reports no assignments and zero counts in list order", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "counts_empty_owner" });
    await owner.asCompany.mutation(api.deliverables.create, {
      opportunityId: owner.opportunityId,
      ...deliverableArgs({ title: "Follow-up thread" }),
    });
    const listed = await owner.asCompany.query(api.deliverables.list, {
      opportunityId: owner.opportunityId,
    });

    const result = await owner.asCompany.query(api.deliverables.submissionCounts, {
      opportunityId: owner.opportunityId,
    });

    expect(result).toEqual({
      hasAssignments: false,
      counts: listed.map((row) => ({
        deliverableId: row._id,
        count: 0,
        isCapped: false,
      })),
    });
  });

  test("counts a creator once per deliverable however many rounds they submit", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const secondDeliverableId = await seedDeliverable(t, fixture);
    await seedSubmission(t, fixture, "changesRequested");
    await seedSubmission(t, fixture, "pending");
    const opportunityId = await opportunityIdOf(t, fixture);

    const result = await fixture.asCompany.query(api.deliverables.submissionCounts, {
      opportunityId,
    });

    expect(result).toEqual({
      hasAssignments: true,
      counts: [
        { deliverableId: fixture.deliverableId, count: 1, isCapped: false },
        { deliverableId: secondDeliverableId, count: 0, isCapped: false },
      ],
    });
  });

  test("counts each creator who submitted for the same deliverable", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    await seedSubmission(t, fixture, "pending");
    const second = await seedOtherCreator(t, fixture, "counts_second_creator", "active");
    await seedSubmission(t, second, "approved");
    // A creator with an assignment but no draft adds nothing.
    await seedOtherCreator(t, fixture, "counts_idle_creator", "active");
    const opportunityId = await opportunityIdOf(t, fixture);

    const result = await fixture.asCompany.query(api.deliverables.submissionCounts, {
      opportunityId,
    });

    expect(result.counts).toEqual([
      { deliverableId: fixture.deliverableId, count: 2, isCapped: false },
    ]);
  });

  test("applies the Submissions tab filter, so the counts add up to its rows", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const secondDeliverableId = await seedDeliverable(t, fixture);
    await seedSubmission(t, fixture, "pending");
    // A pending draft on a cancelled assignment can no longer be reviewed.
    const cancelledPending = await seedOtherCreator(t, fixture, "counts_cancelled_a", "cancelled");
    await seedSubmission(t, cancelledPending, "pending");
    // A reviewed draft on a cancelled assignment stays visible.
    const cancelledApproved = await seedOtherCreator(t, fixture, "counts_cancelled_b", "cancelled");
    await seedSubmission(t, cancelledApproved, "approved");
    const other = await seedOtherCreator(t, fixture, "counts_active_c", "active");
    await seedSubmission(t, { ...other, deliverableId: secondDeliverableId }, "pending");
    const opportunityId = await opportunityIdOf(t, fixture);

    const { counts } = await fixture.asCompany.query(api.deliverables.submissionCounts, {
      opportunityId,
    });
    const queue = await fixture.asCompany.query(api.submissions.listOpportunityQueue, {
      opportunityId,
    });

    expect(counts).toEqual([
      { deliverableId: fixture.deliverableId, count: 2, isCapped: false },
      { deliverableId: secondDeliverableId, count: 1, isCapped: false },
    ]);
    expect(counts.reduce((sum, row) => sum + row.count, 0)).toBe(queue.rows.length);
  });

  test("hides another company's opportunity and rejects creators and operators", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, {
      subject: "counts_auth_owner",
      orgId: "org_owner",
    });
    const { opportunityId } = owner;
    const asOther = await seedUser(t, {
      subject: "counts_auth_other",
      org: { id: "org_other" },
    });
    await seedCreatorId(t, "counts_auth_creator");
    const asCreator = t.withIdentity(workosIdentity({ subject: "counts_auth_creator" }));
    const asOperator = await seedOperator(t, "counts_auth_operator");

    await expectApiError(
      () => asOther.query(api.deliverables.submissionCounts, { opportunityId }),
      "not_found",
    );
    for (const caller of [asCreator, asOperator]) {
      await expectApiError(
        () => caller.query(api.deliverables.submissionCounts, { opportunityId }),
        "forbidden",
      );
    }
  });
});
