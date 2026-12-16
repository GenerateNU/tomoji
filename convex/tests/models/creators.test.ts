/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import type { Id } from "../../_generated/dataModel";
import { updateCreatorLanguages } from "../../models/creatorLanguages";
import { updateCreatorNiches } from "../../models/creatorNiches";
import { updateCreatorSkills } from "../../models/creatorSkills";
import {
  getCreatorByUserId,
  getCreatorStats,
  getVisibleCreatorStats,
  hasCreatorActivity,
  listCreators,
  completeCreatorOnboarding,
  requireAdditionalLinks,
  requireCreatorProfile,
  requireCreatorProfileById,
  updateCreatorProfile,
} from "../../models/creators";
import { deactivateUser, getUserByWorkosId } from "../../models/users";
import schema from "../../schema";
import { MAX_NICHES, NICHES } from "../../models/niches";
import { MAX_SKILLS, SKILLS } from "../../models/skills";
import {
  expectApiError,
  seedAssignment,
  seedAssignmentFixture,
  seedCreatorId,
  seedPost,
  seedOpportunity,
  seedOperator,
  seedProfilePictureUpload,
  seedUser,
  seedXAccount,
  requireSeededUser,
  type TestConvex,
} from "../helpers";

const modules = import.meta.glob("../../**/*.ts");

describe("getCreatorByUserId", () => {
  test("returns the creator row for the requested user", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator" });

    const result = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "model_creator");
      if (user === null) throw new Error("expected seeded user");
      return { userId: user._id, creator: await getCreatorByUserId(ctx, user._id) };
    });

    expect(result.creator?.userId).toBe(result.userId);
  });

  test("returns null when the user has no creator row", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator_missing" });

    const creator = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "model_creator_missing");
      if (user === null) throw new Error("expected seeded user");
      const existing = await getCreatorByUserId(ctx, user._id);
      if (existing === null) throw new Error("expected seeded creator");
      await ctx.db.delete("creators", existing._id);
      return await getCreatorByUserId(ctx, user._id);
    });

    expect(creator).toBeNull();
  });
});

describe("requireCreatorProfile", () => {
  test("reports a missing creator profile", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator_profile_missing" });
    await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "model_creator_profile_missing");
      if (user === null) throw new Error("expected seeded user");
      const creator = await getCreatorByUserId(ctx, user._id);
      if (creator === null) throw new Error("expected seeded creator");
      await ctx.db.delete("creators", creator._id);
    });

    await expectApiError(
      () =>
        t.run(async (ctx) => {
          const user = await getUserByWorkosId(ctx, "model_creator_profile_missing");
          if (user === null) throw new Error("expected seeded user");
          return await requireCreatorProfile(ctx, user);
        }),
      "not_found",
    );
  });
});

describe("listCreators", () => {
  test("paginates fully populated profiles within Convex transaction limits", async () => {
    const t = convexTest({ schema, modules, transactionLimits: true });
    const niches = NICHES.slice(0, MAX_NICHES).map((niche) => niche.name);
    const skills = SKILLS.slice(0, MAX_SKILLS).map((skill) => skill.name);
    // One more than a full page exercises the cap and continuation without a second full-page scan.
    const creatorIds: Id<"creators">[] = [];
    for (let index = 0; index < 101; index++) {
      creatorIds.push(await seedCreatorId(t, `creator_full_${index}`));
    }
    // Populate through the association models without hydrating every profile during setup.
    for (const creatorId of creatorIds) {
      await t.run(async (ctx) => {
        await updateCreatorNiches(ctx, creatorId, niches);
        await updateCreatorSkills(ctx, creatorId, skills);
      });
    }

    const first = await t.run((ctx) =>
      listCreators(ctx, {
        paginationOpts: { cursor: null, numItems: 1000, maximumRowsRead: 10000 },
      }),
    );
    expect(first.page).toHaveLength(100);
    expect(first.isDone).toBe(false);
    const second = await t.run((ctx) =>
      listCreators(ctx, {
        paginationOpts: { cursor: first.continueCursor, numItems: 1000, maximumRowsRead: 10000 },
      }),
    );
    expect(second.page).toHaveLength(1);
    expect(second.isDone).toBe(true);
    const profiles = [...first.page, ...second.page];
    expect(profiles.map((profile) => profile.email)).toEqual(
      Array.from({ length: 101 }, (_, index) => `creator_full_${index}@example.com`),
    );
    for (const profile of profiles) expect(profile).toMatchObject({ niches, skills });
  }, 60_000);

  test("caps default and oversized read budgets while preserving cursor pagination", async () => {
    const t = convexTest(schema, modules);
    for (let index = 0; index < 101; index++) {
      await seedUser(t, { subject: `creator_budget_${index}` });
    }

    const defaultPage = await t.run((ctx) =>
      listCreators(ctx, { paginationOpts: { cursor: null, numItems: 1000 } }),
    );
    expect(defaultPage.page).toHaveLength(100);
    expect(defaultPage.isDone).toBe(false);

    const firstPage = await t.run((ctx) =>
      listCreators(ctx, {
        paginationOpts: { cursor: null, numItems: 1000, maximumRowsRead: 10000 },
      }),
    );
    expect(firstPage.page).toEqual(defaultPage.page);
    expect(firstPage.isDone).toBe(false);
    const secondPage = await t.run((ctx) =>
      listCreators(ctx, {
        paginationOpts: {
          cursor: firstPage.continueCursor,
          numItems: 1000,
          maximumRowsRead: 10000,
        },
      }),
    );
    const lastUser = await requireSeededUser(t, "creator_budget_100");
    const lastCreatorId = await t.run(
      async (ctx) => (await getCreatorByUserId(ctx, lastUser._id))!._id,
    );
    expect(secondPage.page).toEqual([
      {
        creatorId: lastCreatorId,
        joinedAt: expect.any(Number),
        firstName: "Test",
        lastName: "",
        email: "creator_budget_100@example.com",
        additionalLinks: [],
        niches: [],
        skills: [],
        languages: [],
      },
    ]);
    expect(secondPage.isDone).toBe(true);

    const smallPage = await t.run((ctx) =>
      listCreators(ctx, {
        paginationOpts: { cursor: null, numItems: 10, maximumRowsRead: 1 },
      }),
    );
    expect(smallPage.page).toEqual(firstPage.page.slice(0, 1));
    expect(smallPage.isDone).toBe(false);
  });

  test("returns full creator profiles", async () => {
    const t = convexTest(schema, modules);
    const { uploadId } = await seedProfilePictureUpload(t, "model_creator_list", "complete");
    await seedUser(t, {
      subject: "model_creator_list",
      email: "creator@example.com",
      firstName: "Creator",
      lastName: "Name",
    });
    await seedXAccount(t, "model_creator_list");
    const creatorId = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "model_creator_list");
      if (user === null) throw new Error("expected seeded user");
      const creator = await getCreatorByUserId(ctx, user._id);
      if (creator === null) throw new Error("expected seeded creator");
      await updateCreatorProfile(ctx, user, {
        githubLink: "https://github.com/creator",
      });
      return creator._id;
    });

    const result = await t.run(async (ctx) =>
      listCreators(ctx, { paginationOpts: { cursor: null, numItems: 10 } }),
    );

    expect(result.page).toEqual([
      {
        creatorId,
        joinedAt: expect.any(Number),
        firstName: "Creator",
        lastName: "Name",
        email: "creator@example.com",
        profilePictureMediaId: uploadId,
        xId: "123456789",
        githubLink: "https://github.com/creator",
        additionalLinks: [],
        niches: [],
        skills: [],
        languages: [],
      },
    ]);
  });

  test("paginates complete creator profiles using the returned cursor", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "model_creator_page_1",
      email: "page-one@example.com",
      firstName: "Ada",
      lastName: "Lovelace",
    });
    await seedUser(t, {
      subject: "model_creator_page_2",
      email: "page-two@example.com",
      firstName: "Grace",
      lastName: "Hopper",
    });
    const [firstCreatorId, secondCreatorId] = await t.run(async (ctx) => {
      const firstUser = await getUserByWorkosId(ctx, "model_creator_page_1");
      const secondUser = await getUserByWorkosId(ctx, "model_creator_page_2");
      if (firstUser === null || secondUser === null) throw new Error("expected seeded users");
      const firstCreator = await getCreatorByUserId(ctx, firstUser._id);
      const secondCreator = await getCreatorByUserId(ctx, secondUser._id);
      if (firstCreator === null || secondCreator === null) {
        throw new Error("expected seeded creators");
      }
      await updateCreatorProfile(ctx, firstUser, { niches: ["databases"], skills: ["typescript"] });
      await updateCreatorProfile(ctx, secondUser, {
        niches: ["web-development"],
        skills: ["python"],
        languages: [],
      });
      return [firstCreator._id, secondCreator._id] as const;
    });

    const firstPage = await t.run(async (ctx) =>
      listCreators(ctx, { paginationOpts: { cursor: null, numItems: 1 } }),
    );
    const secondPage = await t.run(async (ctx) =>
      listCreators(ctx, {
        paginationOpts: { cursor: firstPage.continueCursor, numItems: 1 },
      }),
    );

    expect(firstPage.page).toEqual([
      {
        creatorId: firstCreatorId,
        joinedAt: expect.any(Number),
        firstName: "Ada",
        lastName: "Lovelace",
        email: "page-one@example.com",
        additionalLinks: [],
        niches: ["databases"],
        skills: ["typescript"],
        languages: [],
      },
    ]);
    expect(firstPage.isDone).toBe(false);
    expect(secondPage.page).toEqual([
      {
        creatorId: secondCreatorId,
        joinedAt: expect.any(Number),
        firstName: "Grace",
        lastName: "Hopper",
        email: "page-two@example.com",
        additionalLinks: [],
        niches: ["web-development"],
        skills: ["python"],
        languages: [],
      },
    ]);
    // A stream that filters before cutting the page only learns it is finished
    // by looking past the last row, so the last page is empty rather than done.
    expect(secondPage.isDone).toBe(false);
    const thirdPage = await t.run(async (ctx) =>
      listCreators(ctx, { paginationOpts: { cursor: secondPage.continueCursor, numItems: 1 } }),
    );
    expect(thirdPage.page).toEqual([]);
    expect(thirdPage.isDone).toBe(true);
  });

  test("excludes inactive and non-creator accounts", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator_list_active" });
    await seedUser(t, { subject: "model_creator_list_inactive" });
    await t.run(async (ctx) => deactivateUser(ctx, "model_creator_list_inactive"));
    await seedUser(t, {
      subject: "model_creator_list_company",
      org: { id: "org_model_creator_list" },
    });
    await seedOperator(t, "model_creator_list_operator");

    const result = await t.run(async (ctx) =>
      listCreators(ctx, { paginationOpts: { cursor: null, numItems: 10 } }),
    );

    expect(result.page.map((creator) => creator.email)).toEqual([
      "model_creator_list_active@example.com",
    ]);
  });
});

describe("completeCreatorOnboarding", () => {
  /** Fills everything the flow collects, so completion is the only thing left. */
  async function seedReadyCreator(t: ReturnType<typeof convexTest>, subject: string) {
    const creatorId = await seedCreatorId(t, subject);
    const user = await requireSeededUser(t, subject);
    await t.run(async (ctx) => {
      await ctx.db.patch("creators", creatorId, {
        dateOfBirth: Date.UTC(2000, 0, 1),
        countryOfResidence: "US",
      });
      await updateCreatorNiches(ctx, creatorId, ["databases"]);
      await updateCreatorSkills(ctx, creatorId, ["typescript"]);
      await updateCreatorLanguages(ctx, creatorId, ["english"]);
    });
    return { creatorId, user };
  }

  test("stamps the completion time once everything is filled in", async () => {
    const t = convexTest(schema, modules);
    const { creatorId, user } = await seedReadyCreator(t, "onboarding_ready");

    const profile = await t.run((ctx) => completeCreatorOnboarding(ctx, user));

    expect(profile.onboardingCompletedAt).toEqual(expect.any(Number));
    expect(await t.run((ctx) => ctx.db.get("creators", creatorId))).toMatchObject({
      onboardingCompletedAt: profile.onboardingCompletedAt,
    });
  });

  test("keeps the first completion time when called again", async () => {
    const t = convexTest(schema, modules);
    const { user } = await seedReadyCreator(t, "onboarding_repeat");

    const first = await t.run((ctx) => completeCreatorOnboarding(ctx, user));
    const second = await t.run((ctx) => completeCreatorOnboarding(ctx, user));

    expect(second.onboardingCompletedAt).toBe(first.onboardingCompletedAt);
  });

  test("refuses a profile missing what the flow collects, naming each field", async () => {
    const t = convexTest(schema, modules);
    const subject = "onboarding_incomplete";
    const creatorId = await seedCreatorId(t, subject);
    const user = await requireSeededUser(t, subject);

    await expectApiError(
      () => t.run((ctx) => completeCreatorOnboarding(ctx, user)),
      "invalid_state",
      "onboarding_incomplete",
    );
    expect(await t.run((ctx) => ctx.db.get("creators", creatorId))).not.toHaveProperty(
      "onboardingCompletedAt",
    );
  });

  test("does not require a connected X account", async () => {
    const t = convexTest(schema, modules);
    const { user } = await seedReadyCreator(t, "onboarding_no_x");

    const profile = await t.run((ctx) => completeCreatorOnboarding(ctx, user));

    expect(profile.xId).toBeUndefined();
    expect(profile.onboardingCompletedAt).toEqual(expect.any(Number));
  });
});

describe("updateCreatorProfile", () => {
  test.each([
    ["the same link", ["https://example.com/a", "https://example.com/a"]],
    ["host case", ["https://Example.com/a", "https://example.com/a"]],
    ["a trailing slash", ["https://example.com", "https://example.com/"]],
    ["a trailing slash on a path", ["https://example.com/me/", "https://example.com/me"]],
  ])("rejects extra links that differ only by %s", async (label, additionalLinks) => {
    const t = convexTest(schema, modules);
    const subject = `model_creator_duplicate_${label.replaceAll(" ", "_")}`;
    await seedUser(t, { subject });
    const user = await requireSeededUser(t, subject);

    await expectApiError(
      () => t.run((ctx) => updateCreatorProfile(ctx, user, { additionalLinks })),
      "invalid_state",
      "duplicate_link",
    );
  });

  test("rejects an extra link that repeats the LinkedIn link in the same update", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator_link_repeats_linkedin" });
    const user = await requireSeededUser(t, "model_creator_link_repeats_linkedin");

    await expectApiError(
      () =>
        t.run((ctx) =>
          updateCreatorProfile(ctx, user, {
            linkedinLink: "https://www.linkedin.com/in/creator",
            additionalLinks: ["https://WWW.linkedin.com/in/creator/"],
          }),
        ),
      "invalid_state",
      "duplicate_link",
    );
  });

  test("rejects an extra link that repeats the saved GitHub link", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator_link_repeats_github" });
    const user = await requireSeededUser(t, "model_creator_link_repeats_github");
    await t.run((ctx) =>
      updateCreatorProfile(ctx, user, { githubLink: "https://github.com/creator" }),
    );

    await expectApiError(
      () =>
        t.run((ctx) =>
          updateCreatorProfile(ctx, user, { additionalLinks: ["https://github.com/creator"] }),
        ),
      "invalid_state",
      "duplicate_link",
    );
  });

  test("rejects a new GitHub link that repeats a saved extra link", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator_github_repeats_link" });
    const user = await requireSeededUser(t, "model_creator_github_repeats_link");
    await t.run((ctx) =>
      updateCreatorProfile(ctx, user, { additionalLinks: ["https://github.com/creator"] }),
    );

    await expectApiError(
      () =>
        t.run((ctx) =>
          updateCreatorProfile(ctx, user, { githubLink: "https://github.com/creator" }),
        ),
      "invalid_state",
      "duplicate_link",
    );
  });

  test("ignores a saved link that isn't a URL when checking repeats", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator_legacy_link" });
    const user = await requireSeededUser(t, "model_creator_legacy_link");
    await t.run(async (ctx) => {
      const creator = await getCreatorByUserId(ctx, user._id);
      if (creator === null) throw new Error("expected seeded creator");
      await ctx.db.patch("creators", creator._id, { githubLink: "creator" });
    });

    const profile = await t.run((ctx) =>
      updateCreatorProfile(ctx, user, { additionalLinks: ["https://creator.example.com"] }),
    );

    expect(profile.additionalLinks).toEqual(["https://creator.example.com/"]);
  });

  test("updates supplied fields and preserves omitted fields", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator_update" });

    const profile = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "model_creator_update");
      if (user === null) throw new Error("expected seeded user");
      await updateCreatorProfile(ctx, user, {
        githubLink: "https://github.com/original",
      });

      return await updateCreatorProfile(ctx, user, {});
    });

    expect(profile).toMatchObject({
      githubLink: "https://github.com/original",
    });
  });

  test("removes null fields while preserving omitted fields", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator_update_clear" });

    const profile = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "model_creator_update_clear");
      if (user === null) throw new Error("expected seeded user");
      await updateCreatorProfile(ctx, user, {
        githubLink: "https://github.com/original",
      });

      return await updateCreatorProfile(ctx, user, {
        githubLink: "https://github.com/updated",
      });
    });

    expect(profile).not.toHaveProperty("phoneNumber");
    expect(profile).toMatchObject({
      githubLink: "https://github.com/updated",
    });
  });

  test("accepts an empty update without changing the profile", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator_update_empty" });

    const result = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "model_creator_update_empty");
      if (user === null) throw new Error("expected seeded user");
      const before = await getCreatorByUserId(ctx, user._id);
      await updateCreatorProfile(ctx, user, {});
      const after = await getCreatorByUserId(ctx, user._id);
      return { before, after };
    });

    expect(result.after).toEqual(result.before);
  });

  test("reports a missing creator profile", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator_update_missing" });
    await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "model_creator_update_missing");
      if (user === null) throw new Error("expected seeded user");
      const creator = await getCreatorByUserId(ctx, user._id);
      if (creator === null) throw new Error("expected seeded creator");
      await ctx.db.delete("creators", creator._id);
    });

    await expectApiError(
      () =>
        t.run(async (ctx) => {
          const user = await getUserByWorkosId(ctx, "model_creator_update_missing");
          if (user === null) throw new Error("expected seeded user");
          return await updateCreatorProfile(ctx, user, {});
        }),
      "not_found",
    );
  });
});

describe("requireCreatorProfileById", () => {
  test("returns all user-facing fields for an active creator", async () => {
    const t = convexTest(schema, modules);
    const { uploadId } = await seedProfilePictureUpload(t, "model_creator_get", "complete");
    await seedUser(t, {
      subject: "model_creator_get",
      email: "creator@example.com",
      firstName: "Creator",
      lastName: "Name",
    });
    await seedXAccount(t, "model_creator_get");

    const result = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "model_creator_get");
      if (user === null) throw new Error("expected seeded user");
      const creator = await getCreatorByUserId(ctx, user._id);
      if (creator === null) throw new Error("expected seeded creator");
      await updateCreatorProfile(ctx, user, {
        githubLink: "https://github.com/creator",
      });
      return {
        creatorId: creator._id,
        profile: await requireCreatorProfileById(ctx, creator._id),
      };
    });

    expect(result.profile).toEqual({
      creatorId: result.creatorId,
      joinedAt: expect.any(Number),
      firstName: "Creator",
      lastName: "Name",
      email: "creator@example.com",
      profilePictureMediaId: uploadId,
      xId: "123456789",
      githubLink: "https://github.com/creator",
      additionalLinks: [],
      niches: [],
      skills: [],
      languages: [],
    });
  });

  test("reports a missing creator", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator_get_missing" });
    const creatorId = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "model_creator_get_missing");
      if (user === null) throw new Error("expected seeded user");
      const creator = await getCreatorByUserId(ctx, user._id);
      if (creator === null) throw new Error("expected seeded creator");
      await ctx.db.delete("creators", creator._id);
      return creator._id;
    });

    await expectApiError(
      () => t.run(async (ctx) => await requireCreatorProfileById(ctx, creatorId)),
      "not_found",
    );
  });

  test("hides a creator whose user is inactive", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "model_creator_get_inactive" });
    const creatorId = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "model_creator_get_inactive");
      if (user === null) throw new Error("expected seeded user");
      const creator = await getCreatorByUserId(ctx, user._id);
      if (creator === null) throw new Error("expected seeded creator");
      await deactivateUser(ctx, "model_creator_get_inactive");
      return creator._id;
    });

    await expectApiError(
      () => t.run(async (ctx) => await requireCreatorProfileById(ctx, creatorId)),
      "not_found",
    );
  });

  test("hides a creator row attached to a non-creator user", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "model_creator_get_company",
      org: { id: "org_model_creator_get" },
    });
    const creatorId = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "model_creator_get_company");
      if (user === null) throw new Error("expected seeded user");
      return await ctx.db.insert("creators", { userId: user._id });
    });

    await expectApiError(
      () => t.run(async (ctx) => await requireCreatorProfileById(ctx, creatorId)),
      "not_found",
    );
  });
});

describe("creator niches", () => {
  test("a skill-only update leaves existing niches alone", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "skills_keep_niches");
    const user = await requireSeededUser(t, "skills_keep_niches");
    await t.run((ctx) => updateCreatorNiches(ctx, creatorId, ["llms"]));
    const profile = await t.run((ctx) => updateCreatorProfile(ctx, user, { skills: ["python"] }));
    expect(profile).toMatchObject({ niches: ["llms"], skills: ["python"] });
    expect(await t.run((ctx) => requireCreatorProfile(ctx, user))).toEqual(profile);
  });

  test("omitted selections survive an unrelated profile update", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "selections_omitted" });
    const user = await requireSeededUser(t, "selections_omitted");
    await t.run((ctx) =>
      updateCreatorProfile(ctx, user, { niches: ["databases"], skills: ["python"] }),
    );
    const profile = await t.run((ctx) =>
      updateCreatorProfile(ctx, user, { githubLink: "https://github.com/example" }),
    );
    expect(profile).toMatchObject({ niches: ["databases"], skills: ["python"] });
  });

  test("invalid skills roll back niche changes and other profile edits together", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "selections_atomic");
    const user = await requireSeededUser(t, "selections_atomic");
    await t.run((ctx) =>
      updateCreatorProfile(ctx, user, { niches: ["databases"], skills: ["python"] }),
    );
    const before = await t.run((ctx) => requireCreatorProfile(ctx, user));
    await expectApiError(
      () =>
        t.run((ctx) =>
          updateCreatorProfile(ctx, user, {
            niches: ["web-development"],
            skills: ["unknown"],
            languages: [],
            githubLink: "https://github.com/rolled-back",
          }),
        ),
      "invalid_state",
      "invalid_skill",
    );
    expect(await t.run((ctx) => requireCreatorProfile(ctx, user))).toEqual(before);
    expect(await t.run((ctx) => ctx.db.get("creators", creatorId))).not.toHaveProperty(
      "githubLink",
    );
  });

  test("stores normalized niches and skills as separate associations", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "creator_selections");
    const profile = await t.run(async (ctx) => {
      const creator = (await ctx.db.get("creators", creatorId))!;
      const user = (await ctx.db.get("users", creator.userId))!;
      return await updateCreatorProfile(ctx, user, {
        niches: ["Database Management", "databases"],
        skills: ["C++", "TypeScript", "C++"],
        languages: [],
      });
    });

    expect(profile.niches).toEqual(["databases"]);
    expect(profile.skills).toEqual(["c-plus-plus", "typescript"]);
    expect(await t.run((ctx) => ctx.db.get("creators", creatorId))).not.toHaveProperty("niches");
  });

  test("creators set, replace, and clear their niches in their profile", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "niche_creator" });

    const profiles = await t.run(async (ctx) => {
      const user = (await getUserByWorkosId(ctx, "niche_creator"))!;
      return [
        await updateCreatorProfile(ctx, user, {
          niches: ["databases", "web-development", "databases"],
        }),
        await updateCreatorProfile(ctx, user, {}),
        await updateCreatorProfile(ctx, user, { niches: [] }),
        await requireCreatorProfile(ctx, user),
      ];
    });

    expect(profiles.map((profile) => profile.niches)).toEqual([
      ["databases", "web-development"],
      ["databases", "web-development"],
      [],
      [],
    ]);
  });

  test("a new creator's profile has no niches", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "niche_creator" });

    const profile = await t.run(async (ctx) => {
      const user = (await getUserByWorkosId(ctx, "niche_creator"))!;
      return await requireCreatorProfile(ctx, user);
    });

    expect(profile.niches).toEqual([]);
  });

  test.each([
    ["a javascript scheme", "javascript:alert(1)"],
    ["plain http", "http://github.com/zahra"],
    ["a lookalike host", "https://github.com.evil.test/zahra"],
    ["another site entirely", "https://example.test/zahra"],
    ["login details that disguise the host", "https://github.com@evil.test"],
  ])("refuses %s as a GitHub link without changing the profile", async (_label, githubLink) => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "github_link_creator" });

    await expectApiError(
      () =>
        t.run(async (ctx) => {
          const user = (await getUserByWorkosId(ctx, "github_link_creator"))!;
          return await updateCreatorProfile(ctx, user, { githubLink });
        }),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("creators").first())).not.toHaveProperty(
      "githubLink",
    );
  });

  test.each([
    ["a javascript scheme", "javascript:alert(1)"],
    ["a lookalike host", "https://linkedin.com.evil.test/in/zahra"],
    ["another site entirely", "https://example.test/in/zahra"],
  ])("refuses %s as a LinkedIn link without changing the profile", async (_label, linkedinLink) => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "linkedin_link_creator" });

    await expectApiError(
      () =>
        t.run(async (ctx) => {
          const user = (await getUserByWorkosId(ctx, "linkedin_link_creator"))!;
          return await updateCreatorProfile(ctx, user, { linkedinLink });
        }),
      "invalid_state",
    );
    expect(await t.run(async (ctx) => await ctx.db.query("creators").first())).not.toHaveProperty(
      "linkedinLink",
    );
  });

  test("accepts GitHub and LinkedIn subdomains and stores the parsed URL", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "subdomain_creator" });

    const profile = await t.run(async (ctx) => {
      const user = (await getUserByWorkosId(ctx, "subdomain_creator"))!;
      return await updateCreatorProfile(ctx, user, {
        githubLink: "https://www.github.com/zahra",
        linkedinLink: "  https://uk.linkedin.com/in/zahra  ",
      });
    });

    expect(profile).toMatchObject({
      githubLink: "https://www.github.com/zahra",
      linkedinLink: "https://uk.linkedin.com/in/zahra",
    });
  });

  test("refuses a niche that isn't on the list without changing the profile", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { subject: "niche_creator" });

    await expect(
      t.run(async (ctx) => {
        const user = (await getUserByWorkosId(ctx, "niche_creator"))!;
        return await updateCreatorProfile(ctx, user, { niches: ["crypto"] });
      }),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "invalid_niche" } });
    const creator = await t.run(async (ctx) => await ctx.db.query("creators").first());
    expect(creator).not.toHaveProperty("niches");
  });
});

describe("hasCreatorActivity", () => {
  test("is false for a creator with no X account, application, or assignment", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "idle_creator");

    expect(await t.run(async (ctx) => await hasCreatorActivity(ctx, creatorId))).toBe(false);
  });

  test("is true when the creator has a linked X account", async () => {
    const t = convexTest(schema, modules);
    const { creatorId } = await seedXAccount(t, "x_linked_creator");

    expect(await t.run(async (ctx) => await hasCreatorActivity(ctx, creatorId))).toBe(true);
  });

  test("is true when the creator has an application in a non-default status", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "applicant_creator");
    const { opportunityId, membership } = await seedOpportunity(t, {
      subject: "activity_owner",
    });
    await t.run(
      async (ctx) =>
        await ctx.db.insert("applications", {
          opportunityId,
          creatorId,
          companyId: membership.companyId,
          status: "rejected",
        }),
    );

    expect(await t.run(async (ctx) => await hasCreatorActivity(ctx, creatorId))).toBe(true);
  });

  test("is true when the creator has an assignment", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "assigned_creator");
    const { opportunityId } = await seedOpportunity(t, {
      subject: "assignment_owner",
    });
    await seedAssignment(t, { opportunityId, creatorId, status: "completed" });

    expect(await t.run(async (ctx) => await hasCreatorActivity(ctx, creatorId))).toBe(true);
  });

  test("ignores activity that belongs to another creator", async () => {
    const t = convexTest(schema, modules);
    const idleId = await seedCreatorId(t, "bystander_creator");
    await seedXAccount(t, "other_x_creator");

    expect(await t.run(async (ctx) => await hasCreatorActivity(ctx, idleId))).toBe(false);
  });
});

describe("requireAdditionalLinks", () => {
  test("keeps distinct links", () => {
    expect(requireAdditionalLinks(["https://example.com/a", "https://example.com/b"])).toEqual([
      "https://example.com/a",
      "https://example.com/b",
    ]);
  });

  test("still reports an unusable link as invalid_link", async () => {
    await expectApiError(
      async () => requireAdditionalLinks(["http://example.com"]),
      "invalid_state",
      "invalid_link",
    );
  });
});

describe("getCreatorStats", () => {
  /**
   * Seeds one real verified post for a creator, then clones it with overrides
   * so each case differs only in the field under test.
   */
  async function seedPosts(
    t: TestConvex,
    overrides: Partial<{
      isVerified: boolean;
      isActive: boolean;
      likes: number;
      creatorId: Id<"creators">;
    }>[],
  ) {
    const fixture = await seedAssignmentFixture(t);
    const postId = await seedPost(t, fixture.assignmentId);
    await t.run(async (ctx) => {
      const base = (await ctx.db.get("posts", postId))!;
      await ctx.db.delete("posts", postId);
      for (const [index, override] of overrides.entries()) {
        const { _id, _creationTime, ...fields } = base;
        void _id;
        void _creationTime;
        await ctx.db.insert("posts", {
          ...fields,
          xPostId: `${base.xPostId}-${index}`,
          url: `https://x.com/creator/status/${index}`,
          ...override,
        });
      }
    });
    return fixture.creatorId;
  }

  const statsFor = async (t: TestConvex, creatorId: Id<"creators">) =>
    await t.run(async (ctx) => await getCreatorStats(ctx, creatorId));

  test("counts verified posts and averages their likes", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedPosts(t, [{ likes: 100 }, { likes: 300 }]);

    expect(await statsFor(t, creatorId)).toEqual({ posts: 2, averageLikes: 200 });
  });

  test("ignores posts that are not verified", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedPosts(t, [{ likes: 100 }, { isVerified: false, likes: 9_000 }]);

    expect(await statsFor(t, creatorId)).toEqual({ posts: 1, averageLikes: 100 });
  });

  test("ignores a replaced post, which is no longer active", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedPosts(t, [{ likes: 100 }, { isActive: false, likes: 9_000 }]);

    expect(await statsFor(t, creatorId)).toEqual({ posts: 1, averageLikes: 100 });
  });

  test("leaves an unmeasured post out of the average but still counts it", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedPosts(t, [{ likes: 100 }, { likes: undefined }]);

    // Counting the unmeasured post as zero would halve the average.
    expect(await statsFor(t, creatorId)).toEqual({ posts: 2, averageLikes: 100 });
  });

  test("reports no average when nothing has been measured yet", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedPosts(t, [{ likes: undefined }]);

    expect(await statsFor(t, creatorId)).toEqual({ posts: 1, averageLikes: null });
  });

  test("is empty for a creator who has never posted", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "unpublished_creator");

    expect(await statsFor(t, creatorId)).toEqual({ posts: 0, averageLikes: null });
  });

  test("counts only that creator's own posts", async () => {
    const t = convexTest(schema, modules);
    const rival = await seedCreatorId(t, "rival_creator");
    const mine = await seedPosts(t, [
      { likes: 100 },
      { likes: 9_000, creatorId: rival },
      { likes: 9_000, creatorId: rival },
    ]);

    expect(await statsFor(t, mine)).toEqual({ posts: 1, averageLikes: 100 });
    expect(await statsFor(t, rival)).toEqual({ posts: 2, averageLikes: 9_000 });
  });

  test("rounds a fractional average", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedPosts(t, [{ likes: 10 }, { likes: 11 }]);

    expect(await statsFor(t, creatorId)).toEqual({ posts: 2, averageLikes: 11 });
  });
});

describe("getVisibleCreatorStats", () => {
  test("returns the same figures for a visible creator", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "visible_stats_creator");

    expect(await t.run(async (ctx) => await getVisibleCreatorStats(ctx, creatorId))).toEqual({
      posts: 0,
      averageLikes: null,
    });
  });

  test("reports a missing creator rather than empty figures", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "deleted_stats_creator");
    await t.run(async (ctx) => await ctx.db.delete("creators", creatorId));

    await expectApiError(
      () => t.run(async (ctx) => await getVisibleCreatorStats(ctx, creatorId)),
      "not_found",
    );
  });

  test("hides a creator row attached to a non-creator user", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, {
      subject: "stats_company_row",
      org: { id: "org_stats_company_row" },
    });
    const creatorId = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, "stats_company_row");
      if (user === null) throw new Error("expected seeded user");
      return await ctx.db.insert("creators", { userId: user._id });
    });

    await expectApiError(
      () => t.run(async (ctx) => await getVisibleCreatorStats(ctx, creatorId)),
      "not_found",
    );
  });
});
