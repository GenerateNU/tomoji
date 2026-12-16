/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  createPost,
  saveSyncedCounts,
  updatePostEngagement,
  updatePostViews,
} from "../../models/posts";
import { recordPostMetricSnapshot } from "../../models/postMetricSnapshots";
import type { Id } from "../../_generated/dataModel";
import schema from "../../schema";
import { seedOneSubmission, type TestConvex } from "../helpers";

const modules = import.meta.glob("../../**/*.ts");
const NOW = Date.parse("2026-12-05T12:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

async function seedPost(t: TestConvex) {
  const { fixture, submissionId } = await seedOneSubmission(t, "approved");
  const postId = await t.run((ctx) =>
    createPost(ctx, fixture.creatorId, {
      submissionId,
      url: "https://x.com/creator/status/1843000000000000001",
    }),
  );
  // All readings, including delayed observations, follow the original verification.
  await t.run((ctx) =>
    ctx.db.patch("posts", postId, { isVerified: true, firstVerifiedAt: NOW - 60_000 }),
  );
  return postId;
}

async function snapshots(t: TestConvex, postId: Id<"posts">) {
  return t.run((ctx) =>
    ctx.db
      .query("postMetricSnapshots")
      .withIndex("by_postId_and_observedAt", (q) => q.eq("postId", postId))
      .take(20),
  );
}

test("a metrics sync keeps all five observed counters as historical evidence", async () => {
  const t = convexTest(schema, modules);
  const postId = await seedPost(t);
  await t.run((ctx) =>
    saveSyncedCounts(ctx, [
      { postId, views: 100, engagement: { likes: 10, comments: 4, reposts: 3, quotes: 2 } },
    ]),
  );

  const stored = await snapshots(t, postId);
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({
    postId,
    observedAt: NOW,
    receivedAt: NOW,
    views: 100,
    likes: 10,
    comments: 4,
    reposts: 3,
    quotes: 2,
  });
});

test("partial observations never backfill absent counters from the latest post", async () => {
  const t = convexTest(schema, modules);
  const postId = await seedPost(t);
  await t.run((ctx) => updatePostEngagement(ctx, postId, { likes: 10, comments: 4 }));
  vi.setSystemTime(NOW + 1_000);
  await t.run((ctx) => updatePostViews(ctx, postId, 100));
  vi.setSystemTime(NOW + 2_000);
  await t.run((ctx) => updatePostEngagement(ctx, postId, { likes: 15 }));

  const stored = await snapshots(t, postId);
  expect(stored).toHaveLength(3);
  expect(stored[0]).toMatchObject({ observedAt: NOW, likes: 10, comments: 4 });
  expect(stored[0]).not.toHaveProperty("views");
  expect(stored[1]).toMatchObject({ observedAt: NOW + 1_000, views: 100 });
  expect(stored[1]).not.toHaveProperty("likes");
  expect(stored[2]).toMatchObject({ observedAt: NOW + 2_000, likes: 15 });
  expect(stored[2]).not.toHaveProperty("comments");
  expect(await t.run((ctx) => ctx.db.get("posts", postId))).toMatchObject({
    views: 100,
    likes: 15,
    comments: 4,
  });
});

test("an identical delayed retry does not add evidence or change its receipt time", async () => {
  const t = convexTest(schema, modules);
  const postId = await seedPost(t);
  const reading = { postId, views: 100, engagement: { likes: 10 }, observedAt: NOW };
  await t.run((ctx) => saveSyncedCounts(ctx, [reading]));
  const original = await snapshots(t, postId);
  vi.setSystemTime(NOW + 60_000);
  expect(await t.run((ctx) => saveSyncedCounts(ctx, [reading]))).toEqual({ saved: 1, skipped: [] });
  expect(await snapshots(t, postId)).toEqual(original);

  // Existing observations also reconcile when another server's clock reads earlier.
  vi.setSystemTime(NOW - 1_000);
  expect(await t.run((ctx) => saveSyncedCounts(ctx, [reading]))).toEqual({ saved: 1, skipped: [] });
  expect(await snapshots(t, postId)).toEqual(original);
});

test("older observations add history without rewinding current counters or freshness", async () => {
  const t = convexTest(schema, modules);
  const postId = await seedPost(t);
  await t.run((ctx) =>
    saveSyncedCounts(ctx, [
      {
        postId,
        views: 200,
        engagement: { likes: 20, comments: 4 },
        observedAt: NOW,
      },
    ]),
  );
  vi.setSystemTime(NOW + 1_000);
  await t.run((ctx) =>
    saveSyncedCounts(ctx, [
      {
        postId,
        views: 100,
        engagement: { likes: 10, comments: 2 },
        observedAt: NOW - 1_000,
      },
    ]),
  );
  expect(await snapshots(t, postId)).toHaveLength(2);
  expect(await t.run((ctx) => ctx.db.get("posts", postId))).toMatchObject({
    views: 200,
    viewsUpdatedAt: NOW,
    likes: 20,
    comments: 4,
  });
});

test("a newer views-only reading does not block newer likes from a delayed sparse reading", async () => {
  const t = convexTest(schema, modules);
  const postId = await seedPost(t);
  await t.run((ctx) => updatePostEngagement(ctx, postId, { likes: 9, comments: 3 }));
  vi.setSystemTime(NOW + 2_000);
  await t.run((ctx) => updatePostViews(ctx, postId, 200));
  await t.run((ctx) =>
    saveSyncedCounts(ctx, [
      { postId, views: 190, engagement: { likes: 10 }, observedAt: NOW + 1_000 },
    ]),
  );

  expect(await t.run((ctx) => ctx.db.get("posts", postId))).toMatchObject({
    views: 200,
    viewsUpdatedAt: NOW + 2_000,
    likes: 10,
    comments: 3,
    engagementUpdatedAt: { likes: NOW + 1_000, comments: NOW },
  });
});

test("a sparse reading advances only counters newer than their own last observation", async () => {
  const t = convexTest(schema, modules);
  const postId = await seedPost(t);
  await t.run((ctx) => updatePostEngagement(ctx, postId, { likes: 9, comments: 3 }));
  vi.setSystemTime(NOW + 3_000);
  await t.run((ctx) => updatePostEngagement(ctx, postId, { likes: 11 }));
  await t.run((ctx) =>
    saveSyncedCounts(ctx, [
      { postId, views: 200, engagement: { likes: 10, comments: 5 }, observedAt: NOW + 2_000 },
    ]),
  );

  expect(await t.run((ctx) => ctx.db.get("posts", postId))).toMatchObject({
    views: 200,
    viewsUpdatedAt: NOW + 2_000,
    likes: 11,
    comments: 5,
    engagementUpdatedAt: { likes: NOW + 3_000, comments: NOW + 2_000 },
  });
  expect(await snapshots(t, postId)).toHaveLength(3);
});

test("legacy engagement gets a real field timestamp without inheriting a views-only clock", async () => {
  const t = convexTest(schema, modules);
  const postId = await seedPost(t);
  await t.run((ctx) => ctx.db.patch("posts", postId, { likes: 9, comments: 3 }));
  vi.setSystemTime(NOW + 2_000);
  await t.run((ctx) => updatePostViews(ctx, postId, 200));
  await t.run((ctx) =>
    saveSyncedCounts(ctx, [
      { postId, views: 190, engagement: { likes: 10 }, observedAt: NOW + 1_000 },
    ]),
  );

  expect(await t.run((ctx) => ctx.db.get("posts", postId))).toMatchObject({
    views: 200,
    likes: 10,
    comments: 3,
    engagementUpdatedAt: { likes: NOW + 1_000 },
  });
  expect(
    (await t.run((ctx) => ctx.db.get("posts", postId)))!.engagementUpdatedAt,
  ).not.toHaveProperty("comments");
});

test("a view evidence conflict leaves no orphan analytics snapshot or engagement update", async () => {
  const t = convexTest(schema, modules);
  const postId = await seedPost(t);
  await t.run((ctx) =>
    ctx.db.insert("postViewSnapshots", {
      postId,
      observedAt: NOW,
      receivedAt: NOW,
      views: 50,
      sourceKey: "original-evidence",
    }),
  );
  const result = await t.run((ctx) =>
    saveSyncedCounts(ctx, [
      {
        postId,
        views: 100,
        engagement: { likes: 10 },
        observedAt: NOW,
      },
    ]),
  );
  expect(result).toEqual({
    saved: 0,
    skipped: [{ postId, reason: "view_snapshot_time_conflict" }],
  });
  expect(await snapshots(t, postId)).toEqual([]);
  expect(await t.run((ctx) => ctx.db.get("posts", postId))).not.toHaveProperty("likes");
});

test("source identity cannot be reused to rewrite observed counters", async () => {
  const t = convexTest(schema, modules);
  const postId = await seedPost(t);
  const reading = { postId, sourceKey: "collection:1", observedAt: NOW, likes: 10 };
  await t.run((ctx) => recordPostMetricSnapshot(ctx, reading));
  await expect(
    t.run((ctx) => recordPostMetricSnapshot(ctx, { ...reading, likes: 11 })),
  ).rejects.toMatchObject({ data: { code: "conflict", reason: "metric_snapshot_conflict" } });
  expect(await snapshots(t, postId)).toHaveLength(1);
});

test("future or invalid observations write neither current counts nor either history", async () => {
  const t = convexTest(schema, modules);
  const postId = await seedPost(t);
  for (const reading of [
    { postId, views: 100, engagement: { likes: -1 }, observedAt: NOW },
    { postId, views: 100, engagement: { likes: 1 }, observedAt: NOW + 1_000 },
  ]) {
    expect((await t.run((ctx) => saveSyncedCounts(ctx, [reading]))).saved).toBe(0);
  }
  expect(await snapshots(t, postId)).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query("postViewSnapshots").take(10))).toEqual([]);
  expect(await t.run((ctx) => ctx.db.get("posts", postId))).not.toHaveProperty("views");
});

test("an analytics source conflict cannot partially append earnings evidence", async () => {
  const t = convexTest(schema, modules);
  const postId = await seedPost(t);
  const sourceKey = `metrics:${NOW}:${JSON.stringify({ views: 100, likes: 10 })}`;
  await t.run((ctx) =>
    recordPostMetricSnapshot(ctx, {
      postId,
      sourceKey,
      observedAt: NOW,
      views: 1,
    }),
  );
  const result = await t.run((ctx) =>
    saveSyncedCounts(ctx, [
      {
        postId,
        views: 100,
        engagement: { likes: 10 },
        observedAt: NOW,
      },
    ]),
  );
  expect(result).toEqual({ saved: 0, skipped: [{ postId, reason: "metric_snapshot_conflict" }] });
  expect(await t.run((ctx) => ctx.db.query("postViewSnapshots").take(10))).toEqual([]);
  expect(await t.run((ctx) => ctx.db.get("posts", postId))).not.toHaveProperty("views");
});
