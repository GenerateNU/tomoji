import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let fixtureDirectory: string;
let bundle: string;
let css: string;

test.beforeAll(() => {
  fixtureDirectory = mkdtempSync(join(tmpdir(), "tomoji-company-applicant-"));
  execFileSync("bun", ["e2e/fixtures/company-applicant-build.mjs", fixtureDirectory]);
  bundle = readFileSync(join(fixtureDirectory, "company-applicant-entry.js"), "utf8");
  css = readFileSync(join(fixtureDirectory, "company-applicant.css"), "utf8");
});
test.afterAll(() => {
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

/** Serves the company's applicant modal with fixture data; a preview, not live data. */
async function serveApplicant(page: Page, query = "") {
  await page.route("http://applicant.test/**", async (route) => {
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
  await page.goto(`http://applicant.test/${query}`);
}

const statistics = (page: Page) => page.getByRole("region", { name: "Statistics" });

test("an applicant's published figures sit beside their self-reported reach", async ({ page }) => {
  await serveApplicant(page);

  const stats = statistics(page);
  await expect(stats).toBeVisible();
  await expect(stats.getByText("100K – 500K")).toBeVisible();
  await expect(stats.getByText("128")).toBeVisible();
  await expect(stats.getByText("1,422")).toBeVisible();
});

test("figures that have not been recorded read as a dash, not as zero", async ({ page }) => {
  await serveApplicant(page, "?stats=none&followers=none");

  const stats = statistics(page);
  // Followers is unset and no post has been measured; only the post count is a
  // real zero. Showing "0" for the other two would claim a measurement.
  await expect(stats.getByText("0", { exact: true })).toBeVisible();
  await expect(stats.getByText("—", { exact: true })).toHaveCount(2);
});

test("the measured figures show a placeholder until they arrive", async ({ page }) => {
  await serveApplicant(page, "?stats=loading");

  const stats = statistics(page);
  // The self-reported range comes with the profile, so it is readable at once.
  await expect(stats.getByText("100K – 500K")).toBeVisible();
  await expect(stats.getByText("Loading statistic")).toHaveCount(2);
});
