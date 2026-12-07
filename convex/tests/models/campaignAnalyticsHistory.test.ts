/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../../_generated/api";
import schema from "../../schema";
import { seedAssignmentFixture, seedPost } from "../helpers";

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
      expect(detail.history).toHaveLength(1);
      expect(detail.history[0].metrics.views).toBeNull();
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
