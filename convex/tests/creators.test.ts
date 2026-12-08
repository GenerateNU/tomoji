/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { getCreatorByUserId, updateCreatorProfile } from "../models/creators";
import { deactivateUser, getUserByWorkosId } from "../models/users";
import schema from "../schema";
import {
  expectApiError,
  seedCreatorId,
  seedOperator,
  seedAssignmentFixture,
  seedPost,
  seedProfilePictureUpload,
  seedUser,
  seedXAccount,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

describe("creators.me", () => {
  test.each([
    { firstName: "Ada", lastName: "" },
    { firstName: "Ada", lastName: "Lovelace" },
  ])("preserves separate name parts %j through a creator profile update", async (names) => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator_names", ...names });
    const creatorId = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "creator_names");
      if (user === null) throw new Error("expected seeded user");
      const creator = await getCreatorByUserId(ctx, user._id);
      if (creator === null) throw new Error("expected seeded creator");
      return creator._id;
    });
    const expected = {
      creatorId,
      joinedAt: expect.any(Number),
      email: "creator_names@example.com",
      additionalLinks: [],
      niches: [],
      skills: [],
      languages: [],
      ...names,
    };

    expect(await asCreator.query(api.creators.me, {})).toEqual(expected);
    expect(await asCreator.mutation(api.creators.update, {})).toEqual({
      ...expected,
    });
    expect(await asCreator.query(api.creators.me, {})).toEqual({ ...expected });
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(() => t.query(api.creators.me, {}), "not_authenticated");
  });

  test("returns all user-facing creator profile fields", async () => {
    const t = convexTest(schema, modules);
    const { uploadId } = await seedProfilePictureUpload(t, "creator_me", "complete");
    const asCreator = await seedUser(t, {
      subject: "creator_me",
      email: "creator@example.com",
      firstName: "Creator",
      lastName: "Name",
    });
    await seedXAccount(t, "creator_me");
    const creatorId = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "creator_me");
      if (user === null) throw new Error("expected seeded user");
      const creator = await getCreatorByUserId(ctx, user._id);
      if (creator === null) throw new Error("expected seeded creator");

      await updateCreatorProfile(ctx, user, {
        githubLink: "https://github.com/creator",
        linkedinLink: "https://www.linkedin.com/in/creator",
        additionalLinks: ["https://creator.example.com/"],
        dateOfBirth: Date.UTC(1990, 0, 1),
        countryOfResidence: "us",
      });
      return creator._id;
    });

    expect(await asCreator.query(api.creators.me, {})).toEqual({
      creatorId,
      joinedAt: expect.any(Number),
      firstName: "Creator",
      lastName: "Name",
      email: "creator@example.com",
      profilePictureMediaId: uploadId,
      xId: "123456789",
      githubLink: "https://github.com/creator",
      linkedinLink: "https://www.linkedin.com/in/creator",
      additionalLinks: ["https://creator.example.com/"],
      dateOfBirth: Date.UTC(1990, 0, 1),
      // Derived from the date above, so pinning a number would expire.
      age: expect.any(Number),
      countryOfResidence: "US",
      niches: [],
      skills: [],
      languages: [],
    });
  });

  test("omits optional fields that have not been set", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator_me_optional" });

    const profile = await asCreator.query(api.creators.me, {});

    expect(profile).not.toHaveProperty("username");
    expect(profile).not.toHaveProperty("profilePicture");
    expect(profile).not.toHaveProperty("profilePictureMediaId");
    expect(profile).not.toHaveProperty("xId");
    expect(profile).not.toHaveProperty("githubLink");
    expect(profile).not.toHaveProperty("phoneNumber");
  });

  test("rejects a company caller", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "creator_me_company",
      org: { id: "org_creator_me" },
    });

    await expectApiError(() => asCompany.query(api.creators.me, {}), "forbidden");
  });

  test("rejects an operator caller", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "creator_me_operator");

    await expectApiError(() => asOperator.query(api.creators.me, {}), "forbidden");
  });
});

describe("creators.list", () => {
  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(
      () => t.query(api.creators.list, { paginationOpts: { cursor: null, numItems: 10 } }),
      "not_authenticated",
    );
  });

  test("rejects a creator caller", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator_list_creator" });

    await expectApiError(
      () =>
        asCreator.query(api.creators.list, {
          paginationOpts: { cursor: null, numItems: 10 },
        }),
      "forbidden",
    );
  });

  test("rejects an operator caller", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "creator_list_operator");

    await expectApiError(
      () =>
        asOperator.query(api.creators.list, {
          paginationOpts: { cursor: null, numItems: 10 },
        }),
      "forbidden",
    );
  });

  test("lists creators across cursor-based pages for a company", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "creator_list_company",
      org: { id: "org_creator_list" },
    });
    await seedUser(t, { subject: "creator_list_1", email: "one@example.com" });
    await seedUser(t, { subject: "creator_list_2", email: "two@example.com" });

    const firstPage = await asCompany.query(api.creators.list, {
      paginationOpts: { cursor: null, numItems: 1 },
    });
    const secondPage = await asCompany.query(api.creators.list, {
      paginationOpts: { cursor: firstPage.continueCursor, numItems: 1 },
    });

    expect(firstPage.page).toHaveLength(1);
    expect(firstPage.isDone).toBe(false);
    expect(secondPage.page).toHaveLength(1);
    expect([...firstPage.page, ...secondPage.page].map((creator) => creator.email)).toEqual([
      "one@example.com",
      "two@example.com",
    ]);
    // The filtered stream reports completion on the page after the last row.
    const thirdPage = await asCompany.query(api.creators.list, {
      paginationOpts: { cursor: secondPage.continueCursor, numItems: 1 },
    });
    expect(thirdPage.page).toEqual([]);
    expect(thirdPage.isDone).toBe(true);
  });

  test("skips duplicate-email accounts, which have no creator row, instead of throwing", async () => {
    const t = convexTest(schema, modules);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const asCompany = await seedUser(t, {
      subject: "dup_list_company",
      org: { id: "org_dup_list" },
    });
    await seedUser(t, {
      subject: "dup_list_owner",
      email: "dup-creator@example.com",
    });
    await seedUser(t, {
      subject: "dup_list_claimant",
      email: "dup-creator@example.com",
    });

    const result = await asCompany.query(api.creators.list, {
      paginationOpts: { cursor: null, numItems: 10 },
    });

    expect(result.page.map((creator) => creator.email)).toEqual(["dup-creator@example.com"]);
  });
});

describe("creators.get", () => {
  test("returns the requested creator profile for a company", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "creator_get_company",
      org: { id: "org_creator_get" },
    });
    await seedUser(t, { subject: "creator_get_target", email: "target@example.com" });
    const creatorId = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "creator_get_target");
      if (user === null) throw new Error("expected seeded user");
      const creator = await getCreatorByUserId(ctx, user._id);
      if (creator === null) throw new Error("expected seeded creator");
      return creator._id;
    });

    expect(await asCompany.query(api.creators.get, { creatorId })).toEqual({
      creatorId,
      joinedAt: expect.any(Number),
      firstName: "Test",
      lastName: "",
      email: "target@example.com",
      additionalLinks: [],
      niches: [],
      skills: [],
      languages: [],
    });
  });

  // A birth date is the creator's own; a company browsing for creators has no
  // business reading it.
  test("never discloses a creator's date of birth to a company", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "dob_company",
      org: { id: "org_dob" },
    });
    await seedUser(t, { subject: "dob_target", email: "dob@example.com" });
    const creatorId = await t.run(async (ctx) => {
      const user = (await getUserByWorkosId(ctx, "dob_target"))!;
      const profile = await updateCreatorProfile(ctx, user, {
        dateOfBirth: Date.UTC(1990, 0, 1),
      });
      return profile.creatorId;
    });

    expect(await asCompany.query(api.creators.get, { creatorId })).not.toHaveProperty(
      "dateOfBirth",
    );
    const { page } = await asCompany.query(api.creators.list, {
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(page).not.toHaveLength(0);
    for (const profile of page) expect(profile).not.toHaveProperty("dateOfBirth");
  });
  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "creator_get_signed_out_target");

    await expectApiError(() => t.query(api.creators.get, { creatorId }), "not_authenticated");
  });

  test("rejects a creator caller", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator_get_creator" });
    const creatorId = await seedCreatorId(t, "creator_get_creator_target");

    await expectApiError(() => asCreator.query(api.creators.get, { creatorId }), "forbidden");
  });

  test("rejects an operator caller", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "creator_get_operator");
    const creatorId = await seedCreatorId(t, "creator_get_operator_target");

    await expectApiError(() => asOperator.query(api.creators.get, { creatorId }), "forbidden");
  });
});

describe("creators.myStats", () => {
  test("serves the signed-in creator their own figures", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const postId = await seedPost(t, fixture.assignmentId);
    await t.run(async (ctx) => await ctx.db.patch("posts", postId, { likes: 1_200 }));

    expect(await fixture.asCreator.query(api.creators.myStats, {})).toEqual({
      posts: 1,
      averageLikes: 1_200,
    });
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(() => t.query(api.creators.myStats, {}), "not_authenticated");
  });

  test("rejects a company caller, who has no creator profile of their own", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "my_stats_company",
      org: { id: "org_my_stats" },
    });

    await expectApiError(() => asCompany.query(api.creators.myStats, {}), "forbidden");
  });
});

describe("creators.myViewActivity", () => {
  const DAY = 86_400_000;
  const from = Date.UTC(2026, 11, 1);
  const range = { from, to: from + 7 * DAY, timeZone: "UTC" };

  test("serves the signed-in creator their own daily accrual", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const postId = await seedPost(t, fixture.assignmentId);
    await t.run(async (ctx) => {
      for (const [observedAt, views] of [
        [from - DAY, 100],
        [from + DAY, 175],
      ]) {
        await ctx.db.insert("postViewSnapshots", {
          postId,
          observedAt,
          views,
          sourceKey: String(observedAt),
          receivedAt: observedAt,
        });
      }
    });

    expect(await fixture.asCreator.query(api.creators.myViewActivity, range)).toEqual({
      days: [{ date: "2026-12-02", postsMeasured: 1, newViews: 75 }],
      isPartial: false,
    });
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(() => t.query(api.creators.myViewActivity, range), "not_authenticated");
  });

  // Companies get the summary figures; the day-by-day history is the creator's.
  test("rejects a company caller", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "activity_company",
      org: { id: "org_activity" },
    });

    await expectApiError(() => asCompany.query(api.creators.myViewActivity, range), "forbidden");
  });
});

describe("creators.stats", () => {
  test("serves a company the creator's published figures", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const postId = await seedPost(t, fixture.assignmentId);
    await t.run(async (ctx) => await ctx.db.patch("posts", postId, { likes: 1_200 }));

    expect(
      await fixture.asCompany.query(api.creators.stats, { creatorId: fixture.creatorId }),
    ).toEqual({ posts: 1, averageLikes: 1_200 });
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "creator_stats_signed_out_target");

    await expectApiError(() => t.query(api.creators.stats, { creatorId }), "not_authenticated");
  });

  test("rejects a creator caller", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator_stats_creator" });
    const creatorId = await seedCreatorId(t, "creator_stats_creator_target");

    await expectApiError(() => asCreator.query(api.creators.stats, { creatorId }), "forbidden");
  });

  test("rejects an operator caller", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "creator_stats_operator");
    const creatorId = await seedCreatorId(t, "creator_stats_operator_target");

    await expectApiError(() => asOperator.query(api.creators.stats, { creatorId }), "forbidden");
  });

  // A deactivated creator is hidden from `get`; their post count must not be a
  // way around that.
  test("hides a creator whose user is inactive", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "creator_stats_company",
      org: { id: "org_creator_stats" },
    });
    const creatorId = await seedCreatorId(t, "creator_stats_inactive_target");
    await t.run(async (ctx) => await deactivateUser(ctx, "creator_stats_inactive_target"));

    await expectApiError(() => asCompany.query(api.creators.stats, { creatorId }), "not_found");
  });
});

describe("creators.update", () => {
  test("rejects a duplicate extra link and saves nothing", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator_duplicate_link" });

    await expectApiError(
      () =>
        asCreator.mutation(api.creators.update, {
          additionalLinks: ["https://Example.com/", "https://example.com"],
        }),
      "invalid_state",
      "duplicate_link",
    );
    expect(await asCreator.query(api.creators.me, {})).toMatchObject({ additionalLinks: [] });
  });

  test("updates only the caller's selections and returns them through me and company get", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator_tags" });
    const asOther = await seedUser(t, { subject: "other_tags" });
    const asCompany = await seedUser(t, { subject: "company_tags", org: { id: "org_tags" } });
    const result = await asCreator.mutation(api.creators.update, {
      niches: ["databases"],
      skills: ["C#"],
      languages: [],
    });
    expect(result).toMatchObject({ niches: ["databases"], skills: ["c-sharp"] });
    expect(await asCreator.query(api.creators.me, {})).toEqual(result);
    expect(await asCompany.query(api.creators.get, { creatorId: result.creatorId })).toEqual(
      result,
    );
    expect(await asOther.query(api.creators.me, {})).toMatchObject({ niches: [], skills: [] });
  });

  test("sets and clears the creator's follower range", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator_followers" });

    const set = await asCreator.mutation(api.creators.update, { followerRange: "1k-5k" });
    expect(set.followerRange).toBe("1k-5k");
    const cleared = await asCreator.mutation(api.creators.update, { followerRange: null });
    expect(cleared).not.toHaveProperty("followerRange");
  });

  test("rejects manual X ID editing", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator_manual_x" });
    // Deliberately bypass the client type to verify runtime argument validation.
    await expect(
      asCreator.mutation(api.creators.update, { xId: "forged" } as never),
    ).rejects.toThrow();
  });

  test("updates the authenticated creator's profile", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, {
      subject: "creator_update",
      email: "creator@example.com",
    });

    const profile = await asCreator.mutation(api.creators.update, {
      githubLink: "https://github.com/creator",
    });

    expect(profile).toMatchObject({
      firstName: "Test",
      lastName: "",
      email: "creator@example.com",
      githubLink: "https://github.com/creator",
    });
  });

  test("preserves omitted fields in a partial update", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator_update_partial" });
    await asCreator.mutation(api.creators.update, {
      githubLink: "https://github.com/creator",
    });

    const profile = await asCreator.mutation(api.creators.update, {});

    expect(profile).toMatchObject({
      githubLink: "https://github.com/creator",
    });
  });

  test("clears profile fields when passed null", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator_update_clear" });
    await asCreator.mutation(api.creators.update, {
      githubLink: "https://github.com/creator",
    });

    const profile = await asCreator.mutation(api.creators.update, {
      githubLink: null,
    });

    expect(profile).not.toHaveProperty("xId");
    expect(profile).not.toHaveProperty("githubLink");
    expect(profile).not.toHaveProperty("phoneNumber");
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(
      () => t.mutation(api.creators.update, { skills: ["python"] }),
      "not_authenticated",
    );
  });

  test("rejects a company caller", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "creator_update_company",
      org: { id: "org_creator_update" },
    });

    await expectApiError(
      () => asCompany.mutation(api.creators.update, { skills: ["python"] }),
      "forbidden",
    );
  });

  test("rejects an operator caller", async () => {
    const t = convexTest(schema, modules);
    const asOperator = await seedOperator(t, "creator_update_operator");

    await expectApiError(
      () => asOperator.mutation(api.creators.update, { skills: ["python"] }),
      "forbidden",
    );
  });
});

describe("creators.completion", () => {
  test("reports the caller's own completion with each item's state", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator_completion" });
    await seedXAccount(t, "creator_completion");
    await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "creator_completion");
      if (user === null) throw new Error("expected seeded user");
      await updateCreatorProfile(ctx, user, {
        dateOfBirth: Date.UTC(1990, 0, 1),
        countryOfResidence: "us",
      });
    });

    const completion = await asCreator.query(api.creators.completion, {});

    expect(completion.percent).toBe(38);
    expect(completion.items.filter((entry) => entry.isComplete).map((entry) => entry.item)).toEqual(
      ["xAccount", "dateOfBirth", "countryOfResidence"],
    );
  });

  test("doesn't count an X account that needs reconnecting", async () => {
    const t = convexTest(schema, modules);
    const asCreator = await seedUser(t, { subject: "creator_completion_reconnect" });
    const { account } = await seedXAccount(t, "creator_completion_reconnect");
    await t.run(async (ctx) => {
      await ctx.db.patch("xAccounts", account.xAccountId, { status: "reconnect_required" });
    });

    const completion = await asCreator.query(api.creators.completion, {});

    expect(completion.items.find((entry) => entry.item === "xAccount")?.isComplete).toBe(false);
  });

  test("rejects a company caller", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedUser(t, {
      subject: "creator_completion_company",
      org: { id: "org_creator_completion" },
    });

    await expectApiError(() => asCompany.query(api.creators.completion, {}), "forbidden");
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);

    await expectApiError(() => t.query(api.creators.completion, {}), "not_authenticated");
  });
});
