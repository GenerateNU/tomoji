import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let directory: string;
let bundle: string;
let css: string;
test.beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tomoji-operator-disputes-tests-"));
  execFileSync("bun", ["e2e/fixtures/operator-disputes-build.mjs", directory]);
  bundle = readFileSync(join(directory, "operator-disputes-entry.js"), "utf8");
  css = readFileSync(join(directory, "operator-disputes.css"), "utf8");
});
test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});
test.use({ timezoneId: "America/New_York" });

/** Renders the real operator Disputes page against local responses, never live data. */
async function openDisputes(page: Page, scenario = "ready") {
  await page.route("http://operator-disputes.test/**", async (route) => {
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
  await page.goto(`http://operator-disputes.test/disputes?scenario=${scenario}`);
}

async function openDispute(page: Page, title: string, scenario = "ready") {
  await openDisputes(page, scenario);
  await page.getByRole("row").filter({ hasText: title }).click();
  return page.getByRole("dialog");
}

test("shows the evidence the opener attached", async ({ page }) => {
  const modal = await openDispute(page, "Post was removed or edited");
  await expect(modal.getByRole("heading", { name: "Evidence" })).toBeVisible();
  // One tile per file, each resolved to its image rather than left loading.
  await expect(modal.getByRole("button", { name: "Expand File 1" })).toBeVisible();
  await expect(modal.getByRole("button", { name: "Expand File 2" })).toBeVisible();
});

test("reads the evidence through the dispute, so the operator never needs the media id", async ({
  page,
}) => {
  const modal = await openDispute(page, "Post was removed or edited");
  await expect(modal.getByRole("button", { name: "Expand File 1" })).toBeVisible();

  const calls = await page.evaluate(() => window.operatorDisputesFixture.calls);
  expect(calls.filter((call) => call.name === "media:getDisputeEvidence")).toEqual([
    { name: "media:getDisputeEvidence", args: { disputeId: "dispute-0", mediaId: "media-1" } },
    { name: "media:getDisputeEvidence", args: { disputeId: "dispute-0", mediaId: "media-2" } },
  ]);
});

test("says when nothing was attached, rather than leaving the section out", async ({ page }) => {
  const modal = await openDispute(page, "Views look inflated");
  await expect(modal.getByRole("heading", { name: "Evidence" })).toBeVisible();
  await expect(modal.getByText("No evidence attached.")).toBeVisible();
});

test("opens a file full screen, with the dispute stepping aside for it", async ({ page }) => {
  const modal = await openDispute(page, "Post was removed or edited");
  await modal.getByRole("button", { name: "Expand File 1" }).click();
  await expect(page.getByRole("dialog", { name: /File 1/ })).toBeVisible();
  // Read off the element, not the accessibility tree: the gallery marks the
  // dispute `aria-hidden` either way, so a role query cannot tell whether the
  // modal actually got out of the picture or is still painted over the file.
  const dispute = page.locator('[role="dialog"]').filter({ hasText: "Dispute description" });
  await expect(dispute).toHaveCSS("visibility", "hidden");
});

test("keeps the evidence visible while resolving", async ({ page }) => {
  const modal = await openDispute(page, "Post was removed or edited", "mine");
  await expect(modal.getByRole("heading", { name: "Resolve this dispute" })).toBeVisible();
  await expect(modal.getByRole("button", { name: "Expand File 1" })).toBeVisible();
});

test("captures the responsive dispute modal", async ({ page }) => {
  const modal = await openDispute(page, "Post was removed or edited", "mine");
  await expect(modal.getByRole("button", { name: "Expand File 1" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: test.info().outputPath("operator-dispute-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: test.info().outputPath("operator-dispute-mobile.png"),
    fullPage: true,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
