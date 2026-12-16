/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { companyContext } from "../lib/functions";
import { deactivateUser } from "../models/users";
import schema from "../schema";
import {
  expectApiError,
  opportunityArgs,
  seedAssignment,
  seedCreatorId,
  seedOperator,
  seedOpportunity,
  seedOneSubmission,
  seedUser,
  seedWrongOrgCaller,
  type TestConvex,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-27T12:00:00Z"));
});

afterEach(() => vi.useRealTimers());

describe("assignments.claim", () => {
  test("creates an assignment for the calling creator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "owner" });
    const asCreator = await seedUser(t, { subject: "creator" });

    const assignmentId = await asCreator.mutation(api.assignments.claim, {
      opportunityId: owner.opportunityId,
    });

    const creatorId = await seedCreatorId(t, "creator");
    const assignment = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));
    expect(assignment).toMatchObject({
      creatorId,
      opportunityId: owner.opportunityId,
      companyId: owner.membership.companyId,
      status: "termsPending",
    });
  });

  test("rejects a creator below the follower minimum or missing a skill", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "owner" },
      { skills: ["python"], minFollowerRange: "10k-50k" },
    );
    const asCreator = await seedUser(t, { subject: "creator" });
    const claim = () =>
      asCreator.mutation(api.assignments.claim, { opportunityId: owner.opportunityId });

    await expectApiError(claim, "invalid_state", "not_eligible");
    await asCreator.mutation(api.creators.update, { skills: ["python"] });
    await expectApiError(claim, "invalid_state", "not_eligible");
    await asCreator.mutation(api.creators.update, { followerRange: "10k-50k" });

    await expect(claim()).resolves.toBeDefined();
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "owner" });
    await expectApiError(
      () => t.mutation(api.assignments.claim, { opportunityId: owner.opportunityId }),
      "not_authenticated",
    );
  });

  test("rejects a company user", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "owner" });
    await expectApiError(
      () => owner.asCompany.mutation(api.assignments.claim, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "owner" });
    const asOperator = await seedOperator(t, "operator");
    await expectApiError(
      () => asOperator.mutation(api.assignments.claim, { opportunityId: owner.opportunityId }),
      "forbidden",
    );
  });

  test("rejects a deactivated creator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "owner" });
    const asCreator = await seedUser(t, { subject: "creator" });
    await t.run(async (ctx) => await deactivateUser(ctx, "creator"));
    await expectApiError(
      () => asCreator.mutation(api.assignments.claim, { opportunityId: owner.opportunityId }),
      "account_deactivated",
    );
  });

  test("does not let a creator claim on behalf of another creator", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "owner" });
    const asCreator = await seedUser(t, { subject: "creator" });
    const otherCreatorId = await seedCreatorId(t, "other_creator");
    const args = { opportunityId: owner.opportunityId, creatorId: otherCreatorId };
    await expect(asCreator.mutation(api.assignments.claim, args)).rejects.toThrow(
      "Unexpected field `creatorId`",
    );
  });
});

const firstPage = { numItems: 10, cursor: null };

/** Seeds an owned opportunity, a signed-in creator, and one assignment between them. */
async function seedDeal(t: TestConvex) {
  // An admin, so the shared deal fixture can reach admin-only routes like cancel.
  const owner = await seedOpportunity(t, { subject: "owner", role: "admin" });
  const asCreator = await seedUser(t, { subject: "creator" });
  const creatorId = await seedCreatorId(t, "creator");
  const assignmentId = await seedAssignment(t, {
    opportunityId: owner.opportunityId,
    creatorId,
  });
  return { owner, asCreator, creatorId, assignmentId };
}

describe("assignments.list", () => {
  test("lists the caller's company assignments", async () => {
    const t = convexTest(schema, modules);
    const { owner, assignmentId } = await seedDeal(t);
    await owner.asCompany.mutation(api.assignments.markProductAccessDelivered, {
      assignmentIds: [assignmentId],
    });
    const stored = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));

    const result = await owner.asCompany.query(api.assignments.list, {
      paginationOpts: firstPage,
    });

    expect(result.page).toStrictEqual([stored]);
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const { asCreator } = await seedDeal(t);
    await expectApiError(
      () => asCreator.query(api.assignments.list, { paginationOpts: firstPage }),
      "forbidden",
    );
  });

  test("rejects a forged organization claim", async () => {
    const t = convexTest(schema, modules);
    await seedDeal(t);
    const asWrongOrg = await seedWrongOrgCaller(t);
    await expectApiError(
      () => asWrongOrg.query(api.assignments.list, { paginationOpts: firstPage }),
      "forbidden",
    );
  });

  test("does not accept a company to list", async () => {
    const t = convexTest(schema, modules);
    const { owner } = await seedDeal(t);
    const args = { paginationOpts: firstPage, companyId: owner.membership.companyId };
    await expect(owner.asCompany.query(api.assignments.list, args)).rejects.toThrow(
      "Unexpected field `companyId`",
    );
  });
});

describe("assignments.exportCreatorsCsv", () => {
  test.each(["admin"] as const)("lets a company %s export assigned creators", async (role) => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "owner", role });
    const creatorId = await seedCreatorId(t, "creator");
    await seedUser(t, {
      subject: "creator",
      firstName: "Grace",
      lastName: "Hopper",
      email: "grace@example.com",
    });
    const assignmentId = await seedAssignment(t, {
      opportunityId: owner.opportunityId,
      creatorId,
    });

    const result = await owner.asCompany.query(api.assignments.exportCreatorsCsv, {
      opportunityId: owner.opportunityId,
      paginationOpts: firstPage,
    });

    expect(result.csv).toBe(
      "assignmentId,campaignId,opportunityId,status,name,email\r\n" +
        `"${assignmentId}","${owner.campaignId}","${owner.opportunityId}","termsPending","Grace Hopper","grace@example.com"\r\n`,
    );
    expect(result.fileName).toBe(`opportunity-${owner.opportunityId}-creators.csv`);
    expect(result.isDone).toBe(true);
    expect(typeof result.continueCursor).toBe("string");
    expect(result).not.toHaveProperty("page");
  });

  test.each(["opportunityId", "campaignId"] as const)(
    "returns a header-only export for an owned empty %s",
    async (scope) => {
      const t = convexTest(schema, modules);
      const owner = await seedOpportunity(t, { subject: "owner", role: "admin" });

      const result = await owner.asCompany.query(api.assignments.exportCreatorsCsv, {
        [scope]: owner[scope],
        paginationOpts: { numItems: 100, cursor: null },
      });

      expect(result.csv).toBe("assignmentId,campaignId,opportunityId,status,name,email\r\n");
      expect(result.fileName).toBe(
        `${scope === "campaignId" ? "campaign" : "opportunity"}-${owner[scope]}-creators.csv`,
      );
      expect(result.isDone).toBe(true);
      expect(result).not.toHaveProperty("page");
    },
  );

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const { owner } = await seedDeal(t);

    await expectApiError(
      () =>
        t.query(api.assignments.exportCreatorsCsv, {
          opportunityId: owner.opportunityId,
          paginationOpts: firstPage,
        }),
      "not_authenticated",
    );
  });

  test("rejects a creator, including the creator assigned to the opportunity", async () => {
    const t = convexTest(schema, modules);
    const { owner, asCreator } = await seedDeal(t);

    await expectApiError(
      () =>
        asCreator.query(api.assignments.exportCreatorsCsv, {
          opportunityId: owner.opportunityId,
          paginationOpts: firstPage,
        }),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const { owner } = await seedDeal(t);
    const asOperator = await seedOperator(t, "operator");

    await expectApiError(
      () =>
        asOperator.query(api.assignments.exportCreatorsCsv, {
          campaignId: owner.campaignId,
          paginationOpts: firstPage,
        }),
      "forbidden",
    );
  });

  test("rejects a forged organization claim", async () => {
    const t = convexTest(schema, modules);
    const { owner } = await seedDeal(t);
    const asWrongOrg = await seedWrongOrgCaller(t);

    await expectApiError(
      () =>
        asWrongOrg.query(api.assignments.exportCreatorsCsv, {
          opportunityId: owner.opportunityId,
          paginationOpts: firstPage,
        }),
      "forbidden",
    );
  });

  test("rejects a deactivated company user", async () => {
    const t = convexTest(schema, modules);
    const { owner } = await seedDeal(t);
    await t.run(async (ctx) => await deactivateUser(ctx, "owner"));

    await expectApiError(
      () =>
        owner.asCompany.query(api.assignments.exportCreatorsCsv, {
          opportunityId: owner.opportunityId,
          paginationOpts: firstPage,
        }),
      "account_deactivated",
    );
  });

  test("rejects a member of an inactive company", async () => {
    const t = convexTest(schema, modules);
    const { owner } = await seedDeal(t);
    await t.run(
      async (ctx) =>
        await ctx.db.patch("companies", owner.membership.companyId, { isActive: false }),
    );

    await expectApiError(
      () =>
        owner.asCompany.query(api.assignments.exportCreatorsCsv, {
          campaignId: owner.campaignId,
          paginationOpts: firstPage,
        }),
      "forbidden",
    );
  });

  test.each(["opportunityId", "campaignId"] as const)(
    "conceals another company's %s with or without assignments",
    async (scope) => {
      const t = convexTest(schema, modules);
      const owner = await seedOpportunity(t, { subject: "owner", role: "admin" });
      const other = await seedOpportunity(t, {
        subject: "other",
        orgId: "org_other",
        role: "admin",
      });
      const args = { [scope]: owner[scope], paginationOpts: firstPage };

      await expectApiError(
        () => other.asCompany.query(api.assignments.exportCreatorsCsv, args),
        "not_found",
      );

      const creatorId = await seedCreatorId(t, "creator");
      await seedAssignment(t, { opportunityId: owner.opportunityId, creatorId });

      await expectApiError(
        () => other.asCompany.query(api.assignments.exportCreatorsCsv, args),
        "not_found",
      );
    },
  );

  test.each(["opportunityId", "campaignId"] as const)(
    "returns not_found for a missing %s",
    async (scope) => {
      const t = convexTest(schema, modules);
      const owner = await seedOpportunity(t, { subject: "owner", role: "admin" });
      await t.run(async (ctx) => {
        if (scope === "opportunityId") {
          await ctx.db.delete("opportunities", owner.opportunityId);
        } else {
          await ctx.db.delete("campaigns", owner.campaignId);
        }
      });

      await expectApiError(
        () =>
          owner.asCompany.query(api.assignments.exportCreatorsCsv, {
            [scope]: owner[scope],
            paginationOpts: firstPage,
          }),
        "not_found",
      );
    },
  );

  test("requires exactly one opportunity or campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "owner", role: "admin" });

    for (const scope of [
      {},
      { opportunityId: owner.opportunityId, campaignId: owner.campaignId },
    ]) {
      await expectApiError(
        () =>
          owner.asCompany.query(api.assignments.exportCreatorsCsv, {
            ...scope,
            paginationOpts: firstPage,
          }),
        "invalid_state",
      );
    }
  });

  test.each([0, -1, 1.5, 101, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects an invalid export page size of %s",
    async (numItems) => {
      const t = convexTest(schema, modules);
      const owner = await seedOpportunity(t, { subject: "owner", role: "admin" });

      await expectApiError(
        () =>
          owner.asCompany.query(api.assignments.exportCreatorsCsv, {
            campaignId: owner.campaignId,
            paginationOpts: { numItems, cursor: null },
          }),
        "invalid_state",
      );
    },
  );

  test("rejects an endCursor so export pages cannot bypass the page-size bound", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "owner", role: "admin" });

    await expectApiError(
      () =>
        owner.asCompany.query(api.assignments.exportCreatorsCsv, {
          opportunityId: owner.opportunityId,
          paginationOpts: { ...firstPage, endCursor: "client-supplied-end" },
        }),
      "invalid_state",
    );
  });

  test("does not accept a company identity from the caller", async () => {
    const t = convexTest(schema, modules);
    const { owner } = await seedDeal(t);
    const args = {
      opportunityId: owner.opportunityId,
      companyId: owner.membership.companyId,
      paginationOpts: firstPage,
    };

    await expect(owner.asCompany.query(api.assignments.exportCreatorsCsv, args)).rejects.toThrow(
      "Unexpected field `companyId`",
    );
  });
});

describe("assignments.listMine", () => {
  test.each([
    {
      phase: "current",
      pendingStatus: "termsPending",
      deliveredStatus: "active",
      excludedStatus: "completed",
    },
    {
      phase: "past",
      pendingStatus: "cancelled",
      deliveredStatus: "completed",
      excludedStatus: "active",
    },
  ] as const)(
    "paginates $phase deliveries without exposing actors or changing assignment fields",
    async ({ phase, pendingStatus, deliveredStatus, excludedStatus }) => {
      const t = convexTest(schema, modules);
      const { owner, asCreator, creatorId, assignmentId: pendingId } = await seedDeal(t);
      await t.run(
        async (ctx) => await ctx.db.patch("assignments", pendingId, { status: pendingStatus }),
      );
      const deliveredOpportunityId = await owner.asCompany.mutation(
        api.opportunities.create,
        opportunityArgs(owner.campaignId),
      );
      const deliveredId = await seedAssignment(t, {
        opportunityId: deliveredOpportunityId,
        creatorId,
        status: deliveredStatus,
      });
      const excludedOpportunityId = await owner.asCompany.mutation(
        api.opportunities.create,
        opportunityArgs(owner.campaignId),
      );
      await seedAssignment(t, {
        opportunityId: excludedOpportunityId,
        creatorId,
        status: excludedStatus,
      });
      vi.setSystemTime(0);
      await owner.asCompany.mutation(api.assignments.markProductAccessDelivered, {
        assignmentIds: [deliveredId],
      });
      const expected = await t.run(async (ctx) =>
        Promise.all(
          [deliveredId, pendingId].map(async (id) => {
            const assignment = await ctx.db.get("assignments", id);
            const creatorFields = { ...assignment };
            delete creatorFields.productAccessDeliveredBy;
            return creatorFields;
          }),
        ),
      );

      const first = await asCreator.query(api.assignments.listMine, {
        phase,
        paginationOpts: { numItems: 1, cursor: null },
      });
      expect(first.isDone).toBe(false);
      expect(first.continueCursor).toEqual(expect.any(String));

      const assignments = [...first.page];
      let result = first;
      for (let pageNumber = 0; !result.isDone && pageNumber < 5; pageNumber++) {
        result = await asCreator.query(api.assignments.listMine, {
          phase,
          paginationOpts: { numItems: 1, cursor: result.continueCursor },
        });
        assignments.push(...result.page);
      }

      expect(result.isDone).toBe(true);
      expect(assignments).toStrictEqual(expected);
      expect(assignments[0].productAccessDeliveredAt).toBe(0);
      expect(assignments[1]).not.toHaveProperty("productAccessDeliveredAt");
      for (const assignment of assignments) {
        expect(assignment).not.toHaveProperty("productAccessDeliveredBy");
      }
    },
  );

  test("lists the calling creator's current assignments", async () => {
    const t = convexTest(schema, modules);
    const { asCreator, assignmentId } = await seedDeal(t);

    const result = await asCreator.query(api.assignments.listMine, {
      phase: "current",
      paginationOpts: firstPage,
    });

    expect(result.page.map((assignment) => assignment._id)).toEqual([assignmentId]);
  });

  test("rejects a company user", async () => {
    const t = convexTest(schema, modules);
    const { owner } = await seedDeal(t);
    await expectApiError(
      () =>
        owner.asCompany.query(api.assignments.listMine, {
          phase: "current",
          paginationOpts: firstPage,
        }),
      "forbidden",
    );
  });
});

describe("assignments.searchMine", () => {
  /** Seeds an opportunity under its own company, renamed to `companyName`. */
  async function seedNamedOpportunity(
    t: TestConvex,
    companyName: string,
    title = "Moisturizer launch video",
  ) {
    const slug = companyName.toLowerCase();
    const owner = await seedOpportunity(
      t,
      { subject: `owner_${slug}`, orgId: `org_${slug}` },
      { title },
    );
    await t.run(
      async (ctx) =>
        await ctx.db.patch("companies", owner.membership.companyId, {
          name: companyName,
        }),
    );
    return owner;
  }

  test("finds the caller's assignments by company name, newest first", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator" });
    const creatorId = await seedCreatorId(t, "creator");
    const clerk = await seedNamedOpportunity(t, "Clerk", "Auth walkthrough");
    const cloudflare = await seedNamedOpportunity(t, "Cloudflare", "Edge deploy demo");
    const vercel = await seedNamedOpportunity(t, "Vercel");
    const clerkId = await seedAssignment(t, {
      opportunityId: clerk.opportunityId,
      creatorId,
      status: "completed",
    });
    vi.advanceTimersByTime(1000);
    const cloudflareId = await seedAssignment(t, {
      opportunityId: cloudflare.opportunityId,
      creatorId,
      status: "active",
    });
    await seedAssignment(t, { opportunityId: vercel.opportunityId, creatorId });

    const result = await asCreator.query(api.assignments.searchMine, {
      search: " CL ",
    });

    expect(result).toStrictEqual([
      {
        assignmentId: cloudflareId,
        companyId: cloudflare.membership.companyId,
        companyName: "Cloudflare",
        opportunityTitle: "Edge deploy demo",
        deliverableTitle: "Launch video",
        status: "active",
      },
      {
        assignmentId: clerkId,
        companyId: clerk.membership.companyId,
        companyName: "Clerk",
        opportunityTitle: "Auth walkthrough",
        deliverableTitle: "Launch video",
        status: "completed",
      },
    ]);
  });

  test("also finds assignments by opportunity title", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator" });
    const creatorId = await seedCreatorId(t, "creator");
    const clerk = await seedNamedOpportunity(t, "Clerk", "Auth walkthrough");
    const vercel = await seedNamedOpportunity(t, "Vercel", "Edge deploy demo");
    await seedAssignment(t, { opportunityId: clerk.opportunityId, creatorId });
    const vercelId = await seedAssignment(t, { opportunityId: vercel.opportunityId, creatorId });

    const result = await asCreator.query(api.assignments.searchMine, { search: "deploy" });

    expect(result.map((option) => option.assignmentId)).toEqual([vercelId]);
  });

  test("includes the company's logo when it has one", async () => {
    const t = convexTest(schema, modules);
    const { owner, asCreator } = await seedDeal(t);
    const companyId = owner.membership.companyId;
    const logoId = await t.run(async (ctx) => {
      const mediaId = await ctx.db.insert("mediaUploads", {
        ownerUserId: owner.membership.userId,
        companyId,
        kind: "company-profile-picture",
        status: "complete",
        contentType: "image/png",
        stagingKey: "staging/company-profile-picture/test",
        permanentKey: "media/company-profile-picture/test",
        sizeBytes: 1024,
        grantExpiresAt: Date.now() + 60_000,
      });
      await ctx.db.patch("companies", companyId, { profilePictureMediaId: mediaId });
      return mediaId;
    });

    const [option] = await asCreator.query(api.assignments.searchMine, {});

    expect(option?.companyLogoMediaId).toBe(logoId);
  });

  test("narrows to one company", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator" });
    const creatorId = await seedCreatorId(t, "creator");
    const clerk = await seedNamedOpportunity(t, "Clerk", "Auth walkthrough");
    const vercel = await seedNamedOpportunity(t, "Vercel", "Clerk integration demo");
    const clerkId = await seedAssignment(t, { opportunityId: clerk.opportunityId, creatorId });
    await seedAssignment(t, { opportunityId: vercel.opportunityId, creatorId });

    const result = await asCreator.query(api.assignments.searchMine, {
      companyId: clerk.membership.companyId,
    });

    expect(result.map((option) => option.assignmentId)).toEqual([clerkId]);
  });

  test("lists every assignment when the search is omitted or blank", async () => {
    const t = convexTest(schema, modules);
    const { owner, asCreator, creatorId, assignmentId } = await seedDeal(t);
    vi.advanceTimersByTime(1000);
    const cancelledId = await seedAssignment(t, {
      opportunityId: owner.opportunityId,
      creatorId,
      status: "cancelled",
    });

    for (const args of [{}, { search: "   " }]) {
      const result = await asCreator.query(api.assignments.searchMine, args);
      expect(result.map((option) => option.assignmentId)).toEqual([cancelledId, assignmentId]);
    }
  });

  test("leaves out other creators' assignments", async () => {
    const t = convexTest(schema, modules);
    const { owner } = await seedDeal(t);
    const asOther = await seedUser(t, { subject: "other_creator" });
    const otherCreatorId = await seedCreatorId(t, "other_creator");
    const otherId = await seedAssignment(t, {
      opportunityId: owner.opportunityId,
      creatorId: otherCreatorId,
    });

    const result = await asOther.query(api.assignments.searchMine, {});

    expect(result.map((option) => option.assignmentId)).toEqual([otherId]);
  });

  test("returns at most 20 matches", async () => {
    const t = convexTest(schema, modules);
    const { owner, asCreator, creatorId } = await seedDeal(t);
    for (let i = 0; i < 21; i++) {
      await seedAssignment(t, {
        opportunityId: owner.opportunityId,
        creatorId,
      });
    }

    const result = await asCreator.query(api.assignments.searchMine, {});

    expect(result).toHaveLength(20);
  });

  test("rejects a company user", async () => {
    const t = convexTest(schema, modules);
    const { owner } = await seedDeal(t);
    await expectApiError(() => owner.asCompany.query(api.assignments.searchMine, {}), "forbidden");
  });
});

describe("assignments.searchForCompany", () => {
  /** Seeds a creator with a full name. */
  async function seedNamedCreator(t: TestConvex, subject: string, first: string, last: string) {
    const creatorId = await seedCreatorId(t, subject);
    await t.run(async (ctx) => {
      const creator = await ctx.db.get("creators", creatorId);
      await ctx.db.patch("users", creator!.userId, { firstName: first, lastName: last });
    });
    return creatorId;
  }

  test("finds the company's assignments by creator name, newest first", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "owner" }, { title: "Edge deploy demo" });
    const linda = await seedNamedCreator(t, "linda", "Linda", "Alvarez");
    const marcus = await seedNamedCreator(t, "marcus", "Marcus", "Lee");
    const completedId = await seedAssignment(t, {
      opportunityId: owner.opportunityId,
      creatorId: linda,
      status: "completed",
    });
    vi.advanceTimersByTime(1000);
    const activeId = await seedAssignment(t, {
      opportunityId: owner.opportunityId,
      creatorId: linda,
      status: "active",
    });
    await seedAssignment(t, { opportunityId: owner.opportunityId, creatorId: marcus });

    const result = await owner.asCompany.query(api.assignments.searchForCompany, {
      creatorName: " alv ",
    });

    expect(result).toStrictEqual([
      {
        assignmentId: activeId,
        creatorId: linda,
        creatorName: "Linda Alvarez",
        opportunityTitle: "Edge deploy demo",
        status: "active",
      },
      {
        assignmentId: completedId,
        creatorId: linda,
        creatorName: "Linda Alvarez",
        opportunityTitle: "Edge deploy demo",
        status: "completed",
      },
    ]);
  });

  test("lists every assignment when the search is omitted or blank", async () => {
    const t = convexTest(schema, modules);
    const { owner, creatorId, assignmentId } = await seedDeal(t);
    vi.advanceTimersByTime(1000);
    const cancelledId = await seedAssignment(t, {
      opportunityId: owner.opportunityId,
      creatorId,
      status: "cancelled",
    });

    for (const args of [{}, { creatorName: "   " }]) {
      const result = await owner.asCompany.query(api.assignments.searchForCompany, args);
      expect(result.map((option) => option.assignmentId)).toEqual([cancelledId, assignmentId]);
    }
  });

  test("leaves out other companies' assignments", async () => {
    const t = convexTest(schema, modules);
    await seedDeal(t);
    const other = await seedOpportunity(t, { subject: "other_owner", orgId: "org_other" });

    const result = await other.asCompany.query(api.assignments.searchForCompany, {});

    expect(result).toEqual([]);
  });

  test("returns at most 20 matches", async () => {
    const t = convexTest(schema, modules);
    const { owner, creatorId } = await seedDeal(t);
    for (let i = 0; i < 20; i++) {
      await seedAssignment(t, { opportunityId: owner.opportunityId, creatorId });
    }

    const result = await owner.asCompany.query(api.assignments.searchForCompany, {});

    expect(result).toHaveLength(20);
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const { asCreator } = await seedDeal(t);
    await expectApiError(() => asCreator.query(api.assignments.searchForCompany, {}), "forbidden");
  });
});

describe("assignments.get", () => {
  test("hides the delivery actor from the creator while preserving delivery at timestamp zero", async () => {
    const t = convexTest(schema, modules);
    const { owner, asCreator, assignmentId } = await seedDeal(t);
    const asOperator = await seedOperator(t, "operator");
    vi.setSystemTime(0);
    await owner.asCompany.mutation(api.assignments.markProductAccessDelivered, {
      assignmentIds: [assignmentId],
    });
    const stored = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));
    const creatorFields = { ...stored };
    delete creatorFields.productAccessDeliveredBy;

    const forCreator = await asCreator.query(api.assignments.get, { assignmentId });

    expect(forCreator).toStrictEqual(creatorFields);
    expect(forCreator.productAccessDeliveredAt).toBe(0);
    expect(forCreator).not.toHaveProperty("productAccessDeliveredBy");
    for (const caller of [owner.asCompany, asOperator]) {
      expect(await caller.query(api.assignments.get, { assignmentId })).toStrictEqual(stored);
    }
  });

  test("returns the assignment to its creator, its company, and an operator", async () => {
    const t = convexTest(schema, modules);
    const { owner, asCreator, assignmentId } = await seedDeal(t);
    const asOperator = await seedOperator(t, "operator");
    const stored = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));

    for (const caller of [asCreator, owner.asCompany, asOperator]) {
      const assignment = await caller.query(api.assignments.get, { assignmentId });
      expect(assignment).toStrictEqual(stored);
      expect(assignment).not.toHaveProperty("productAccessDeliveredAt");
      expect(assignment).not.toHaveProperty("productAccessDeliveredBy");
    }
  });

  test("conceals the assignment from another creator and another company", async () => {
    const t = convexTest(schema, modules);
    const { assignmentId } = await seedDeal(t);
    const asOtherCreator = await seedUser(t, { subject: "other_creator" });
    const other = await seedOpportunity(t, { subject: "other", orgId: "org_other", role: "admin" });

    for (const caller of [asOtherCreator, other.asCompany]) {
      await expectApiError(() => caller.query(api.assignments.get, { assignmentId }), "not_found");
    }
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const { assignmentId } = await seedDeal(t);
    await expectApiError(() => t.query(api.assignments.get, { assignmentId }), "not_authenticated");
  });

  test("rejects a forged organization claim", async () => {
    const t = convexTest(schema, modules);
    const { assignmentId } = await seedDeal(t);
    const asWrongOrg = await seedWrongOrgCaller(t);
    await expectApiError(
      () => asWrongOrg.query(api.assignments.get, { assignmentId }),
      "forbidden",
    );
  });
});

describe("assignments.acceptTerms", () => {
  test.each([false, true])(
    "activates the calling creator's assignment with delivered=%s while hiding the audit actor",
    async (delivered) => {
      const t = convexTest(schema, modules);
      const { owner, asCreator, assignmentId } = await seedDeal(t);
      if (delivered) {
        await owner.asCompany.mutation(api.assignments.markProductAccessDelivered, {
          assignmentIds: [assignmentId],
        });
      }
      const before = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));

      const result = await asCreator.mutation(api.assignments.acceptTerms, { assignmentId });

      const stored = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));
      expect(stored).toStrictEqual({
        ...before,
        status: "active",
      });
      // toCreatorAssignment omits the audit actor.
      const creatorFields = { ...stored };
      delete creatorFields.productAccessDeliveredBy;
      expect(result).toStrictEqual(creatorFields);
      expect(result).not.toHaveProperty("productAccessDeliveredBy");
      if (!delivered) expect(result).not.toHaveProperty("productAccessDeliveredAt");
    },
  );

  test("rejects a company user", async () => {
    const t = convexTest(schema, modules);
    const { owner, assignmentId } = await seedDeal(t);
    await expectApiError(
      () => owner.asCompany.mutation(api.assignments.acceptTerms, { assignmentId }),
      "forbidden",
    );
  });

  test("conceals another creator's assignment", async () => {
    const t = convexTest(schema, modules);
    const { assignmentId } = await seedDeal(t);
    const asOtherCreator = await seedUser(t, { subject: "other_creator" });
    await expectApiError(
      () => asOtherCreator.mutation(api.assignments.acceptTerms, { assignmentId }),
      "not_found",
    );
  });
});

describe("assignments.declineTerms", () => {
  test.each([false, true])(
    "cancels the calling creator's assignment with delivered=%s while hiding the audit actor",
    async (delivered) => {
      const t = convexTest(schema, modules);
      const { owner, asCreator, assignmentId } = await seedDeal(t);
      if (delivered) {
        await owner.asCompany.mutation(api.assignments.markProductAccessDelivered, {
          assignmentIds: [assignmentId],
        });
      }
      const before = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));

      const result = await asCreator.mutation(api.assignments.declineTerms, { assignmentId });

      const stored = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));
      expect(stored).toStrictEqual({ ...before, status: "cancelled", cancelledAt: Date.now() });
      const creatorFields = { ...stored };
      delete creatorFields.productAccessDeliveredBy;
      expect(result).toStrictEqual(creatorFields);
      expect(result).not.toHaveProperty("productAccessDeliveredBy");
      if (!delivered) expect(result).not.toHaveProperty("productAccessDeliveredAt");
    },
  );

  test("rejects a company user", async () => {
    const t = convexTest(schema, modules);
    const { owner, assignmentId } = await seedDeal(t);
    await expectApiError(
      () => owner.asCompany.mutation(api.assignments.declineTerms, { assignmentId }),
      "forbidden",
    );
  });
});

describe("assignments.cancel", () => {
  test("lets a company admin cancel a termsPending assignment", async () => {
    const t = convexTest(schema, modules);
    const { owner, assignmentId } = await seedDeal(t);
    await owner.asCompany.mutation(api.assignments.markProductAccessDelivered, {
      assignmentIds: [assignmentId],
    });
    const before = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));

    const result = await owner.asCompany.mutation(api.assignments.cancel, { assignmentId });

    expect(result).toStrictEqual({ ...before, status: "cancelled", cancelledAt: Date.now() });
    expect(result).toStrictEqual(
      await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId)),
    );
  });

  test("rejects a creator", async () => {
    const t = convexTest(schema, modules);
    const { asCreator, assignmentId } = await seedDeal(t);
    await expectApiError(
      () => asCreator.mutation(api.assignments.cancel, { assignmentId }),
      "forbidden",
    );
  });

  test("conceals another company's assignment", async () => {
    const t = convexTest(schema, modules);
    const { assignmentId } = await seedDeal(t);
    const other = await seedOpportunity(t, { subject: "other", orgId: "org_other", role: "admin" });
    await expectApiError(
      () => other.asCompany.mutation(api.assignments.cancel, { assignmentId }),
      "not_found",
    );
  });

  test("rejects a forged organization claim", async () => {
    const t = convexTest(schema, modules);
    const { assignmentId } = await seedDeal(t);
    const asWrongOrg = await seedWrongOrgCaller(t);
    await expectApiError(
      () => asWrongOrg.mutation(api.assignments.cancel, { assignmentId }),
      "forbidden",
    );
  });
});

describe("assignments.markProductAccessDelivered", () => {
  test.each(["admin", "member"] as const)(
    "lets a company %s mark a teammate's assignment with the caller's audit identity",
    async (role) => {
      const t = convexTest(schema, modules);
      const { assignmentId } = await seedDeal(t);
      const asTeammate = await seedUser(t, {
        subject: "delivery-teammate",
        org: { id: "org_acme", role },
      });
      const { membership } = await asTeammate.run(async (ctx) => await companyContext(ctx));
      const before = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));

      const result = await asTeammate.mutation(api.assignments.markProductAccessDelivered, {
        assignmentIds: [assignmentId],
      });

      const stored = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));
      expect(stored).toStrictEqual({
        ...before,
        productAccessDeliveredAt: Date.now(),
        productAccessDeliveredBy: membership._id,
      });
      expect(result).toStrictEqual([stored]);
    },
  );

  test.each([
    { caller: "signed-out", code: "not_authenticated" },
    { caller: "creator", code: "forbidden" },
    { caller: "operator", code: "forbidden" },
    { caller: "wrong-org", code: "forbidden" },
    { caller: "deactivated", code: "account_deactivated" },
    { caller: "deleted-membership", code: "forbidden" },
  ] as const)(
    "rejects a $caller caller without changing the assignment",
    async ({ caller, code }) => {
      const t = convexTest(schema, modules);
      const { owner, asCreator, assignmentId } = await seedDeal(t);
      const before = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));
      let asCaller = owner.asCompany;
      switch (caller) {
        case "signed-out":
          asCaller = t;
          break;
        case "creator":
          asCaller = asCreator;
          break;
        case "operator":
          asCaller = await seedOperator(t, "operator");
          break;
        case "wrong-org":
          asCaller = await seedWrongOrgCaller(t);
          break;
        case "deactivated":
          await t.run(async (ctx) => await deactivateUser(ctx, "owner"));
          break;
        case "deleted-membership":
          await t.run(async (ctx) => await ctx.db.delete("companyUsers", owner.membership._id));
          break;
      }

      await expectApiError(
        () =>
          asCaller.mutation(api.assignments.markProductAccessDelivered, {
            assignmentIds: [assignmentId],
          }),
        code,
      );

      expect(
        await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId)),
      ).toStrictEqual(before);
    },
  );

  test.each(["companyId", "productAccessDeliveredBy", "productAccessDeliveredAt"] as const)(
    "rejects a client-supplied %s without marking delivery",
    async (field) => {
      const t = convexTest(schema, modules);
      const { owner, assignmentId } = await seedDeal(t);
      const before = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));
      const forbiddenFields = {
        companyId: owner.membership.companyId,
        productAccessDeliveredBy: owner.membership._id,
        productAccessDeliveredAt: Date.now() - 60_000,
      };
      const args = { assignmentIds: [assignmentId], [field]: forbiddenFields[field] };

      await expect(
        owner.asCompany.mutation(api.assignments.markProductAccessDelivered, args),
      ).rejects.toThrow(`Unexpected field \`${field}\``);

      expect(
        await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId)),
      ).toStrictEqual(before);
    },
  );

  test("conceals a foreign assignment and leaves the entire batch unchanged", async () => {
    const t = convexTest(schema, modules);
    const { owner, creatorId, assignmentId } = await seedDeal(t);
    const other = await seedOpportunity(t, { subject: "other", orgId: "org_other", role: "admin" });
    const foreignId = await seedAssignment(t, { opportunityId: other.opportunityId, creatorId });
    const assignmentIds = [assignmentId, foreignId];
    const before = await t.run(async (ctx) =>
      Promise.all(assignmentIds.map((id) => ctx.db.get("assignments", id))),
    );

    await expectApiError(
      () => owner.asCompany.mutation(api.assignments.markProductAccessDelivered, { assignmentIds }),
      "not_found",
    );

    expect(
      await t.run(async (ctx) =>
        Promise.all(assignmentIds.map((id) => ctx.db.get("assignments", id))),
      ),
    ).toStrictEqual(before);
  });

  test("returns bulk results in deduplicated order and preserves the original delivery on retry", async () => {
    const t = convexTest(schema, modules);
    const { owner, assignmentId } = await seedDeal(t);
    const secondCreatorId = await seedCreatorId(t, "second-creator");
    const secondId = await seedAssignment(t, {
      opportunityId: owner.opportunityId,
      creatorId: secondCreatorId,
    });
    const assignmentIds = [secondId, assignmentId, secondId];

    const result = await owner.asCompany.mutation(api.assignments.markProductAccessDelivered, {
      assignmentIds,
    });

    expect(result.map((assignment) => assignment._id)).toEqual([secondId, assignmentId]);
    for (const assignment of result) {
      expect(assignment).toMatchObject({
        productAccessDeliveredAt: Date.now(),
        productAccessDeliveredBy: owner.membership._id,
      });
    }
    const asTeammate = await seedUser(t, {
      subject: "retry-teammate",
      org: { id: "org_acme", role: "admin" },
    });
    vi.setSystemTime(Date.now() + 60_000);

    const retried = await asTeammate.mutation(api.assignments.markProductAccessDelivered, {
      assignmentIds,
    });

    expect(retried).toStrictEqual(result);
    expect(
      await t.run(async (ctx) =>
        Promise.all([secondId, assignmentId].map((id) => ctx.db.get("assignments", id))),
      ),
    ).toStrictEqual(result);
  });
});

describe("assignments.complete", () => {
  test("completes an active assignment for server-side callers", async () => {
    const t = convexTest(schema, modules);
    const { assignmentId } = await seedDeal(t);
    await t.run(
      async (ctx) => await ctx.db.patch("assignments", assignmentId, { status: "active" }),
    );

    const result = await t.mutation(internal.assignments.complete, { assignmentId });

    expect(result.status).toBe("completed");
  });
});

describe("creator assignment workspace", () => {
  test("keeps completed work and its brief visible after an opportunity closes", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "workspace-owner" });
    const asCreator = await seedUser(t, { subject: "workspace-creator" });
    const creatorId = await seedCreatorId(t, "workspace-creator");
    const assignmentId = await seedAssignment(t, {
      opportunityId: owner.opportunityId,
      creatorId,
    });
    await t.run(async (ctx) => {
      await ctx.db.patch("opportunities", owner.opportunityId, {
        status: "closed",
      });
      await ctx.db.patch("assignments", assignmentId, { status: "completed" });
    });

    const past = await asCreator.query(api.assignments.listMineSummaries, {
      phase: "past",
      paginationOpts: { numItems: 12, cursor: null },
    });
    const details = await asCreator.query(api.assignments.getMineDetails, {
      assignmentId,
    });

    expect(past.page).toEqual([
      expect.objectContaining({
        _id: assignmentId,
        status: "completed",
        title: expect.any(String),
      }),
    ]);
    const filtered = await asCreator.query(api.assignments.listMineSummaries, {
      phase: "past",
      opportunityIds: [owner.opportunityId],
      paginationOpts: { numItems: 12, cursor: null },
    });
    expect(filtered.page.map((row) => row._id)).toEqual([assignmentId]);
    expect(details).toMatchObject({
      assignment: { _id: assignmentId, status: "completed" },
      brief: { description: expect.any(String) },
    });
  });

  test("updates tab counts and moves a draft into changes needed after review", async () => {
    const t = convexTest(schema, modules);
    const { fixture, submissionId } = await seedOneSubmission(t);
    const initial = await fixture.asCreator.query(api.assignments.listMineFilterOptions, {});
    expect(initial.counts).toEqual({ notStarted: 0, review: 1, changesNeeded: 0, approved: 0 });

    await fixture.asCompany.mutation(api.submissions.review, {
      submissionId,
      review: { status: "changesRequested", reviewNote: "Add the sponsorship disclosure." },
    });

    const filters = await fixture.asCreator.query(api.assignments.listMineFilterOptions, {});
    const changes = await fixture.asCreator.query(api.assignments.listMineSummaries, {
      phase: "current",
      queue: "changesNeeded",
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(filters.counts).toEqual({ notStarted: 0, review: 0, changesNeeded: 1, approved: 0 });
    expect(changes.page).toMatchObject([
      {
        _id: fixture.assignmentId,
        next: { id: fixture.deliverableId, status: "changesRequested" },
      },
    ]);
  });

  test("orders filter options by assignment creation across statuses", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "filter-creator" });
    const creatorId = await seedCreatorId(t, "filter-creator");
    const older = await seedOpportunity(
      t,
      { subject: "older-filter-owner" },
      { title: "An older assignment" },
    );
    const newer = await seedOpportunity(
      t,
      { subject: "newer-filter-owner" },
      { title: "A newer assignment" },
    );
    await seedAssignment(t, { opportunityId: older.opportunityId, creatorId, status: "active" });
    vi.setSystemTime(Date.now() + 60_000);
    await seedAssignment(t, {
      opportunityId: newer.opportunityId,
      creatorId,
      status: "termsPending",
    });

    const filters = await asCreator.query(api.assignments.listMineFilterOptions, {});

    expect(filters.opportunities.map(({ id }) => id)).toEqual([
      newer.opportunityId,
      older.opportunityId,
    ]);
  });

  test("returns the same unavailable result for malformed IDs and another creator's assignment", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, {
      subject: "private-workspace-owner",
    });
    const creatorId = await seedCreatorId(t, "private-workspace-creator");
    const assignmentId = await seedAssignment(t, {
      opportunityId: owner.opportunityId,
      creatorId,
    });
    const asOther = await seedUser(t, { subject: "private-workspace-other" });

    expect(await asOther.query(api.assignments.getMineDetails, { assignmentId })).toBeNull();
    expect(
      await asOther.query(api.assignments.getMineDetails, {
        assignmentId: "invalid",
      }),
    ).toBeNull();
  });
});
