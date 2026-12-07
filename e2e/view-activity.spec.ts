import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let fixtureDirectory: string;
let bundle: string;
let css: string;

// A Wednesday. The grid runs 24 Monday-aligned weeks back from this week, so it
// covers 22 June to 6 December 2026.
const NOW = Date.UTC(2026, 11, 2, 15, 30);

test.use({ timezoneId: "UTC" });

test.beforeAll(() => {
  fixtureDirectory = mkdtempSync(join(tmpdir(), "tomoji-view-activity-"));
  execFileSync("bun", ["e2e/fixtures/view-activity-build.mjs", fixtureDirectory]);
  bundle = readFileSync(join(fixtureDirectory, "view-activity-entry.js"), "utf8");
  css = readFileSync(join(fixtureDirectory, "view-activity.css"), "utf8");
});
test.afterAll(() => {
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

/** Serves the creator's view-activity grid with fixture days; a preview, not live data. */
async function serveActivity(page: Page, query = "") {
  await page.clock.setFixedTime(new Date(NOW));
  await page.route("http://activity.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/fixture.js")
      await route.fulfill({ contentType: "application/javascript", body: bundle });
    else if (path === "/fixture.css") await route.fulfill({ contentType: "text/css", body: css });
    else
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
      });
  });
  await page.goto(`http://activity.test/${query}`);
}

const grid = (page: Page) => page.getByRole("group", { name: /Average new views per post by day/ });

test("the grid summarizes the window and reads out one day at a time", async ({ page }) => {
  await serveActivity(page);

  // The fixture's five days average 400, 150, 0, 60 and 15,000 views a post, so
  // the headline is the mean of those, not 16,710 split over all 10 readings.
  await expect(
    page.getByText("16,710 new views across 5 measured days, averaging 3,122 per post per day."),
  ).toBeVisible();

  // The sr-only table carries the same figures for a screen reader.
  const table = page.getByRole("table", { name: /Average new views per post by day/ });
  await expect(table.getByRole("row", { name: /^Mon/ })).toBeVisible();

  // Focus opens on the oldest cell, the Monday the grid starts on.
  const tooltip = page.getByRole("status");
  await grid(page).focus();
  await expect(tooltip).toContainText("Mon, Jun 22, 2026");
  await expect(tooltip).toContainText("No reading");

  // 30 November is 23 weeks along that same Monday row, which proves the grid
  // lays days out by week column rather than running them end to end.
  for (let step = 0; step < 23; step += 1) await page.keyboard.press("ArrowRight");
  await expect(tooltip).toContainText("Mon, Nov 30, 2026");
  // 1,200 views over three posts reads as 400 a post, not the raw total.
  await expect(tooltip).toContainText("400");
  await expect(tooltip).not.toContainText("1,200");
});

test("a tooltip is readable in full wherever it opens in the grid", async ({ page }) => {
  await serveActivity(page);
  const card = page.getByRole("figure", { name: /Average new views per post by day/ });
  const tooltip = page.getByRole("status");
  // Cells are plain spans laid out row-major, 24 week columns to a weekday row.
  const cell = (row: number, column: number) =>
    grid(page)
      .locator("> span")
      .nth(row * 24 + column);
  const box = async (locator: ReturnType<typeof cell>) => {
    const found = await locator.boundingBox();
    if (found === null) throw new Error("expected a visible box");
    return found;
  };

  // The grid is only a few tooltips tall. Focus opens on the top-left cell,
  // which has no room above it, so the tooltip drops below the cell rather
  // than off the top edge, where the sideways scroller cuts it off.
  await grid(page).focus();
  await expect(tooltip).toContainText("Mon, Jun 22, 2026");
  const bounds = await box(card);
  const monday = await box(tooltip);
  expect(monday.y).toBeGreaterThanOrEqual((await box(cell(0, 0))).y);
  expect(monday.y + monday.height).toBeLessThanOrEqual(bounds.y + bounds.height);

  // The bottom rows still open upward, so a tooltip there does not cover the
  // key and the week labels under the grid.
  for (let step = 0; step < 6; step += 1) await page.keyboard.press("ArrowDown");
  await expect(tooltip).toContainText("Sun, Jun 28, 2026");
  const sunday = await box(tooltip);
  expect(sunday.y + sunday.height).toBeLessThanOrEqual((await box(cell(6, 0))).y);
  expect(sunday.y).toBeGreaterThanOrEqual(bounds.y);
});

test("a day with no reading reads differently from a day that brought no views", async ({
  page,
}) => {
  await serveActivity(page);
  const table = page.getByRole("table", { name: /Average new views per post by day/ });

  // 2 December was read and brought nothing; most cells were never read at all.
  await expect(table.getByText("0", { exact: true })).toHaveCount(1);
  await expect(table.getByText("No reading")).not.toHaveCount(0);
});

test("the empty state still draws the grid, so its shape is not a surprise later", async ({
  page,
}) => {
  await serveActivity(page, "?activity=empty");

  await expect(page.getByText("No views have been recorded for your posts yet.")).toBeVisible();
  await expect(grid(page)).toBeVisible();
  const table = page.getByRole("table", { name: /Average new views per post by day/ });
  await expect(table.getByText("No reading")).toHaveCount(168);
  await expect(page.getByRole("button", { name: "Export CSV" })).toBeDisabled();
});

test("exporting writes one CSV row per measured day", async ({ page }) => {
  await serveActivity(page);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("view-activity-2026-06-22-to-2026-12-06.csv");

  const stream = await file.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  expect(Buffer.concat(chunks).toString("utf8").split("\n")).toEqual([
    "date,posts_measured,total_new_views,average_new_views",
    "2026-11-30,3,1200,400",
    "2026-12-01,3,450,150",
    "2026-12-02,2,0,0",
    "2026-11-24,1,60,60",
    "2026-09-14,1,15000,15000",
  ]);
});

test("a capped read says so rather than passing its totals off as complete", async ({ page }) => {
  await serveActivity(page, "?activity=partial");

  await expect(
    page.getByText(
      "You have more history than this grid reads, so these figures are a lower bound.",
    ),
  ).toBeVisible();
});

test("the loading state announces itself and holds the space", async ({ page }) => {
  await serveActivity(page, "?activity=loading");

  await expect(page.getByText("Loading view activity")).toBeAttached();
  await expect(page.getByRole("button", { name: "Export CSV" })).toHaveCount(0);
});
