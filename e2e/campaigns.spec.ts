import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let directory: string;
let bundle: string;
let css: string;
test.beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tomoji-campaigns-tests-"));
  execFileSync("bun", ["e2e/fixtures/campaigns-build.mjs", directory]);
  bundle = readFileSync(join(directory, "campaigns-entry.js"), "utf8");
  css = readFileSync(join(directory, "campaigns.css"), "utf8");
});
test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});
test.use({ timezoneId: "America/New_York" });

/** Renders production components against local responses, never live company data. */
async function openCampaigns(page: Page, scenario = "company", path = "/") {
  await page.route("http://campaigns.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/app.js")
      await route.fulfill({ contentType: "application/javascript", body: bundle });
    else if (path === "/app.css") await route.fulfill({ contentType: "text/css", body: css });
    else if (path === "/fonts/host-grotesk/HostGrotesk-Variable.woff2")
      await route.fulfill({
        contentType: "font/woff2",
        body: readFileSync("public/fonts/host-grotesk/HostGrotesk-Variable.woff2"),
      });
    else
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><main id="root"></main><script type="module" src="/app.js"></script></body></html>',
      });
  });
  await page.goto(`http://campaigns.test${path}?scenario=${scenario}`);
}

test("lists campaigns and resets pagination when the status changes", async ({ page }) => {
  await openCampaigns(page);
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Owala Pastels", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(page.getByRole("article")).toHaveCount(2);
  await page.getByRole("radio", { name: "Drafts", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Developer tools launch", exact: true }),
  ).toBeVisible();
  await page.getByRole("radio", { name: "Live", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  expect(await page.evaluate(() => window.campaignsFixture.queries)).toEqual([
    { name: "campaigns:list", args: { status: "open" } },
    { name: "campaigns:list", args: { status: "draft" } },
  ]);
  await page.getByRole("radio", { name: "List view" }).click();
  await expect(page.getByRole("columnheader", { name: "Budget" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Starts" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Ends" })).toHaveCount(0);
  await expect(page.getByText("$1,250.50", { exact: true })).toBeVisible();
});

test("does not query company campaigns before auth or for a creator", async ({ page }) => {
  await openCampaigns(page, "auth");
  await expect(page.getByRole("status")).toHaveText("Loading campaigns…");
  expect(await page.evaluate(() => window.campaignsFixture.queries)).toEqual([]);
  await page.evaluate(() => window.campaignsFixture.ready());
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.goto("http://campaigns.test/?scenario=creator");
  await expect(page.getByRole("alert")).toContainText("company account");
  expect(await page.evaluate(() => window.campaignsFixture.queries)).toEqual([]);
});

test("explains unsynced accounts and empty campaign lists", async ({ page }) => {
  await openCampaigns(page, "unsynced");
  await expect(page.getByRole("status")).toContainText("setting up");
  expect(await page.evaluate(() => window.campaignsFixture.queries)).toEqual([]);
  await page.goto("http://campaigns.test/?scenario=empty");
  await expect(page.getByText("No campaigns to show")).toBeVisible();
  await expect(page.getByRole("button", { name: "Load more" })).toBeHidden();
});

test("query errors use the existing protected error boundary", async ({ page }) => {
  await openCampaigns(page, "query-error");
  await expect(page.getByRole("alert")).toContainText("Something went wrong loading this page.");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
});

test("captures the responsive campaign list", async ({ page }) => {
  await openCampaigns(page);
  await expect(page.getByRole("button", { name: "Owala Pastels", exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: test.info().outputPath("campaigns-desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath("campaigns-mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

/** Completes the date-free details shared by draft creation and immediate launch. */
async function fillDraft(page: Page) {
  await page.getByLabel("Campaign Name", { exact: true }).fill("  Developer launch  ");
  await page
    .getByLabel("Campaign Description", { exact: true })
    .fill("Show a practical workflow using our platform.");
  await page.getByLabel("Budget", { exact: true }).fill("1250.05");
}

test("saves a date-free draft once and returns to campaigns", async ({ page }) => {
  await openCampaigns(page, "company", "/new");
  await fillDraft(page);
  await expect(page.getByLabel("Start Date", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("End Date", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review", exact: true })).toBeVisible();
  await expect(page.getByText("Campaign Duration", { exact: true })).toHaveCount(0);
  await page.evaluate(() => {
    window.campaignsFixture.hold = true;
  });
  await page.getByRole("button", { name: "Save as Draft", exact: true }).click();
  await expect(page.getByRole("button", { name: "Saving…", exact: true })).toBeDisabled();
  await page.evaluate(() => window.campaignsFixture.release?.());
  await expect
    .poll(() => page.evaluate(() => window.campaignsFixture.navigations))
    .toEqual(["/campaigns"]);
  expect(await page.evaluate(() => window.campaignsFixture.writes)).toEqual([
    {
      title: "Developer launch",
      description: "Show a practical workflow using our platform.",
      budgetCents: 125005,
      status: "draft",
    },
  ]);
});

test("launches a campaign without start or end dates", async ({ page }) => {
  await openCampaigns(page, "company", "/new");
  await fillDraft(page);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Launch Campaign", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Developer launch is live!" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toHaveAttribute(
    "href",
    "/campaigns/new-campaign",
  );
  expect(await page.evaluate(() => window.campaignsFixture.writes)).toEqual([
    {
      title: "Developer launch",
      description: "Show a practical workflow using our platform.",
      budgetCents: 125005,
      status: "open",
    },
  ]);
});

test("edits campaign details without sending retired scheduling fields", async ({ page }) => {
  await openCampaigns(page, "company", "/actions");
  await page.getByRole("button", { name: "Actions for Owala Pastels" }).click();
  await page.getByRole("menuitem", { name: "Edit Campaign", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Start Date", { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel("End Date", { exact: true })).toHaveCount(0);
  await dialog.getByLabel("Budget", { exact: true }).fill("1500");
  await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.campaignsFixture.operations)).toEqual([
    {
      name: "campaigns:update",
      args: {
        campaignId: "campaign-1",
        title: "Owala Pastels",
        description: "Show how the product helps your daily workflow.",
        budgetCents: 150000,
      },
    },
  ]);
});

test("keeps details on service failure and rejects fractional cents locally", async ({ page }) => {
  await openCampaigns(page, "company", "/new");
  await fillDraft(page);
  await page.getByLabel("Budget", { exact: true }).fill("1.005");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByText("Enter a budget in dollars, like 5000 or 5000.00.")).toBeVisible();
  expect(await page.evaluate(() => window.campaignsFixture.writes)).toEqual([]);
  await page.getByLabel("Budget", { exact: true }).fill("1250.05");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.evaluate(() => {
    window.campaignsFixture.fail = true;
  });
  await page.getByRole("button", { name: "Save as Draft", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Something went wrong. Try again.");
  await expect(page.getByText("Developer launch", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save as Draft", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.campaignsFixture.navigations))
    .toEqual(["/campaigns"]);
});

test("members can view campaigns but cannot create drafts", async ({ page }) => {
  await openCampaigns(page, "member");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Create New Campaign" })).toBeHidden();
  await page.goto("http://campaigns.test/new?scenario=member");
  await expect(page.getByRole("alert")).toHaveText("Only company admins can create campaigns.");
  expect(await page.evaluate(() => window.campaignsFixture.writes)).toEqual([]);
});

test("captures the responsive date-free campaign form", async ({ page }) => {
  await openCampaigns(page, "company", "/new");
  await fillDraft(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: test.info().outputPath("campaign-create-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: test.info().outputPath("campaign-create-mobile.png"),
    fullPage: true,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

async function openEndCampaign(page: Page) {
  await page.getByRole("button", { name: "Actions for Owala Pastels" }).click();
  await page.getByRole("menuitem", { name: "End Campaign" }).click();
  return page.getByRole("dialog");
}

test("ending a campaign is blocked while eligibility loads or verification history is unknown", async ({
  page,
}) => {
  await openCampaigns(page, "company", "/actions");
  await page.evaluate(() => window.campaignsFixture.setCloseEligibility(undefined));
  const dialog = await openEndCampaign(page);
  await expect(dialog.getByRole("status")).toHaveText("Checking when this campaign can end…");
  await expect(dialog.getByRole("button", { name: "Yes", exact: true })).toBeDisabled();
  await page.evaluate(() =>
    window.campaignsFixture.setCloseEligibility({
      closeAvailableAt: null,
      hasUnknownVerificationTime: true,
    }),
  );
  await expect(dialog.getByRole("status")).toContainText("Contact support");
  await expect(dialog.getByRole("button", { name: "Yes", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.campaignsFixture.operations)).toEqual([]);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeHidden();
});

test("a campaign without verified posts can end immediately", async ({ page }) => {
  await openCampaigns(page, "company", "/actions");
  const dialog = await openEndCampaign(page);
  await expect(dialog.getByRole("button", { name: "Yes", exact: true })).toBeEnabled();
  await dialog.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.campaignsFixture.operations)).toEqual([
    { name: "campaigns:close", args: { campaignId: "campaign-1" } },
  ]);
});

test("a newly verified post reactively moves the closing deadline in the open dialog", async ({
  page,
}) => {
  await page.clock.setFixedTime(Date.parse("2026-12-05T12:00:00Z"));
  await openCampaigns(page, "company", "/actions");
  const dialog = await openEndCampaign(page);
  await expect(dialog.getByRole("button", { name: "Yes", exact: true })).toBeEnabled();
  await page.evaluate(() =>
    window.campaignsFixture.setCloseEligibility({
      closeAvailableAt: Date.parse("2027-01-06T12:00:00Z"),
      hasUnknownVerificationTime: false,
    }),
  );
  await expect(dialog.getByRole("button", { name: "Yes", exact: true })).toBeDisabled();
  await expect(dialog.locator("time")).toHaveText("January 6, 2027 at 7:00:00 AM EST");
  await page.screenshot({
    path: test.info().outputPath("campaign-close-deadline-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: test.info().outputPath("campaign-close-deadline-mobile.png"),
    fullPage: true,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await page.evaluate(() => window.campaignsFixture.operations)).toEqual([]);
});

test("a close rejected after a concurrent verification displays the new date and prevents retrying early", async ({
  page,
}) => {
  await page.clock.setFixedTime(Date.parse("2026-12-05T12:00:00Z"));
  await openCampaigns(page, "company", "/actions");
  const dialog = await openEndCampaign(page);
  await page.evaluate(() => {
    window.campaignsFixture.closeFailure = {
      reason: "campaign_close_too_early",
      closeAvailableAt: Date.parse("2027-01-06T12:00:00Z"),
    };
  });
  await dialog.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("A post was verified more recently.");
  await expect(dialog.getByRole("alert")).toContainText("January 6, 2027 at 7:00:00 AM EST");
  await expect(dialog.getByRole("button", { name: "Yes", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.campaignsFixture.operations)).toHaveLength(1);
});

test("ending a campaign waits for its latest verified post's 32-day deadline", async ({ page }) => {
  const now = Date.parse("2026-12-05T12:00:00Z");
  await page.clock.setFixedTime(now);
  await openCampaigns(page, "company", "/actions");
  await page.evaluate((closeAvailableAt) => {
    window.campaignsFixture.setCloseEligibility({
      closeAvailableAt,
      hasUnknownVerificationTime: false,
    });
  }, now + 1_000);
  const dialog = await openEndCampaign(page);
  await expect(dialog.getByRole("button", { name: "Yes", exact: true })).toBeDisabled();
  await expect(dialog.getByText(/32 days after/)).toBeVisible();
  await expect(dialog.locator("time")).toHaveAttribute("dateTime", "2026-12-05T12:00:01.000Z");
  await page.clock.setFixedTime(now + 1_000);
  await expect(dialog.getByRole("button", { name: "Yes", exact: true })).toBeEnabled();
  await dialog.getByRole("button", { name: "Yes", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.campaignsFixture.operations)).toEqual([
    { name: "campaigns:close", args: { campaignId: "campaign-1" } },
  ]);
});
