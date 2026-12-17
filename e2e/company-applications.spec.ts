import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let fixtureDirectory: string;
let bundle: string;
let css: string;

test.beforeAll(() => {
  fixtureDirectory = mkdtempSync(join(tmpdir(), "tomoji-company-applications-"));
  execFileSync("bun", ["e2e/fixtures/company-applications-build.mjs", fixtureDirectory]);
  bundle = readFileSync(join(fixtureDirectory, "company-applications-entry.js"), "utf8");
  css = readFileSync(join(fixtureDirectory, "company-applications.css"), "utf8");
});
test.afterAll(() => {
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

/** Serves the company's Applications page with fixture rows; a fixture preview, not live data. */
async function serveApplications(page: Page) {
  await page.route("http://company-applications.test/**", async (route) => {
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
  await page.goto("http://company-applications.test/");
}

test("hovering an applicant whose profile can't load leaves the page usable", async ({ page }) => {
  await serveApplications(page);
  const rows = page.getByRole("row");
  await expect(rows.filter({ hasText: "Nadia Brooks" })).toBeVisible();

  // Nadia's account is deactivated, so prefetching her profile fails.
  await rows.filter({ hasText: "Nadia Brooks" }).hover();
  await expect(page.getByRole("heading", { name: "Applications" })).toBeVisible();
  await expect(rows.filter({ hasText: "Ruth Okafor" })).toBeVisible();

  // Other rows still prefetch and open as usual.
  await rows.filter({ hasText: "Ruth Okafor" }).hover();
  await rows.filter({ hasText: "Ruth Okafor" }).click();
  const dialog = page.getByRole("dialog", { name: "Ruth Okafor" });
  await expect(dialog.getByText("I'd film the launch day reaction.")).toBeVisible();
});
