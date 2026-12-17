import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let fixtureDirectory: string;
let bundle: string;
let css: string;

test.beforeAll(() => {
  fixtureDirectory = mkdtempSync(join(tmpdir(), "tomoji-opportunity-feed-"));
  execFileSync("bun", ["e2e/fixtures/opportunity-feed-build.mjs", fixtureDirectory]);
  bundle = readFileSync(join(fixtureDirectory, "opportunity-feed-entry.js"), "utf8");
  css = readFileSync(join(fixtureDirectory, "opportunity-feed.css"), "utf8");
});
test.afterAll(() => {
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

/** Serves the creator feed with fixture briefs; labelled a fixture preview, not live data. */
async function serveFeed(page: Page, query = "") {
  await page.route("http://opportunity-feed.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/fixture.js")
      await route.fulfill({
        contentType: "application/javascript",
        body: bundle,
      });
    else if (path === "/fixture.css") await route.fulfill({ contentType: "text/css", body: css });
    else if (path.startsWith("/icons/"))
      await route.fulfill({
        contentType: "image/svg+xml",
        body: readFileSync(join("public", path)),
      });
    else
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
      });
  });
  await page.goto(`http://opportunity-feed.test/${query}`);
}

async function openFeed(page: Page, query = "") {
  await serveFeed(page, query);
  await expect(page.getByRole("heading", { name: "Opportunities", level: 1 })).toBeVisible();
}

test("cards show the creator's progress and the next action", async ({ page }) => {
  await openFeed(page);
  await expect(
    page.getByRole("button", { name: "View application: Claude Opus 5.5" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "View opportunity: GPT-4 Turbo" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Claim spot: Bard AI" })).toBeVisible();
  await expect(page.getByRole("button", { name: "View opportunity: v0 by Vercel" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply: Copilot Workspace" })).toBeVisible();
  await expect(page.getByText("Claimed spot")).toBeVisible();
});

test("View application opens the creator's own application with their note", async ({ page }) => {
  await openFeed(page);
  const trigger = page.getByRole("button", { name: "View application: Claude Opus 5.5" });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Claude Opus 5.5" })).toBeVisible();
  await expect(dialog.getByText("Your application", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Applied September 28", { exact: true })).toBeVisible();
  await expect(
    dialog.getByText("I post weekly Claude walkthroughs to 40k followers.", { exact: true }),
  ).toBeVisible();
  // A pending application has nothing to accept.
  await expect(dialog.getByRole("button", { name: "Accept", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("More filters opens on the quick filters already in use", async ({ page }) => {
  await openFeed(page);
  await page.getByRole("button", { name: "Not applied", exact: true }).click();

  await page.getByRole("button", { name: "More filters" }).click();
  const drawer = page.getByRole("dialog", { name: "Filters" });
  await expect(drawer.getByRole("button", { name: "Not applied", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await drawer.getByRole("button", { name: "View results" }).click();

  await expect(drawer).toHaveCount(0);
  const quickFilters = page.getByRole("region", { name: "Filters" });
  await expect(
    quickFilters.getByRole("button", { name: "Not applied", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "View application: Claude Opus 5.5" })).toHaveCount(
    0,
  );
});

test("Not applied hides briefs the creator applied to and turns off Applied", async ({ page }) => {
  await openFeed(page);
  const notApplied = page.getByRole("button", { name: "Not applied", exact: true });
  const applied = page.getByRole("button", { name: "Applied", exact: true });

  await notApplied.click();
  await expect(notApplied).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "View application: Claude Opus 5.5" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "Apply: Copilot Workspace" })).toBeVisible();
  // A claimed spot with no application still counts as not applied.
  await expect(page.getByRole("button", { name: "View opportunity: GPT-4 Turbo" })).toBeVisible();

  await applied.click();
  await expect(applied).toHaveAttribute("aria-pressed", "true");
  await expect(notApplied).toHaveAttribute("aria-pressed", "false");
  await expect(
    page.getByRole("button", { name: "View application: Claude Opus 5.5" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply: Copilot Workspace" })).toHaveCount(0);
});

test("switches between grid and list views", async ({ page }) => {
  await openFeed(page);
  await page.getByRole("radio", { name: "List view" }).click();
  await expect(page.getByRole("columnheader", { name: "Compensation" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "$450 • $3.25 CPM" })).toBeVisible();
});

test("shows a skeleton while loading and a message when nothing is open", async ({ page }) => {
  await openFeed(page, "?loading");
  await expect(page.getByLabel("Loading opportunities")).toBeVisible();
  await openFeed(page, "?empty");
  await expect(page.getByText("There are no open opportunities right now.")).toBeVisible();
});

test("loads more opportunities as the creator scrolls, with no button", async ({ page }) => {
  await openFeed(page, "?paged");
  await expect(page.getByText("Paged brief 1", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
  await expect(page.getByText("Paged brief 24", { exact: true })).toHaveCount(0);

  await expect(async () => {
    await page.mouse.wheel(0, 4000);
    await expect(page.getByText("Paged brief 24", { exact: true })).toBeVisible({ timeout: 1500 });
  }).toPass();
  await page.mouse.wheel(0, 4000);
  expect(await page.evaluate(() => (window as { loadMoreCalls?: number }).loadMoreCalls)).toBe(3);
});

test("long titles leave their star visible in grid and list views", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFeed(page);
  const title = "Figma Make with a much longer title than fits";
  const star = page.getByRole("button", { name: `Star ${title}`, exact: true });
  for (const view of ["Grid view", "List view"]) {
    await page.getByRole("radio", { name: view }).click();
    await expect(star).toBeVisible();
    await expect.poll(async () => (await star.locator("img").boundingBox())?.width).toBe(18);
    await star.focus();
    await expect(star).toBeFocused();
  }
});

for (const width of [390, 1512]) {
  test(`long opportunity details keep Close reachable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await openFeed(page);
    const trigger = page.getByRole("button", { name: /^Claim spot: Figma Make/ });
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByText("Requirements", { exact: true }).scrollIntoViewIfNeeded();
    await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
}

test("a failed star stays readable inside a narrow card", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openFeed(page, "?star-error");
  const card = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: "GPT-4 Turbo", exact: true }) });
  const star = card.getByRole("button", { name: "Star GPT-4 Turbo", exact: true });
  await star.click();
  const error = card.getByRole("alert");
  await expect(error).toContainText("Your account is still being set up.");
  const cardBox = await card.boundingBox();
  const errorBox = await error.boundingBox();
  expect(errorBox!.x + errorBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width - 24);
  await expect.poll(async () => (await star.locator("img").boundingBox())?.width).toBe(18);
});

test("a link with an opportunity ID opens that opportunity", async ({ page }) => {
  await serveFeed(page, "?opportunity=opportunity2");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: /Bard AI/ })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Opportunities", level: 1 })).toBeVisible();
});

test("a link to a missing opportunity says it's unavailable", async ({ page }) => {
  await serveFeed(page, "?opportunity=gone");
  const dialog = page.getByRole("dialog", { name: "Opportunity unavailable" });
  await expect(dialog.getByText("This opportunity is no longer available.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Try again" })).toHaveCount(0);
});

/** The confirmation's footer buttons; the brief's and the terms' are gone. */
async function expectClaimConfirmation(page: Page) {
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "You have 1 new assignment!" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Dismiss", exact: true })).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Go to assignments", exact: true }),
  ).toBeVisible();
  for (const name of ["Cancel", "Claim spot", "Deny", "Accept terms & conditions", "Claiming…"])
    await expect(dialog.getByRole("button", { name, exact: true })).toHaveCount(0);
}

test("accepting the terms of a claimed spot ends on the new assignment", async ({ page }) => {
  await openFeed(page);
  await page.getByRole("button", { name: "Claim spot: Bard AI", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Claim spot", exact: true }).click();
  await dialog.getByRole("button", { name: "Accept terms & conditions", exact: true }).click();
  await expectClaimConfirmation(page);
  await dialog.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "View opportunity: Bard AI",
      exact: true,
    }),
  ).toBeVisible();
});

test("closing a pop-up mid-claim and reopening it never offers the claim again", async ({
  page,
}) => {
  await openFeed(page);
  // While the claim runs the card still offers it; afterwards it views the opportunity.
  const card = page.getByRole("button", {
    name: /^(Claim spot|View opportunity): Bard AI$/,
  });
  await card.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Claim spot", exact: true }).click();
  await page.evaluate(() => window.opportunityFeedFixture.hold("assignments:claim"));
  await dialog.getByRole("button", { name: "Accept terms & conditions", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Claiming…", exact: true })).toBeDisabled();

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await card.click();
  await expect(dialog.getByRole("heading", { name: /Bard AI/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Claim spot", exact: true })).toHaveCount(0);

  await page.evaluate(() => window.opportunityFeedFixture.release("assignments:claim"));
  await expectClaimConfirmation(page);
  expect(
    await page.evaluate(() => window.opportunityFeedFixture.calls.map((call) => call.name)),
  ).toEqual(["assignments:claim", "assignments:acceptTerms"]);
});

test("an opportunity whose terms the creator denied can't be claimed again", async ({ page }) => {
  await openFeed(page);
  await expect(
    page.getByRole("button", {
      name: "Claim spot: Mistral Large",
      exact: true,
    }),
  ).toHaveCount(0);
  const trigger = page.getByRole("button", {
    name: "View opportunity: Mistral Large",
    exact: true,
  });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: /Mistral Large/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Claim spot", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
});
