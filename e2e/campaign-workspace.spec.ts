import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let directory: string;
let bundle: string;
let css: string;
test.beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tomoji-campaign-workspace-tests-"));
  execFileSync("bun", ["e2e/fixtures/company-opportunities-build.mjs", directory]);
  bundle = readFileSync(join(directory, "company-opportunities-entry.js"), "utf8");
  css = readFileSync(join(directory, "company-opportunities.css"), "utf8");
});
test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

async function openCampaign(page: Page, query = "") {
  await page.route("http://campaign-workspace.test/**", async (route) => {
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
  await page.goto(`http://campaign-workspace.test/campaigns/campaign1${query}`);
}

test("a newly created campaign keeps its intro and the Analytics navigation", async ({
  page,
}, testInfo) => {
  await openCampaign(page, "?created=1");
  const intro = page.getByRole("dialog", { name: "Opus 5.5 is live!" });
  await expect(intro).toBeVisible();
  await expect(intro.getByRole("button", { name: "Create Opportunity" })).toHaveAttribute(
    "href",
    "/campaigns/campaign1/opportunities/new",
  );
  await testInfo.attach("campaign-created-desktop-fixture", {
    body: await page.screenshot({
      path: testInfo.outputPath("created-desktop.png"),
      fullPage: true,
    }),
    contentType: "image/png",
  });
  await intro.getByRole("button", { name: "Not now" }).click();
  await expect(intro).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Campaign", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Analytics", exact: true })).toHaveAttribute(
    "href",
    "/campaigns/campaign1/analytics",
  );
  await testInfo.attach("campaign-workspace-desktop-fixture", {
    body: await page.screenshot({
      path: testInfo.outputPath("workspace-desktop.png"),
      fullPage: true,
    }),
    contentType: "image/png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await testInfo.attach("campaign-workspace-mobile-fixture", {
    body: await page.screenshot({
      path: testInfo.outputPath("workspace-mobile.png"),
      fullPage: true,
    }),
    contentType: "image/png",
  });
});

test("ordinary campaign visits do not show the creation intro", async ({ page }) => {
  await openCampaign(page);
  await expect(page.getByRole("link", { name: "Analytics", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("opportunity confirmations match the hi-fi pause and end copy", async ({ page }) => {
  await openCampaign(page);
  // Pausing and ending live in the opportunity's own menu, not on its card.
  await page.getByRole("button", { name: "View opportunity: Opus 5.5 - Web Dev" }).click();
  const menu = page
    .getByRole("dialog", { name: "Opus 5.5 - Web Dev" })
    .getByRole("button", { name: "Actions for Opus 5.5 - Web Dev", exact: true });
  for (const [action, body] of [
    ["Pause opportunity", "Opus 5.5 - Web Dev is hidden from creators until you resume it."],
    ["End opportunity", "Opus 5.5 - Web Dev closes for good and can’t be reopened."],
  ]) {
    await menu.click();
    await page.getByRole("menuitem", { name: action, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: `${action}?`, exact: true });
    await expect(dialog).toContainText(body);
    await expect(dialog.getByRole("button", { name: action, exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Yes", exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
  }
});

test("the shared workspace keeps the existing campaign actions usable", async ({ page }) => {
  await openCampaign(page);
  await page.getByRole("button", { name: "Actions for Opus 5.5", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit campaign details", exact: true }).click();
  await expect(page.getByRole("dialog", { name: /Edit Campaign/ })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Actions for Opus 5.5", exact: true }).click();
  await page.getByRole("menuitem", { name: "End campaign", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "End campaign?", exact: true })).toBeVisible();
});

test("an empty tab names what it's missing", async ({ page }) => {
  await openCampaign(page, "?empty");
  await expect(page.getByText("No live opportunities", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: /Past/ }).click();
  await expect(page.getByText("No past opportunities", { exact: true })).toBeVisible();
});

test("paused opportunities stay in Live with a Paused tag beside the title", async ({ page }) => {
  await openCampaign(page);
  await expect(page.getByRole("tab", { name: /Paused/ })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Live 3" })).toBeVisible();
  const card = page.getByRole("article").filter({ hasText: "Opus 5.5 - Data Science" });
  const title = (await card
    .getByRole("heading", { name: "Opus 5.5 - Data Science" })
    .boundingBox())!;
  const tag = (await card.getByText("Paused", { exact: true }).boundingBox())!;
  expect(Math.abs(tag.y + tag.height / 2 - (title.y + title.height / 2))).toBeLessThan(4);
  await expect(card.getByText(/began/)).toHaveCount(0);
  // Applicants and spots share one line, as in the hi-fi.
  await expect(card.getByText("Spots left")).toBeVisible();
});

test("a card's menu offers Edit and Preview only", async ({ page }) => {
  await openCampaign(page);
  await page.getByRole("button", { name: "Actions for Opus 5.5 - Web Dev", exact: true }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Edit", "Preview"]);
  await page.getByRole("menuitem", { name: "Preview" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("a card's spend and views come from the deployment", async ({ page }) => {
  await openCampaign(page);
  const card = page.getByRole("article").filter({ hasText: "Opus 5.5 - Web Dev" });
  await expect(card.getByText("$1,250", { exact: true })).toBeVisible();
  await expect(card.getByText("48.2k", { exact: true })).toBeVisible();
});

test("views nobody has measured read as unknown rather than zero", async ({ page }) => {
  await openCampaign(page);
  const card = page.getByRole("article").filter({ hasText: "Opus 5.5 - Data Science" });
  await expect(card.getByText("$42", { exact: true })).toBeVisible();
  await expect(card.getByText("—", { exact: true })).toBeVisible();
});

test("an opportunity with nothing on it yet shows zeros, not a stuck placeholder", async ({
  page,
}) => {
  await openCampaign(page);
  await page.getByRole("tab", { name: /Past/ }).click();
  const card = page.getByRole("article").filter({ hasText: "Opus 5.5 - Launch Week" });
  await expect(card.getByText("$0", { exact: true })).toBeVisible();
  await expect(card.getByText("0", { exact: true }).first()).toBeVisible();
});

test("the table reports the same figures as the cards", async ({ page }) => {
  await openCampaign(page);
  await page.getByRole("radio", { name: "List view" }).click();
  const row = page.getByRole("row").filter({ hasText: "Opus 5.5 - Web Dev" });
  await expect(row.getByRole("cell").nth(2)).toHaveText("6");
  await expect(row.getByRole("cell").nth(3)).toHaveText("48.2k");
});
