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
  const url = new URL(path, "http://campaigns.test");
  url.searchParams.set("scenario", scenario);
  await page.goto(url.toString());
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
  // The figures the deployment reports, not numbers invented on the client.
  await expect(card.getByText("$842.50", { exact: true })).toBeVisible();
  await expect(card.getByText("12.4k", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: /Actions for/ })).toHaveCount(0);
});

test("posts the sync has not measured read as unknown, not as nobody watching", async ({
  page,
}) => {
  await openCampaigns(page);
  const card = page.getByRole("article").filter({ hasText: "Winter launch" });
  await expect(card.getByText("—", { exact: true })).toBeVisible();
  await expect(
    card.getByText("2 new posts aren’t counted yet. Views from X update daily."),
  ).toBeVisible();
});

test("a capped read marks its total as partial", async ({ page }) => {
  await openCampaigns(page);
  const card = page.getByRole("article").filter({ hasText: "Winter launch" });
  await expect(card.getByText("$25+", { exact: true })).toBeVisible();
});

test("switches to the table view with campaign metrics", async ({ page }) => {
  await openCampaigns(page);
  await page.getByRole("radio", { name: "List view" }).click();
  for (const name of ["Name", "Spend", "Views", "Creators", "Posts"]) {
    await expect(page.getByRole("columnheader", { name })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "Owala Pastels" })).toHaveAttribute(
    "href",
    "/campaigns/campaign-1",
  );
  // Every figure on the row comes from the deployment, roster and posts included.
  const row = page.getByRole("row").filter({ hasText: "Owala Pastels" });
  await expect(row.getByRole("cell")).toHaveText([/Owala Pastels/, "$842.50", "12,400", "7", "19"]);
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
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: test.info().outputPath("campaigns-desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: test.info().outputPath("campaigns-mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

/** Opens the creation modal from the list and fills its current fields. */
async function openCreate(page: Page) {
  await page.getByRole("button", { name: "Create campaign", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Create campaign", exact: true })).toBeVisible();
}

async function fillDetails(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Create campaign", exact: true });
  await dialog
    .getByRole("textbox", { name: "Campaign name", exact: true })
    .fill("  Developer launch  ");
  await dialog
    .getByRole("textbox", { name: "Description", exact: true })
    .fill("Show a practical workflow using our platform.");
  await dialog.getByRole("textbox", { name: "Budget", exact: true }).fill("1250.05");
}

test("saves an exact draft payload once from the modal and returns to the list", async ({
  page,
}) => {
  const now = Date.parse("2026-12-05T12:00:00Z");
  await page.clock.setFixedTime(now);
  await openCampaigns(page);
  await openCreate(page);
  await fillDetails(page);
  const dialog = page.getByRole("dialog", { name: "Create campaign", exact: true });
  await expect(dialog.getByLabel("Start Date")).toHaveCount(0);
  await expect(dialog.getByLabel("End Date")).toHaveCount(0);
  await page.evaluate(() => {
    window.campaignsFixture.hold = true;
  });
  await dialog.getByRole("button", { name: "Save as draft", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Saving…", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Create campaign", exact: true })).toBeDisabled();
  await page.evaluate(() => window.campaignsFixture.release?.());
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Developer launch was saved as a draft.")).toBeVisible();
  expect(await page.evaluate(() => window.campaignsFixture.writes)).toEqual([
    {
      title: "Developer launch",
      description: "Show a practical workflow using our platform.",
      budgetCents: 125005,
      status: "draft",
    },
  ]);
});

test("creates a live campaign and navigates to its introduction", async ({ page }) => {
  const now = Date.parse("2026-12-05T12:00:00Z");
  await page.clock.setFixedTime(now);
  await openCampaigns(page, "company", "/?create=campaign");
  await fillDetails(page);
  const dialog = page.getByRole("dialog", { name: "Create campaign", exact: true });
  await dialog.getByRole("button", { name: "Create campaign", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.campaignsFixture.navigations))
    .toEqual(["/campaigns/new-campaign?created=1"]);
  // Pending stays visible until the router replaces the list with the campaign workspace.
  await expect(dialog.getByRole("button", { name: "Creating…", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.campaignsFixture.writes)).toEqual([
    {
      title: "Developer launch",
      description: "Show a practical workflow using our platform.",
      budgetCents: 125005,
      status: "open",
    },
  ]);
});

test("validates required fields and keeps the draft after a service failure", async ({ page }) => {
  await openCampaigns(page);
  await openCreate(page);
  const dialog = page.getByRole("dialog", { name: "Create campaign", exact: true });
  await dialog.getByRole("button", { name: "Save as draft", exact: true }).click();
  await expect(dialog.getByText("Give your campaign a name")).toBeVisible();
  await expect(dialog.getByText("Enter a budget for this campaign")).toBeVisible();
  await expect(dialog.getByText("Add a description for your campaign")).toBeVisible();
  expect(await page.evaluate(() => window.campaignsFixture.writes)).toEqual([]);
  await fillDetails(page);
  await expect(dialog.getByRole("textbox", { name: "Budget", exact: true })).toHaveValue(
    "1,250.05",
  );
  await page.evaluate(() => {
    window.campaignsFixture.fail = true;
  });
  await dialog.getByRole("button", { name: "Save as draft", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Something went wrong. Try again.");
  await expect(dialog.getByRole("textbox", { name: "Campaign name", exact: true })).toHaveValue(
    "  Developer launch  ",
  );
  await dialog.getByRole("button", { name: "Save as draft", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.campaignsFixture.writes)).toHaveLength(2);
});

test("confirms discarding a dirty creation modal and clears it when reopened", async ({ page }) => {
  await openCampaigns(page);
  await openCreate(page);
  await fillDetails(page);
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "Discard campaign?", exact: true });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(confirmation).toBeHidden();
  await openCreate(page);
  await expect(
    page.getByRole("dialog").getByRole("textbox", { name: "Campaign name", exact: true }),
  ).toHaveValue("");
  expect(await page.evaluate(() => window.campaignsFixture.writes)).toEqual([]);
});

test("members can view campaigns but cannot open creation even through its URL", async ({
  page,
}) => {
  await openCampaigns(page, "member", "/?create=campaign");
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Create campaign", exact: true })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => window.campaignsFixture.writes)).toEqual([]);
});

test("captures the responsive campaign creation modal", async ({ page }) => {
  await openCampaigns(page);
  await openCreate(page);
  await fillDetails(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: test.info().outputPath("campaign-create-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: test.info().outputPath("campaign-create-mobile.png"),
    fullPage: true,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("edits campaign details without sending retired scheduling fields", async ({ page }) => {
  await openCampaigns(page, "company", "/actions");
  await page.getByRole("button", { name: "Actions for Owala Pastels" }).click();
  await page.getByRole("menuitem", { name: "Edit campaign details", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Start Date", { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel("End Date", { exact: true })).toHaveCount(0);
  // Same money field as creation: a leading $ before the amount.
  await expect(dialog.getByText("$", { exact: true })).toBeVisible();
  await dialog.getByLabel("Budget", { exact: true }).fill("1500");
  await dialog.getByRole("button", { name: "Save Changes", exact: true }).click();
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

async function openEndCampaign(page: Page) {
  await page.getByRole("button", { name: "Actions for Owala Pastels" }).click();
  await page.getByRole("menuitem", { name: "End campaign", exact: true }).click();
  return page.getByRole("dialog");
}

test("ending a campaign does not load post verification eligibility", async ({ page }) => {
  await openCampaigns(page, "company", "/actions");
  const dialog = await openEndCampaign(page);
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => window.campaignsFixture.queryCalls)).toEqual([]);
  await expect(dialog.getByRole("button", { name: "End campaign", exact: true })).toBeEnabled();
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await dialog.getByRole("button", { name: "End campaign", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.campaignsFixture.operations)).toEqual([
    { name: "campaigns:close", args: { campaignId: "campaign-1" } },
  ]);
});

test("ending a campaign keeps a cancellable confirmation on desktop and mobile", async ({
  page,
}) => {
  await openCampaigns(page, "company", "/actions");
  const dialog = await openEndCampaign(page);
  await expect(dialog).toContainText("Owala Pastels closes for good and can’t be reopened.");
  await expect(dialog.getByRole("button", { name: "End campaign", exact: true })).toBeEnabled();
  await expect(dialog.getByText(/32 days|Earliest end|Contact support/)).toHaveCount(0);
  const title = dialog.getByRole("heading", {
    name: "End campaign?",
    exact: true,
  });
  await expect(title).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const viewport of [
    { name: "desktop", width: 1280, height: 720 },
    { name: "mobile", width: 390, height: 844 },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
    await page.screenshot({
      path: test.info().outputPath(`campaign-close-confirmation-${viewport.name}.png`),
      fullPage: true,
    });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.campaignsFixture.operations)).toEqual([]);
});

test("ending a campaign prevents duplicate requests while closing", async ({ page }) => {
  await openCampaigns(page, "company", "/actions");
  const dialog = await openEndCampaign(page);
  await page.evaluate(() => {
    window.campaignsFixture.hold = true;
  });
  await dialog.getByRole("button", { name: "End campaign", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Working…", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => window.campaignsFixture.operations)).toEqual([
    { name: "campaigns:close", args: { campaignId: "campaign-1" } },
  ]);
  await page.evaluate(() => window.campaignsFixture.release?.());
  await expect(dialog).toBeHidden();
});

test("ending a campaign displays a failure and lets the company retry", async ({ page }) => {
  await openCampaigns(page, "company", "/actions");
  const dialog = await openEndCampaign(page);
  await page.evaluate(() => {
    window.campaignsFixture.fail = true;
  });
  await dialog.getByRole("button", { name: "End campaign", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Something went wrong. Try again.");
  await expect(dialog.getByRole("button", { name: "End campaign", exact: true })).toBeEnabled();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeHidden();
  await openEndCampaign(page);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "End campaign", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.campaignsFixture.operations)).toHaveLength(2);
});
