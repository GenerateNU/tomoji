import { describe, expect, it } from "vitest";
import { groupOpportunities, summarizePosts } from "@/features/campaigns/analytics/data";
import { emptyAnalytics, sampleAnalytics } from "@/features/campaigns/analytics/sample-data";

describe("campaign analytics presentation data", () => {
  it("includes opportunities with no posts and their assigned creator counts", () => {
    const catalog = [
      {
        id: "empty-opportunity",
        title: "Prompt engineering tips",
        budgetAmount: 2500000,
        creatorCount: 2,
      },
    ];
    expect(groupOpportunities([], catalog)).toEqual([
      expect.objectContaining({
        ...catalog[0],
        postCount: 0,
        spentAmount: 0,
        creatorCount: 2,
      }),
    ]);
  });
  it("keeps sample spending and performance consistent across cards, history, and opportunities", () => {
    const totals = summarizePosts(sampleAnalytics.posts);
    const opportunities = groupOpportunities(sampleAnalytics.posts, sampleAnalytics.opportunities);
    expect(totals.spentAmount).toBe(146800);
    expect(totals.baseAmount + totals.cpmAmount).toBe(totals.spentAmount);
    expect(sampleAnalytics.history.reduce((sum, week) => sum + week.spentAmount, 0)).toBe(
      totals.spentAmount,
    );
    for (const metric of Object.keys(totals.metrics) as (keyof typeof totals.metrics)[]) {
      expect(sampleAnalytics.dailyMetrics.reduce((sum, day) => sum + day.metrics[metric], 0)).toBe(
        totals.metrics[metric],
      );
    }
    for (const post of sampleAnalytics.posts)
      expect(post.history.at(-1)?.metrics).toEqual(post.metrics);
    expect(sampleAnalytics.history).toHaveLength(12);
    expect(sampleAnalytics.dailyMetrics).toHaveLength(42);
    expect(opportunities.reduce((sum, row) => sum + row.spentAmount, 0)).toBe(totals.spentAmount);
    expect(opportunities.reduce((sum, row) => sum + row.postCount, 0)).toBe(totals.postCount);
  });

  it("counts a creator once per opportunity and does not mutate the supplied posts", () => {
    const post = sampleAnalytics.posts[0];
    const posts = [post, { ...post, id: "second-post" }];
    const before = structuredClone(posts);
    expect(summarizePosts(posts).creatorCount).toBe(1);
    expect(groupOpportunities(posts)[0]).toMatchObject({
      creatorCount: 1,
      postCount: 2,
    });
    expect(posts).toEqual(before);
  });

  it("represents an empty campaign without inventing results", () => {
    expect(summarizePosts(emptyAnalytics.posts)).toMatchObject({
      postCount: 0,
      spentAmount: 0,
    });
    expect(groupOpportunities(emptyAnalytics.posts)).toEqual([]);
    expect(emptyAnalytics.dailyMetrics).toEqual([]);
  });
});
