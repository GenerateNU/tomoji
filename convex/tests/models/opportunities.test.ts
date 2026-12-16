/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Doc, Id } from "../../_generated/dataModel";
import {
  closeOpportunity,
  closeExpiredOpportunities,
  createOpportunity,
  discoverOpportunities,
  getOpportunityView,
  listOpportunities,
  pauseOpportunity,
  publishOpportunity,
  removeOpportunity,
  requireOpportunity,
  resumeOpportunity,
  updateOpportunity,
} from "../../models/opportunities";
import { authedContext } from "../../lib/functions";
import { APPLICATION_SWEEP_BATCH } from "../../models/applications";
import { LANGUAGES, MAX_LANGUAGES } from "../../models/languages";
import { MAX_NICHES, NICHES } from "../../models/niches";
import { MAX_SKILLS, SKILLS } from "../../models/skills";
import schema from "../../schema";
import {
  creatorNotifications,
  deliverableArgs,
  expectApiError,
  memberNotifications,
  opportunityArgs,
  withoutDeliverables,
  readOpportunityHistory,
  readOpportunitySelections,
  seedCampaign,
  seedCreatorId,
  seedOpportunity,
  seedOpportunityHistory,
  seedUser,
  type TestConvex,
} from "../helpers";

const modules = import.meta.glob("../../**/*.ts");

test("company lifecycle writes reject a mismatched parent owner without changing the opportunity", async () => {
  const t = convexTest(schema, modules);
  const owner = await seedOpportunity(
    t,
    { subject: "guard_owner", orgId: "org_guard" },
    { status: "draft" },
  );
  const other = await seedCampaign(t, { subject: "guard_other", orgId: "org_guard_other" });
  await t.run((ctx) =>
    ctx.db.patch("campaigns", owner.campaignId, { companyId: other.membership.companyId }),
  );
  const before = await t.run((ctx) => ctx.db.get("opportunities", owner.opportunityId));
  const error = { data: { code: "not_found", resource: "opportunity" } };
  await expect(
    t.run((ctx) => publishOpportunity(ctx, owner.membership, owner.opportunityId)),
  ).rejects.toMatchObject(error);
  await expect(
    t.run((ctx) => removeOpportunity(ctx, owner.membership, owner.opportunityId)),
  ).rejects.toMatchObject(error);
  await expect(
    t.run((ctx) =>
      updateOpportunity(ctx, owner.membership, owner.opportunityId, { title: "Changed" }),
    ),
  ).rejects.toMatchObject(error);
  expect(await t.run((ctx) => ctx.db.get("opportunities", owner.opportunityId))).toEqual(before);
});

test("company lifecycle writes reject a missing company without changing the opportunity", async () => {
  const t = convexTest(schema, modules);
  const owner = await seedOpportunity(
    t,
    { subject: "guard_missing", orgId: "org_missing_guard" },
    { status: "draft" },
  );
  await t.run((ctx) => ctx.db.delete("companies", owner.membership.companyId));
  const before = await t.run((ctx) => ctx.db.get("opportunities", owner.opportunityId));
  const error = { data: { code: "not_found", resource: "opportunity" } };
  await expect(
    t.run((ctx) => publishOpportunity(ctx, owner.membership, owner.opportunityId)),
  ).rejects.toMatchObject(error);
  await expect(
    t.run((ctx) => removeOpportunity(ctx, owner.membership, owner.opportunityId)),
  ).rejects.toMatchObject(error);
  await expect(
    t.run((ctx) =>
      updateOpportunity(ctx, owner.membership, owner.opportunityId, { title: "Changed" }),
    ),
  ).rejects.toMatchObject(error);
  expect(await t.run((ctx) => ctx.db.get("opportunities", owner.opportunityId))).toEqual(before);
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-27T12:00:00Z"));
});

afterEach(() => vi.useRealTimers());

describe("closeOpportunity", () => {
  test("closes a paused opportunity even when its campaign is closed", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" });
    await t.run(async (ctx) => {
      await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" });
      await ctx.db.patch("campaigns", owner.campaignId, { status: "closed" });
    });
    const result = await t.run(
      async (ctx) => await closeOpportunity(ctx, owner.membership, owner.opportunityId),
    );
    expect(result.status).toBe("closed");
  });

  test("repeated close calls return the unchanged closed document", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" });
    const first = await t.run(
      async (ctx) => await closeOpportunity(ctx, owner.membership, owner.opportunityId),
    );
    const second = await t.run(
      async (ctx) => await closeOpportunity(ctx, owner.membership, owner.opportunityId),
    );
    expect(second).toEqual(first);
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(first);
  });

  test("rejects a draft without modifying it", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" }, { status: "draft" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await closeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("conceals a missing opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" });
    await t.run(async (ctx) => await ctx.db.delete("opportunities", owner.opportunityId));
    await expectApiError(
      () =>
        t.run(async (ctx) => await closeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "not_found",
    );
  });

  test("conceals an inactive company", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("companies", owner.membership.companyId, { isActive: false }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await closeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "not_found",
    );
  });

  test("closes an open opportunity without changing its brief or campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" });
    const history = await seedOpportunityHistory(t, owner.opportunityId);
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    const campaign = await t.run(async (ctx) => await ctx.db.get("campaigns", owner.campaignId));

    const result = await t.run(
      async (ctx) => await closeOpportunity(ctx, owner.membership, owner.opportunityId),
    );

    expect(result).toEqual({ ...before, status: "closed" });
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(result);
    expect(await t.run(async (ctx) => await ctx.db.get("campaigns", owner.campaignId))).toEqual(
      campaign,
    );
    expect(await readOpportunityHistory(t, owner.opportunityId)).toEqual(history);
  });
});

describe("closeExpiredOpportunities", () => {
  test("is safe to rerun after closing an expired opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "deadline_owner" });
    vi.advanceTimersByTime(86_400_000);
    expect((await t.run(async (ctx) => await closeExpiredOpportunities(ctx))).hasMore).toBe(false);
    const first = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    expect((await t.run(async (ctx) => await closeExpiredOpportunities(ctx))).hasMore).toBe(false);
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(first);
    expect(first).toMatchObject({ status: "closed" });
  });

  test("honors an extended deadline instead of closing from an old schedule", async () => {
    const t = convexTest(schema, modules);
    const deadline = Date.now() + 1_800_000;
    const owner = await seedOpportunity(t, { subject: "deadline_owner" }, { deadline });
    const updated = await t.run(
      async (ctx) =>
        await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
          deadline: deadline + 1_800_000,
        }),
    );
    vi.setSystemTime(deadline);
    expect((await t.run(async (ctx) => await closeExpiredOpportunities(ctx))).hasMore).toBe(false);
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual({ ...updated, niches: undefined, skills: undefined, languages: undefined });
  });

  test("closes expired open and paused opportunities but preserves drafts and future deadlines", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "deadline_owner" },
      { deadline: Date.now() + 1_800_000 },
    );
    const history = await seedOpportunityHistory(t, owner.opportunityId);
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    const ids = await t.run(async (ctx) => {
      const paused = await createOpportunity(
        ctx,
        owner.membership,
        opportunityArgs(owner.campaignId, { deadline: Date.now() + 1_800_000 }),
      );
      await ctx.db.patch("opportunities", paused, { status: "paused" });
      const draft = await createOpportunity(
        ctx,
        owner.membership,
        opportunityArgs(owner.campaignId, { status: "draft", deadline: Date.now() - 1_800_000 }),
      );
      const future = await createOpportunity(
        ctx,
        owner.membership,
        opportunityArgs(owner.campaignId),
      );
      return { paused, draft, future };
    });
    vi.advanceTimersByTime(1_800_000);

    expect((await t.run(async (ctx) => await closeExpiredOpportunities(ctx))).hasMore).toBe(false);

    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ status: "closed" });
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual({ ...before, status: "closed" });
    expect(await readOpportunityHistory(t, owner.opportunityId)).toEqual(history);
    expect(await t.run(async (ctx) => await ctx.db.get("opportunities", ids.paused))).toMatchObject(
      { status: "closed" },
    );
    expect(await t.run(async (ctx) => await ctx.db.get("opportunities", ids.draft))).toMatchObject({
      status: "draft",
    });
    expect(await t.run(async (ctx) => await ctx.db.get("opportunities", ids.future))).toMatchObject(
      { status: "open" },
    );
  });
});

describe("pauseOpportunity", () => {
  test("rejects a draft", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_owner" }, { status: "draft" });
    await expectApiError(
      () =>
        t.run(async (ctx) => await pauseOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("rejects an already paused opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await pauseOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("rejects a closed opportunity without reopening it", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "closed" }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await pauseOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ status: "closed" });
  });

  test("can independently pause an opportunity under a paused campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("campaigns", owner.campaignId, { status: "paused" }),
    );
    const result = await t.run(
      async (ctx) => await pauseOpportunity(ctx, owner.membership, owner.opportunityId),
    );
    expect(result.status).toBe("paused");
    expect(
      await t.run(async (ctx) => await ctx.db.get("campaigns", owner.campaignId)),
    ).toMatchObject({ status: "paused" });
  });

  test("rejects a closed campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("campaigns", owner.campaignId, { status: "closed" }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await pauseOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("conceals a missing opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_owner" });
    await t.run(async (ctx) => await ctx.db.delete("opportunities", owner.opportunityId));
    await expectApiError(
      () =>
        t.run(async (ctx) => await pauseOpportunity(ctx, owner.membership, owner.opportunityId)),
      "not_found",
    );
  });

  test("conceals an inactive company", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_owner" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("companies", owner.membership.companyId, { isActive: false }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await pauseOpportunity(ctx, owner.membership, owner.opportunityId)),
      "not_found",
    );
  });

  test("pauses an open opportunity without changing its brief or campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "pause_owner" });
    const creatorId = await seedCreatorId(t, "pause_creator");
    const history = await t.run(async (ctx) => {
      const applicationId = await ctx.db.insert("applications", {
        opportunityId: owner.opportunityId,
        creatorId,
        companyId: owner.membership.companyId,
        note: "Interested",
        status: "offered",
        statusLastUpdatedAt: Date.now(),
        offerExpiresAt: Date.now() + 60_000,
      });
      const assignmentId = await ctx.db.insert("assignments", {
        opportunityId: owner.opportunityId,
        creatorId,
        companyId: owner.membership.companyId,
        campaignId: owner.campaignId,
        fixedFeeCents: 20_000,
        cpmRateCents: 700,
        paymentCapCents: 40_000,
        usesAiReview: false,
        status: "active",
      });
      await ctx.db.patch("opportunities", owner.opportunityId, { numFilledSlots: 1 });
      return {
        application: await ctx.db.get("applications", applicationId),
        assignment: await ctx.db.get("assignments", assignmentId),
        applicationId,
        assignmentId,
      };
    });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    const campaign = await t.run(async (ctx) => await ctx.db.get("campaigns", owner.campaignId));

    const result = await t.run(
      async (ctx) => await pauseOpportunity(ctx, owner.membership, owner.opportunityId),
    );

    expect(result).toEqual({ ...before, status: "paused" });
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(result);
    expect(await t.run(async (ctx) => await ctx.db.get("campaigns", owner.campaignId))).toEqual(
      campaign,
    );
    expect(
      await t.run(async (ctx) => ({
        application: await ctx.db.get("applications", history.applicationId),
        assignment: await ctx.db.get("assignments", history.assignmentId),
      })),
    ).toEqual({ application: history.application, assignment: history.assignment });

    await t.run(async (ctx) => await resumeOpportunity(ctx, owner.membership, owner.opportunityId));
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
    expect(
      await t.run(async (ctx) => ({
        application: await ctx.db.get("applications", history.applicationId),
        assignment: await ctx.db.get("assignments", history.assignmentId),
      })),
    ).toEqual({ application: history.application, assignment: history.assignment });
  });
});

describe("resumeOpportunity", () => {
  test("rejects resuming a legacy off-grid deadline", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("opportunities", owner.opportunityId, {
          status: "paused",
          deadline: Date.now() + 60_000,
        }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await resumeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("rejects a draft without publishing it", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" }, { status: "draft" });
    await expectApiError(
      () =>
        t.run(async (ctx) => await resumeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("rejects an already open opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    await expectApiError(
      () =>
        t.run(async (ctx) => await resumeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("rejects a closed opportunity without reopening it", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "closed" }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await resumeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ status: "closed" });
  });

  test("rejects a paused campaign and leaves both states unchanged", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    await t.run(async (ctx) => {
      await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" });
      await ctx.db.patch("campaigns", owner.campaignId, { status: "paused" });
    });
    const before = await t.run(async (ctx) => ({
      opportunity: await ctx.db.get("opportunities", owner.opportunityId),
      campaign: await ctx.db.get("campaigns", owner.campaignId),
    }));
    await expectApiError(
      () =>
        t.run(async (ctx) => await resumeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => ({
        opportunity: await ctx.db.get("opportunities", owner.opportunityId),
        campaign: await ctx.db.get("campaigns", owner.campaignId),
      })),
    ).toEqual(before);
  });

  test("rejects a draft campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    await t.run(async (ctx) => {
      await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" });
      await ctx.db.patch("campaigns", owner.campaignId, { status: "draft" });
    });
    await expectApiError(
      () =>
        t.run(async (ctx) => await resumeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("rejects a closed campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    await t.run(async (ctx) => {
      await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" });
      await ctx.db.patch("campaigns", owner.campaignId, { status: "closed" });
    });
    await expectApiError(
      () =>
        t.run(async (ctx) => await resumeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("rejects resuming at the deadline before automatic closure runs", async () => {
    const t = convexTest(schema, modules);
    const deadline = Date.now() + 1_800_000;
    const owner = await seedOpportunity(t, { subject: "resume_owner" }, { deadline });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" }),
    );
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    vi.setSystemTime(deadline);
    await expectApiError(
      () =>
        t.run(async (ctx) => await resumeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("rejects a legacy nonfinite deadline", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("opportunities", owner.opportunityId, {
          status: "paused",
          deadline: Infinity,
        }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await resumeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("conceals a missing campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    await t.run(async (ctx) => {
      await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" });
      await ctx.db.delete("campaigns", owner.campaignId);
    });
    await expectApiError(
      () =>
        t.run(async (ctx) => await resumeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "not_found",
    );
  });

  test("conceals inconsistent campaign ownership", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    const other = await seedCampaign(t, { subject: "resume_other", orgId: "org_other" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("opportunities", owner.opportunityId, {
          status: "paused",
          campaignId: other.campaignId,
        }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await resumeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "not_found",
    );
  });

  test("resumes a paused opportunity without changing its brief or campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "resume_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" }),
    );
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    const campaign = await t.run(async (ctx) => await ctx.db.get("campaigns", owner.campaignId));

    const result = await t.run(
      async (ctx) => await resumeOpportunity(ctx, owner.membership, owner.opportunityId),
    );

    expect(result).toEqual({ ...before, status: "open" });
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(result);
    expect(await t.run(async (ctx) => await ctx.db.get("campaigns", owner.campaignId))).toEqual(
      campaign,
    );
  });
});

describe("publishOpportunity", () => {
  test("publishes despite an obsolete campaign end before the draft deadline", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    await t.run((ctx) => ctx.db.patch("campaigns", owner.campaignId, { endsAt: Date.now() - 1 }));
    const result = await t.run((ctx) =>
      publishOpportunity(ctx, owner.membership, owner.opportunityId),
    );
    expect(result.status).toBe("open");
  });

  test("rejects publishing a legacy off-grid draft deadline", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("opportunities", owner.opportunityId, { deadline: Date.now() + 60_000 }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("rejects an already open opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" });
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("rejects a paused opportunity without resuming it", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ status: "paused" });
  });

  test("rejects a closed opportunity without reopening it", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "closed" }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ status: "closed" });
  });

  test("rejects a draft under a paused campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "publish_owner", status: "paused" },
      { status: "draft" },
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ status: "draft" });
  });

  test("rejects a draft under a draft campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "publish_owner", status: "draft" },
      { status: "draft" },
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("rejects a draft under a closed campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    await t.run(
      async (ctx) => await ctx.db.patch("campaigns", owner.campaignId, { status: "closed" }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("rejects a draft whose deadline has elapsed since creation", async () => {
    const t = convexTest(schema, modules);
    const deadline = Date.now() + 1_800_000;
    const owner = await seedOpportunity(
      t,
      { subject: "publish_owner" },
      { status: "draft", deadline },
    );
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    vi.setSystemTime(deadline);
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("conceals a missing opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    await t.run(async (ctx) => await ctx.db.delete("opportunities", owner.opportunityId));
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "not_found",
    );
  });

  test("conceals a missing campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    await t.run(async (ctx) => await ctx.db.delete("campaigns", owner.campaignId));
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "not_found",
    );
  });

  test("conceals an inconsistent campaign/company link", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    const other = await seedCampaign(t, { subject: "publish_other", orgId: "org_other" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("opportunities", owner.opportunityId, { campaignId: other.campaignId }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "not_found",
    );
  });

  test("conceals a draft belonging to an inactive company", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("companies", owner.membership.companyId, { isActive: false }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "not_found",
    );
  });

  test("revalidates legacy blank brief text without publishing it", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("opportunities", owner.opportunityId, { description: "  " }),
    );
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("revalidates legacy fractional compensation", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("opportunities", owner.opportunityId, { cpmRateCents: 0.5 }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("revalidates legacy zero capacity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "publish_owner" }, { status: "draft" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { maxSlots: 0 }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
  });

  test("publishes a draft and preserves the rest of the document and campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "publish_owner" },
      { status: "draft", isGated: true },
    );
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    const campaign = await t.run(async (ctx) => await ctx.db.get("campaigns", owner.campaignId));

    const result = await t.run(
      async (ctx) => await publishOpportunity(ctx, owner.membership, owner.opportunityId),
    );

    expect(result).toEqual({ ...before, status: "open" });
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(result);
    expect(await t.run(async (ctx) => await ctx.db.get("campaigns", owner.campaignId))).toEqual(
      campaign,
    );
  });
});

describe("removeOpportunity", () => {
  test("deletes the draft's deliverables with it", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "remove_with_deliverables" },
      { status: "draft", deliverables: [deliverableArgs(), deliverableArgs({ title: "Thread" })] },
    );
    await t.run(async (ctx) => await removeOpportunity(ctx, owner.membership, owner.opportunityId));
    expect(await t.run(async (ctx) => await ctx.db.query("deliverables").collect())).toEqual([]);
  });

  test("conceals a draft whose company is inactive", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" }, { status: "draft" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("companies", owner.membership.companyId, { isActive: false }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await removeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "not_found",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).not.toBeNull();
  });

  test("conceals a draft whose campaign is missing", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" }, { status: "draft" });
    await t.run(async (ctx) => await ctx.db.delete("campaigns", owner.campaignId));
    await expectApiError(
      () =>
        t.run(async (ctx) => await removeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "not_found",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).not.toBeNull();
  });

  test("rejects an inconsistent draft with filled slots", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" }, { status: "draft" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("opportunities", owner.opportunityId, { numFilledSlots: 1 }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await removeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ numFilledSlots: 1 });
  });

  test("rejects an open opportunity without changing it", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );

    await expectApiError(
      () =>
        t.run(async (ctx) => await removeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("rejects a paused opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await removeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ status: "paused" });
  });

  test("rejects a closed opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "closed" }),
    );
    await expectApiError(
      () =>
        t.run(async (ctx) => await removeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ status: "closed" });
  });

  test("preserves a draft and its declined application", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" }, { status: "draft" });
    const creatorId = await seedCreatorId(t, "remove_creator");
    const applicationId = await t.run(
      async (ctx) =>
        await ctx.db.insert("applications", {
          opportunityId: owner.opportunityId,
          creatorId,
          companyId: owner.membership.companyId,
          note: "Interested",
          status: "declined",
        }),
    );
    const before = await t.run(async (ctx) => ({
      opportunity: await ctx.db.get("opportunities", owner.opportunityId),
      application: await ctx.db.get("applications", applicationId),
    }));

    await expectApiError(
      () =>
        t.run(async (ctx) => await removeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => ({
        opportunity: await ctx.db.get("opportunities", owner.opportunityId),
        application: await ctx.db.get("applications", applicationId),
      })),
    ).toEqual(before);
  });

  test("preserves a draft and its cancelled assignment even without an application", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" }, { status: "draft" });
    const creatorId = await seedCreatorId(t, "remove_creator");
    const assignmentId = await t.run(
      async (ctx) =>
        await ctx.db.insert("assignments", {
          opportunityId: owner.opportunityId,
          creatorId,
          companyId: owner.membership.companyId,
          campaignId: owner.campaignId,
          fixedFeeCents: 10_000,
          cpmRateCents: 500,
          paymentCapCents: 25_000,
          usesAiReview: true,
          status: "cancelled",
        }),
    );
    const before = await t.run(async (ctx) => ({
      opportunity: await ctx.db.get("opportunities", owner.opportunityId),
      assignment: await ctx.db.get("assignments", assignmentId),
    }));

    await expectApiError(
      () =>
        t.run(async (ctx) => await removeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => ({
        opportunity: await ctx.db.get("opportunities", owner.opportunityId),
        assignment: await ctx.db.get("assignments", assignmentId),
      })),
    ).toEqual(before);
  });

  test("conceals a missing opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" }, { status: "draft" });
    await t.run(async (ctx) => await ctx.db.delete("opportunities", owner.opportunityId));
    await expectApiError(
      () =>
        t.run(async (ctx) => await removeOpportunity(ctx, owner.membership, owner.opportunityId)),
      "not_found",
    );
  });

  test("can clean up an unused draft in a closed campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" }, { status: "draft" });
    await t.run(
      async (ctx) => await ctx.db.patch("campaigns", owner.campaignId, { status: "closed" }),
    );
    await t.run(async (ctx) => await removeOpportunity(ctx, owner.membership, owner.opportunityId));
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toBeNull();
    expect(
      await t.run(async (ctx) => await ctx.db.get("campaigns", owner.campaignId)),
    ).toMatchObject({ status: "closed" });
  });

  test("deletes only the unused draft and preserves its campaign and sibling", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "remove_owner" }, { status: "draft" });
    const siblingId = await t.run(
      async (ctx) =>
        await createOpportunity(ctx, owner.membership, opportunityArgs(owner.campaignId)),
    );
    const before = await t.run(async (ctx) => ({
      campaign: await ctx.db.get("campaigns", owner.campaignId),
      sibling: await ctx.db.get("opportunities", siblingId),
    }));

    await t.run(async (ctx) => await removeOpportunity(ctx, owner.membership, owner.opportunityId));

    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toBeNull();
    expect(
      await t.run(async (ctx) => ({
        campaign: await ctx.db.get("campaigns", owner.campaignId),
        sibling: await ctx.db.get("opportunities", siblingId),
      })),
    ).toEqual(before);
  });
});

describe("updateOpportunity", () => {
  test("rejects an off-grid replacement deadline without changing the document", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
              deadline: Date.now() + 60_000,
            }),
        ),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("cannot revive an expired open opportunity by extending its deadline before cron runs", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "update_expired" },
      { deadline: Date.now() + 1_800_000 },
    );
    vi.advanceTimersByTime(1_800_000);
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
              deadline: Date.now() + 1_800_000,
            }),
        ),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("cannot revive an expired paused opportunity by extending its deadline before cron runs", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "update_expired" },
      { deadline: Date.now() + 1_800_000 },
    );
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" }),
    );
    vi.advanceTimersByTime(1_800_000);
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
              deadline: Date.now() + 1_800_000,
            }),
        ),
      "invalid_state",
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("conceals an opportunity whose campaign is missing", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    await t.run(async (ctx) => await ctx.db.delete("campaigns", owner.campaignId));

    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
              title: "New title",
            }),
        ),
      "not_found",
    );
  });

  test.each([
    ["a javascript scheme", "javascript:alert(1)"],
    ["plain http", "http://example.com/product"],
    ["login details that disguise the host", "https://example.com@evil.test"],
    ["something that is not a URL", "ask the brand"],
  ])(
    "refuses %s as a product access link without changing the opportunity",
    async (_label, productAccessLink) => {
      const t = convexTest(schema, modules);
      const owner = await seedOpportunity(t, { subject: "product_link_owner" });
      const before = await t.run(
        async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
      );

      await expectApiError(
        () =>
          t.run(
            async (ctx) =>
              await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
                productAccessLink,
              }),
          ),
        "invalid_state",
      );
      expect(
        await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
      ).toEqual(before);
    },
  );

  test("updates brief, capacity, schedule, and defaults on a paused opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    await t.run(async (ctx) => {
      await ctx.db.patch("opportunities", owner.opportunityId, {
        status: "paused",
        numFilledSlots: 2,
      });
      await ctx.db.patch("campaigns", owner.campaignId, { status: "paused" });
    });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    const updates = {
      description: "  Show the evening routine.  ",
      contentRequirements: "Two videos",
      reviewPolicy: "Include #ad. No health claims.",
      isGated: true,
      usesAiReviewDefault: false,
      maxSlots: 2,
      deadline: Date.now() + 172_800_000,
      fixedFeeCents: 20_000,
      cpmRateCents: 0,
      paymentCapCents: 40_000,
      productAccessLink: "https://example.com/product",
    };

    const result = await t.run(
      async (ctx) => await updateOpportunity(ctx, owner.membership, owner.opportunityId, updates),
    );

    expect(result).toEqual({
      ...before,
      ...updates,
      niches: [],
      skills: [],
      languages: [],
      description: "Show the evening routine.",
    });
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual({ ...result, niches: undefined, skills: undefined, languages: undefined });
  });

  test("accepts an empty patch without changing the document", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );

    const result = await t.run(
      async (ctx) => await updateOpportunity(ctx, owner.membership, owner.opportunityId, {}),
    );

    expect(result).toEqual({ ...before, niches: [], skills: [], languages: [] });
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("removes a null product link and preserves omitted fields", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "update_owner" },
      { productAccessLink: "https://example.com/product" },
    );
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );

    await t.run(
      async (ctx) =>
        await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
          productAccessLink: null,
        }),
    );

    const stored = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );
    expect(stored).toEqual({ ...before, productAccessLink: undefined });
    expect(stored).not.toHaveProperty("productAccessLink");
  });

  test("preserves existing assignment terms when opportunity defaults change", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    const creatorId = await seedCreatorId(t, "assigned_creator");
    const assignmentId = await t.run(
      async (ctx) =>
        await ctx.db.insert("assignments", {
          opportunityId: owner.opportunityId,
          creatorId,
          companyId: owner.membership.companyId,
          campaignId: owner.campaignId,
          fixedFeeCents: 15_000,
          cpmRateCents: 750,
          paymentCapCents: 35_000,
          usesAiReview: true,
          status: "active",
        }),
    );
    const before = await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId));

    const result = await t.run(
      async (ctx) =>
        await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
          fixedFeeCents: 20_000,
          cpmRateCents: 1_000,
          paymentCapCents: 50_000,
          usesAiReviewDefault: false,
          niches: ["databases"],
          skills: ["typescript"],
        }),
    );

    expect(result).toMatchObject({
      fixedFeeCents: 20_000,
      cpmRateCents: 1_000,
      paymentCapCents: 50_000,
      usesAiReviewDefault: false,
    });
    expect(await t.run(async (ctx) => await ctx.db.get("assignments", assignmentId))).toEqual(
      before,
    );
  });

  test("rejects invalid compensation without partially changing the brief", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );

    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
              title: "Changed title",
              fixedFeeCents: -1,
            }),
        ),
      "invalid_state",
    );

    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("rejects a blank description", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
              description: "  ",
            }),
        ),
      "invalid_state",
    );
  });

  test("rejects capacity below filled slots", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("opportunities", owner.opportunityId, { numFilledSlots: 3 }),
    );
    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await updateOpportunity(ctx, owner.membership, owner.opportunityId, { maxSlots: 2 }),
        ),
      "invalid_state",
    );
  });

  test("updates an opportunity deadline beyond an obsolete campaign end", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    await t.run((ctx) =>
      ctx.db.patch("campaigns", owner.campaignId, { endsAt: Date.now() + 86_400_000 }),
    );
    const deadline = Date.now() + 172_800_000;
    const result = await t.run((ctx) =>
      updateOpportunity(ctx, owner.membership, owner.opportunityId, { deadline }),
    );
    expect(result.deadline).toBe(deadline);
  });

  test("rejects a deadline at the current time for an open opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
              deadline: Date.now(),
            }),
        ),
      "invalid_state",
    );
  });

  test("rejects an elapsed replacement deadline for a paused opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "paused" }),
    );
    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
              deadline: Date.now() - 1_800_000,
            }),
        ),
      "invalid_state",
    );
  });

  test("permits an elapsed draft deadline but rejects a nonfinite one", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" }, { status: "draft" });
    const result = await t.run(
      async (ctx) =>
        await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
          deadline: Date.now() - 1_800_000,
        }),
    );
    expect(result.deadline).toBe(Date.now() - 1_800_000);
    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
              deadline: Infinity,
            }),
        ),
      "invalid_state",
    );
  });

  test("rejects edits to a closed opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("opportunities", owner.opportunityId, { status: "closed" }),
    );
    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
              title: "New title",
            }),
        ),
      "invalid_state",
    );
  });

  test("rejects edits under a closed campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    await t.run(
      async (ctx) => await ctx.db.patch("campaigns", owner.campaignId, { status: "closed" }),
    );
    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
              title: "New title",
            }),
        ),
      "invalid_state",
    );
  });

  test("conceals a missing opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    await t.run(async (ctx) => await ctx.db.delete("opportunities", owner.opportunityId));
    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
              title: "New title",
            }),
        ),
      "not_found",
    );
  });

  test("updates supplied fields and preserves the rest of the opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "update_owner" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );

    const result = await t.run(
      async (ctx) =>
        await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
          title: "  Evening routine  ",
          fixedFeeCents: 0,
        }),
    );

    expect(result).toEqual({
      ...before,
      title: "Evening routine",
      fixedFeeCents: 0,
      niches: [],
      skills: [],
      languages: [],
    });
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual({ ...result, niches: undefined, skills: undefined, languages: undefined });
  });
});

describe("discoverOpportunities", () => {
  test("returns an empty finished page when there are no open opportunities", async () => {
    const t = convexTest(schema, modules);
    await seedOpportunity(t, { subject: "discover_draft" }, { status: "draft" });

    const result = await t.run(
      async (ctx) =>
        await discoverOpportunities(ctx, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
    );

    expect(result.page).toEqual([]);
    expect(result.isDone).toBe(true);
  });

  test("excludes draft, paused, and closed opportunities", async () => {
    const t = convexTest(schema, modules);
    const open = await seedOpportunity(t, { subject: "discover_open" });
    await seedOpportunity(t, { subject: "discover_draft" }, { status: "draft" });
    const paused = await seedOpportunity(t, { subject: "discover_paused" });
    const closed = await seedOpportunity(t, { subject: "discover_closed" });
    await t.run(async (ctx) => {
      await ctx.db.patch("opportunities", paused.opportunityId, { status: "paused" });
      await ctx.db.patch("opportunities", closed.opportunityId, { status: "closed" });
    });

    const result = await t.run(
      async (ctx) =>
        await discoverOpportunities(ctx, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
    );

    expect(result.page).toMatchObject([{ _id: open.opportunityId, companyName: "Acme" }]);
  });

  test("suppresses opportunities under draft, paused, or closed campaigns", async () => {
    const t = convexTest(schema, modules);
    const draft = await seedOpportunity(t, { subject: "discover_draft_campaign" });
    const paused = await seedOpportunity(t, { subject: "discover_paused_campaign" });
    const closed = await seedOpportunity(t, { subject: "discover_closed_campaign" });
    await t.run(async (ctx) => {
      await ctx.db.patch("campaigns", draft.campaignId, { status: "draft" });
      await ctx.db.patch("campaigns", paused.campaignId, { status: "paused" });
      await ctx.db.patch("campaigns", closed.campaignId, { status: "closed" });
    });

    const result = await t.run(
      async (ctx) =>
        await discoverOpportunities(ctx, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
    );

    expect(result.page).toEqual([]);
    expect(result.isDone).toBe(true);
  });

  test("excludes an inactive company", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "discover_inactive" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("companies", owner.membership.companyId, { isActive: false }),
    );

    const result = await t.run(
      async (ctx) =>
        await discoverOpportunities(ctx, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
    );

    expect(result.page).toEqual([]);
  });

  test("excludes a missing company", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "discover_missing_company" });
    await t.run(async (ctx) => await ctx.db.delete("companies", owner.membership.companyId));

    const result = await t.run(
      async (ctx) =>
        await discoverOpportunities(ctx, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
    );

    expect(result.page).toEqual([]);
  });

  test("excludes a missing campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "discover_missing_campaign" });
    await t.run(async (ctx) => await ctx.db.delete("campaigns", owner.campaignId));

    const result = await t.run(
      async (ctx) =>
        await discoverOpportunities(ctx, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
    );

    expect(result.page).toEqual([]);
  });

  test("excludes inconsistent campaign ownership", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "discover_owner" });
    const other = await seedCampaign(t, { subject: "discover_other", orgId: "org_other" });
    await t.run(
      async (ctx) =>
        await ctx.db.patch("opportunities", owner.opportunityId, { campaignId: other.campaignId }),
    );

    const result = await t.run(
      async (ctx) =>
        await discoverOpportunities(ctx, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
    );

    expect(result.page).toEqual([]);
  });

  test("paginates public briefs in deadline order", async () => {
    const t = convexTest(schema, modules);
    const later = await seedOpportunity(
      t,
      { subject: "discover_later" },
      { deadline: Date.now() + 172_800_000, productAccessLink: "https://example.com/product" },
    );
    const sooner = await seedOpportunity(t, { subject: "discover_sooner", orgId: "org_other" });

    const firstPage = await t.run(
      async (ctx) =>
        await discoverOpportunities(ctx, {
          paginationOpts: { numItems: 1, cursor: null },
        }),
    );
    const secondPage = await t.run(
      async (ctx) =>
        await discoverOpportunities(ctx, {
          paginationOpts: { numItems: 1, cursor: firstPage.continueCursor },
        }),
    );

    expect(firstPage.page).toMatchObject([
      { _id: sooner.opportunityId, companyName: "Acme", title: "Moisturizer launch video" },
    ]);
    expect(firstPage.page[0]).not.toHaveProperty("companyId");
    expect(firstPage.isDone).toBe(false);
    expect(secondPage.page).toMatchObject([
      { _id: later.opportunityId, companyName: "Acme", title: "Moisturizer launch video" },
    ]);
    expect(secondPage.page[0]).not.toHaveProperty("productAccessLink");
    // A stream that fills a page exactly can't know nothing follows, so the
    // end may arrive as one more empty, finished page.
    const lastPage = secondPage.isDone
      ? secondPage
      : await t.run(
          async (ctx) =>
            await discoverOpportunities(ctx, {
              paginationOpts: { numItems: 1, cursor: secondPage.continueCursor },
            }),
        );
    expect(lastPage.isDone).toBe(true);
    expect(secondPage.isDone ? [] : lastPage.page).toEqual([]);
  });

  test("skips hidden opportunities instead of returning an empty page", async () => {
    const t = convexTest(schema, modules);
    const hidden = await seedOpportunity(t, { subject: "discover_hidden" });
    await t.run(
      async (ctx) => await ctx.db.patch("campaigns", hidden.campaignId, { status: "paused" }),
    );
    const visible = await seedOpportunity(
      t,
      { subject: "discover_visible" },
      { deadline: Date.now() + 172_800_000 },
    );

    const firstPage = await t.run(
      async (ctx) =>
        await discoverOpportunities(ctx, {
          paginationOpts: { numItems: 1, cursor: null },
        }),
    );

    expect(firstPage.page).toMatchObject([{ _id: visible.opportunityId, companyName: "Acme" }]);
  });

  test("returns open briefs across companies, including gated and filled opportunities", async () => {
    const t = convexTest(schema, modules);
    const first = await seedOpportunity(t, { subject: "discover_first" });
    const second = await seedOpportunity(
      t,
      { subject: "discover_second", orgId: "org_other" },
      { isGated: true },
    );
    await t.run(
      async (ctx) =>
        await ctx.db.patch("opportunities", second.opportunityId, { numFilledSlots: 5 }),
    );

    const result = await t.run(
      async (ctx) =>
        await discoverOpportunities(ctx, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
    );

    expect(result.page.map((row) => row._id).sort()).toEqual(
      [first.opportunityId, second.opportunityId].sort(),
    );
    expect(result.isDone).toBe(true);
  });
});

describe("listOpportunities", () => {
  test("lists every state across the company's campaigns without leaking another company", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "list_owner" });
    const second = await seedOpportunity(t, { subject: "list_member" }, { status: "draft" });
    const paused = await seedOpportunity(t, { subject: "list_paused" });
    const closed = await seedOpportunity(t, { subject: "list_closed" });
    await seedOpportunity(t, { subject: "other_owner", orgId: "org_other" });
    await t.run(async (ctx) => {
      await ctx.db.patch("opportunities", paused.opportunityId, { status: "paused" });
      await ctx.db.patch("opportunities", closed.opportunityId, { status: "closed" });
      await ctx.db.patch("campaigns", owner.campaignId, { status: "paused" });
    });

    const result = await t.run(
      async (ctx) =>
        await listOpportunities(ctx, owner.membership.companyId, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
    );

    expect(result.page.map((row) => row._id).sort()).toEqual(
      [
        owner.opportunityId,
        second.opportunityId,
        paused.opportunityId,
        closed.opportunityId,
      ].sort(),
    );
    expect(result.isDone).toBe(true);
  });

  test("filters status across the company's campaigns", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "list_owner" });
    await seedOpportunity(t, { subject: "list_draft" }, { status: "draft" });
    await seedOpportunity(t, { subject: "other_owner", orgId: "org_other" });

    const result = await t.run(
      async (ctx) =>
        await listOpportunities(ctx, owner.membership.companyId, {
          status: "open",
          paginationOpts: { numItems: 10, cursor: null },
        }),
    );

    expect(result.page).toEqual([
      {
        ...(await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId))),
        niches: [],
        skills: [],
        languages: [],
      },
    ]);
    expect(result.isDone).toBe(true);
  });

  test("filters an owned campaign without restricting its opportunity states", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "list_owner" });
    const draftId = await t.run(
      async (ctx) =>
        await createOpportunity(
          ctx,
          owner.membership,
          opportunityArgs(owner.campaignId, { status: "draft" }),
        ),
    );
    await seedOpportunity(t, { subject: "list_other_campaign" });

    const result = await t.run(
      async (ctx) =>
        await listOpportunities(ctx, owner.membership.companyId, {
          campaignId: owner.campaignId,
          paginationOpts: { numItems: 10, cursor: null },
        }),
    );

    expect(result.page.map((row) => row._id).sort()).toEqual([owner.opportunityId, draftId].sort());
    expect(result.isDone).toBe(true);
  });

  test("combines campaign and status filters", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "list_owner" });
    await t.run(
      async (ctx) =>
        await createOpportunity(
          ctx,
          owner.membership,
          opportunityArgs(owner.campaignId, { status: "draft" }),
        ),
    );
    await seedOpportunity(t, { subject: "list_other_campaign" });

    const result = await t.run(
      async (ctx) =>
        await listOpportunities(ctx, owner.membership.companyId, {
          campaignId: owner.campaignId,
          status: "open",
          paginationOpts: { numItems: 10, cursor: null },
        }),
    );

    expect(result.page).toEqual([
      {
        ...(await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId))),
        niches: [],
        skills: [],
        languages: [],
      },
    ]);
  });

  test("continues company pagination and returns complete stored documents", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "list_owner" });
    vi.advanceTimersByTime(1);
    const second = await seedOpportunity(
      t,
      { subject: "list_second" },
      {
        title: "Evening routine video",
        niches: ["databases"],
        skills: ["typescript"],
        productAccessLink: "https://example.com/product",
      },
    );
    const firstPage = await t.run(
      async (ctx) =>
        await listOpportunities(ctx, owner.membership.companyId, {
          paginationOpts: { numItems: 1, cursor: null },
        }),
    );
    expect(firstPage.page).toEqual([
      {
        ...(await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId))),
        niches: [],
        skills: [],
        languages: [],
      },
    ]);
    expect(firstPage.isDone).toBe(false);

    const secondPage = await t.run(
      async (ctx) =>
        await listOpportunities(ctx, owner.membership.companyId, {
          paginationOpts: { numItems: 1, cursor: firstPage.continueCursor },
        }),
    );
    expect(secondPage.page).toEqual([
      {
        ...(await t.run(async (ctx) => await ctx.db.get("opportunities", second.opportunityId))),
        niches: ["databases"],
        skills: ["typescript"],
        languages: [],
      },
    ]);
    expect(secondPage.isDone).toBe(true);
  });

  test("continues a status-filtered campaign cursor", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "list_owner" });
    vi.advanceTimersByTime(1);
    const secondId = await t.run(
      async (ctx) =>
        await createOpportunity(
          ctx,
          owner.membership,
          opportunityArgs(owner.campaignId, { title: "Second video" }),
        ),
    );
    await t.run(
      async (ctx) =>
        await createOpportunity(
          ctx,
          owner.membership,
          opportunityArgs(owner.campaignId, { status: "draft" }),
        ),
    );
    const filters = { campaignId: owner.campaignId, status: "open" as const };
    const firstPage = await t.run(
      async (ctx) =>
        await listOpportunities(ctx, owner.membership.companyId, {
          ...filters,
          paginationOpts: { numItems: 1, cursor: null },
        }),
    );
    expect(firstPage.page).toEqual([
      {
        ...(await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId))),
        niches: [],
        skills: [],
        languages: [],
      },
    ]);
    expect(firstPage.isDone).toBe(false);

    const secondPage = await t.run(
      async (ctx) =>
        await listOpportunities(ctx, owner.membership.companyId, {
          ...filters,
          paginationOpts: { numItems: 1, cursor: firstPage.continueCursor },
        }),
    );
    expect(secondPage.page).toEqual([
      {
        ...(await t.run(async (ctx) => await ctx.db.get("opportunities", secondId))),
        niches: [],
        skills: [],
        languages: [],
      },
    ]);
    expect(secondPage.isDone).toBe(true);
  });

  test("conceals a foreign campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedCampaign(t, { subject: "list_owner" });
    const other = await seedCampaign(t, { subject: "other_owner", orgId: "org_other" });

    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await listOpportunities(ctx, owner.membership.companyId, {
              campaignId: other.campaignId,
              paginationOpts: { numItems: 10, cursor: null },
            }),
        ),
      "not_found",
    );
  });

  test("conceals a missing campaign", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedCampaign(t, { subject: "list_owner" });
    await t.run(async (ctx) => await ctx.db.delete("campaigns", owner.campaignId));

    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await listOpportunities(ctx, owner.membership.companyId, {
              campaignId: owner.campaignId,
              paginationOpts: { numItems: 10, cursor: null },
            }),
        ),
      "not_found",
    );
  });

  test("returns an empty page when the company has no opportunities", async () => {
    const t = convexTest(schema, modules);
    const { membership } = await seedCampaign(t, { subject: "list_owner" });

    const result = await t.run(
      async (ctx) =>
        await listOpportunities(ctx, membership.companyId, {
          paginationOpts: { numItems: 10, cursor: null },
        }),
    );

    expect(result.page).toEqual([]);
    expect(result.isDone).toBe(true);
  });
});

describe("createOpportunity", () => {
  test("accepts an exact :00 UTC deadline", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "deadline_owner" },
      {
        deadline: Date.parse("2026-09-27T13:00:00.000Z"),
      },
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ deadline: Date.parse("2026-09-27T13:00:00.000Z") });
  });

  test("accepts an exact :30 UTC deadline", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "deadline_owner" },
      {
        deadline: Date.parse("2026-09-27T12:30:00.000Z"),
      },
    );
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toMatchObject({ deadline: Date.parse("2026-09-27T12:30:00.000Z") });
  });

  test("rejects an off-grid draft deadline without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "deadline_owner" });
    const args = opportunityArgs(campaignId, { status: "draft", deadline: Date.now() + 60_000 });
    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects nonzero deadline seconds without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "deadline_owner" });
    const args = opportunityArgs(campaignId, { deadline: Date.now() + 1_801_000 });
    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects nonzero deadline milliseconds without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "deadline_owner" });
    const args = opportunityArgs(campaignId, { deadline: Date.now() + 1_800_001 });
    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("accepts zero compensation and trims the brief", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId, {
      title: "  Launch video  ",
      description: "  Show your routine.  ",
      fixedFeeCents: 0,
      cpmRateCents: 0,
      paymentCapCents: 0,
      maxSlots: 1,
    });

    const id = await t.run(async (ctx) => await createOpportunity(ctx, membership, args));
    expect(await t.run(async (ctx) => await ctx.db.get("opportunities", id))).toMatchObject({
      ...withoutDeliverables(args),
      title: "Launch video",
      description: "Show your routine.",
    });
  });

  test("saves a draft with an elapsed deadline", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, {
      subject: "op_owner",
      status: "draft",
    });
    const args = opportunityArgs(campaignId, { status: "draft", deadline: Date.now() - 1_800_000 });

    const id = await t.run(async (ctx) => await createOpportunity(ctx, membership, args));
    expect(await t.run(async (ctx) => await ctx.db.get("opportunities", id))).toMatchObject(
      withoutDeliverables(args),
    );
  });
  test("stores the brief with campaign ownership and zero filled slots", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId);

    const id = await t.run(async (ctx) => await createOpportunity(ctx, membership, args));
    const stored = await t.run(async (ctx) => await ctx.db.get("opportunities", id));

    expect(stored).toMatchObject({
      ...withoutDeliverables(args),
      companyId: membership.companyId,
      createdBy: membership._id,
      numFilledSlots: 0,
    });
  });

  test("rejects a campaign owned by a different company without writing", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedCampaign(t, { subject: "op_owner" });
    const other = await seedCampaign(t, { subject: "op_other", orgId: "org_other" });

    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await createOpportunity(ctx, owner.membership, opportunityArgs(other.campaignId)),
        ),
      "not_found",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("treats a missing campaign like an inaccessible campaign", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    await t.run(async (ctx) => await ctx.db.delete("campaigns", campaignId));

    await expectApiError(
      () =>
        t.run(async (ctx) => await createOpportunity(ctx, membership, opportunityArgs(campaignId))),
      "not_found",
    );
  });

  test("allows a draft beneath a paused campaign", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, {
      subject: "op_owner",
      status: "paused",
    });
    const args = opportunityArgs(campaignId, {
      status: "draft",
      productAccessLink: "https://example.com/product",
    });

    const id = await t.run(async (ctx) => await createOpportunity(ctx, membership, args));
    expect(await t.run(async (ctx) => await ctx.db.get("opportunities", id))).toMatchObject(
      withoutDeliverables(args),
    );
  });

  test("rejects publishing beneath a draft campaign", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, {
      subject: "op_owner",
      status: "draft",
    });

    await expectApiError(
      () =>
        t.run(async (ctx) => await createOpportunity(ctx, membership, opportunityArgs(campaignId))),
      "invalid_state",
    );
  });

  test("rejects publishing beneath a paused campaign", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, {
      subject: "op_owner",
      status: "paused",
    });

    await expectApiError(
      () =>
        t.run(async (ctx) => await createOpportunity(ctx, membership, opportunityArgs(campaignId))),
      "invalid_state",
    );
  });

  test("rejects creating beneath a closed campaign", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, {
      subject: "op_owner",
      status: "closed",
    });

    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await createOpportunity(
              ctx,
              membership,
              opportunityArgs(campaignId, { status: "draft" }),
            ),
        ),
      "invalid_state",
    );
  });

  test("rejects a blank title without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId, { title: "   " });

    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects a blank description without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId, { description: "\n  " });

    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects negative compensation without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId, { fixedFeeCents: -1 });

    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects fractional CPM cents without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId, { cpmRateCents: 0.5 });

    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects unsafe payment cap cents without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId, { paymentCapCents: Number.MAX_SAFE_INTEGER + 1 });

    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects nonfinite compensation without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId, { fixedFeeCents: Number.NaN });

    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects zero slots without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId, { maxSlots: 0 });

    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects fractional slots without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId, { maxSlots: 1.5 });

    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects unsafe slot capacity without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId, { maxSlots: Number.MAX_SAFE_INTEGER + 1 });

    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects an infinite deadline without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId, { deadline: Number.POSITIVE_INFINITY });

    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("rejects a fractional deadline without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId, { deadline: Date.now() + 86_400_000 + 0.5 });

    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });

  test("creates an opportunity without applying an obsolete campaign end", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    await t.run((ctx) => ctx.db.patch("campaigns", campaignId, { endsAt: Date.now() - 1 }));
    const args = opportunityArgs(campaignId);
    const id = await t.run((ctx) => createOpportunity(ctx, membership, args));
    expect(await t.run((ctx) => ctx.db.get("opportunities", id))).toMatchObject(
      withoutDeliverables(args),
    );
  });

  test("allows a deadline equal to an obsolete campaign end", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId);
    await t.run(
      async (ctx) => await ctx.db.patch("campaigns", campaignId, { endsAt: args.deadline }),
    );

    const id = await t.run(async (ctx) => await createOpportunity(ctx, membership, args));
    expect(await t.run(async (ctx) => await ctx.db.get("opportunities", id))).toMatchObject(
      withoutDeliverables(args),
    );
  });

  test("rejects publishing with an elapsed deadline without writing", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "op_owner" });
    const args = opportunityArgs(campaignId, { deadline: Date.now() - 1_800_000 });

    await expectApiError(
      () => t.run(async (ctx) => await createOpportunity(ctx, membership, args)),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("opportunities").take(1))).toEqual([]);
  });
});

describe("requireOpportunity", () => {
  test("hides an opportunity whose companyId disagrees with its campaign", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "op_owner" });
    const other = await seedCampaign(t, { subject: "op_other", orgId: "org_other" });
    const asCreator = await seedUser(t, { subject: "op_creator" });
    const { user } = await asCreator.run(authedContext);
    await t.run(
      async (ctx) =>
        await ctx.db.patch("opportunities", opportunityId, {
          companyId: other.membership.companyId,
        }),
    );

    await expectApiError(
      () =>
        t.run(async (ctx) => await requireOpportunity(ctx, opportunityId, { user, orgId: null })),
      "not_found",
    );
  });

  test("hides drafts from creators", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "op_owner" });
    const asCreator = await seedUser(t, { subject: "op_creator" });
    const { user } = await asCreator.run(authedContext);
    await t.run(async (ctx) => {
      await ctx.db.patch("opportunities", opportunityId, { status: "draft" });
    });

    await expectApiError(
      () =>
        t.run(async (ctx) => await requireOpportunity(ctx, opportunityId, { user, orgId: null })),
      "not_found",
    );
  });

  test("hides paused opportunities from creators", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "op_owner" });
    const asCreator = await seedUser(t, { subject: "op_creator" });
    const { user } = await asCreator.run(authedContext);
    await t.run(async (ctx) => {
      await ctx.db.patch("opportunities", opportunityId, { status: "paused" });
    });

    await expectApiError(
      () =>
        t.run(async (ctx) => await requireOpportunity(ctx, opportunityId, { user, orgId: null })),
      "not_found",
    );
  });

  test("hides closed opportunities from creators", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "op_owner" });
    const asCreator = await seedUser(t, { subject: "op_creator" });
    const { user } = await asCreator.run(authedContext);
    await t.run(async (ctx) => {
      await ctx.db.patch("opportunities", opportunityId, { status: "closed" });
    });

    await expectApiError(
      () =>
        t.run(async (ctx) => await requireOpportunity(ctx, opportunityId, { user, orgId: null })),
      "not_found",
    );
  });

  test("hides opportunities beneath a paused campaign", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId, campaignId } = await seedOpportunity(t, { subject: "op_owner" });
    const asCreator = await seedUser(t, { subject: "op_creator" });
    const { user } = await asCreator.run(authedContext);
    await t.run(async (ctx) => {
      await ctx.db.patch("campaigns", campaignId, { status: "paused" });
    });

    await expectApiError(
      () =>
        t.run(async (ctx) => await requireOpportunity(ctx, opportunityId, { user, orgId: null })),
      "not_found",
    );
  });

  test("hides opportunities beneath a draft campaign", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId, campaignId } = await seedOpportunity(t, { subject: "op_owner" });
    const asCreator = await seedUser(t, { subject: "op_creator" });
    const { user } = await asCreator.run(authedContext);
    await t.run(async (ctx) => {
      await ctx.db.patch("campaigns", campaignId, { status: "draft" });
    });

    await expectApiError(
      () =>
        t.run(async (ctx) => await requireOpportunity(ctx, opportunityId, { user, orgId: null })),
      "not_found",
    );
  });

  test("hides opportunities beneath a closed campaign", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId, campaignId } = await seedOpportunity(t, { subject: "op_owner" });
    const asCreator = await seedUser(t, { subject: "op_creator" });
    const { user } = await asCreator.run(authedContext);
    await t.run(async (ctx) => {
      await ctx.db.patch("campaigns", campaignId, { status: "closed" });
    });

    await expectApiError(
      () =>
        t.run(async (ctx) => await requireOpportunity(ctx, opportunityId, { user, orgId: null })),
      "not_found",
    );
  });

  test("hides opportunities from an inactive company", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId, membership } = await seedOpportunity(t, { subject: "op_owner" });
    const asCreator = await seedUser(t, { subject: "op_creator" });
    const { user } = await asCreator.run(authedContext);
    await t.run(async (ctx) => {
      await ctx.db.patch("companies", membership.companyId, { isActive: false });
    });

    await expectApiError(
      () =>
        t.run(async (ctx) => await requireOpportunity(ctx, opportunityId, { user, orgId: null })),
      "not_found",
    );
  });

  test("hides an opportunity with a missing campaign", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId, campaignId } = await seedOpportunity(t, { subject: "op_owner" });
    const asCreator = await seedUser(t, { subject: "op_creator" });
    const { user } = await asCreator.run(authedContext);
    await t.run(async (ctx) => {
      await ctx.db.delete("campaigns", campaignId);
    });

    await expectApiError(
      () =>
        t.run(async (ctx) => await requireOpportunity(ctx, opportunityId, { user, orgId: null })),
      "not_found",
    );
  });

  test("returns not_found for a deleted opportunity", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "op_owner" });
    const asCreator = await seedUser(t, { subject: "op_creator" });
    const { user } = await asCreator.run(authedContext);
    await t.run(async (ctx) => {
      await ctx.db.delete("opportunities", opportunityId);
    });

    await expectApiError(
      () =>
        t.run(async (ctx) => await requireOpportunity(ctx, opportunityId, { user, orgId: null })),
      "not_found",
    );
  });

  test("returns the complete open document to a creator", async () => {
    const t = convexTest(schema, modules);
    const { opportunityId } = await seedOpportunity(t, { subject: "op_owner" });
    const asCreator = await seedUser(t, { subject: "op_creator" });
    const { user } = await asCreator.run(authedContext);

    const result = await t.run(
      async (ctx) => await requireOpportunity(ctx, opportunityId, { user, orgId: null }),
    );
    const stored = await t.run(async (ctx) => await ctx.db.get("opportunities", opportunityId));

    expect(result).toEqual(stored);
  });
});

describe("notifications", () => {
  const title = "Moisturizer launch video";

  /** Seeds pending, offered, and accepted applications and returns each creator by status. */
  async function seedApplicants(t: TestConvex, opportunityId: Id<"opportunities">) {
    const { applications } = await seedOpportunityHistory(t, opportunityId);
    const byStatus = (status: Doc<"applications">["status"]) => {
      const application = applications.find((a) => a.status === status);
      if (application === undefined) throw new Error(`expected a ${status} application`);
      return application;
    };
    return {
      pending: byStatus("pending"),
      offered: byStatus("offered"),
      accepted: byStatus("accepted"),
    };
  }

  const closedNotice = (application: Doc<"applications">) => ({
    type: "applicationOpportunityClosed",
    title: `${title} has closed`,
    target: {
      kind: "application",
      applicationId: application._id,
      opportunityId: application.opportunityId,
    },
  });

  test("closing notifies creators with pending or offered applications, not the closer", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" });
    const { pending, offered, accepted } = await seedApplicants(t, owner.opportunityId);

    await t.run(async (ctx) => await closeOpportunity(ctx, owner.membership, owner.opportunityId));
    await t.finishAllScheduledFunctions(() => {});

    expect(await creatorNotifications(t, pending.creatorId)).toEqual([closedNotice(pending)]);
    expect(await creatorNotifications(t, offered.creatorId)).toEqual([closedNotice(offered)]);
    expect(await creatorNotifications(t, accepted.creatorId)).toEqual([]);
    expect(await memberNotifications(t, owner.membership)).toEqual([]);
  });

  test("closing ends the applications still waiting on it, leaving accepted ones alone", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_sweep" });
    const { pending, offered, accepted } = await seedApplicants(t, owner.opportunityId);

    await t.run(async (ctx) => await closeOpportunity(ctx, owner.membership, owner.opportunityId));
    await t.finishAllScheduledFunctions(() => {});

    const statusOf = async (application: Doc<"applications">) =>
      (await t.run((ctx) => ctx.db.get("applications", application._id)))?.status;

    // Not "rejected": nobody judged these creators, the opportunity ended.
    expect(await statusOf(pending)).toBe("opportunityClosed");
    expect(await statusOf(offered)).toBe("opportunityClosed");
    expect(await statusOf(accepted)).toBe("accepted");
  });

  test("notifies more waiting applicants than one batch holds, across scheduled continuations", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_batches" });
    const creatorId = await seedCreatorId(t, "close_batch_creator");
    const waiting = APPLICATION_SWEEP_BATCH + 10;
    // Raw rows: the sweep reads the opportunity's applications, not distinct creators.
    await t.run(async (ctx) => {
      for (let i = 0; i < waiting; i++) {
        await ctx.db.insert("applications", {
          opportunityId: owner.opportunityId,
          creatorId,
          companyId: owner.membership.companyId,
          status: i % 2 === 0 ? "pending" : "offered",
        });
      }
    });

    await t.run(async (ctx) => await closeOpportunity(ctx, owner.membership, owner.opportunityId));
    await t.finishAllScheduledFunctions(() => {});

    // Counted straight off the table: the shared helper stops at 20 rows.
    const creator = await t.run((ctx) => ctx.db.get("creators", creatorId));
    const notices = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_userId", (q) => q.eq("userId", creator!.userId))
        .take(waiting + 10),
    );
    expect(notices.filter((n) => n.type === "applicationOpportunityClosed")).toHaveLength(waiting);
  });

  test("closing an already closed opportunity sends nothing new", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "close_owner" });
    const { pending } = await seedApplicants(t, owner.opportunityId);
    const close = () =>
      t.run(async (ctx) => await closeOpportunity(ctx, owner.membership, owner.opportunityId));

    await close();
    await close();
    await t.finishAllScheduledFunctions(() => {});

    expect(await creatorNotifications(t, pending.creatorId)).toEqual([closedNotice(pending)]);
  });

  test("closing at the deadline also notifies the member who created the opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "deadline_owner" });
    const { pending } = await seedApplicants(t, owner.opportunityId);
    vi.advanceTimersByTime(86_400_000);

    await t.run(async (ctx) => await closeExpiredOpportunities(ctx));
    await t.finishAllScheduledFunctions(() => {});

    expect(await memberNotifications(t, owner.membership)).toEqual([
      {
        type: "opportunityClosed",
        title: `${title} closed at its deadline`,
        target: { kind: "opportunity", opportunityId: owner.opportunityId },
      },
    ]);
    expect(await creatorNotifications(t, pending.creatorId)).toEqual([closedNotice(pending)]);
  });
});

describe("opportunity associations", () => {
  test("invalid skills on create leave no opportunity or association rows behind", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedCampaign(t, { subject: "invalid_creation_tags" });
    await expectApiError(
      () =>
        t.run((ctx) =>
          createOpportunity(
            ctx,
            owner.membership,
            opportunityArgs(owner.campaignId, { niches: ["databases"], skills: ["unknown"] }),
          ),
        ),
      "invalid_state",
      "invalid_skill",
    );
    expect(await t.run((ctx) => ctx.db.query("opportunities").take(10))).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("opportunityNiches").take(10))).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("opportunitySkills").take(10))).toEqual([]);
  });

  test("selection updates normalize, deduplicate, preserve omitted fields, and clear independently", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "tags_owner" },
      { niches: ["databases"], skills: ["python"] },
    );
    const replaced = await t.run((ctx) =>
      updateOpportunity(ctx, owner.membership, owner.opportunityId, {
        niches: ["Web Development", "web-development"],
        skills: ["C#", "TypeScript", "C#"],
      }),
    );
    expect(replaced).toMatchObject({
      niches: ["web-development"],
      skills: ["c-sharp", "typescript"],
    });
    const cleared = await t.run((ctx) =>
      updateOpportunity(ctx, owner.membership, owner.opportunityId, { skills: [] }),
    );
    expect(cleared).toMatchObject({ niches: ["web-development"], skills: [] });
    expect(await t.run((ctx) => ctx.db.query("opportunityNiches").take(10))).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query("opportunitySkills").take(10))).toEqual([]);
  });

  test("invalid skills roll back niche and opportunity changes together", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "tags_atomic" },
      { niches: ["databases"], skills: ["python"] },
    );
    const before = await readOpportunitySelections(t, owner.opportunityId);
    await expectApiError(
      () =>
        t.run((ctx) =>
          updateOpportunity(ctx, owner.membership, owner.opportunityId, {
            niches: ["web-development"],
            skills: ["unknown"],
            title: "Changed",
          }),
        ),
      "invalid_state",
      "invalid_skill",
    );
    expect(await readOpportunitySelections(t, owner.opportunityId)).toEqual(before);
  });

  test("removing a draft removes its associations without affecting another opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "tags_remove" },
      { status: "draft", niches: ["llms"], skills: ["python"] },
    );
    const other = await seedOpportunity(
      t,
      { subject: "tags_sibling" },
      { niches: ["databases"], skills: ["typescript"] },
    );
    await t.run((ctx) => removeOpportunity(ctx, owner.membership, owner.opportunityId));
    expect(await t.run((ctx) => ctx.db.get("opportunities", owner.opportunityId))).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("opportunityNiches").take(10))).toMatchObject([
      { opportunityId: other.opportunityId, name: "databases" },
    ]);
    expect(await t.run((ctx) => ctx.db.query("opportunitySkills").take(10))).toMatchObject([
      { opportunityId: other.opportunityId, name: "typescript" },
    ]);
  });

  test("language updates normalize, deduplicate, and clear independently", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "language_owner" },
      { skills: ["python"], languages: ["English"] },
    );
    const replaced = await t.run((ctx) =>
      updateOpportunity(ctx, owner.membership, owner.opportunityId, {
        languages: ["Spanish", "spanish", "Chinese (simplified)"],
      }),
    );
    expect(replaced).toMatchObject({
      skills: ["python"],
      languages: ["spanish", "chinese-simplified"],
    });
    const cleared = await t.run((ctx) =>
      updateOpportunity(ctx, owner.membership, owner.opportunityId, { languages: [] }),
    );
    expect(cleared).toMatchObject({ skills: ["python"], languages: [] });
    expect(await t.run((ctx) => ctx.db.query("opportunityLanguages").take(10))).toEqual([]);
  });

  test("an unknown language on create leaves no opportunity or association rows behind", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedCampaign(t, { subject: "invalid_language" });
    await expectApiError(
      () =>
        t.run((ctx) =>
          createOpportunity(
            ctx,
            owner.membership,
            opportunityArgs(owner.campaignId, {
              niches: ["databases"],
              languages: ["klingon"],
            }),
          ),
        ),
      "invalid_state",
      "invalid_language",
    );
    expect(await t.run((ctx) => ctx.db.query("opportunities").take(10))).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("opportunityNiches").take(10))).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("opportunityLanguages").take(10))).toEqual([]);
  });

  test("rejects more languages than the shared maximum", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "too_many_languages" });
    await expectApiError(
      () =>
        t.run((ctx) =>
          updateOpportunity(ctx, owner.membership, owner.opportunityId, {
            languages: LANGUAGES.slice(0, MAX_LANGUAGES + 1).map((option) => option.name),
          }),
        ),
      "invalid_state",
      "too_many_languages",
    );
    expect(await t.run((ctx) => ctx.db.query("opportunityLanguages").take(10))).toEqual([]);
  });

  test("removing a draft removes its languages without affecting another opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "language_remove" },
      { status: "draft", languages: ["english"] },
    );
    const other = await seedOpportunity(
      t,
      { subject: "language_sibling" },
      { languages: ["french"] },
    );
    await t.run((ctx) => removeOpportunity(ctx, owner.membership, owner.opportunityId));
    expect(await t.run((ctx) => ctx.db.query("opportunityLanguages").take(10))).toMatchObject([
      { opportunityId: other.opportunityId, name: "french" },
    ]);
  });

  test("filtered discovery paginates matching rows while hiding paused campaigns", async () => {
    const t = convexTest(schema, modules);
    await seedOpportunity(t, { subject: "off_niche" }, { niches: ["databases"] });
    const hidden = await seedOpportunity(t, { subject: "hidden_niche" }, { niches: ["llms"] });
    await t.run((ctx) => ctx.db.patch("campaigns", hidden.campaignId, { status: "paused" }));
    const first = await seedOpportunity(
      t,
      { subject: "new_niche" },
      { niches: ["llms"], skills: ["python"] },
    );
    const second = await seedOpportunity(t, { subject: "second_niche" }, { niches: ["llms"] });
    const firstPage = await t.run((ctx) =>
      discoverOpportunities(ctx, {
        niches: ["LLMs"],
        paginationOpts: { numItems: 1, cursor: null },
      }),
    );
    const secondPage = await t.run((ctx) =>
      discoverOpportunities(ctx, {
        niches: ["LLMs"],
        paginationOpts: { numItems: 1, cursor: firstPage.continueCursor },
      }),
    );
    expect(firstPage.page.map(({ _id, niches, skills }) => ({ _id, niches, skills }))).toEqual([
      { _id: first.opportunityId, niches: ["llms"], skills: ["python"] },
    ]);
    expect(firstPage.isDone).toBe(false);
    expect(secondPage.page.map(({ _id, niches, skills }) => ({ _id, niches, skills }))).toEqual([
      { _id: second.opportunityId, niches: ["llms"], skills: [] },
    ]);
    // A full stream page may need one more read to discover the end of the index.
    const lastPage = await t.run((ctx) =>
      discoverOpportunities(ctx, {
        niches: ["LLMs"],
        paginationOpts: { numItems: 1, cursor: secondPage.continueCursor },
      }),
    );
    expect(lastPage.page).toEqual([]);
    expect(lastPage.isDone).toBe(true);
  });
});

describe("opportunity niches", () => {
  const firstPage = { numItems: 10, cursor: null };

  test("create stores niches by their lowercase name, without repeats", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "niche_owner" });

    const opportunityId = await t.run(
      async (ctx) =>
        await createOpportunity(
          ctx,
          membership,
          opportunityArgs(campaignId, {
            niches: ["LLMs", "AI Agents", "llms"],
            skills: ["C++", "TypeScript", "C++"],
          }),
        ),
    );

    const stored = await t.run(async (ctx) => await ctx.db.get("opportunities", opportunityId));
    expect(stored).not.toHaveProperty("niches");
    expect(await t.run((ctx) => ctx.db.query("opportunityNiches").take(10))).toMatchObject([
      { opportunityId, name: "llms" },
      { opportunityId, name: "ai-agents" },
    ]);
    expect(await t.run((ctx) => ctx.db.query("opportunitySkills").take(10))).toMatchObject([
      { opportunityId, name: "c-plus-plus" },
      { opportunityId, name: "typescript" },
    ]);
  });

  test("create refuses a niche that isn't on the list", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, membership } = await seedCampaign(t, { subject: "niche_owner" });

    await expect(
      t.run(
        async (ctx) =>
          await createOpportunity(
            ctx,
            membership,
            opportunityArgs(campaignId, { niches: ["crypto"] }),
          ),
      ),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "invalid_niche" } });
  });

  test("update replaces niches, and an empty list clears them", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "niche_owner" },
      { niches: ["developer-tools"] },
    );

    const replaced = await t.run(
      async (ctx) =>
        await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
          niches: ["game-dev", "developer-tools"],
        }),
    );
    const cleared = await t.run(
      async (ctx) =>
        await updateOpportunity(ctx, owner.membership, owner.opportunityId, { niches: [] }),
    );

    expect(replaced.niches).toEqual(["game-dev", "developer-tools"]);
    expect(cleared.niches).toEqual([]);
    expect(await t.run(async (ctx) => await ctx.db.query("opportunityNiches").take(10))).toEqual(
      [],
    );
  });

  test("update leaves niches alone when they aren't sent", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(
      t,
      { subject: "niche_owner" },
      { niches: ["developer-tools"] },
    );

    const updated = await t.run(
      async (ctx) =>
        await updateOpportunity(ctx, owner.membership, owner.opportunityId, { title: "Renamed" }),
    );

    expect(updated.niches).toEqual(["developer-tools"]);
  });

  test("update refuses too many niches without changing the opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "niche_owner" });
    const before = await t.run(
      async (ctx) => await ctx.db.get("opportunities", owner.opportunityId),
    );

    await expect(
      t.run(
        async (ctx) =>
          await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
            niches: NICHES.slice(0, MAX_NICHES + 1).map((niche) => niche.name),
          }),
      ),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "too_many_niches" } });
    expect(
      await t.run(async (ctx) => await ctx.db.get("opportunities", owner.opportunityId)),
    ).toEqual(before);
  });

  test("update refuses too many skills without changing the opportunity", async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "skill_owner" }, { skills: ["python"] });
    const before = await readOpportunitySelections(t, owner.opportunityId);

    await expect(
      t.run(
        async (ctx) =>
          await updateOpportunity(ctx, owner.membership, owner.opportunityId, {
            skills: SKILLS.slice(0, MAX_SKILLS + 1).map((skill) => skill.name),
          }),
      ),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "too_many_skills" } });
    expect(await readOpportunitySelections(t, owner.opportunityId)).toEqual(before);
  });

  test(`update accepts ${MAX_NICHES} niches and ${MAX_SKILLS} skills together`, async () => {
    const t = convexTest(schema, modules);
    const owner = await seedOpportunity(t, { subject: "selection_owner" });
    const niches = NICHES.slice(0, MAX_NICHES).map((niche) => niche.name);
    const skills = SKILLS.slice(0, MAX_SKILLS).map((skill) => skill.name);

    const updated = await t.run(
      async (ctx) =>
        await updateOpportunity(ctx, owner.membership, owner.opportunityId, { niches, skills }),
    );
    const stored = await t.run(async (ctx) => {
      const opportunity = await ctx.db.get("opportunities", owner.opportunityId);
      if (opportunity === null) throw new Error("expected seeded opportunity");
      return await getOpportunityView(ctx, opportunity);
    });

    expect(updated).toMatchObject({ niches, skills });
    expect(stored).toMatchObject({ niches, skills });
  });

  test("creator briefs always include niches, empty when none were set", async () => {
    const t = convexTest(schema, modules);
    const tagged = await seedOpportunity(
      t,
      { subject: "niche_owner" },
      { niches: ["web-development"] },
    );
    const untagged = await seedOpportunity(t, { subject: "niche_owner" });

    const feed = await t.run(
      async (ctx) => await discoverOpportunities(ctx, { paginationOpts: firstPage }),
    );
    const niches = Object.fromEntries(feed.page.map((brief) => [brief._id, brief.niches]));

    expect(niches).toEqual({
      [tagged.opportunityId]: ["web-development"],
      [untagged.opportunityId]: [],
    });
  });

  test("discover filters to one niche", async () => {
    const t = convexTest(schema, modules);
    const fitness = await seedOpportunity(
      t,
      { subject: "niche_owner" },
      { niches: ["devops", "cybersecurity"] },
    );
    await seedOpportunity(t, { subject: "niche_owner" }, { niches: ["game-dev"] });
    await seedOpportunity(t, { subject: "niche_owner" });

    const feed = await t.run(
      async (ctx) =>
        await discoverOpportunities(ctx, { niches: ["cybersecurity"], paginationOpts: firstPage }),
    );

    expect(feed.page.map((brief) => brief._id)).toEqual([fitness.opportunityId]);
  });

  test("the niche filter fills the page instead of returning it short", async () => {
    const t = convexTest(schema, modules);
    // Three off-niche opportunities are read first, then one match.
    for (let i = 0; i < 3; i++) {
      await seedOpportunity(t, { subject: "niche_owner" }, { niches: ["game-dev"] });
    }
    const match = await seedOpportunity(t, { subject: "niche_owner" }, { niches: ["llms"] });

    const feed = await t.run(
      async (ctx) =>
        await discoverOpportunities(ctx, {
          niches: ["LLMs"],
          paginationOpts: { numItems: 2, cursor: null },
        }),
    );

    expect(feed.page.map((brief) => brief._id)).toEqual([match.opportunityId]);
  });

  test("discover refuses a niche filter that isn't on the list", async () => {
    const t = convexTest(schema, modules);
    await seedOpportunity(t, { subject: "niche_owner" });

    await expect(
      t.run(
        async (ctx) =>
          await discoverOpportunities(ctx, { niches: ["crypto"], paginationOpts: firstPage }),
      ),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "invalid_niche" } });
  });
});

test("AI opportunities reject a deliverable without confirmed criteria", async () => {
  const t = convexTest(schema, modules);
  const owner = await seedCampaign(t, { subject: "ai-criteria-owner" });
  await expectApiError(
    () =>
      t.run((ctx) =>
        createOpportunity(
          ctx,
          owner.membership,
          opportunityArgs(owner.campaignId, {
            usesAiReviewDefault: true,
            deliverables: [
              deliverableArgs({
                reviewCriteria: [{ id: "product", description: "Mention the product." }],
              }),
              deliverableArgs({ reviewCriteria: [] }),
            ],
          }),
        ),
      ),
    "invalid_state",
    "ai_review_criteria_required",
  );
  expect(await t.run((ctx) => ctx.db.query("opportunities").collect())).toEqual([]);
});

test("enabling AI requires criteria on every existing deliverable", async () => {
  const t = convexTest(schema, modules);
  const owner = await seedOpportunity(
    t,
    { subject: "enable-ai-criteria" },
    {
      usesAiReviewDefault: false,
      deliverables: [deliverableArgs(), deliverableArgs({ reviewCriteria: undefined })],
    },
  );
  await expectApiError(
    () =>
      t.run((ctx) =>
        updateOpportunity(ctx, owner.membership, owner.opportunityId, {
          usesAiReviewDefault: true,
        }),
      ),
    "invalid_state",
    "ai_review_criteria_required",
  );
  expect(await t.run((ctx) => ctx.db.get("opportunities", owner.opportunityId))).toMatchObject({
    usesAiReviewDefault: false,
  });
});

test("AI publication rejects missing criteria even on an invalid stored draft", async () => {
  const t = convexTest(schema, modules);
  const owner = await seedOpportunity(
    t,
    { subject: "publish-ai-criteria" },
    {
      status: "draft",
      usesAiReviewDefault: false,
      deliverables: [deliverableArgs({ reviewCriteria: undefined })],
    },
  );
  // Simulate a preexisting invalid row; regular writes now reject this state.
  await t.run((ctx) =>
    ctx.db.patch("opportunities", owner.opportunityId, { usesAiReviewDefault: true }),
  );
  await expectApiError(
    () => t.run((ctx) => publishOpportunity(ctx, owner.membership, owner.opportunityId)),
    "invalid_state",
    "ai_review_criteria_required",
  );
  expect(await t.run((ctx) => ctx.db.get("opportunities", owner.opportunityId))).toMatchObject({
    status: "draft",
  });
});

test("AI resume rejects missing criteria without reopening the opportunity", async () => {
  const t = convexTest(schema, modules);
  const owner = await seedOpportunity(
    t,
    { subject: "resume-ai-criteria" },
    {
      usesAiReviewDefault: false,
      deliverables: [deliverableArgs({ reviewCriteria: undefined })],
    },
  );
  await t.run((ctx) =>
    ctx.db.patch("opportunities", owner.opportunityId, {
      status: "paused",
      usesAiReviewDefault: true,
    }),
  );
  await expectApiError(
    () => t.run((ctx) => resumeOpportunity(ctx, owner.membership, owner.opportunityId)),
    "invalid_state",
    "ai_review_criteria_required",
  );
  expect(await t.run((ctx) => ctx.db.get("opportunities", owner.opportunityId))).toMatchObject({
    status: "paused",
  });
});
