/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import {
  expectApiError,
  seedCreatorId,
  seedOpportunity,
  seedUser,
  type TestConvex,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

const PAGE = { cursor: null, numItems: 20 };

/** One company with an opportunity, plus an applicant per status asked for. */
async function seedApplicants(
  t: TestConvex,
  applicants: { name: string; status: Doc<"applications">["status"] }[],
) {
  const { opportunityId, membership, asCompany } = await seedOpportunity(t, {
    subject: "co_owner",
  });
  for (const [index, applicant] of applicants.entries()) {
    const subject = `applicant_${index}`;
    // seedCreatorId upserts the user with default names, so name it after.
    const creatorId = await seedCreatorId(t, subject);
    await seedUser(t, {
      subject,
      firstName: applicant.name,
      lastName: "Tester",
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("applications", {
        opportunityId,
        creatorId,
        companyId: membership.companyId,
        status: applicant.status,
      });
    });
  }
  return asCompany;
}

describe("applications.listForCompany", () => {
  test("the applications tab holds only what is still pending", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedApplicants(t, [
      { name: "Pending", status: "pending" },
      { name: "Offered", status: "offered" },
      { name: "Rejected", status: "rejected" },
    ]);

    const page = await asCompany.query(api.applications.listForCompany, {
      tab: "applications",
      paginationOpts: PAGE,
    });

    expect(page.page.map((row) => row.creatorName)).toEqual(["Pending Tester"]);
  });

  test("the offers tab holds offers sent and offers accepted", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedApplicants(t, [
      { name: "Sent", status: "offered" },
      { name: "Accepted", status: "accepted" },
      { name: "Pending", status: "pending" },
    ]);

    const page = await asCompany.query(api.applications.listForCompany, {
      tab: "offers",
      paginationOpts: PAGE,
    });

    expect(page.page.map((row) => row.creatorName).sort()).toEqual([
      "Accepted Tester",
      "Sent Tester",
    ]);
  });

  test.each([
    "rejected",
    "declined",
    "offerExpired",
    "opportunityFull",
    "opportunityClosed",
  ] as const)("the archived tab holds %s", async (status) => {
    const t = convexTest(schema, modules);
    const asCompany = await seedApplicants(t, [{ name: "Archived", status }]);

    const page = await asCompany.query(api.applications.listForCompany, {
      tab: "archived",
      paginationOpts: PAGE,
    });

    expect(page.page.map((row) => row.status)).toEqual([status]);
  });

  test("searching matches the creator's name", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedApplicants(t, [
      { name: "Julia", status: "pending" },
      { name: "Abby", status: "pending" },
    ]);

    const page = await asCompany.query(api.applications.listForCompany, {
      tab: "applications",
      search: "jul",
      paginationOpts: PAGE,
    });

    expect(page.page.map((row) => row.creatorName)).toEqual(["Julia Tester"]);
  });

  test("a status filter has to be one the tab collects", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedApplicants(t, [{ name: "Pending", status: "pending" }]);

    await expectApiError(
      () =>
        asCompany.query(api.applications.listForCompany, {
          tab: "applications",
          status: "accepted",
          paginationOpts: PAGE,
        }),
      "invalid_state",
      "status_not_in_tab",
    );
  });

  test("rows carry the campaign the opportunity belongs to", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedApplicants(t, [{ name: "Pending", status: "pending" }]);

    const page = await asCompany.query(api.applications.listForCompany, {
      tab: "applications",
      paginationOpts: PAGE,
    });

    expect(page.page[0]?.campaignTitle).toBeTruthy();
  });

  test("rows name the opportunity the creator applied to", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedApplicants(t, [{ name: "Pending", status: "pending" }]);
    const opportunity = await t.run(async (ctx) => await ctx.db.query("opportunities").first());

    const page = await asCompany.query(api.applications.listForCompany, {
      tab: "applications",
      paginationOpts: PAGE,
    });

    expect(page.page[0]).toMatchObject({
      opportunityId: opportunity?._id,
      opportunityTitle: opportunity?.title,
    });
  });

  test("another company sees none of it", async () => {
    const t = convexTest(schema, modules);
    await seedApplicants(t, [{ name: "Pending", status: "pending" }]);
    const asOther = await seedUser(t, {
      subject: "other_co",
      org: { id: "org_other" },
    });

    const page = await asOther.query(api.applications.listForCompany, {
      tab: "applications",
      paginationOpts: PAGE,
    });

    expect(page.page).toEqual([]);
  });
});

describe("applications.tabCountsForCompany", () => {
  test("counts each tab separately", async () => {
    const t = convexTest(schema, modules);
    const asCompany = await seedApplicants(t, [
      { name: "A", status: "pending" },
      { name: "B", status: "pending" },
      { name: "C", status: "offered" },
      { name: "D", status: "rejected" },
    ]);

    expect(await asCompany.query(api.applications.tabCountsForCompany, {})).toEqual({
      applications: { count: 2, isCapped: false },
      offers: { count: 1, isCapped: false },
      archived: { count: 1, isCapped: false },
    });
  });
});
