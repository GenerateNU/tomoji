/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import type { Id } from "../../_generated/dataModel";
import { getCreatorViewActivity } from "../../models/creatorActivity";
import schema from "../../schema";
import { expectApiError, seedAssignmentFixture, seedPost, type TestConvex } from "../helpers";

const modules = import.meta.glob("../../**/*.ts");

const DAY = 86_400_000;
// A Tuesday, so a reading an hour either side of it lands on a different date.
const from = Date.UTC(2026, 11, 1);
const range = { from, to: from + 7 * DAY, timeZone: "UTC" };

async function seedReadings(
  t: TestConvex,
  postId: Id<"posts">,
  readings: [observedAt: number, views: number][],
) {
  await t.run(async (ctx) => {
    for (const [observedAt, views] of readings) {
      await ctx.db.insert("postViewSnapshots", {
        postId,
        observedAt,
        views,
        sourceKey: `${postId}:${observedAt}`,
        receivedAt: observedAt,
      });
    }
  });
}

const activityFor = async (
  t: TestConvex,
  creatorId: Id<"creators">,
  overrides: Partial<typeof range> = {},
) => await t.run(async (ctx) => getCreatorViewActivity(ctx, creatorId, { ...range, ...overrides }));

describe("getCreatorViewActivity", () => {
  test("reports each day's rise between consecutive readings", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const postId = await seedPost(t, fixture.assignmentId);
    await seedReadings(t, postId, [
      [from - DAY, 100],
      [from + 1 * DAY, 180],
      [from + 2 * DAY, 230],
    ]);

    expect(await activityFor(t, fixture.creatorId)).toEqual({
      days: [
        { date: "2026-12-02", postsMeasured: 1, newViews: 80 },
        { date: "2026-12-03", postsMeasured: 1, newViews: 50 },
      ],
      isPartial: false,
    });
  });

  test("opens the series at the first reading when nothing came before it", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const postId = await seedPost(t, fixture.assignmentId);
    await seedReadings(t, postId, [
      [from + 1 * DAY, 500],
      [from + 2 * DAY, 560],
    ]);

    // 500 is the post's whole history, not one day's accrual, so the first day
    // counts as measured but brings no attributable views.
    expect(await activityFor(t, fixture.creatorId)).toEqual({
      days: [
        { date: "2026-12-02", postsMeasured: 1, newViews: 0 },
        { date: "2026-12-03", postsMeasured: 1, newViews: 60 },
      ],
      isPartial: false,
    });
  });

  test("a count that goes backwards contributes nothing, never a negative", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const postId = await seedPost(t, fixture.assignmentId);
    await seedReadings(t, postId, [
      [from - DAY, 900],
      [from + 1 * DAY, 400],
      [from + 2 * DAY, 450],
    ]);

    expect(await activityFor(t, fixture.creatorId)).toEqual({
      days: [
        { date: "2026-12-02", postsMeasured: 1, newViews: 0 },
        { date: "2026-12-03", postsMeasured: 1, newViews: 50 },
      ],
      isPartial: false,
    });
  });

  test("sums every post read that day and counts them once each", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const first = await seedPost(t, fixture.assignmentId);
    const second = await seedPost(t, fixture.assignmentId);
    await seedReadings(t, first, [
      [from - DAY, 10],
      [from + DAY, 40],
      // A second reading of the same post on the same day, from an ad-hoc read.
      [from + DAY + 3_600_000, 55],
    ]);
    await seedReadings(t, second, [
      [from - DAY, 0],
      [from + DAY, 7],
    ]);

    expect(await activityFor(t, fixture.creatorId)).toEqual({
      days: [{ date: "2026-12-02", postsMeasured: 2, newViews: 52 }],
      isPartial: false,
    });
  });

  test("cuts days on the caller's own zone, not on UTC", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const postId = await seedPost(t, fixture.assignmentId);
    // 23:00 UTC on the 1st is already the 2nd in Sydney (UTC+11).
    await seedReadings(t, postId, [
      [from - DAY, 100],
      [from + 23 * 3_600_000, 150],
    ]);

    expect((await activityFor(t, fixture.creatorId)).days).toEqual([
      { date: "2026-12-01", postsMeasured: 1, newViews: 50 },
    ]);
    expect(
      (await activityFor(t, fixture.creatorId, { timeZone: "Australia/Sydney" })).days,
    ).toEqual([{ date: "2026-12-02", postsMeasured: 1, newViews: 50 }]);
  });

  test("leaves out a day with no reading rather than reporting it as zero", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const postId = await seedPost(t, fixture.assignmentId);
    await seedReadings(t, postId, [
      [from - DAY, 10],
      [from + 1 * DAY, 20],
      [from + 4 * DAY, 90],
    ]);

    expect((await activityFor(t, fixture.creatorId)).days.map((day) => day.date)).toEqual([
      "2026-12-02",
      "2026-12-05",
    ]);
  });

  test("ignores readings outside the window", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const postId = await seedPost(t, fixture.assignmentId);
    await seedReadings(t, postId, [
      [from - DAY, 10],
      [from + 1 * DAY, 20],
      [from + 30 * DAY, 9_000],
    ]);

    expect(await activityFor(t, fixture.creatorId)).toEqual({
      days: [{ date: "2026-12-02", postsMeasured: 1, newViews: 10 }],
      isPartial: false,
    });
  });

  test("ignores an unverified post's readings", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const postId = await seedPost(t, fixture.assignmentId);
    await t.run(async (ctx) => await ctx.db.patch("posts", postId, { isVerified: false }));
    await seedReadings(t, postId, [
      [from - DAY, 10],
      [from + DAY, 900],
    ]);

    expect(await activityFor(t, fixture.creatorId)).toEqual({ days: [], isPartial: false });
  });

  test("is empty for a creator with no posts", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);

    expect(await activityFor(t, fixture.creatorId)).toEqual({ days: [], isPartial: false });
  });

  test.each([
    { case: "a reversed window", overrides: { from: range.to, to: range.from } },
    { case: "a window longer than the grid", overrides: { to: from + 170 * DAY } },
    { case: "a fractional boundary", overrides: { to: from + 1.5 } },
  ])("rejects $case", async ({ overrides }) => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);

    await expectApiError(
      () => activityFor(t, fixture.creatorId, overrides),
      "invalid_state",
      "activity_range_invalid",
    );
  });

  test("rejects a time zone that is not a real one", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);

    await expectApiError(
      () => activityFor(t, fixture.creatorId, { timeZone: "Mars/Olympus" }),
      "invalid_state",
      "activity_time_zone_invalid",
    );
  });
});
