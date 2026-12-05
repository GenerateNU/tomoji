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
    else
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><main id="root"></main><script type="module" src="/app.js"></script></body></html>',
      });
  });
  await page.goto(`http://campaigns.test${path}?scenario=${scenario}`);
}

test("shows live campaigns by default and resets pagination when the tab changes", async ({
  page,
}) => {
  await openCampaigns(page);
  await expect(page.getByRole("tab", { name: "Live 2" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "Drafts 1" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Past 2" })).toBeVisible();
  await expect(page.getByRole("tab", { name: /Paused/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 3 })).toHaveText([
    "Owala Pastels",
    "Winter launch",
  ]);
  await expect(page.getByRole("link", { name: "View campaign: Owala Pastels" })).toHaveAttribute(
    "href",
    "/campaigns/campaign-1",
  );

  await page.getByRole("tab", { name: /Drafts/ }).click();
  await expect(page.getByRole("heading", { level: 3 })).toHaveText(["Developer tools launch"]);
  await expect(page.getByText("Not published yet")).toBeVisible();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Continue editing: Developer tools launch" }),
  ).toBeVisible();

  await page.getByRole("tab", { name: /Past/ }).click();
  await expect(page.getByRole("heading", { level: 3 })).toHaveText([
    "Agent tutorials",
    "Summer launch",
  ]);
  await expect(page.getByText("Ended", { exact: true })).toHaveCount(2);

  expect(await page.evaluate(() => window.campaignsFixture.queries)).toEqual([
    { name: "campaigns:list", args: { status: "open" } },
    { name: "campaigns:list", args: { status: "draft" } },
    { name: "campaigns:list", args: { status: "closed" } },
  ]);
});

test("shows spend and views on each card, without a menu", async ({ page }) => {
  await openCampaigns(page);
  const card = page.getByRole("article").filter({ hasText: "Owala Pastels" });
  await expect(card.getByText("Total Spend")).toBeVisible();
  await expect(card.getByText("Total Views")).toBeVisible();
  await expect(card.getByRole("button", { name: /Actions for/ })).toHaveCount(0);
});

test("switches to the table view without end dates", async ({ page }) => {
  await openCampaigns(page);
  await page.getByRole("radio", { name: "List view" }).click();
  await expect(page.getByRole("columnheader", { name: "Budget" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Ends" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Owala Pastels" })).toHaveAttribute(
    "href",
    "/campaigns/campaign-1",
  );
});

test("does not query company campaigns before auth or for a creator", async ({ page }) => {
  await openCampaigns(page, "auth");
  await expect(page.getByRole("status")).toHaveText("Loading campaigns…");
  expect(await page.evaluate(() => window.campaignsFixture.queries)).toEqual([]);
  await page.evaluate(() => window.campaignsFixture.ready());
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(2);
  await page.goto("http://campaigns.test/?scenario=creator");
  await expect(page.getByRole("alert")).toContainText("company account");
  expect(await page.evaluate(() => window.campaignsFixture.queries)).toEqual([]);
});

test("explains unsynced accounts and empty campaign tabs", async ({ page }) => {
  await openCampaigns(page, "unsynced");
  await expect(page.getByRole("status")).toContainText("setting up");
  expect(await page.evaluate(() => window.campaignsFixture.queries)).toEqual([]);
  await page.goto("http://campaigns.test/?scenario=empty");
  await expect(page.getByRole("tab", { name: "Live 0" })).toBeVisible();
  await expect(page.getByText("No campaigns to show")).toBeVisible();
  await page.getByRole("tab", { name: /Past/ }).click();
  await expect(page.getByText("No campaigns to show")).toBeVisible();
  await expect(page.getByRole("button", { name: "Load more" })).toBeHidden();
});

test("query errors use the existing protected error boundary", async ({ page }) => {
  await openCampaigns(page, "query-error");
  await expect(page.getByRole("alert")).toContainText("Something went wrong loading this page.");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(2);
});

test("captures the responsive campaign list", async ({ page }) => {
  await openCampaigns(page);
  await expect(page.getByText("Owala Pastels")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("campaigns-desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath("campaigns-mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

/** Fills the details step of the create flow. */
async function fillDetails(page: Page) {
  await page.getByLabel("Campaign Name").fill("  Developer launch  ");
  await page
    .getByLabel("Campaign Description")
    .fill("Show a practical workflow using our platform.");
  await page.getByLabel("Budget", { exact: true }).fill("1250.05");
  await page.getByLabel("Start Date").fill("2026-10-15");
}

test("reviews and saves an exact draft payload once, then returns to the list", async ({
  page,
}) => {
  await openCampaigns(page, "company", "/new");
  const navigations: string[] = [];
  page.on("console", (message) => navigations.push(message.text()));
  await expect(page.getByLabel("End Date")).toHaveCount(0);
  await fillDetails(page);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Review" })).toBeVisible();
  await expect(page.getByText("Campaign Duration")).toHaveCount(0);
  await expect(page.getByText("$1,250.05")).toBeVisible();
  await page.evaluate(() => {
    window.campaignsFixture.hold = true;
  });
  await page.getByRole("button", { name: "Save as Draft" }).click();
  await expect(page.getByRole("button", { name: "Saving…" })).toBeDisabled();
  await page.evaluate(() => window.campaignsFixture.release?.());
  await expect.poll(() => navigations).toContain("navigate /campaigns");
  expect(await page.evaluate(() => window.campaignsFixture.writes)).toEqual([
    {
      title: "Developer launch",
      description: "Show a practical workflow using our platform.",
      budgetCents: 125005,
      // Midnight on the start date in the viewer's time zone (America/New_York).
      startsAt: Date.parse("2026-10-15T04:00:00Z"),
      status: "draft",
    },
  ]);
});

test("keeps the form on service failure and rejects fractional cents locally", async ({ page }) => {
  await openCampaigns(page, "company", "/new");
  await fillDetails(page);
  await page.getByLabel("Budget", { exact: true }).fill("1.005");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Enter a budget in dollars")).toBeVisible();
  await page.getByLabel("Budget", { exact: true }).fill("1250.05");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.evaluate(() => {
    window.campaignsFixture.fail = true;
  });
  await page.getByRole("button", { name: "Save as Draft" }).click();
  await expect(page.getByRole("alert")).toHaveText("Something went wrong. Try again.");
  await expect(page.getByText("Developer launch")).toBeVisible();
  await page.getByRole("button", { name: "Save as Draft" }).click();
  await expect(page.getByRole("alert")).toBeHidden();
  expect(await page.evaluate(() => window.campaignsFixture.writes)).toHaveLength(2);
});

test("members can view campaigns but cannot create drafts", async ({ page }) => {
  await openCampaigns(page, "member");
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Create campaign" })).toBeHidden();
  await page.goto("http://campaigns.test/new?scenario=member");
  await expect(page.getByRole("alert")).toHaveText("Only company admins can create campaigns.");
  expect(await page.evaluate(() => window.campaignsFixture.writes)).toEqual([]);
});

test("captures the responsive campaign draft form", async ({ page }) => {
  await openCampaigns(page, "company", "/new");
  await fillDetails(page);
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
