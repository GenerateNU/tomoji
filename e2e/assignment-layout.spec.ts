import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let fixtureDirectory: string;
let bundle: string;
let css: string;

test.beforeAll(() => {
  fixtureDirectory = mkdtempSync(join(tmpdir(), "tomoji-assignment-layout-"));
  execFileSync("bun", ["e2e/fixtures/assignment-layout-build.mjs", fixtureDirectory]);
  bundle = readFileSync(join(fixtureDirectory, "assignment-layout-entry.js"), "utf8");
  css = readFileSync(join(fixtureDirectory, "assignment-layout.css"), "utf8");
});
test.afterAll(() => {
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

/** Exercises production assignment views with synthetic rounds and no provider calls. */
async function openAssignment(page: Page, query = "") {
  await page.route("http://assignment-layout.test/**", async (route) => {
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
  await page.goto(`http://assignment-layout.test/${query}`);
  await expect(page.getByRole("dialog").first()).toBeVisible();
}

for (const width of [390, 1512]) {
  for (const state of ["pending", "approved"]) {
    test(`${state} submission card remains readable and opens at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 982 });
      await openAssignment(page, `?state=${state}`);
      const brief = page.getByRole("dialog").first();
      // The whole card opens the submission, so its name ends with the action.
      const action = brief.getByRole("button", { name: /View submission$/ }).first();
      const status = action
        .getByText(state === "pending" ? "In review" : "Approved", { exact: true })
        .first();
      await expect(status).toBeVisible();
      await expect(action).toBeVisible();
      const actionBox = await action.boundingBox();
      expect(actionBox!.x + actionBox!.width).toBeLessThanOrEqual(width - 16);
      await action.click();
      await expect(page.getByRole("dialog").last()).toContainText("Submission details");
      await page.keyboard.press("Escape");
      await expect(action).toBeFocused();
    });
  }
  test(`every round shows as a card inside the brief at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 982 });
    await openAssignment(page, "?state=pending");
    const brief = page.getByRole("dialog").first();
    const rounds = brief.getByRole("button", { name: /^Round \d/ });
    await expect(rounds).toHaveCount(3);
    await expect(rounds.first()).toHaveAccessibleName(/^Round 3, In review/);
    const content = await brief
      .getByRole("heading", { name: "Content requirements", exact: true })
      .boundingBox();
    for (const round of await rounds.all()) {
      const box = await round.boundingBox();
      expect(Math.abs(box!.x - content!.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(box!.x + box!.width - content!.x - content!.width)).toBeLessThanOrEqual(1);
    }
  });
}
