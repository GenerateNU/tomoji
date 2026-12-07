import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let directory: string;
let bundle: string;
let css: string;
test.beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tomoji-campaign-analytics-tests-"));
  execFileSync("bun", ["e2e/fixtures/campaign-analytics-build.mjs", directory]);
  bundle = readFileSync(join(directory, "campaign-analytics-entry.js"), "utf8");
  css = readFileSync(join(directory, "campaign-analytics.css"), "utf8");
});
test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});
test.use({ timezoneId: "America/New_York", viewport: { width: 1512, height: 982 } });

/** Production components with local service responses; these are fixture-based previews. */
async function openAnalytics(page: Page, scenario = "company") {
  await page.route("http://campaign-analytics.test/**", async (route) => {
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
  await page.goto(`http://campaign-analytics.test/?scenario=${scenario}`);
}

test("labels sample data and opens all three analytics tabs", async ({ page }) => {
  await openAnalytics(page);
  await expect(page.getByText("Sample data", { exact: true })).toBeVisible();
  for (const name of ["Spend", "Performance", "Posts"]) {
    const tab = page.getByRole("tab", {
      name: name === "Posts" ? /^Posts/ : name,
      exact: name !== "Posts",
    });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
  }
});

async function selectOption(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("matches the sandbox actual-only spend and assignment table", async ({ page }) => {
  await openAnalytics(page);
  await expect(page.getByRole("group", { name: "Projected", exact: true })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Range", exact: true })).toContainText(
    "Past 6 weeks",
  );
  await page.getByRole("tab", { name: /Posts.*3/ }).click();
  await expect(page.getByRole("combobox", { name: "Sort", exact: true })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Assignment", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Creator", exact: true })).toBeVisible();
});

test("uses six weeks of actual daily performance without projections", async ({ page }) => {
  await openAnalytics(page);
  await page.getByRole("tab", { name: "Performance", exact: true }).click();
  const chart = page.getByRole("figure", { name: /Views over time/ });
  await expect(chart.getByText("Projected", { exact: true })).toHaveCount(0);
  await expect(chart.getByRole("table").locator("tbody").getByRole("row")).toHaveCount(42);
  // The accessible table must not extend the page beyond the visible workspace.
  const pageBounds = await page.evaluate(() => ({
    height: document.documentElement.scrollHeight,
    contentBottom: document.querySelector("main")!.getBoundingClientRect().bottom + window.scrollY,
  }));
  expect(pageBounds.height).toBeLessThanOrEqual(Math.ceil(pageBounds.contentBottom));
});

test("changes the performance metric and reporting range", async ({ page }) => {
  await openAnalytics(page);
  await page.getByRole("tab", { name: "Performance", exact: true }).click();
  const metrics = page.getByLabel("Performance metric", { exact: true });
  for (const name of ["Likes", "Comments", "Reposts", "Quotes", "Views"]) {
    const metric = metrics.getByRole("button", { name, exact: true });
    await metric.click();
    await expect(metric).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("figure", { name: new RegExp(`${name} over`, "i") })).toBeVisible();
  }
  await page.getByRole("tab", { name: "Spend", exact: true }).click();
  for (const range of ["Past 4 weeks", "Past 12 weeks", "Past 6 weeks"]) {
    await selectOption(page, "Range", range);
    await expect(page.getByRole("combobox", { name: "Range", exact: true })).toContainText(range);
    const chart = page.getByRole("table", { name: new RegExp(`Spend per week, ${range}`, "i") });
    await expect(chart.locator("tbody").getByRole("row")).toHaveCount(Number(range.split(" ")[1]));
  }
});

test("filters posts by creator and title and recovers from no results", async ({ page }) => {
  await openAnalytics(page);
  await page.getByRole("tab", { name: /^Posts/ }).click();
  const table = page.getByRole("table", { name: /Campaign posts/ });
  const rows = table.locator("tbody").getByRole("row");
  const search = page.getByRole("searchbox", { name: "Search creators or posts", exact: true });
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toHaveAccessibleName("Debugging with Opus by Priya Raman");

  await search.fill("Linda");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Linda Alvarez");
  await search.fill("Launch-day thread");
  await expect(rows).toHaveCount(2);

  await search.fill("");
  await selectOption(page, "Creator", "Priya Raman");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Priya Raman");
  await search.fill("no-such-post");
  await expect(page.getByText("No matching posts", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reset filters", exact: true }).click();
  await expect(rows).toHaveCount(3);
  await expect(search).toHaveValue("");
});

function displayedNumber(text: string) {
  const suffix = text
    .trim()
    .match(/[KMB]$/i)?.[0]
    .toUpperCase();
  const multiplier =
    suffix === "K" ? 1_000 : suffix === "M" ? 1_000_000 : suffix === "B" ? 1_000_000_000 : 1;
  return Number(text.replace(/[^\d.-]/g, "")) * multiplier;
}

test("sorts numeric post metrics and spend through the table headers", async ({ page }) => {
  await openAnalytics(page);
  await page.getByRole("tab", { name: /^Posts/ }).click();
  const table = page.getByRole("table", { name: /Campaign posts/ });
  async function values(column: number) {
    return (await table.locator(`tbody td:nth-child(${column})`).allTextContents()).map(
      displayedNumber,
    );
  }
  await expect(
    table.getByRole("columnheader", { name: "Date posted", exact: true }),
  ).toHaveAttribute("aria-sort", "descending");
  for (const [name, column] of [
    ["Views", 5],
    ["Spent", 6],
  ] as const) {
    await table.getByRole("button", { name, exact: true }).click();
    let numbers = await values(column);
    expect(numbers).toHaveLength(3);
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
    await expect(table.getByRole("columnheader", { name, exact: true })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    await table.getByRole("button", { name, exact: true }).click();
    numbers = await values(column);
    expect(numbers).toEqual([...numbers].sort((a, b) => b - a));
  }
});

test("opens post performance and spend details and restores keyboard focus", async ({ page }) => {
  await openAnalytics(page);
  await page.getByRole("tab", { name: /^Posts/ }).click();
  const trigger = page.getByRole("button", { name: "Debugging with Opus", exact: true });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Debugging with Opus", exact: true });
  await expect(dialog.getByRole("heading", { name: "Performance", exact: true })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Spend", exact: true })).toBeVisible();
  await expect(
    dialog.getByRole("figure", { name: "Post views over time", exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Likes", exact: true }).click();
  await expect(
    dialog.getByRole("figure", { name: "Post likes over time", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "View assignment details", exact: true }),
  ).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "View post on X", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Post actions", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Open dispute", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.getByRole("row", { name: "Debugging with Opus by Priya Raman", exact: true }).click();
  await expect(dialog).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    animations: "disabled",
    path: test.info().outputPath("analytics-post-detail-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    animations: "disabled",
    path: test.info().outputPath("analytics-post-detail-mobile.png"),
    fullPage: true,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await dialog.evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(1);
    await dialog.getByRole("heading", { name: "Spend", exact: true }).scrollIntoViewIfNeeded();
    await expect(dialog.getByRole("heading", { name: "Spend", exact: true })).toBeInViewport();
  }
});

test("withholds campaign reads until a company account is ready", async ({ page }) => {
  await openAnalytics(page, "auth");
  await expect(page.getByRole("status")).toContainText("Loading");
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.queries)).toEqual([]);
  await page.evaluate(() => window.campaignAnalyticsFixture.ready());
  await expect(page.getByRole("tab", { name: "Spend", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.queries)).toEqual([
    { name: "campaigns:get", args: { campaignId: "campaign1" } },
  ]);

  await page.goto("http://campaign-analytics.test/?scenario=creator");
  await expect(page.getByRole("alert")).toContainText("company account");
  await expect(page.getByRole("tab", { name: "Spend", exact: true })).toBeHidden();
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.queries)).toEqual([]);
});

test("explains signed-out and provisioning states", async ({ page }) => {
  await openAnalytics(page, "signed-out");
  await expect(page.getByRole("link", { name: /sign in/i })).toBeVisible();
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.queries)).toEqual([]);
  await page.goto("http://campaign-analytics.test/?scenario=unsynced");
  await expect(page.getByRole("status")).toContainText("setting up");
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.queries)).toEqual([]);
});

test("shows campaign loading, not found, and retryable load failures", async ({ page }) => {
  await openAnalytics(page, "loading");
  await expect(page.getByRole("tab", { name: "Spend", exact: true })).toBeHidden();
  await expect(page.getByLabel(/loading/i).first()).toBeVisible();
  await page.goto("http://campaign-analytics.test/?scenario=not-found");
  await expect(page.getByRole("alert")).toContainText("find this campaign");
  await expect(
    page.getByRole("button", { name: "Back to campaigns", exact: true }),
  ).toHaveAttribute("href", "/campaigns");
  await page.goto("http://campaign-analytics.test/?scenario=query-error");
  await expect(page.getByRole("alert")).toContainText("didn’t load");
  await expect(page.getByText("Private service detail", { exact: true })).toBeHidden();
  await page.evaluate(() => window.campaignAnalyticsFixture.ready());
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Spend", exact: true })).toBeVisible();
});

test("shows the sandbox empty states without post filters or a post table", async ({ page }) => {
  await openAnalytics(page, "empty");
  await expect(page.getByText("No spend yet", { exact: true })).toBeVisible();
  await expect(page.getByText("No opportunities yet", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Performance", exact: true }).click();
  await expect(page.getByText("No views yet", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await expect(page.getByText("No posts yet", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Posts show up here once creators publish their approved submissions.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole("searchbox")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Creator", exact: true })).toHaveCount(0);
  await expect(page.getByRole("table", { name: /Campaign posts/ })).toHaveCount(0);
  await expect(page.getByText("No matching posts", { exact: true })).toBeHidden();
});

test("switches the sample preview between populated and empty data", async ({ page }) => {
  await openAnalytics(page);
  await selectOption(page, "Preview data", "Empty");
  await expect(page.getByText("No spend yet", { exact: true })).toBeVisible();
  await expect(page.getByText("Sample data", { exact: true })).toBeVisible();
  await selectOption(page, "Preview data", "Populated");
  await expect(page.getByRole("figure", { name: /Spend per week/ })).toBeVisible();
  await expect(page.getByText("No spend yet", { exact: true })).toBeHidden();
});

test("keeps the selected performance metric when switching to empty data", async ({ page }) => {
  await openAnalytics(page);
  await page.getByRole("tab", { name: "Performance", exact: true }).click();
  await page
    .getByLabel("Performance metric", { exact: true })
    .getByRole("button", { name: "Likes", exact: true })
    .click();
  await selectOption(page, "Preview data", "Empty");
  await expect(page.getByRole("heading", { name: "0 likes", exact: true })).toBeVisible();
  await expect(page.getByText("No likes yet", { exact: true })).toBeVisible();
  await expect(
    page
      .getByLabel("Performance metric", { exact: true })
      .getByRole("button", { name: "Likes", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("keeps the performance chart date labels readable on narrow screens", async ({ page }) => {
  await openAnalytics(page);
  await page.getByRole("tab", { name: "Performance", exact: true }).click();
  const chart = page.getByRole("figure", { name: /Views over time/ });
  // The visible x-axis is aria-hidden because the chart also provides a complete data table.
  const labels = chart.locator('div[aria-hidden="true"]').last().locator("span");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const visible = (
      await Promise.all((await labels.all()).map((label) => label.boundingBox()))
    ).filter((box) => box !== null);
    expect(visible.length).toBeGreaterThanOrEqual(2);
    for (let index = 1; index < visible.length; index++) {
      expect(visible[index - 1]!.x + visible[index - 1]!.width).toBeLessThanOrEqual(
        visible[index]!.x,
      );
    }
  }
});

test("keeps twelve weeks of spend readable at 320 pixels", async ({ page }) => {
  await openAnalytics(page);
  await selectOption(page, "Range", "Past 12 weeks");
  await page.setViewportSize({ width: 320, height: 844 });
  await page.evaluate(() => document.fonts.ready);
  const chart = page.getByRole("figure", { name: /Spend per week, past 12 weeks/i });
  await expect(chart.getByRole("table").locator("tbody").getByRole("row")).toHaveCount(12);
  await page.screenshot({
    animations: "disabled",
    path: test.info().outputPath("analytics-spend-twelve-weeks-mobile.png"),
    fullPage: true,
  });
  const labels = chart.locator('div[aria-hidden="true"]').last().locator("span");
  const visible = (
    await labels.evaluateAll((elements) =>
      elements.map((element) => {
        if (
          !element.textContent?.trim() ||
          !element.getClientRects().length ||
          getComputedStyle(element).visibility === "hidden"
        )
          return null;
        const range = document.createRange();
        range.selectNodeContents(element);
        const rect = range.getBoundingClientRect();
        return { left: rect.left, right: rect.right };
      }),
    )
  ).filter((label) => label !== null);
  expect(visible.length).toBeGreaterThanOrEqual(2);
  for (let index = 1; index < visible.length; index++) {
    expect(visible[index - 1]!.right).toBeLessThanOrEqual(visible[index]!.left);
  }
});

for (const name of ["Spend", "Performance", "Posts"]) {
  test(`captures fixture-based ${name.toLowerCase()} previews without mobile overflow`, async ({
    page,
  }) => {
    await openAnalytics(page);
    await page
      .getByRole("tab", { name: name === "Posts" ? /^Posts/ : name, exact: name !== "Posts" })
      .click();
    await expect(page.getByText("Sample data", { exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      animations: "disabled",
      path: test.info().outputPath(`analytics-${name.toLowerCase()}-desktop.png`),
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      animations: "disabled",
      path: test.info().outputPath(`analytics-${name.toLowerCase()}-mobile.png`),
      fullPage: true,
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.setViewportSize({ width: 320, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await selectOption(page, "Preview data", "Empty");
    await page
      .getByRole("tab", { name: name === "Posts" ? /^Posts/ : name, exact: name !== "Posts" })
      .click();
    await page.screenshot({
      animations: "disabled",
      path: test.info().outputPath(`analytics-${name.toLowerCase()}-empty-mobile.png`),
      fullPage: true,
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.setViewportSize({ width: 320, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    await page.setViewportSize({ width: 1512, height: 982 });
    await page.screenshot({
      animations: "disabled",
      path: test.info().outputPath(`analytics-${name.toLowerCase()}-empty-desktop.png`),
      fullPage: true,
    });
  });
}
