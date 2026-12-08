import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let directory: string;
let bundle: string;
let css: string;
test.beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tomoji-creator-disputes-tests-"));
  execFileSync("bun", ["e2e/fixtures/creator-disputes-build.mjs", directory]);
  bundle = readFileSync(join(directory, "creator-disputes-entry.js"), "utf8");
  css = readFileSync(join(directory, "creator-disputes.css"), "utf8");
});
test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});
test.use({ timezoneId: "America/New_York" });

/** Renders the real creator Disputes page against local responses, never live data. */
async function openDisputes(page: Page, scenario = "ready") {
  await page.route("http://disputes.test/**", async (route) => {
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
  await page.goto(`http://disputes.test/disputes?scenario=${scenario}`);
}

const createCall = async (page: Page) =>
  (await page.evaluate(() => window.disputesFixture.calls)).find(
    (call) => call.name === "disputes:create",
  );

async function startDispute(page: Page) {
  await page.getByRole("button", { name: "Create Dispute" }).click();
  return page.getByRole("dialog", { name: "Create a Dispute" });
}

async function pickCompany(page: Page, search: string, name: RegExp) {
  const modal = page.getByRole("dialog", { name: "Create a Dispute" });
  await modal.getByLabel("Company").fill(search);
  await page.getByRole("option", { name }).click();
}

test("lists disputes by company with the creator's statuses", async ({ page }) => {
  await openDisputes(page);
  await expect(page.getByRole("tab", { name: "Active", exact: true })).toBeVisible();
  const table = page.getByRole("table", { name: "Active disputes" });
  const rows = table.getByRole("row");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText("Anthropic");
  await expect(rows.nth(1)).toContainText("Disclosure was missing");
  // The company opened it and an admin claimed it, so the creator has a part to play.
  await expect(rows.nth(1)).toContainText("Action needed");
  await expect(rows.nth(2)).toContainText("Northwind");
  await expect(rows.nth(2)).toContainText("Under review");

  await page.getByRole("tab", { name: "Past", exact: true }).click();
  const past = page.getByRole("table", { name: "Past disputes" });
  await expect(past.getByRole("row").nth(1)).toContainText("Approved");
});

test("opens a dispute with the company's next step", async ({ page }) => {
  await openDisputes(page);
  await page.getByRole("button", { name: "Disclosure was missing" }).click();
  const modal = page.getByRole("dialog", { name: "Disclosure was missing" });
  await expect(modal.getByText("Opened by Anthropic")).toBeVisible();
  await expect(modal.getByText("Anthropic will email you and the Ohani reviewer")).toBeVisible();
});

test("marks every required field except evidence", async ({ page }) => {
  await openDisputes(page);
  const modal = await startDispute(page);
  for (const label of ["Company", "Title", "Describe your dispute"]) {
    await expect(modal.getByText(`${label}*`, { exact: true })).toBeVisible();
  }
  await expect(modal.getByText("Evidence", { exact: true })).toBeVisible();
  await expect(modal.getByText("Evidence*")).toHaveCount(0);
  // The second step waits for a company.
  await expect(modal.getByLabel("Select Dispute Object")).toHaveCount(0);
});

test("picks a company, then an assignment, and submits without evidence", async ({ page }) => {
  await openDisputes(page);
  const modal = await startDispute(page);
  await pickCompany(page, "anth", /Anthropic/);
  await expect(modal.getByText("Select Dispute Object*", { exact: true })).toBeVisible();

  // Each assignment is listed as its opportunity and as the assignment itself.
  await modal.getByLabel("Select Dispute Object").click();
  await expect(page.getByRole("option", { name: /Claude Opus 5\.5.*opportunity/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /Claude Sonnet 5\.5.*opportunity/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /Before vs\. After.*assignment/ })).toBeVisible();
  // Only this company's work.
  await expect(page.getByRole("option", { name: /Northwind/ })).toHaveCount(0);
  await page.getByRole("option", { name: /Before vs\. After.*assignment/ }).click();
  await expect(modal.getByLabel("Select Dispute Object")).toHaveValue(
    "Before vs. After: Messy Interview Notes to a Resume",
  );

  await modal.getByLabel("Title").fill("Payment not received");
  await modal.getByLabel("Describe your dispute").fill("The payout never arrived.");
  await modal.getByRole("button", { name: "Submit Dispute" }).click();

  await expect(
    page.getByRole("dialog", { name: "Thank you for submitting a dispute" }),
  ).toBeVisible();
  expect((await createCall(page))?.args).toEqual({
    assignmentId: "assignment-opus",
    reason: "other",
    customReason: "Payment not received",
    description: "The payout never arrived.",
  });
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByText("Dispute for Anthropic was successfully submitted")).toBeVisible();
  await page.getByRole("button", { name: "View", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Payment not received" }).first()).toBeVisible();
});

test("a general dispute files against the opportunity's assignment", async ({ page }) => {
  await openDisputes(page);
  const modal = await startDispute(page);
  await pickCompany(page, "anth", /Anthropic/);
  await modal.getByLabel("Select Dispute Object").fill("sonnet");
  await page.getByRole("option", { name: /Claude Sonnet 5\.5.*opportunity/ }).click();
  await modal.getByLabel("Title").fill("Unclear brief");
  await modal.getByLabel("Describe your dispute").fill("The brief changed after I started.");
  await modal.getByRole("button", { name: "Submit Dispute" }).click();
  await expect(
    page.getByRole("dialog", { name: "Thank you for submitting a dispute" }),
  ).toBeVisible();
  expect((await createCall(page))?.args.assignmentId).toBe("assignment-sonnet");
});

test("switching company clears the choice", async ({ page }) => {
  await openDisputes(page);
  const modal = await startDispute(page);
  await pickCompany(page, "anth", /Anthropic/);
  await modal.getByLabel("Select Dispute Object").click();
  await page.getByRole("option", { name: /Claude Opus 5\.5.*opportunity/ }).click();

  await modal.getByRole("button", { name: "Clear company" }).click();
  await pickCompany(page, "north", /Northwind/);
  await expect(modal.getByLabel("Select Dispute Object")).toHaveValue("");
  await modal.getByLabel("Select Dispute Object").click();
  await expect(page.getByRole("option", { name: /Northwind desk setup/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /Claude/ })).toHaveCount(0);
});

test("asks for a company, then what the dispute is about", async ({ page }) => {
  await openDisputes(page);
  const modal = await startDispute(page);
  await modal.getByRole("button", { name: "Submit Dispute" }).click();
  await expect(modal.getByText("Choose the company this dispute is with")).toBeVisible();
  await expect(modal.getByText("Add a title for your dispute")).toBeVisible();
  await expect(modal.getByText("Describe what's wrong")).toBeVisible();

  await pickCompany(page, "anth", /Anthropic/);
  await modal.getByRole("button", { name: "Submit Dispute" }).click();
  await expect(
    modal.getByText("Choose the assignment or opportunity this dispute is about"),
  ).toBeVisible();
  expect(await createCall(page)).toBeUndefined();
});

test("explains empty tabs", async ({ page }) => {
  await openDisputes(page, "empty");
  await expect(page.getByText("No active disputes")).toBeVisible();
  await page.getByRole("tab", { name: "Past", exact: true }).click();
  await expect(page.getByText("No past disputes")).toBeVisible();
});
