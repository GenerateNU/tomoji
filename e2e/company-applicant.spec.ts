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

test("the profile waits for the measured figures instead of drawing in parts", async ({ page }) => {
  await serveApplicant(page, "?stats=loading");

  const dialog = page.getByRole("dialog", { name: "Jake Shane" });
  // The modal opens fully loaded: until the figures arrive it holds a single
  // placeholder rather than showing the self-reported range on its own, and no
  // decision can be made on a profile that hasn't been shown.
  await expect(dialog.getByText("Loading applicant…")).toBeVisible();
  await expect(statistics(page)).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Accept Application" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Reject Application" })).toBeDisabled();
});

test("the applications list matches the hi-fi columns, dates and status tags", async ({ page }) => {
  await serveApplicant(page, "?screen=list");
  await expect(page.getByRole("heading", { name: "Applications", level: 1 })).toBeVisible();
  await expect(page.getByText("Manage and track")).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Creator" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Name" })).toHaveCount(0);
  const abby = page.getByRole("row", { name: /Abby Stevenson/ });
  await expect(abby).toContainText("Dec 2, 2026");
  await expect(abby.getByText("Applied", { exact: true })).toHaveAttribute("data-tone", "primary");
  await page.evaluate(() => document.fonts.ready);
  for (const [name, width] of [
    ["desktop", 1280],
    ["mobile", 390],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.screenshot({ path: test.info().outputPath(`company-applications-${name}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.getByRole("tab", { name: /Offers/ }).click();
  await expect(page.getByText("Offer sent", { exact: true })).toHaveAttribute(
    "data-tone",
    "neutral",
  );
  await expect(page.getByText("Accepted", { exact: true })).toHaveAttribute("data-tone", "primary");

  await page.getByRole("tab", { name: /Archived/ }).click();
  await expect(page.getByText("Declined", { exact: true })).toHaveAttribute(
    "data-tone",
    "destructive",
  );
  await expect(page.getByText("Rejected", { exact: true })).toHaveAttribute(
    "data-tone",
    "destructive",
  );
});

test("a company with no applications sees the hi-fi empty state without tabs", async ({ page }) => {
  await serveApplicant(page, "?screen=list&empty");
  await expect(page.getByText("No applications yet", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "When creators apply to one of your opportunities, their applications show up here.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("tablist")).toHaveCount(0);
});

test("an application shows its date and, once decided, its status by the name", async ({
  page,
}) => {
  await serveApplicant(page, "?status=declined");
  const dialog = page.getByRole("dialog", { name: /Jake Shane/ });
  await expect(dialog.getByText("Claude Opus 5.5 · Applied Dec 1, 2026")).toBeVisible();
  await expect(dialog.getByText("Declined", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Accept Application" })).toHaveCount(0);
});

test("the applications list has no search, as in the hi-fi", async ({ page }) => {
  await serveApplicant(page, "?screen=list");
  await expect(page.getByRole("tablist")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Search" })).toHaveCount(0);
});

for (const [action, toast] of [
  ["Accept Application", "Jake Shane accepted. Moved to Offers."],
  ["Reject Application", "Jake Shane rejected. Moved to Archived."],
] as const) {
  test(`${action} confirms where the application went`, async ({ page }) => {
    await serveApplicant(page);
    const dialog = page.getByRole("dialog", { name: /Jake Shane/ });
    await dialog.getByRole("button", { name: action }).click();
    await expect(page.getByText(toast, { exact: true })).toBeVisible();
  });
}
