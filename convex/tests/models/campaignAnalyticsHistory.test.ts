/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../../_generated/api";
import schema from "../../schema";
import { seedAssignmentFixture, seedPayout, seedPost } from "../helpers";

const modules = import.meta.glob("../../**/*.ts");
const DAY = 86_400_000;
const START = Date.UTC(2026, 10, 2);

async function setup() {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const fixture = await seedAssignmentFixture(t);
  const postId = await seedPost(t, fixture.assignmentId);
  const campaignId = await t.run(async (ctx) => {
    await ctx.db.patch("posts", postId, { postedAt: START, firstVerifiedAt: START });
    return (await ctx.db.get("assignments", fixture.assignmentId))!.campaignId;
  });
  return { t, fixture, postId, campaignId };
}

describe("analytics history range baselines", () => {
  test.each([0, 2])(
    "excludes pre-verification legacy views from a range starting %i days after publication",
    async (fromDay) => {
      const { t, fixture, postId, campaignId } = await setup();
      const verifiedAt = START + 2 * DAY;
      const endsAt = verifiedAt + 32 * DAY;
      await t.run(async (ctx) => {
        await ctx.db.patch("posts", postId, { firstVerifiedAt: verifiedAt });
        await ctx.db.patch("campaigns", campaignId, { status: "closed", closedAt: START });
        for (const [observedAt, views] of [
          [verifiedAt - 1, 100],
          [verifiedAt, 90],
          [endsAt, 110],
          [endsAt + 1, 1_000],
        ]) {
          await ctx.db.insert("postViewSnapshots", {
            postId,
            observedAt,
            receivedAt: observedAt,
            sourceKey: `legacy:${observedAt}`,
            views,
          });
        }
      });
      const range = { campaignId, from: START + fromDay * DAY, to: endsAt + DAY };
      const history = await fixture.asCompany.query(
        api.campaignAnalytics.performanceHistory,
        range,
      );
      expect(history.points.map((point) => point.metrics.views)).toEqual([
        ...Array.from({ length: 2 - fromDay }, () => null),
        ...Array.from({ length: 32 }, () => 90),
        110,
      ]);
      expect(history.isPartial).toBe(false);
      const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
        ...range,
        postId,
      });
      expect(detail.history.every((point) => point.at >= verifiedAt && point.at <= endsAt)).toBe(
        true,
      );
      expect(detail.history.filter((point) => point.metrics.views !== null)).toMatchObject([
        { at: verifiedAt, metrics: { views: 90 } },
        { at: endsAt, metrics: { views: 110 } },
      ]);
      expect(detail.isPartial).toBe(false);
    },
  );

  test.each(["analytics", "legacy", "mixed"] as const)(
    "retains unresolved %s views regressions when the selected range advances",
    async (source) => {
      const { t, fixture, postId, campaignId } = await setup();
      await t.run(async (ctx) => {
        for (let index = 0; index < 13; index++) {
          const observedAt = START + index * DAY;
          const fields = {
            postId,
            observedAt,
            receivedAt: observedAt,
            sourceKey: `reading:${index}`,
            views: index === 0 || index === 12 ? 100 : 90,
          };
          if (source === "legacy" || (source === "mixed" && index === 0)) {
            await ctx.db.insert("postViewSnapshots", fields);
          } else {
            await ctx.db.insert("postMetricSnapshots", {
              ...fields,
              likes: 10,
              comments: 2,
              reposts: 1,
              quotes: 1,
            });
          }
        }
      });
      const wide = await fixture.asCompany.query(api.campaignAnalytics.performanceHistory, {
        campaignId,
        from: START,
        to: START + 14 * DAY,
      });
      const range = { campaignId, from: START + 10 * DAY, to: START + 14 * DAY };
      const narrow = await fixture.asCompany.query(api.campaignAnalytics.performanceHistory, range);
      expect(narrow.points.map((point) => point.metrics.views)).toEqual([null, null, 100, 100]);
      expect(narrow.points).toEqual(wide.points.slice(10));
      expect(narrow.isPartial).toBe(false);

      const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
        ...range,
        postId,
      });
      expect(
        detail.history
          .filter((point) => point.at >= range.from)
          .map((point) => point.metrics.views),
      ).toEqual([null, null, 100]);
      // Read the earlier evidence to establish the guard, without extending the chart's range.
      expect(detail.history.filter((point) => point.at < range.from)).toHaveLength(1);
      expect(detail.history[0]).toMatchObject({ at: START + 9 * DAY, metrics: { views: null } });
      expect(detail.isPartial).toBe(false);
    },
  );

  test.each(["postMetricSnapshots", "postViewSnapshots"] as const)(
    "keeps views unavailable when the %s baseline exceeds the shared read budget",
    async (table) => {
      const { t, fixture, postId, campaignId } = await setup();
      await seedPayout(t, fixture.assignmentId, {
        postId,
        amount: 2_345,
        paymentStatus: "transferred",
        transferredAt: START,
      });
      // Insert in bounded batches; query-side transaction limits remain enabled.
      for (let first = 0; first < 6_001; first += 500) {
        await t.run(async (ctx) => {
          for (let index = first; index < Math.min(first + 500, 6_001); index++) {
            await ctx.db.insert(table, {
              postId,
              observedAt: START + index,
              receivedAt: START + index,
              sourceKey: `reading:${index}`,
              views: index === 0 ? 100 : 90,
              ...(table === "postMetricSnapshots"
                ? { likes: 10, comments: 2, reposts: 1, quotes: 1 }
                : {}),
            });
          }
        });
      }
      const range = { campaignId, from: START + DAY, to: START + 2 * DAY };
      const history = await fixture.asCompany.query(
        api.campaignAnalytics.performanceHistory,
        range,
      );
      expect(history).toMatchObject({
        isPartial: true,
        points: [{ metrics: { views: null } }],
      });
      const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
        ...range,
        postId,
      });
      expect(detail.isPartial).toBe(true);
      expect(detail.spentAmount).toBe(2_345);
      expect(detail.history).toHaveLength(1);
      expect(detail.history[0].metrics.views).toBeNull();
    },
  );

  test.each([
    { baselineCount: 5_999, earlierLegacyViews: 100, expectedViews: null, isPartial: true },
    { baselineCount: 5_999, earlierLegacyViews: null, expectedViews: 90, isPartial: false },
    { baselineCount: 2, earlierLegacyViews: 80, expectedViews: 90, isPartial: false },
  ])(
    "proves views with $baselineCount baseline readings and legacy views $earlierLegacyViews",
    async ({ baselineCount, earlierLegacyViews, expectedViews, isPartial }) => {
      const { t, fixture, postId, campaignId } = await setup();
      for (let first = 0; first < baselineCount; first += 500) {
        await t.run(async (ctx) => {
          for (let index = first; index < Math.min(first + 500, baselineCount); index++) {
            await ctx.db.insert("postMetricSnapshots", {
              postId,
              observedAt: START + index,
              receivedAt: START + index,
              sourceKey: `baseline:${index}`,
              likes: 10,
            });
          }
        });
      }
      const range = { campaignId, from: START + DAY, to: START + 3 * DAY };
      await t.run(async (ctx) => {
        if (earlierLegacyViews !== null) {
          await ctx.db.insert("postViewSnapshots", {
            postId,
            observedAt: range.from + 1,
            receivedAt: range.from + 1,
            sourceKey: "legacy:earlier",
            views: earlierLegacyViews,
          });
        }
        await ctx.db.insert("postMetricSnapshots", {
          postId,
          observedAt: range.from + 2,
          receivedAt: range.from + 2,
          sourceKey: "analytics:later",
          views: 90,
          likes: 12,
        });
      });
      const history = await fixture.asCompany.query(
        api.campaignAnalytics.performanceHistory,
        range,
      );
      expect(history.points.map((point) => point.metrics.views)).toEqual([
        expectedViews,
        expectedViews,
      ]);
      expect(history.points.map((point) => point.metrics.likes)).toEqual([12, 12]);
      expect(history.isPartial).toBe(isPartial);
      const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
        ...range,
        postId,
      });
      expect(detail.history.at(-1)).toMatchObject({
        at: range.from + 2,
        metrics: { views: expectedViews, likes: 12 },
      });
      expect(detail.isPartial).toBe(isPartial);
    },
  );

  test.each(["postMetricSnapshots", "postViewSnapshots"] as const)(
    "keeps proven earlier totals but stops carrying views after %s truncates",
    async (table) => {
      const { t, fixture, postId, campaignId } = await setup();
      for (let first = 0; first < 6_001; first += 500) {
        await t.run(async (ctx) => {
          for (let index = first; index < Math.min(first + 500, 6_001); index++) {
            const observedAt = index < 6_000 ? START + index : START + DAY;
            await ctx.db.insert(table, {
              postId,
              observedAt,
              receivedAt: observedAt,
              sourceKey: `reading:${index}`,
              views: index < 6_000 ? 90 : 100,
            });
          }
        });
      }
      const range = { campaignId, from: START, to: START + 3 * DAY };
      const history = await fixture.asCompany.query(
        api.campaignAnalytics.performanceHistory,
        range,
      );
      expect(history.points.map((point) => point.metrics.views)).toEqual([90, null, null]);
      expect(history.isPartial).toBe(true);
      const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
        ...range,
        postId,
      });
      expect(detail.history).toHaveLength(6_000);
      expect(detail.history.every((point) => point.metrics.views === 90)).toBe(true);
      expect(detail.isPartial).toBe(true);
    },
  );

  test("shares the baseline read budget across posts and both evidence sources", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    const secondPostId = await seedPost(t, fixture.assignmentId);
    await t.run((ctx) =>
      ctx.db.patch("posts", secondPostId, { postedAt: START, firstVerifiedAt: START }),
    );
    for (const [id, views] of [
      [postId, 10],
      [secondPostId, 20],
    ] as const) {
      for (let first = 0; first < 3_001; first += 500) {
        await t.run(async (ctx) => {
          for (let index = first; index < Math.min(first + 500, 3_001); index++) {
            await ctx.db.insert(index % 2 ? "postViewSnapshots" : "postMetricSnapshots", {
              postId: id,
              observedAt: START + index,
              receivedAt: START + index,
              sourceKey: `reading:${index}`,
              views,
            });
          }
        });
      }
    }
    const range = { campaignId, from: START + DAY, to: START + 2 * DAY };
    const history = await fixture.asCompany.query(api.campaignAnalytics.performanceHistory, range);
    expect(history).toMatchObject({ isPartial: true, points: [{ metrics: { views: null } }] });
    for (const [id, views] of [
      [postId, 10],
      [secondPostId, 20],
    ] as const) {
      const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
        ...range,
        postId: id,
      });
      expect(detail.isPartial).toBe(false);
      expect(detail.history).toHaveLength(1);
      expect(detail.history[0].metrics.views).toBe(views);
    }
  });

  test("retains a complete 32-day history after its collection window has ended", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    await t.run(async (ctx) => {
      for (let day = 0; day <= 32; day++) {
        await ctx.db.insert("postMetricSnapshots", {
          postId,
          observedAt: START + day * DAY,
          receivedAt: START + day * DAY,
          sourceKey: `reading:${day}`,
          views: day * 100,
          likes: day,
        });
      }
    });
    const range = { campaignId, from: START + 60 * DAY, to: START + 61 * DAY };
    expect(
      await fixture.asCompany.query(api.campaignAnalytics.performanceHistory, range),
    ).toMatchObject({ isPartial: false, points: [{ metrics: { views: 3_200, likes: 32 } }] });
    const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
      ...range,
      postId,
    });
    expect(detail.isPartial).toBe(false);
    expect(detail.history).toEqual([
      {
        at: START + 32 * DAY,
        metrics: { views: 3_200, likes: 32, comments: null, reposts: null, quotes: null },
      },
    ]);
  });
});
