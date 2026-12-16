/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import type { FunctionArgs } from "convex/server";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import schema from "../schema";
import {
  expectApiError,
  seedAssignmentFixture,
  seedDispute,
  seedMembership,
  seedOperator,
  seedWrongOrgCaller,
  storedDisputes,
  type AssignmentFixture,
  type TestConvex,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

type CreateArgs = FunctionArgs<typeof api.disputes.create>;

function createArgs(fixture: AssignmentFixture, reason: CreateArgs["reason"]): CreateArgs {
  return {
    assignmentId: fixture.assignmentId,
    reason,
    description: "The video went live on Oct 1 and the fixed fee hasn't arrived.",
  };
}

const openList = {
  status: "open",
  paginationOpts: { numItems: 10, cursor: null },
} as const;

type Client = Pick<TestConvex, "mutation" | "query">;
type Caller = (t: TestConvex, fixture: AssignmentFixture) => Promise<Client>;

const openers: [string, Caller, "creator" | "company", CreateArgs["reason"]][] = [
  ["the creator", async (_t, fixture) => fixture.asCreator, "creator", "paymentNotReceived"],
  ["a company admin", async (_t, fixture) => fixture.asCompany, "company", "missingDisclosure"],
];

describe("disputes.create", () => {
  test.each(openers)("lets %s open a dispute", async (_who, caller, role, reason) => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t, {}, "admin");
    const client = await caller(t, fixture);

    const disputeId = await client.mutation(api.disputes.create, createArgs(fixture, reason));

    expect(await storedDisputes(t)).toMatchObject([{ _id: disputeId, openedByRole: role }]);
  });

  test("refuses a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);

    await expectApiError(
      () => t.mutation(api.disputes.create, createArgs(fixture, "other")),
      "not_authenticated",
    );
  });

  test("refuses an operator without writing", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const asOperator = await seedOperator(t, "dc-operator");

    await expectApiError(
      () => asOperator.mutation(api.disputes.create, createArgs(fixture, "payoutAmount")),
      "forbidden",
      "operator_cannot_open",
    );
    expect(await storedDisputes(t)).toEqual([]);
  });

  test("conceals another company's assignment without writing", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t, {}, "admin");
    const { asMember } = await seedMembership(t, "outsider", undefined, "admin");

    await expectApiError(
      () => asMember.mutation(api.disputes.create, createArgs(fixture, "missingDisclosure")),
      "not_found",
    );
    expect(await storedDisputes(t)).toEqual([]);
  });

  test("refuses a company user whose token names an org they don't belong to", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const asWrongOrg = await seedWrongOrgCaller(t);

    await expectApiError(
      () => asWrongOrg.mutation(api.disputes.create, createArgs(fixture, "missingDisclosure")),
      "forbidden",
    );
  });
});

describe("disputes.get", () => {
  test("hides who opened it from the creator, not from the company", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const disputeId = await seedDispute(t, fixture, {
      openedBy: fixture.membership.userId,
      openedByRole: "company",
      reason: "missingDisclosure",
    });

    const creatorView = await fixture.asCreator.query(api.disputes.get, {
      disputeId,
    });
    const companyView = await fixture.asCompany.query(api.disputes.get, {
      disputeId,
    });

    expect(creatorView).not.toHaveProperty("openedBy");
    expect(creatorView.openedByRole).toBe("company");
    expect(companyView.openedBy).toBe(fixture.membership.userId);
  });

  test("names the company for every side", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    await t.run(
      async (ctx) =>
        await ctx.db.patch("companies", fixture.membership.companyId, {
          name: "Cloudflare",
        }),
    );
    const disputeId = await seedDispute(t, fixture);
    const asOperator = await seedOperator(t, "dg-operator");

    for (const client of [fixture.asCreator, fixture.asCompany, asOperator]) {
      const view = await client.query(api.disputes.get, { disputeId });
      expect(view.companyName).toBe("Cloudflare");
    }
  });

  test("conceals another company's dispute", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const disputeId = await seedDispute(t, fixture);
    const { asMember } = await seedMembership(t, "outsider");

    await expectApiError(() => asMember.query(api.disputes.get, { disputeId }), "not_found");
  });
});

describe("disputes.list", () => {
  test("lists the caller's disputes and returns what get returns", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const disputeId = await seedDispute(t, fixture);
    const asOperator = await seedOperator(t, "dl-operator");

    for (const client of [fixture.asCreator, fixture.asCompany, asOperator]) {
      const { page } = await client.query(api.disputes.list, openList);
      expect(page).toEqual([await client.query(api.disputes.get, { disputeId })]);
    }
  });

  test("shows another company nothing", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    await seedDispute(t, fixture);
    const { asMember } = await seedMembership(t, "outsider");

    const { page } = await asMember.query(api.disputes.list, openList);

    expect(page).toEqual([]);
  });

  test("refuses a company user whose token names an org they don't belong to", async () => {
    const t = convexTest(schema, modules);
    const asWrongOrg = await seedWrongOrgCaller(t);

    await expectApiError(() => asWrongOrg.query(api.disputes.list, openList), "forbidden");
  });
});

describe("disputes.list contacts", () => {
  test("gives every side the creator's name, and only company users their email", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("users", fixture.creatorUserId, {
        firstName: "Linda",
        lastName: "Alvarez",
        email: "linda@example.com",
      });
    });
    await seedDispute(t, fixture);

    const { page } = await fixture.asCompany.query(api.disputes.list, openList);
    const { page: creatorPage } = await fixture.asCreator.query(api.disputes.list, openList);

    expect(page).toMatchObject([
      { creatorName: "Linda Alvarez", creatorEmail: "linda@example.com" },
    ]);
    expect(creatorPage[0]).toMatchObject({ creatorName: "Linda Alvarez" });
    expect(creatorPage[0]).not.toHaveProperty("creatorEmail");
  });

  test("gives every side the reviewer's email once claimed, and through resolution", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const asOperator = await seedOperator(t, "dn-operator");
    const disputeId = await seedDispute(t, fixture);

    const open = await fixture.asCompany.query(api.disputes.get, { disputeId });
    await asOperator.mutation(api.disputes.claim, { disputeId });
    const claimed = await fixture.asCreator.query(api.disputes.get, {
      disputeId,
    });
    await asOperator.mutation(api.disputes.resolve, {
      disputeId,
      outcome: "denied",
    });
    const resolved = await fixture.asCompany.query(api.disputes.get, {
      disputeId,
    });

    expect(open.reviewerEmail).toBeUndefined();
    expect(claimed.reviewerEmail).toBe("dn-operator@example.com");
    expect(resolved.reviewerEmail).toBe("dn-operator@example.com");
  });
});

describe("disputes.counts", () => {
  test("counts the company's open and resolved disputes", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    await seedDispute(t, fixture);
    await seedDispute(t, fixture);
    await seedDispute(
      t,
      fixture,
      {},
      {
        resolvedBy: fixture.creatorUserId,
        resolvedAt: Date.now(),
        outcome: "closed",
      },
    );
    const { asMember } = await seedMembership(t, "outsider");

    expect(await fixture.asCompany.query(api.disputes.counts, {})).toEqual({
      open: { value: 2, capped: false },
      resolved: { value: 1, capped: false },
    });
    expect(await asMember.query(api.disputes.counts, {})).toEqual({
      open: { value: 0, capped: false },
      resolved: { value: 0, capped: false },
    });
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    await expectApiError(() => fixture.asCreator.query(api.disputes.counts, {}), "forbidden");
  });
});

describe("disputes.claim", () => {
  test("makes the operator the reviewer and tells the company to act", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const disputeId = await seedDispute(t, fixture);
    const asOperator = await seedOperator(t, "dcl-operator");

    const view = await asOperator.mutation(api.disputes.claim, { disputeId });

    expect(view).toMatchObject({ status: "open", actionNeeded: true });
    expect(await fixture.asCompany.query(api.disputes.get, { disputeId })).toMatchObject({
      actionNeeded: true,
      reviewerEmail: "dcl-operator@example.com",
    });
  });

  test.each([
    ["a signed-out caller", async (t: TestConvex) => t, "not_authenticated"],
    ["the creator", async (_t: TestConvex, f: AssignmentFixture) => f.asCreator, "forbidden"],
    ["the company", async (_t: TestConvex, f: AssignmentFixture) => f.asCompany, "forbidden"],
  ] as const)("refuses %s without changing it", async (_who, caller, code) => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const disputeId = await seedDispute(t, fixture);
    const client = await caller(t, fixture);

    await expectApiError(() => client.mutation(api.disputes.claim, { disputeId }), code);
    expect((await storedDisputes(t))[0]).not.toHaveProperty("reviewerId");
  });
});

describe("disputes.resolve", () => {
  const result = { outcome: "approved", note: "Paid over email." } as const;

  test("lets the reviewer end it, and both sides see the result", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const disputeId = await seedDispute(t, fixture);
    const asOperator = await seedOperator(t, "dr-operator");
    await asOperator.mutation(api.disputes.claim, { disputeId });

    const view = await asOperator.mutation(api.disputes.resolve, {
      disputeId,
      ...result,
    });

    expect(view).toMatchObject({
      status: "resolved",
      actionNeeded: false,
      ...result,
    });
    for (const client of [fixture.asCreator, fixture.asCompany]) {
      expect(await client.query(api.disputes.get, { disputeId })).toMatchObject({
        status: "resolved",
        ...result,
      });
    }
  });

  test.each([
    ["a signed-out caller", async (t: TestConvex) => t, "not_authenticated"],
    ["the creator", async (_t: TestConvex, f: AssignmentFixture) => f.asCreator, "forbidden"],
    ["the company", async (_t: TestConvex, f: AssignmentFixture) => f.asCompany, "forbidden"],
    [
      "an operator who isn't the reviewer",
      async (t: TestConvex) => await seedOperator(t, "other"),
      "forbidden",
    ],
  ] as const)("refuses %s without changing it", async (_who, caller, code) => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const disputeId = await seedDispute(t, fixture);
    await (await seedOperator(t, "reviewer")).mutation(api.disputes.claim, { disputeId });
    const client = await caller(t, fixture);

    await expectApiError(
      () => client.mutation(api.disputes.resolve, { disputeId, ...result }),
      code,
    );
    expect((await storedDisputes(t))[0].status).toBe("open");
  });
});
