/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import type { FunctionReturnType } from "convex/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { SEED_RUN, SEED_WORKOS_PREFIX } from "../models/seed/registry";
import { ALL_COMPANIES, FILLER_CREATORS, HOST_COMPANY } from "../../seed/world";
import schema from "../schema";
import {
  expectApiError,
  seedCampaign,
  seedOneSubmission,
  seedUser,
  seedXAccount,
  workosIdentity,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

const { run, clear, status, attachMedia } = internal.seed;

// Each of these builds the whole world, which is the point of them and takes a
// few seconds. Under the full suite the workers contend and it takes longer
// than the default five.
vi.setConfig({ testTimeout: 60_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 7));
  vi.stubEnv("TOMOJI_SEED", "true");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function setup() {
  return convexTest(schema, modules);
}

async function countRows(t: ReturnType<typeof setup>, table: "users" | "companies") {
  return await t.run(async (ctx) => (await ctx.db.query(table).take(500)).length);
}

test("the flag gates every entry point", async () => {
  const t = setup();
  vi.stubEnv("TOMOJI_SEED", "false");

  await expectApiError(() => t.action(run, {}), "invalid_state", "seed_disabled");
  await expectApiError(() => t.action(clear, {}), "invalid_state", "seed_disabled");
  await expectApiError(() => t.mutation(status, {}), "invalid_state", "seed_disabled");
  await expectApiError(
    () => t.mutation(attachMedia, { files: [] }),
    "invalid_state",
    "seed_disabled",
  );
});

test("clear removes the seeded world and allows a fresh run", async () => {
  const t = setup();
  await t.action(run, {});

  const { deleted, keptAccounts } = await t.action(clear, {});

  expect(keptAccounts).toBe(0);
  expect(deleted).toBeGreaterThan(0);
  expect((await t.mutation(status, {})).total).toBe(0);
  expect(await countRows(t, "users")).toBe(0);
  expect(await countRows(t, "companies")).toBe(0);
  const rebuilt = await t.action(run, {});
  expect(rebuilt.posts).toBeGreaterThan(0);
  expect(await countRows(t, "companies")).toBe(ALL_COMPANIES.length + 1);
});

test("clear leaves a real account alone even when a receipt names it", async () => {
  const t = setup();
  await seedUser(t, { subject: "real_person", email: "real@example.com" });
  await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", "real@example.com"))
      .first();
    if (user === null) throw new Error("expected the seeded user");
    await ctx.db.insert("seedReceipts", {
      runId: SEED_RUN,
      table: "users",
      docId: user._id,
    });
  });

  const { deleted, keptAccounts } = await t.action(clear, {});

  expect(deleted).toBe(0);
  expect(keptAccounts).toBe(1);
  expect(await countRows(t, "users")).toBe(1);
});

test("clear refuses a receipt naming a table the seeder never writes", async () => {
  const t = setup();
  await t.run(async (ctx) => {
    await ctx.db.insert("seedReceipts", {
      runId: SEED_RUN,
      table: "invites",
      docId: "whatever",
    });
  });

  await expectApiError(() => t.action(clear, {}), "invalid_state", "seed_unknown_table");
});

test("clear ignores rows from another run", async () => {
  const t = setup();
  await t.action(run, {});
  const strays = await t.run(async (ctx) => {
    const rows = await ctx.db.query("seedReceipts").take(50_000);
    for (const row of rows) await ctx.db.patch("seedReceipts", row._id, { runId: "seed-v0" });
    return rows.length;
  });

  const { deleted } = await t.action(clear, {});

  expect(strays).toBeGreaterThan(0);
  expect(deleted).toBe(0);
  expect(await countRows(t, "companies")).toBe(ALL_COMPANIES.length + 1);
});

test("a second run refuses rather than doubling the world", async () => {
  const t = setup();
  await t.action(run, {});

  await expectApiError(() => t.action(run, {}), "conflict");
});

/** Stands in for the Checkout a real company admin completes before the seed runs. */
async function saveRealCard(t: ReturnType<typeof setup>, orgId: string) {
  await t.run(async (ctx) => {
    const company = await ctx.db
      .query("companies")
      .withIndex("by_workosId", (q) => q.eq("workosId", orgId))
      .first();
    if (company === null) throw new Error("expected the seeded company");
    await ctx.db.insert("stripeCustomers", {
      companyId: company._id,
      stripeCustomerId: "cus_real",
      card: {
        paymentMethodId: "pm_real",
        brand: "visa",
        last4: "4242",
        expMonth: 8,
        expYear: 2031,
      },
      stripeUpdatedAt: Date.now(),
    });
  });
}

test("a run refuses a real company that has not saved a card yet", async () => {
  const t = setup();
  await seedUser(t, {
    subject: "cardless_admin",
    email: "cardless@generatenu.com",
    org: { id: "org_cardless", name: "Generate", role: "admin" },
  });

  await expectApiError(
    () => t.action(run, { companyAdminEmail: "cardless@generatenu.com" }),
    "invalid_state",
    "seed_payment_method_required",
  );
});

test("a linked admin can see the seeded campaign and its posts in analytics", async () => {
  const t = setup();
  const admin = await seedUser(t, {
    subject: "generate_admin",
    email: "admin@generatenu.com",
    org: { id: "org_generate", name: "Generate Product Development", role: "admin" },
  });
  await saveRealCard(t, "org_generate");

  const result = await t.action(run, { companyAdminEmail: "admin@generatenu.com" });

  const company = await t.run(async (ctx) => await ctx.db.get("companies", result.companyId));
  // The real company keeps the name WorkOS gave it; only the profile is filled in.
  expect(company?.name).toBe("Generate Product Development");
  expect(company?.description).toBe(HOST_COMPANY.description);
  expect(company?.workosId.startsWith(SEED_WORKOS_PREFIX)).toBe(false);
  expect(company?.onboardingCompletedAt).toBeDefined();

  const post = await t.run(async (ctx) => {
    const campaigns = await ctx.db
      .query("campaigns")
      .withIndex("by_companyId", (q) => q.eq("companyId", result.companyId))
      .take(50);
    for (const campaign of campaigns) {
      const row = await ctx.db
        .query("posts")
        .withIndex("by_campaignId_and_isActive", (q) =>
          q.eq("campaignId", campaign._id).eq("isActive", true),
        )
        .first();
      if (row) return row;
    }
    throw new Error("Expected a published post on a host campaign");
  });
  const campaignId = post.campaignId;
  const overview = await admin.query(api.campaignAnalytics.overview, { campaignId });
  const posts = await admin.query(api.campaignAnalytics.listPosts, {
    campaignId,
    paginationOpts: { numItems: 50, cursor: null },
  });
  expect(overview.postCount).toBeGreaterThan(0);
  expect(posts.totalCount).toBe(overview.postCount);
  expect(posts.page.map((row) => row.id)).toContain(post._id);
  const outsider = await seedUser(t, {
    subject: "outsider",
    org: { id: "org_other", role: "admin" },
  });
  await expectApiError(
    () => outsider.query(api.campaignAnalytics.overview, { campaignId }),
    "not_found",
  );
  await expectApiError(
    () => outsider.query(api.submissions.get, { submissionId: post.submissionId }),
    "not_found",
  );
});

test("a run refuses an email that is not an active company admin", async () => {
  const t = setup();
  await seedUser(t, { subject: "lonely", email: "lonely@example.com" });

  await expectApiError(
    () => t.action(run, { companyAdminEmail: "lonely@example.com" }),
    "invalid_state",
    "seed_account_not_found",
  );
});

test("clear leaves unrelated notifications created during a run alone", async () => {
  const t = setup();
  const { campaignId, membership } = await seedCampaign(t, { subject: "outside", role: "admin" });
  const since = Date.now() - 1;
  const id = await t.run((ctx) =>
    ctx.db.insert("notifications", {
      userId: membership.userId,
      type: "campaignClosed",
      title: "Your campaign closed",
      target: { kind: "campaign", campaignId },
      isRead: false,
    }),
  );
  await t.mutation(internal.seed.runNotifications, { since, offset: 0 });
  await t.action(clear, {});
  expect(await t.run((ctx) => ctx.db.get("notifications", id))).not.toBeNull();
});

test("clear takes the pipeline and its notifications with it", async () => {
  const t = setup();
  await t.action(run, {});
  const before = await t.run(
    async (ctx) => (await ctx.db.query("notifications").take(2000)).length,
  );

  await t.action(clear, {});

  expect(before).toBeGreaterThan(0);
  const left = await t.run(async (ctx) => ({
    notifications: (await ctx.db.query("notifications").take(2000)).length,
    applications: (await ctx.db.query("applications").take(2000)).length,
    assignments: (await ctx.db.query("assignments").take(2000)).length,
    submissions: (await ctx.db.query("submissions").take(2000)).length,
    opportunities: (await ctx.db.query("opportunities").take(2000)).length,
  }));
  expect(left).toEqual({
    notifications: 0,
    applications: 0,
    assignments: 0,
    submissions: 0,
    opportunities: 0,
  });
});

function logoFor(domain: string, name: string) {
  return {
    kind: "company-profile-picture" as const,
    permanentKey: `media/company-profile-picture/${name}`,
    contentType: "image/png",
    sizeBytes: 2048,
    slot: domain,
  };
}

const avatar = {
  kind: "profile-picture",
  permanentKey: "media/profile-picture/avatar",
  contentType: "image/png",
  sizeBytes: 100,
  slot: FILLER_CREATORS[0].handle,
} as const;
const clip = {
  kind: "video-submission",
  permanentKey: "media/video-submission/video",
  contentType: "video/mp4",
  sizeBytes: 100,
  slot: "video",
} as const;

test("seed media leaves unrelated profiles, drafts and deliverables untouched", async () => {
  const t = setup();
  const { fixture, submissionId } = await seedOneSubmission(t);
  const domain = ALL_COMPANIES[0].domain;
  await seedXAccount(t, "unrelated", { username: avatar.slot });
  await t.run(async (ctx) => {
    await ctx.db.patch("companies", fixture.membership.companyId, { website: `https://${domain}` });
    await ctx.db.patch("submissions", submissionId, { mediaId: undefined });
  });
  const before = await t.run((ctx) => ctx.db.query("mediaUploads").take(10));
  await t.mutation(attachMedia, { files: [logoFor(domain, "logo"), avatar, clip] });
  expect(await t.run((ctx) => ctx.db.query("mediaUploads").take(10))).toEqual(before);
});

test("attachMedia refuses a key outside the kind's own prefix", async () => {
  const t = setup();
  await t.action(run, {});

  await expectApiError(
    () =>
      t.mutation(attachMedia, {
        files: [{ ...logoFor(ALL_COMPANIES[0].domain, "a"), permanentKey: "media/elsewhere/a" }],
      }),
    "invalid_state",
    "seed_media_key_invalid",
  );
});

test("media attaches to the seeded world and a second logo replaces the first", async () => {
  const t = setup();
  await t.action(run, {});
  const domain = ALL_COMPANIES[0].domain;

  const first = await t.mutation(attachMedia, { files: [logoFor(domain, "first"), avatar, clip] });
  expect(first.creators).toBe(1);
  const { draft, example } = await t.run(async (ctx) => ({
    draft: await ctx.db.query("submissions").first(),
    example: await ctx.db.query("deliverables").first(),
  }));
  expect(draft?.mediaId).toBeDefined();
  expect(example?.exampleMediaIds).toHaveLength(1);
  const after = await t.run(async (ctx) => (await ctx.db.query("mediaUploads").take(500)).length);
  const second = await t.mutation(attachMedia, { files: [logoFor(domain, "second")] });

  expect(first.companies).toBe(1);
  expect(second.companies).toBe(1);
  const left = await t.run(async (ctx) => await ctx.db.query("mediaUploads").take(500));
  // The second upload took the first one's place rather than orphaning it.
  expect(left.length).toBe(after);
  expect(left.map((row) => row.permanentKey)).toContain("media/company-profile-picture/second");
  expect(left.map((row) => row.permanentKey)).not.toContain("media/company-profile-picture/first");
});

test("a run refuses to invent a host company when a real one holds the name", async () => {
  const t = setup();
  await seedUser(t, {
    subject: "real_generate",
    email: "real@generatenu.com",
    org: { id: "org_real_generate", name: HOST_COMPANY.name, role: "admin" },
  });

  // No companyAdminEmail: the seed must not quietly adopt a real company, and
  // must not make a second one with the same name either.
  await expectApiError(() => t.action(run, {}), "conflict", "seed_company_name_taken");
});

// Tests in this block share one seeded world, built once, and must only read.
// Anything that writes goes outside the block with its own setup().
describe("a seeded world", () => {
  let world: {
    t: ReturnType<typeof setup>;
    result: FunctionReturnType<typeof run>;
  };

  beforeAll(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 7));
    vi.stubEnv("TOMOJI_SEED", "true");
    const t = setup();
    world = { t, result: await t.action(run, {}) };
  }, 120_000);

  afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  test("a run builds the whole catalogue and records a receipt for each row", async () => {
    const { t, result } = world;

    const after = await t.mutation(status, {});
    expect(after.total).toBe(result.rows);
    const byTable = new Map(after.byTable.map((row) => [row.table, row.count]));
    // One admin per company, one per filler creator, plus the two host accounts
    // and the operator who works the dispute queue.
    expect(byTable.get("companies")).toBe(ALL_COMPANIES.length + 1);
    expect(byTable.get("users")).toBe(ALL_COMPANIES.length + FILLER_CREATORS.length + 3);
    expect(byTable.get("xAccounts")).toBe(FILLER_CREATORS.length + 1);
  });

  test("briefs and campaigns arrive in every lifecycle status", async () => {
    const { t } = world;

    const { campaigns, opportunities } = await t.run(async (ctx) => ({
      campaigns: await ctx.db.query("campaigns").take(500),
      opportunities: await ctx.db.query("opportunities").take(500),
    }));
    expect(new Set(campaigns.map((row) => row.status))).toEqual(
      new Set(["draft", "open", "paused", "closed"]),
    );
    expect(new Set(opportunities.map((row) => row.status))).toEqual(
      new Set(["draft", "open", "paused", "closed"]),
    );
  });

  test("no open brief can expire into another status during the demo", async () => {
    const { t } = world;
    const now = Date.now();

    const open = await t.run(async (ctx) =>
      (await ctx.db.query("opportunities").take(500)).filter((row) => row.status === "open"),
    );
    expect(open.length).toBeGreaterThan(0);
    for (const brief of open) {
      // The expiry cron closes anything past its deadline; a month of runway and
      // an exact half-hour boundary keep every open brief out of its way.
      expect(brief.deadline - now).toBeGreaterThan(28 * 86_400_000);
      expect(brief.deadline % 1_800_000).toBe(0);
    }
  });

  test("every company that posts an open brief can be charged for it", async () => {
    const { t } = world;

    const unfunded = await t.run(async (ctx) => {
      const open = (await ctx.db.query("opportunities").take(500)).filter(
        (row) => row.status === "open",
      );
      const names: string[] = [];
      for (const brief of open) {
        const customer = await ctx.db
          .query("stripeCustomers")
          .withIndex("by_companyId", (q) => q.eq("companyId", brief.companyId))
          .first();
        if (customer?.card === undefined) names.push(brief.title);
      }
      return names;
    });

    expect(unfunded).toEqual([]);
  });

  test("the applicant pipeline covers every outcome a company produces", async () => {
    const { t } = world;

    const applications = await t.run(async (ctx) => await ctx.db.query("applications").take(1000));
    expect(new Set(applications.map((row) => row.status))).toEqual(
      new Set(["pending", "offered", "accepted", "declined", "rejected"]),
    );
  });

  test("assignments and submissions arrive in the states the screens render", async () => {
    const { t } = world;

    const { assignments, submissions } = await t.run(async (ctx) => ({
      assignments: await ctx.db.query("assignments").take(1000),
      submissions: await ctx.db.query("submissions").take(1000),
    }));
    expect(new Set(assignments.map((row) => row.status))).toEqual(
      new Set(["termsPending", "active", "completed", "cancelled"]),
    );
    expect(new Set(submissions.map((row) => row.status))).toEqual(
      new Set(["pending", "approved", "changesRequested"]),
    );
    // Both first-review paths are represented, so the review screens show an AI
    // verdict as well as a human one.
    const reviewers = submissions.flatMap((row) =>
      row.status === "pending" ? [] : [row.reviewerType],
    );
    expect(new Set(reviewers)).toEqual(new Set(["ai", "companyUser"]));
  });

  test("the automated reviewer's verdicts are readable and are the newest drafts", async () => {
    const { t } = world;

    const { submissions, attempts } = await t.run(async (ctx) => ({
      submissions: await ctx.db.query("submissions").take(5000),
      attempts: await ctx.db.query("aiReviewAttempts").take(5000),
    }));
    const automated = submissions.filter((row) => row.usesAiReview);
    expect(automated.length).toBeGreaterThan(5);
    // The company's screens key the AI panel off `usesAiReview` and then read the
    // attempt. A review recorded as the AI's with neither of those behind it
    // shows the company nothing, which is the bug this locks down.
    const bySubmission = new Map(attempts.map((row) => [row.submissionId, row]));
    for (const submission of automated) expect(bySubmission.has(submission._id)).toBe(true);
    const verdicts = attempts.filter((row) => row.status === "completed");
    expect(verdicts.length).toBeGreaterThan(0);
    expect(verdicts.every((row) => (row.result?.results.length ?? 0) > 0)).toBe(true);
    // A change request has to name the criterion it failed, or the company sees
    // a verdict with nothing to act on.
    const failed = verdicts.filter((row) =>
      row.result?.results.some((item) => item.outcome === "not_met"),
    );
    expect(failed.length).toBeGreaterThan(0);
    // Drafts keep the order they were written in, so the automated ones being
    // last is what puts them at the top of every list that shows them.
    const newest = [...submissions].sort((a, b) => b._creationTime - a._creationTime);
    expect(newest.slice(0, automated.length).every((row) => row.usesAiReview)).toBe(true);
  });

  test("every creator the seeded work belongs to is one a company can see", async () => {
    const { t } = world;

    const hidden = await t.run(async (ctx) => {
      const seen = new Set<string>();
      const names: string[] = [];
      for (const table of ["assignments", "applications", "payouts"] as const) {
        for (const row of await ctx.db.query(table).take(2_000)) {
          if (seen.has(row.creatorId)) continue;
          seen.add(row.creatorId);
          const creator = await ctx.db.get("creators", row.creatorId);
          const user = creator && (await ctx.db.get("users", creator.userId));
          // A company admin has a creator row too, and the company can no longer
          // read it once they join. Work placed on one renders as "Unavailable
          // creator" everywhere the company looks.
          if (user?.isActive !== true || user.role !== "creator") names.push(row.creatorId);
        }
      }
      return names;
    });

    expect(hidden).toEqual([]);
  });

  test("the demo creator's own screens are full on every tab", async () => {
    const { t, result } = world;

    const { creatorId } = result;

    const { applications, assignments, posts, disputes } = await t.run(async (ctx) => ({
      applications: await ctx.db
        .query("applications")
        .withIndex("by_creatorId_and_status", (q) => q.eq("creatorId", creatorId))
        .take(500),
      assignments: await ctx.db
        .query("assignments")
        .withIndex("by_creatorId_and_status", (q) => q.eq("creatorId", creatorId))
        .take(500),
      posts: await ctx.db
        .query("posts")
        .withIndex("by_creatorId_and_isActive_and_postedAt", (q) =>
          q.eq("creatorId", creatorId).eq("isActive", true),
        )
        .take(500),
      disputes: await ctx.db
        .query("disputes")
        .withIndex("by_creatorId_and_status_and_resolvedAt", (q) => q.eq("creatorId", creatorId))
        .take(500),
    }));
    const applicationStates = new Set(applications.map((row) => row.status));
    // An application waiting on the company and an offer waiting on the creator
    // are two different screens, and both are ones a visitor opens first.
    expect(applicationStates).toContain("pending");
    expect(applicationStates).toContain("offered");
    // Every tab their assignment list can show has something in it.
    expect(new Set(assignments.map((row) => row.status))).toEqual(
      new Set(["termsPending", "active", "completed", "cancelled"]),
    );
    expect(posts.length).toBeGreaterThanOrEqual(6);
    expect(disputes.length).toBeGreaterThanOrEqual(2);
  });

  test("the creator's post history reconciles with the displayed counters", async () => {
    const { t, result } = world;
    const subject = await t.run(async (ctx) => {
      const creator = await ctx.db.get("creators", result.creatorId);
      if (!creator) throw new Error("Missing demo creator");
      return (await ctx.db.get("users", creator.userId))!.workosId;
    });
    const creator = t.withIdentity(workosIdentity({ subject }));
    const { posts } = await creator.query(api.posts.listMine, {});
    expect(posts.length).toBeGreaterThan(0);
    const post = posts[0];
    for (const metric of ["views", "likes", "comments", "reposts", "quotes"] as const) {
      const history = await creator.query(api.posts.viewHistory, {
        from: null,
        postId: post.postId,
        metric,
      });
      expect(history.views.length).toBeGreaterThan(0);
      expect(history.views.reduce((sum, row) => sum + row.amount, 0)).toBe(post[metric]);
    }
  });

  test("a post's counters only ever go up", async () => {
    const { t } = world;

    const regressions = await t.run(async (ctx) => {
      const found: string[] = [];
      for (const post of await ctx.db.query("posts").take(500)) {
        for (const table of ["postViewSnapshots", "postMetricSnapshots"] as const) {
          const rows = await ctx.db
            .query(table)
            .withIndex("by_postId_and_observedAt", (q) => q.eq("postId", post._id))
            .take(500);
          const highest: Record<string, number> = {};
          for (const row of rows) {
            for (const key of ["views", "likes", "comments", "reposts", "quotes"] as const) {
              const value = row[key];
              if (value === undefined) continue;
              if (value < (highest[key] ?? 0)) found.push(`${table}.${key}`);
              highest[key] = value;
            }
          }
        }
      }
      return [...new Set(found)];
    });

    // The creator's charts plot the difference between one reading and the next,
    // so a counter that drops draws a negative day.
    expect(regressions).toEqual([]);
  });

  test("the demo creator's posts cover the activity grid's whole window", async () => {
    const { t, result } = world;
    const now = Date.now();
    const DAY = 86_400_000;
    // The grid is 24 weeks of 7 days, and collection runs 32 days past a post.
    const WINDOW = 168 * DAY;

    const { creatorId } = result;

    const days = await t.run(async (ctx) => {
      const posts = await ctx.db
        .query("posts")
        .withIndex("by_creatorId_and_isActive_and_postedAt", (q) =>
          q.eq("creatorId", creatorId).eq("isActive", true),
        )
        .take(500);
      const measured = new Set<number>();
      for (const post of posts) {
        for (const row of await ctx.db
          .query("postViewSnapshots")
          .withIndex("by_postId_and_observedAt", (q) =>
            q.eq("postId", post._id).gte("observedAt", now - WINDOW),
          )
          .take(2000))
          measured.add(Math.floor((now - row.observedAt) / DAY));
      }
      return [...measured];
    });
    // A day with no reading draws as an empty cell, so what makes the grid look
    // alive is unbroken coverage rather than a few busy weeks.
    expect(days.length).toBeGreaterThan(140);
  });

  test("the demo company has posts from the last day, each already measured", async () => {
    const { t, result } = world;
    const now = Date.now();
    const DAY = 86_400_000;
    // The company's analytics opens on "This week" — Monday 00:00 UTC onward —
    // and its Performance and Posts tabs both filter on the day a post went
    // live. Posts inside the last day are what keep those tabs from opening
    // empty. The week itself is not asserted: it is zero days wide at Monday
    // 00:00, which is exactly where this suite's clock is pinned, so no seed
    // could satisfy it there.
    const { companyId } = result;

    const recent = await t.run(async (ctx) => {
      const campaigns = await ctx.db
        .query("campaigns")
        .withIndex("by_companyId", (q) => q.eq("companyId", companyId))
        .take(100);
      const ages: number[] = [];
      for (const campaign of campaigns) {
        for (const post of await ctx.db
          .query("posts")
          .withIndex("by_campaignId_and_isActive_and_isVerified", (q) =>
            q.eq("campaignId", campaign._id).eq("isActive", true).eq("isVerified", true),
          )
          .take(500)) {
          if (post.postedAt === undefined || post.postedAt < now - DAY) continue;
          const reading = await ctx.db
            .query("postViewSnapshots")
            .withIndex("by_postId_and_observedAt", (q) => q.eq("postId", post._id))
            .first();
          // A post with nothing recorded yet reads as unknown rather than zero,
          // and one of those nulls the whole company's views chart.
          expect(reading).not.toBeNull();
          ages.push(now - post.postedAt);
        }
      }
      return ages;
    });
    expect(recent.length).toBeGreaterThanOrEqual(3);
  });

  test("the demo company has money waiting on it", async () => {
    const { t, result } = world;

    const { companyId } = result;

    const payouts = await t.run(
      async (ctx) =>
        await ctx.db
          .query("payouts")
          .withIndex("by_companyId_and_reviewRequestedAt", (q) => q.eq("companyId", companyId))
          .take(1000),
    );
    const awaiting = payouts.filter((row) => row.approvalStatus === "pending");
    expect(awaiting.length).toBeGreaterThanOrEqual(3);
    expect(payouts.some((row) => row.paymentStatus === "transferred")).toBe(true);
  });

  test("no offer can expire during the demo", async () => {
    const { t } = world;
    const now = Date.now();

    const offered = await t.run(async (ctx) =>
      (await ctx.db.query("applications").take(1000)).filter((row) => row.status === "offered"),
    );
    expect(offered.length).toBeGreaterThan(0);
    for (const offer of offered) {
      // The expiry sweep runs every 30 minutes; a month of runway keeps it off.
      expect((offer.offerExpiresAt ?? 0) - now).toBeGreaterThan(28 * 86_400_000);
      expect((offer.offerExpiresAt ?? 1) % 1_800_000).toBe(0);
    }
  });

  test("published posts carry history, earnings and a settled payout", async () => {
    const { t, result } = world;

    expect(result.posts).toBeGreaterThan(0);
    // A post settles over several periods, so there are more payouts than posts.
    expect(result.payouts).toBeGreaterThan(result.posts);
    const { views, metrics, calculations } = await t.run(async (ctx) => ({
      views: await ctx.db.query("postViewSnapshots").take(50_000),
      metrics: await ctx.db.query("postMetricSnapshots").take(50_000),
      calculations: await ctx.db.query("earningCalculations").take(50_000),
    }));
    // The creator's charts read views from one table and everything else from
    // the other, so both have to carry the same history.
    expect(views.length).toBe(metrics.length);
    expect(views.length).toBeGreaterThan(result.posts);
    expect(calculations.length).toBe(result.payouts);
  });

  test("no seeded post can be read on X", async () => {
    const { t } = world;

    const posts = await t.run(async (ctx) => await ctx.db.query("posts").take(2000));
    expect(posts.length).toBeGreaterThan(0);
    for (const post of posts) {
      // X ids are all digits. A batch with no valid id never calls X at all, so
      // a non-numeric id is what keeps a seeded post from spending a credit.
      expect(/^[1-9]\d{0,18}$/.test(post.xPostId)).toBe(false);
    }
  });

  test("no earnings schedule is left for the one-minute sweep", async () => {
    const { t } = world;

    const schedules = await t.run(
      async (ctx) => await ctx.db.query("earningsSchedules").take(2000),
    );
    expect(schedules.length).toBeGreaterThan(0);
    for (const schedule of schedules) {
      expect(schedule.status).toBe("complete");
      expect(schedule.nextCheckAt).toBeUndefined();
    }
  });

  test("payouts cover the payment states without leaving one armed to charge", async () => {
    const { t } = world;
    const now = Date.now();

    const payouts = await t.run(async (ctx) => await ctx.db.query("payouts").take(2000));
    expect(new Set(payouts.map((row) => row.paymentStatus))).toEqual(
      new Set(["notStarted", "queued", "processing", "transferred"]),
    );
    for (const payout of payouts) {
      // Charging claims approved payouts that have not started. Anything in that
      // state would be charged within a minute of the seed finishing.
      if (payout.approvalStatus === "approved") expect(payout.paymentStatus).not.toBe("notStarted");
      // The auto-approval sweep approves anything past its deadline.
      if (payout.approvalStatus === "pending")
        expect(payout.approvalDueAt - now).toBeGreaterThan(28 * 86_400_000);
    }
  });

  test("the dispute queue covers every outcome, including open cases", async () => {
    const { t, result } = world;

    expect(result.disputes).toBeGreaterThan(0);
    const disputes = await t.run(async (ctx) => await ctx.db.query("disputes").take(500));
    expect(new Set(disputes.map((row) => row.status))).toEqual(new Set(["open", "resolved"]));
    const outcomes = disputes.flatMap((row) => (row.status === "resolved" ? [row.outcome] : []));
    expect(new Set(outcomes)).toEqual(new Set(["approved", "denied", "closed"]));
    // Both sides open disputes, and the creator's view labels them by side.
    expect(new Set(disputes.map((row) => row.openedByRole))).toEqual(
      new Set(["creator", "company"]),
    );
  });
});
