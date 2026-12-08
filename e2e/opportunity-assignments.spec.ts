import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let directory: string;
let bundle: string;
let css: string;
test.beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tomoji-opportunity-assignments-tests-"));
  execFileSync("bun", ["e2e/fixtures/opportunity-modal-build.mjs", directory]);
  bundle = readFileSync(join(directory, "opportunity-modal-entry.js"), "utf8");
  css = readFileSync(join(directory, "opportunity-modal.css"), "utf8");
});
test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

const OPPORTUNITY = "Anthropic Opus 5.5 – Web Dev";

/** Opens the company opportunity modal over the fixture's in-memory backend. */
async function openOpportunity(page: Page, query = "") {
  await page.route("http://opportunity-assignments.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/app.js")
      await route.fulfill({ contentType: "application/javascript", body: bundle });
    else if (path === "/app.css") await route.fulfill({ contentType: "text/css", body: css });
    else
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>',
      });
  });
  await page.goto(`http://opportunity-assignments.test/${query}`);
  const opportunity = page.getByRole("dialog", { name: OPPORTUNITY });
  await expect(opportunity.getByRole("tab", { name: /Assignments/ })).toBeVisible();
  return opportunity;
}

test("a new assignment opens in its own modal over the opportunity", async ({ page }) => {
  const opportunity = await openOpportunity(page);
  await opportunity.getByRole("button", { name: "Add assignment" }).click();

  const form = page.getByRole("dialog", { name: "New assignment" });
  await expect(form).toBeVisible();
  await expect(form.getByRole("textbox", { name: "Assignment title" })).toBeFocused();
  await expect(form.getByRole("textbox", { name: "Description" })).toHaveAttribute(
    "placeholder",
    "Describe the post, article or video creators should make",
  );
  await expect(form.getByText("0/1000")).toBeVisible();
  // Moving past a field nobody typed in isn't a mistake yet.
  await form.getByRole("textbox", { name: "Description" }).click();
  await expect(form.getByText("Add a title.")).toHaveCount(0);
  // The form takes the opportunity's place, as in the sandbox, and gives it back on close.
  await expect(page.getByText(OPPORTUNITY)).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(opportunity).toBeVisible();
  await expect(opportunity.getByRole("tab", { name: /Assignments/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("closing a new assignment with changes asks before discarding them", async ({ page }) => {
  const opportunity = await openOpportunity(page);
  await opportunity.getByRole("button", { name: "Add assignment" }).click();
  const form = page.getByRole("dialog", { name: "New assignment" });
  const title = form.getByRole("textbox", { name: "Assignment title" });
  await title.fill("Launch thread");

  await page.keyboard.press("Escape");
  const discard = page.getByRole("dialog", { name: "Discard changes?" });
  await expect(discard).toContainText("Your unsaved changes will be lost.");
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await expect(discard).toHaveCount(0);
  await expect(title).toHaveValue("Launch thread");

  await form.getByRole("button", { name: "Close" }).click();
  await page
    .getByRole("dialog", { name: "Discard changes?" })
    .getByRole("button", {
      name: "Discard",
    })
    .click();
  await expect(page.getByRole("dialog", { name: "New assignment" })).toHaveCount(0);
  await expect(opportunity.getByRole("button", { name: "Launch thread" })).toHaveCount(0);
});

test("closing an untouched new assignment doesn't ask", async ({ page }) => {
  const opportunity = await openOpportunity(page);
  await opportunity.getByRole("button", { name: "Add assignment" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "New assignment" })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Discard changes?" })).toHaveCount(0);
  await expect(opportunity.getByRole("button", { name: "Add assignment" })).toBeFocused();
});

test("creating an assignment adds it to the table", async ({ page }) => {
  const opportunity = await openOpportunity(page);
  await opportunity.getByRole("button", { name: "Add assignment" }).click();
  const form = page.getByRole("dialog", { name: "New assignment" });

  await form.getByRole("button", { name: "Create assignment" }).click();
  await expect(form.getByText("Add a title.")).toBeVisible();
  await expect(form.getByRole("textbox", { name: "Assignment title" })).toBeFocused();

  await form.getByRole("textbox", { name: "Assignment title" }).fill("Launch thread");
  await form
    .getByRole("textbox", { name: "Description" })
    .fill("A launch-day thread on X about what's new.");
  await expect(form.getByText("42/1000")).toBeVisible();
  await form.getByRole("button", { name: "Create assignment" }).click();

  await expect(page.getByText("Assignment created.")).toBeVisible();
  await expect(form).toHaveCount(0);
  await expect(opportunity.getByRole("button", { name: /^Launch thread/ })).toBeFocused();
});

test("a description over 1,000 characters can't be saved", async ({ page }) => {
  const opportunity = await openOpportunity(page);
  await opportunity.getByRole("button", { name: "Add assignment" }).click();
  const form = page.getByRole("dialog", { name: "New assignment" });
  const description = form.getByRole("textbox", { name: "Description" });
  await description.fill("x".repeat(1200));
  // The field stops at the limit, so the counter never passes it.
  await expect(description).toHaveValue("x".repeat(1000));
  await expect(form.getByText("1000/1000")).toBeVisible();
});

test("editing from the row menu updates the assignment in place", async ({ page }) => {
  const opportunity = await openOpportunity(page);
  await opportunity.getByRole("button", { name: "Actions for Web Dev UX" }).click();
  await page.getByRole("menuitem", { name: "Edit assignment" }).click();

  const form = page.getByRole("dialog", { name: "Edit Web Dev UX" });
  const title = form.getByRole("textbox", { name: "Assignment title" });
  await expect(title).toHaveValue("Web Dev UX");
  await title.fill("Web Dev UX walkthrough");
  await form.getByRole("button", { name: "Update assignment" }).click();

  await expect(page.getByText("Assignment saved.")).toBeVisible();
  await expect(form).toHaveCount(0);
  await expect(opportunity.getByRole("button", { name: /^Web Dev UX walkthrough/ })).toBeVisible();
});

test("editing from an assignment's details returns to its details", async ({ page }) => {
  const opportunity = await openOpportunity(page);
  await opportunity.getByRole("button", { name: /^Web Dev UX/ }).click();
  const details = page.getByRole("dialog", { name: "Web Dev UX" });
  await details.getByRole("button", { name: "Edit assignment" }).click();

  const form = page.getByRole("dialog", { name: "Edit Web Dev UX" });
  await form.getByRole("textbox", { name: "Description" }).fill("Show one design decision.");
  await form.getByRole("button", { name: "Update assignment" }).click();

  await expect(form).toHaveCount(0);
  await expect(details).toContainText("Show one design decision.");
});

test("deleting an assignment says what will be deleted", async ({ page }) => {
  const opportunity = await openOpportunity(page);
  await opportunity.getByRole("button", { name: "Actions for Web Dev UX" }).click();
  await page.getByRole("menuitem", { name: "Delete assignment" }).click();

  const confirm = page.getByRole("dialog", { name: "Delete assignment?" });
  await expect(confirm).toContainText("“Web Dev UX” will be permanently deleted.");
  await confirm.getByRole("button", { name: "Delete assignment" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(opportunity.getByRole("button", { name: /^Web Dev UX/ })).toHaveCount(0);
});

test("the header carries the title and actions only, with three tabs", async ({ page }) => {
  const opportunity = await openOpportunity(page);
  await expect(opportunity.getByText("Opus 5.5", { exact: true })).toHaveCount(0);
  await expect(opportunity.getByText("Live", { exact: true })).toHaveCount(0);
  const tabs = opportunity.getByRole("tab");
  await expect(tabs).toHaveCount(3);
  await expect(tabs.nth(0)).toHaveText(/^Assignments\s*2$/);
  await expect(tabs.nth(1)).toHaveText(/^Submissions\s*3$/);
  await expect(tabs.nth(2)).toHaveText(/^Applications/);
  await expect(opportunity.getByRole("tab", { name: /Creators/ })).toHaveCount(0);
});

test("assignments list title, date and submission counts", async ({ page }) => {
  const opportunity = await openOpportunity(page);
  const headers = opportunity.getByRole("columnheader");
  await expect(headers.filter({ hasText: "Title" })).toBeVisible();
  await expect(headers.filter({ hasText: "Date created" })).toBeVisible();
  await expect(headers.filter({ hasText: "Submissions" })).toBeVisible();
  await expect(opportunity.getByRole("columnheader", { name: "Review criteria" })).toHaveCount(0);
  const tutorial = opportunity.getByRole("row", { name: /Web Dev Tutorial/ });
  await expect(tutorial.getByRole("cell").nth(2)).toHaveText("3");
  await expect(
    opportunity
      .getByRole("row", { name: /Web Dev UX/ })
      .getByRole("cell")
      .nth(2),
  ).toHaveText("0");
  await expect(tutorial.getByRole("cell").nth(1)).toHaveText(/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/);
});

test("Add assignment lives in the footer of the Assignments tab only", async ({ page }) => {
  const opportunity = await openOpportunity(page);
  const add = opportunity.getByRole("button", { name: "Add assignment" });
  await expect(add).toBeVisible();
  await opportunity.getByRole("tab", { name: /Submissions/ }).click();
  await expect(add).toHaveCount(0);
  await opportunity.getByRole("tab", { name: /Applications/ }).click();
  await expect(add).toHaveCount(0);
});

test("a locked opportunity disables editing and deleting", async ({ page }) => {
  const opportunity = await openOpportunity(page, "?locked");
  await opportunity.getByRole("button", { name: "Actions for Web Dev UX" }).click();
  await expect(page.getByRole("menuitem", { name: "Edit assignment" })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Delete assignment" })).toBeDisabled();
});

test("submissions sort by their columns and show who and when", async ({ page }) => {
  const opportunity = await openOpportunity(page);
  await opportunity.getByRole("tab", { name: /Submissions/ }).click();
  const rows = opportunity.getByRole("row");
  const submitted = opportunity.getByRole("columnheader", { name: "Submitted" });
  await expect(submitted).toHaveAttribute("aria-sort", "descending");
  await expect(rows.nth(1)).toContainText("Brittany Broski");
  await expect(rows.nth(1)).toContainText("@brittany_codes");
  await expect(rows.nth(1)).toContainText("2h ago");

  await submitted.getByRole("button").click();
  await expect(submitted).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.nth(1)).toContainText("Jake Shane");

  const creator = opportunity.getByRole("columnheader", { name: "Creator" });
  await creator.getByRole("button").click();
  await expect(creator).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.nth(1)).toContainText("Brittany Broski");
  await creator.getByRole("button").click();
  await expect(creator).toHaveAttribute("aria-sort", "descending");
  await expect(rows.nth(1)).toContainText("Julia Rowniewski");
});

test("an opportunity without submissions says so", async ({ page }) => {
  const opportunity = await openOpportunity(page, "?empty");
  await opportunity.getByRole("tab", { name: /Submissions/ }).click();
  await expect(opportunity.getByText("No submissions yet")).toBeVisible();
});

test("applications show handles and sort by creator", async ({ page }) => {
  const opportunity = await openOpportunity(page, "?gated");
  await opportunity.getByRole("tab", { name: /Applications/ }).click();
  const rows = opportunity.getByRole("row");
  await expect(opportunity.getByText("@julia_ships")).toBeVisible();
  await expect(opportunity.getByRole("columnheader", { name: "Date applied" })).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  const creator = opportunity.getByRole("columnheader", { name: "Creator" });
  await creator.getByRole("button").click();
  await expect(creator).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.nth(1)).toContainText("Brittany Broski");
  await creator.getByRole("button").click();
  await expect(rows.nth(1)).toContainText("Sam Ortiz");
});

for (const viewport of [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
]) {
  test(`new assignment modal fixture screenshot (${viewport.name})`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const opportunity = await openOpportunity(page, "?ai");
    await testInfo.attach(`assignments-tab-${viewport.name}-fixture`, {
      body: await page.screenshot({ path: testInfo.outputPath(`tab-${viewport.name}.png`) }),
      contentType: "image/png",
    });
    await opportunity.getByRole("tab", { name: /Submissions/ }).click();
    await expect(opportunity.getByText("@brittany_codes")).toBeVisible();
    await testInfo.attach(`submissions-tab-${viewport.name}-fixture`, {
      body: await page.screenshot({
        path: testInfo.outputPath(`submissions-${viewport.name}.png`),
      }),
      contentType: "image/png",
    });
    await opportunity.getByRole("tab", { name: /Assignments/ }).click();
    await opportunity.getByRole("button", { name: "Add assignment" }).click();
    const form = page.getByRole("dialog", { name: "New assignment" });
    await form.getByRole("textbox", { name: "Assignment title" }).fill("Launch thread");
    await form
      .getByRole("textbox", { name: "Description" })
      .fill("A launch-day thread on X about what's new in Opus 5.5.");
    await testInfo.attach(`new-assignment-${viewport.name}-fixture`, {
      body: await page.screenshot({ path: testInfo.outputPath(`new-${viewport.name}.png`) }),
      contentType: "image/png",
    });
    await page.keyboard.press("Escape");
    await testInfo.attach(`discard-${viewport.name}-fixture`, {
      body: await page.screenshot({ path: testInfo.outputPath(`discard-${viewport.name}.png`) }),
      contentType: "image/png",
    });
  });
}

test("the description and applications use the hi-fi labels", async ({ page }) => {
  const opportunity = await openOpportunity(page, "?gated");
  const toggle = opportunity.getByRole("button", { name: "See more", exact: true });
  await toggle.click();
  await expect(opportunity.getByRole("button", { name: "See less", exact: true })).toBeVisible();
  await opportunity.getByRole("tab", { name: /Applications/ }).click();
  await expect(
    opportunity.getByRole("columnheader", { name: "Date applied", exact: true }),
  ).toBeVisible();
});
