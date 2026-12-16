import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let directory: string;
let bundle: string;
let css: string;
test.beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tomoji-company-analytics-tests-"));
  execFileSync("bun", ["e2e/fixtures/company-analytics-build.mjs", directory]);
  bundle = readFileSync(join(directory, "company-analytics-entry.js"), "utf8");
  css = readFileSync(join(directory, "company-analytics.css"), "utf8");
});
test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});
test.use({
  timezoneId: "America/New_York",
  viewport: { width: 1512, height: 982 },
});

/** Production UI with isolated service doubles; screenshots are fixture-based previews. */
async function openAnalytics(page: Page, scenario = "company") {
  await page.clock.setFixedTime(new Date("2026-12-05T17:00:00Z"));
  await page.route("http://company-analytics.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/app.js")
      await route.fulfill({
        contentType: "application/javascript",
        body: bundle,
      });
    else if (path === "/app.css") await route.fulfill({ contentType: "text/css", body: css });
    else if (path === "/fonts/host-grotesk/HostGrotesk-Variable.woff2")
      await route.fulfill({
        contentType: "font/woff2",
        body: readFileSync("public/fonts/host-grotesk/HostGrotesk-Variable.woff2"),
      });
    else
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en" class="antialiased"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>',
      });
  });
  await page.goto(`http://company-analytics.test/analytics?scenario=${scenario}`);
}

async function selectOption(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("loads company totals with campaign and period filters and an active global Analytics link", async ({
  page,
}) => {
  await openAnalytics(page);
  await expect(page.getByRole("heading", { name: "Analytics", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Analytics", exact: true })).toHaveAttribute(
    "href",
    "/analytics",
  );
  await expect(page.getByRole("combobox", { name: "Campaign", exact: true })).toContainText(
    "All campaigns",
  );
  await expect(page.getByRole("combobox", { name: "Period", exact: true })).toContainText(
    "This month",
  );
  await expect(page.getByRole("group", { name: "Spent", exact: true })).toContainText("$1,068");
  await expect(page.getByRole("table", { name: /By campaign/ })).toBeVisible();
  await expect(page.getByText("Sample data", { exact: true })).toHaveCount(0);
});

test("filters real query arguments by campaign and period while weekly spend has its own range", async ({
  page,
}) => {
  await openAnalytics(page);
  const overviewCalls = () =>
    page.evaluate(() =>
      window.companyAnalyticsFixture.queries.filter(
        (query) => query.name === "companyAnalytics:overview",
      ),
    );
  await expect.poll(overviewCalls).toContainEqual({
    name: "companyAnalytics:overview",
    args: {
      from: Date.parse("2026-12-01T00:00:00Z"),
      to: Date.parse("2026-12-06T00:00:00Z"),
    },
  });
  await selectOption(page, "Campaign", "Opus 5.5");
  await expect(page.getByRole("group", { name: "Spent", exact: true })).toContainText("$633");
  await expect(page.getByRole("table", { name: /By campaign/ }).locator("tbody tr")).toHaveCount(1);
  await selectOption(page, "Period", "This week");
  await expect.poll(overviewCalls).toContainEqual({
    name: "companyAnalytics:overview",
    args: {
      campaignId: "campaign1",
      from: Date.parse("2026-11-30T00:00:00Z"),
      to: Date.parse("2026-12-06T00:00:00Z"),
    },
  });
  await selectOption(page, "Campaign", "All campaigns");
  await selectOption(page, "Period", "All time");
  await expect.poll(overviewCalls).toContainEqual({
    name: "companyAnalytics:overview",
    args: { from: null },
  });
  await expect(page.getByRole("group", { name: "Spent", exact: true })).toContainText("$1,668");
  await expect(page.getByRole("tab", { name: /^Posts/ })).toContainText("3");
  await selectOption(page, "Range", "Past 4 weeks");
  await expect
    .poll(() => page.evaluate(() => window.companyAnalyticsFixture.queries))
    .toContainEqual({
      name: "companyAnalytics:spendHistory",
      args: {
        from: Date.parse("2026-11-09T00:00:00Z"),
        to: Date.parse("2026-12-06T00:00:00Z"),
      },
    });
  await expect(page.getByRole("combobox", { name: "Period", exact: true })).toContainText(
    "All time",
  );
  await page.getByRole("tab", { name: "Performance", exact: true }).click();
  await expect(page.getByRole("group", { name: "Views", exact: true })).toContainText("659.2K");
  await expect
    .poll(() => page.evaluate(() => window.companyAnalyticsFixture.queries))
    .toContainEqual({
      name: "companyAnalytics:performanceHistory",
      args: {
        from: Date.parse("2026-10-25T00:00:00Z"),
        to: Date.parse("2026-12-06T00:00:00Z"),
        postedFrom: null,
      },
    });
  await page
    .getByLabel("Performance metric", { exact: true })
    .getByRole("button", { name: "Likes", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "20.4K likes", exact: true })).toBeVisible();
});

test("uses each campaign's budget rather than the company total for budget used", async ({
  page,
}) => {
  await openAnalytics(page);
  await selectOption(page, "Period", "All time");
  const opus = page.getByRole("progressbar", {
    name: "Opus 5.5 budget used",
    exact: true,
  });
  const sonnet = page.getByRole("progressbar", {
    name: "Sonnet 5.5 budget used",
    exact: true,
  });
  await expect(opus).toHaveAttribute("aria-valuetext", "2.5% of budget used");
  await expect(sonnet).toHaveAttribute("aria-valuenow", "10.35");
  await expect(page.getByRole("group", { name: "Spent", exact: true })).toContainText(
    "of $35,000 budget",
  );
});

test("filters and sorts company posts and opens their campaign-scoped details", async ({
  page,
}) => {
  await openAnalytics(page);
  await selectOption(page, "Period", "All time");
  await page.getByRole("tab", { name: /^Posts/ }).click();
  const table = page.getByRole("table", { name: /Company posts/ });
  await expect(table.locator("tbody tr")).toHaveCount(3);
  await expect(table.getByRole("columnheader", { name: "Campaign", exact: true })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Opportunity", exact: true })).toHaveCount(
    0,
  );
  await table.getByRole("button", { name: "Views", exact: true }).click();
  await expect(table.locator("tbody tr").first()).toContainText("Priya Raman");
  await table.getByRole("button", { name: "Views", exact: true }).click();
  await expect(table.locator("tbody tr").first()).toContainText("Noor Haddad");
  await selectOption(page, "Creator", "Linda Alvarez");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(table.locator("tbody tr")).toContainText("Sonnet 5.5");
  await table.getByRole("button", { name: "Launch-day thread", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Launch-day thread", exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.companyAnalyticsFixture.queries))
    .toContainEqual(
      expect.objectContaining({
        name: "campaignAnalytics:getPost",
        args: expect.objectContaining({
          campaignId: "campaign2",
          postId: "sample-linda-launch",
        }),
      }),
    );
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await selectOption(page, "Creator", "All creators");
  await page
    .getByRole("searchbox", { name: "Search creators or posts", exact: true })
    .fill("priya");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(table.locator("tbody tr")).toContainText("Priya Raman");
  await page
    .getByRole("searchbox", { name: "Search creators or posts", exact: true })
    .fill("missing");
  await expect(page.getByRole("heading", { name: "No matching posts", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reset filters", exact: true }).click();
  await expect(table.locator("tbody tr")).toHaveCount(3);
  // Changing a top-level campaign filter also resets the post search and creator filters.
  await selectOption(page, "Campaign", "Opus 5.5");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await table.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  await page.getByRole("button", { name: "View assignment details", exact: true }).click();
  const assignment = page.getByRole("dialog", { name: "Debugging with Opus", exact: true }).last();
  await expect(
    assignment.getByText("Saved approved caption, not the live post caption.", {
      exact: true,
    }),
  ).toBeVisible();
});

test("keeps unknown budgets unavailable without borrowing another campaign's budget", async ({
  page,
}) => {
  await openAnalytics(page, "missing-budget");
  await expect(page.getByRole("group", { name: "Spent", exact: true })).toContainText(
    "of — budget",
  );
  await expect(
    page.getByRole("progressbar", { name: "Opus 5.5 budget used", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Opus 5.5 budget used unavailable", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("progressbar", { name: "Sonnet 5.5 budget used", exact: true }),
  ).toBeVisible();
});

test("All time retains legacy posts without publication dates and omits the date boundary", async ({
  page,
}) => {
  await openAnalytics(page, "undated");
  await expect(page.getByRole("tab", { name: /^Posts/ })).toContainText("2");
  await selectOption(page, "Period", "All time");
  await page.getByRole("tab", { name: /^Posts/ }).click();
  const table = page.getByRole("table", { name: /Company posts/ });
  await expect(table.locator("tbody tr")).toHaveCount(4);
  await expect(
    table.getByRole("row", { name: "Legacy post by Noor Haddad", exact: true }),
  ).toContainText("—");
  const queries = await page.evaluate(() => window.companyAnalyticsFixture.queries);
  const overview = queries.filter((query) => query.name === "companyAnalytics:overview").at(-1)!;
  const list = queries.filter((query) => query.name === "companyAnalytics:listPosts").at(-1)!;
  expect(overview.args).toEqual({ from: null });
  expect(list.args).toMatchObject({ from: null, sort: "postedAt", direction: "desc" });
  expect(list.args).not.toHaveProperty("to");
});

test("renders the first-campaign and empty-company states without fictitious activity", async ({
  page,
}) => {
  await openAnalytics(page, "first");
  await expect(page.getByRole("group", { name: "Spent", exact: true })).toContainText("$0");
  await expect(page.getByText("No spend yet", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: /By campaign/ }).locator("tbody tr")).toHaveCount(1);
  await page.getByRole("tab", { name: "Performance", exact: true }).click();
  await expect(page.getByText("No views yet", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await expect(page.getByRole("heading", { name: "No posts yet", exact: true })).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveCount(0);
  await page.evaluate(() => window.companyAnalyticsFixture.setMode("empty"));
  await page.getByRole("tab", { name: "Spend", exact: true }).click();
  await expect(page.getByText("No campaigns yet", { exact: true })).toBeVisible();
});

test("handles loading, retryable failures, partial results and denied accounts", async ({
  page,
}) => {
  await openAnalytics(page, "loading");
  await expect(page.getByRole("status", { name: "Loading chart", exact: true })).toBeVisible();
  await page.evaluate(() => window.companyAnalyticsFixture.setMode("query-error"));
  await expect(
    page.getByRole("heading", { name: "Analytics unavailable", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Private company service detail", { exact: false })).toHaveCount(0);
  await page.evaluate(() => window.companyAnalyticsFixture.setMode("company"));
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("group", { name: "Spent", exact: true })).toContainText("$1,068");
  await page.evaluate(() => window.companyAnalyticsFixture.setMode("partial"));
  await expect(page.getByText(/Some records could not be included/).first()).toBeVisible();
  await expect(page.getByRole("group", { name: "Spent", exact: true })).toContainText("—");
  await page.evaluate(() => window.companyAnalyticsFixture.setMode("creator"));
  await expect(page.getByRole("alert")).toHaveText(
    "Company analytics is available to company accounts.",
  );
});

test("keeps freshness passive and captures responsive production layouts", async ({
  page,
}, testInfo) => {
  await openAnalytics(page);
  const header = page.locator("header").filter({
    has: page.getByRole("heading", { name: "Analytics", exact: true }),
  });
  await expect(header.getByText(/Updated 2 hours ago/)).toBeVisible();
  await expect(header.getByRole("button", { name: /refresh/i })).toHaveCount(0);
  await header.getByText(/Updated 2 hours ago/).click();
  expect(await page.evaluate(() => window.companyAnalyticsFixture.operations)).toEqual([]);
  for (const viewport of [
    { width: 1512, height: 982, name: "desktop" },
    { width: 390, height: 844, name: "mobile" },
  ]) {
    await page.setViewportSize(viewport);
    for (const tab of ["Spend", "Performance", "Posts"] as const) {
      await page
        .getByRole("tab", {
          name: tab === "Posts" ? /^Posts/ : tab,
          exact: tab !== "Posts",
        })
        .click();
      await expect(
        page.getByRole("tab", {
          name: tab === "Posts" ? /^Posts/ : tab,
          exact: tab !== "Posts",
        }),
      ).toHaveAttribute("aria-selected", "true");
      // Base UI removes the old panel after its exit phase; don't capture both layouts.
      await expect(page.locator('[role="tabpanel"]:visible')).toHaveCount(1);
      await page.evaluate(() => document.fonts.ready);
      if (tab === "Posts") {
        await expect(
          page.getByRole("table", { name: /Company posts/ }).locator("tbody tr"),
        ).toHaveCount(2);
        // Two rows fit in the viewport; hidden chart tables must not create vertical overflow.
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollHeight))
          .toBeLessThanOrEqual(viewport.height);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        viewport.width,
      );
      await page.screenshot({
        path: testInfo.outputPath(`company-analytics-${tab.toLowerCase()}-${viewport.name}.png`),
        fullPage: true,
        animations: "disabled",
      });
    }
  }
});
