import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let directory: string;
let bundle: string;
let css: string;
test.beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tomoji-company-disputes-tests-"));
  execFileSync("bun", ["e2e/fixtures/company-disputes-build.mjs", directory]);
  bundle = readFileSync(join(directory, "company-disputes-entry.js"), "utf8");
  css = readFileSync(join(directory, "company-disputes.css"), "utf8");
});
test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});
test.use({ timezoneId: "America/New_York" });

/** Renders the real company Disputes page against local responses, never live data. */
async function openDisputes(page: Page, scenario = "ready") {
  await page.route("http://disputes.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/app.js")
      await route.fulfill({
        contentType: "application/javascript",
        body: bundle,
      });
    else if (path === "/app.css") await route.fulfill({ contentType: "text/css", body: css });
    else
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><main id="root"></main><script type="module" src="/app.js"></script></body></html>',
      });
  });
  await page.goto(`http://disputes.test/disputes?scenario=${scenario}`);
}

const calls = (page: Page) => page.evaluate(() => window.disputesFixture.calls);
const createCall = async (page: Page) =>
  (await calls(page)).find((call) => call.name === "disputes:create");

test("lists active disputes with counts, creators and company statuses", async ({ page }) => {
  await openDisputes(page);
  await expect(page.getByRole("heading", { name: "Disputes" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Active 3" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Past 3" })).toBeVisible();
  const table = page.getByRole("table", { name: "Active disputes" });
  const rows = table.getByRole("row");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(1)).toContainText("Linda Alvarez");
  await expect(rows.nth(1)).toContainText("Post was removed or edited");
  await expect(rows.nth(1)).toContainText("Dec 1, 2026");
  // An Ohani admin claimed it, so the company has to email both.
  await expect(rows.nth(1)).toContainText("Action needed");
  // No admin has claimed this one yet, so it waits on review.
  await expect(rows.nth(2)).toContainText("Under review");
});

test("a claimed dispute tells the company to email the creator and the reviewer", async ({
  page,
}) => {
  await openDisputes(page);
  const table = page.getByRole("table", { name: "Active disputes" });
  await table.getByRole("row").nth(1).getByRole("button").first().click();
  const modal = page.getByRole("dialog", {
    name: "Post was removed or edited",
  });
  // The creator raised it, so it shows the creator's name as the opener.
  await expect(modal.getByText("Opened by Linda Alvarez")).toBeVisible();
  const nextStep = modal.getByRole("region", { name: "Action needed" });
  await expect(nextStep).toContainText("Email the creator and the Ohani reviewer together");
  await expect(nextStep.getByRole("link", { name: "linda@example.com" })).toHaveAttribute(
    "href",
    "mailto:linda@example.com",
  );
  await expect(nextStep.getByRole("link", { name: "jordan.ellis@ohani.com" })).toBeVisible();
  await expect(nextStep.getByRole("button", { name: "Copy creator email" })).toBeVisible();
});

test("opening a row shows its details at once, without waiting on another load", async ({
  page,
}) => {
  await openDisputes(page, "slow-get");
  const table = page.getByRole("table", { name: "Active disputes" });
  await table.getByRole("row").nth(1).getByRole("button").first().click();
  const modal = page.getByRole("dialog", { name: "Post was removed or edited" });
  await expect(modal.getByText("Opened by Linda Alvarez")).toBeVisible();
  await expect(modal.getByText("jordan.ellis@ohani.com").first()).toBeVisible();
  await expect(modal.getByText("Loading dispute…")).toHaveCount(0);
});

test("sorts by any column", async ({ page }) => {
  await openDisputes(page);
  const table = page.getByRole("table", { name: "Active disputes" });
  await table.getByRole("button", { name: "Creator" }).click();
  await expect(table.getByRole("row").nth(1)).toContainText("Linda Alvarez");
  await expect(table.getByRole("row").nth(3)).toContainText("Marcus Lee");
  await table.getByRole("button", { name: "Creator" }).click();
  await expect(table.getByRole("row").nth(1)).toContainText("Marcus Lee");
  await table.getByRole("button", { name: "Date created" }).click();
  await expect(table.getByRole("row").nth(1)).toContainText("Nov 27, 2026");
});

test("Past shows outcomes, and a dispute shows its reviewer", async ({ page }) => {
  await openDisputes(page);
  await page.getByRole("tab", { name: "Past 3" }).click();
  const table = page.getByRole("table", { name: "Past disputes" });
  await expect(table.getByText("Approved", { exact: true })).toBeVisible();
  await expect(table.getByText("Denied", { exact: true })).toBeVisible();
  await expect(table.getByText("Closed", { exact: true })).toBeVisible();

  await table.getByRole("button", { name: "Something else" }).click();
  const modal = page.getByRole("dialog", { name: "Something else" });
  await expect(modal.getByText("Reviewer")).toBeVisible();
  await expect(modal.getByText("jordan.ellis@ohani.com")).toBeVisible();
  await expect(modal.getByRole("button", { name: "Copy reviewer email" })).toBeVisible();
  await expect(modal.getByText("Jonah Park")).toBeVisible();
  await expect(modal.getByText("Opened by Anthropic")).toBeVisible();
  await expect(modal.getByText("No evidence attached.")).toBeVisible();
});

test("creates a dispute without evidence, confirms, then offers to view it", async ({ page }) => {
  await openDisputes(page);
  await page.getByRole("button", { name: "Create dispute" }).click();
  const modal = page.getByRole("dialog", { name: "Create a Dispute" });
  // Evidence is optional: no required mark.
  await expect(modal.getByText("Evidence", { exact: true })).toBeVisible();
  await expect(modal.getByText("Evidence*")).toHaveCount(0);

  await modal.getByLabel("Creator").fill("mar");
  await page.getByRole("option", { name: "Marcus Lee" }).click();
  // One assignment, so there's nothing more to pick.
  await expect(modal.getByText("Assignment")).toHaveCount(0);
  await modal.getByLabel("Title").fill("Views look inflated");
  await modal.getByLabel("Describe your dispute").fill("Views jumped while likes stayed flat.");
  await modal.getByRole("button", { name: "Submit dispute" }).click();

  await expect(page.getByText("Hang on a moment while we process your request.")).toBeVisible();
  await expect(page.getByText("Dispute opened for Marcus L.")).toBeVisible();
  const call = await createCall(page);
  expect(call?.args).toEqual({
    assignmentId: "assignment-marcus",
    reason: "other",
    customReason: "Views look inflated",
    description: "Views jumped while likes stayed flat.",
  });

  // The confirmation closes on its own, then the toast offers the dispute.
  const toast = page.getByText("was successfully submitted");
  await expect(toast).toContainText("Dispute for Marcus Lee was successfully submitted");
  await expect(page.getByRole("tab", { name: "Active 4" })).toBeVisible();
  await page.getByRole("button", { name: "View", exact: true }).click();
  const opened = page.getByRole("dialog", { name: "Views look inflated" });
  await expect(opened).toBeVisible();
  // No one has reviewed it yet, so Reviewer is blank.
  await expect(opened.getByText("Reviewer", { exact: true })).toBeVisible();
  await expect(opened.getByText("No reviewer yet")).toBeAttached();
});

test("asks which assignment when the creator has more than one", async ({ page }) => {
  await openDisputes(page);
  await page.getByRole("button", { name: "Create dispute" }).click();
  const modal = page.getByRole("dialog", { name: "Create a Dispute" });
  await modal.getByLabel("Creator").fill("linda");
  await page.getByRole("option", { name: "Linda Alvarez" }).click();
  await expect(modal.getByText("Linda Alvarez has 2 assignments with you.")).toBeVisible();
  await modal.getByLabel("Title").fill("Post was edited");
  await modal.getByLabel("Describe your dispute").fill("The disclosure was removed.");
  await modal.getByRole("button", { name: "Submit dispute" }).click();
  await expect(modal.getByText("Choose the assignment this dispute is about")).toBeVisible();
  expect(await createCall(page)).toBeUndefined();

  await modal.getByRole("combobox", { name: "Assignment" }).click();
  await page.getByRole("option", { name: "Claude Code walkthrough" }).click();
  await modal.getByRole("button", { name: "Submit dispute" }).click();
  await expect(page.getByText("Dispute opened for Linda A.")).toBeVisible();
  expect((await createCall(page))?.args.assignmentId).toBe("assignment-linda-code");
});

test("requires a creator, title and description", async ({ page }) => {
  await openDisputes(page);
  await page.getByRole("button", { name: "Create dispute" }).click();
  const modal = page.getByRole("dialog", { name: "Create a Dispute" });
  await modal.getByRole("button", { name: "Submit dispute" }).click();
  await expect(modal.getByText("Choose the creator this dispute is about")).toBeVisible();
  await expect(modal.getByText("Add a title for your dispute")).toBeVisible();
  await expect(modal.getByText("Describe what's wrong")).toBeVisible();
  expect(await createCall(page)).toBeUndefined();
  await modal.getByRole("button", { name: "Cancel" }).click();
  await expect(modal).toHaveCount(0);
});

test("attaches evidence when given", async ({ page }) => {
  await openDisputes(page);
  await page.getByRole("button", { name: "Create dispute" }).click();
  const modal = page.getByRole("dialog", { name: "Create a Dispute" });
  await modal.getByLabel("Creator").fill("mar");
  await page.getByRole("option", { name: "Marcus Lee" }).click();
  await modal.getByLabel("Title").fill("Views look inflated");
  await modal.getByLabel("Describe your dispute").fill("See the screenshot.");
  await modal.locator('input[type="file"]').setInputFiles({
    name: "views.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await expect(modal.getByText("views.png")).toBeVisible();
  await modal.getByRole("button", { name: "Submit dispute" }).click();
  await expect(page.getByText("Dispute opened for Marcus L.")).toBeVisible();
  expect((await createCall(page))?.args.evidenceMediaIds).toEqual(["media-new"]);
});

test("members can look but not create", async ({ page }) => {
  await openDisputes(page, "member");
  await expect(page.getByRole("button", { name: "Create dispute" })).toBeDisabled();
  await expect(page.getByRole("table", { name: "Active disputes" })).toBeVisible();
});

test("explains empty tabs", async ({ page }) => {
  await openDisputes(page, "empty");
  await expect(page.getByText("No active disputes")).toBeVisible();
  await page.getByRole("tab", { name: "Past 0" }).click();
  await expect(page.getByText("No past disputes")).toBeVisible();
});
