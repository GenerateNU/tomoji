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
test.use({
  timezoneId: "America/New_York",
  viewport: { width: 1512, height: 982 },
});

/** Production components with local service responses; these are fixture-based previews. */
async function openAnalytics(
  page: Page,
  scenario = "company",
  { useInstalledClock = false }: { useInstalledClock?: boolean } = {},
) {
  // Keep fixed sample history inside the reporting range, regardless of the run date.
  // Freshness tests install their own advancing clock before opening the fixture.
  if (!useInstalledClock) await page.clock.setFixedTime(new Date("2026-12-05T17:00:00Z"));
  await page.route("http://campaign-analytics.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/mock-upload") await route.fulfill({ status: 204 });
    else if (path === "/app.js")
      await route.fulfill({
        contentType: "application/javascript",
        body: bundle,
      });
    else if (path === "/app.css") await route.fulfill({ contentType: "text/css", body: css });
    else if (path === "/fonts/host-grotesk/HostGrotesk-Variable.woff2")
      await route.fulfill({
        contentType: "font/woff2",
        body: readFileSync("public/fonts/host-grotesk/HostGrotesk-Variable.woff2"),
      });
    else
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en" class="antialiased"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>',
      });
  });
  await page.goto(`http://campaign-analytics.test/?scenario=${scenario}`);
}

test("loads real analytics queries without sample controls and opens all three tabs", async ({
  page,
}) => {
  await openAnalytics(page);
  await expect(page.getByText("Sample data", { exact: true })).toBeHidden();
  await expect(page.getByRole("combobox", { name: "Preview data", exact: true })).toHaveCount(0);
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

test("shows cumulative performance and the current total without summing daily totals", async ({
  page,
}) => {
  await openAnalytics(page);
  await page.getByRole("tab", { name: "Performance", exact: true }).click();
  await expect(page.getByRole("heading", { name: "659.2K views", exact: true })).toBeVisible();
  await expect(page.getByText("Total recorded views", { exact: true })).toBeVisible();
  const chart = page.getByRole("figure", { name: /Views over time/ });
  await expect(chart.getByText("Projected", { exact: true })).toHaveCount(0);
  const rows = chart.getByRole("table").locator("tbody").getByRole("row");
  await expect(rows).toHaveCount(42);
  await expect(rows.last()).toContainText("659.2K");
  await expect(rows.nth(35)).toContainText("659.2K");
  await page
    .getByLabel("Performance metric", { exact: true })
    .getByRole("button", { name: "Likes", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "20.4K likes", exact: true })).toBeVisible();
  await expect(page.getByText("Total recorded likes", { exact: true })).toBeVisible();
  // The accessible table must not extend the page beyond the visible workspace.
  const pageBounds = await page.evaluate(() => ({
    height: document.documentElement.scrollHeight,
    contentBottom: document.querySelector("main")!.getBoundingClientRect().bottom + window.scrollY,
  }));
  expect(pageBounds.height).toBeLessThanOrEqual(Math.ceil(pageBounds.contentBottom));
});

function analyticsHeader(page: Page) {
  return page.locator("header").filter({
    has: page.getByRole("heading", { name: "Analytics", exact: true }),
  });
}

test("shows passive freshness without a refresh button or requests", async ({ page }) => {
  await openAnalytics(page);
  const header = analyticsHeader(page);
  await expect(header).toContainText("Updated 2 hours ago from");
  await expect(header.getByRole("button")).toHaveCount(0);
  // The only remaining header icon identifies X; the refresh affordance is gone.
  await expect(header.locator("svg")).toHaveCount(1);
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.operations)).toEqual([]);
  expect(
    await page.evaluate(() => window.campaignAnalyticsFixture.queries.map((query) => query.name)),
  ).not.toContain("campaignAnalytics:refreshStatus");
  await header.getByText(/Updated 2 hours ago/).click();
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.operations)).toEqual([]);
});

test("ages passive freshness through rounded buckets and receives scheduled observations", async ({
  page,
}, testInfo) => {
  await page.clock.install({ time: new Date("2026-12-05T17:00:00Z") });
  await openAnalytics(page, "ongoing", { useInstalledClock: true });
  const header = analyticsHeader(page);
  const observedAt = Date.parse("2026-12-05T17:01:00Z");
  await page.clock.pauseAt(observedAt);
  await page.evaluate((at) => window.campaignAnalyticsFixture.recordObservation(at), observedAt);
  await expect(header).toContainText("Updated just now from");

  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  for (const [age, label] of [
    [9 * minute, "just now"],
    [10 * minute, "10 mins ago"],
    [19 * minute, "10 mins ago"],
    [20 * minute, "20 mins ago"],
    [30 * minute, "30 mins ago"],
    [40 * minute, "40 mins ago"],
    [50 * minute, "50 mins ago"],
    [59 * minute, "50 mins ago"],
    [hour, "1 hour ago"],
    [2 * hour, "2 hours ago"],
    [23 * hour, "23 hours ago"],
    [day, "1 day ago"],
    [6 * day, "6 days ago"],
    [7 * day, "1 week ago"],
    [29 * day, "4 weeks ago"],
    [30 * day, "1 month ago"],
  ] as const) {
    await page.clock.pauseAt(observedAt + age);
    await expect(header).toContainText(`Updated ${label} from`);
    if (age === 20 * minute) {
      await page.screenshot({
        path: testInfo.outputPath("passive-freshness-desktop.png"),
        fullPage: true,
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({
        path: testInfo.outputPath("passive-freshness-mobile.png"),
        fullPage: true,
      });
      await page.setViewportSize({ width: 1512, height: 982 });
    }
  }
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.operations)).toEqual([]);
  await page.evaluate(() => window.campaignAnalyticsFixture.recordObservation(Date.now()));
  await expect(header).toContainText("Updated just now from");
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.operations)).toEqual([]);
});

test("switches to the last observation date when post windows expire and keeps it fixed", async ({
  page,
}, testInfo) => {
  await page.clock.install({ time: new Date("2026-12-05T17:00:00Z") });
  await openAnalytics(page, "ongoing", { useInstalledClock: true });
  const header = analyticsHeader(page);
  // Just after midnight UTC verifies that the date is independent of the viewer's timezone.
  await page.evaluate(() =>
    window.campaignAnalyticsFixture.recordObservation(Date.parse("2026-01-12T00:30:00Z")),
  );
  await expect(header).toContainText("Updated 10 months ago from");
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("tracking-expired"));
  await expect(header).toContainText("Updated last at January 12th 2026 from");
  await expect(header.getByRole("button")).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath("closed-freshness-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: testInfo.outputPath("closed-freshness-mobile.png"),
    fullPage: true,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.clock.pauseAt(Date.parse("2028-12-05T17:00:00Z"));
  await expect(header).toContainText("Updated last at January 12th 2026 from");
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("tracking-closed-no-date"));
  await expect(header).toContainText("Updated last at January 12th 2026 from");
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.operations)).toEqual([]);
});

test("keeps collecting after campaign closure until the posts own windows expire", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-12-05T17:00:00Z") });
  await openAnalytics(page, "ongoing", { useInstalledClock: true });
  const header = analyticsHeader(page);
  await expect(header).toContainText("Updated 2 hours ago from");
  await page.clock.pauseAt(Date.parse("2026-12-05T17:10:01Z"));
  await expect(header).toContainText("Updated 2 hours ago from");
  await page.clock.pauseAt(Date.parse("2026-12-06T17:00:00Z"));
  await expect(header).toContainText("Updated 1 day ago from");
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("tracking-closed"));
  await expect(header).toContainText("Updated 1 day ago from");
  await page.clock.pauseAt(Date.parse("2026-12-07T17:00:00Z"));
  await expect(header).toContainText("Updated 2 days ago from");
  await page.evaluate(() => window.campaignAnalyticsFixture.recordObservation(Date.now()));
  await expect(header).toContainText("Updated just now from");
  await page.clock.pauseAt(Date.parse("2027-01-06T17:10:00Z"));
  await expect(header).toContainText("Updated last at December 7th 2026 from");
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.operations)).toEqual([]);
});

test("does not invent a final date for a closed campaign without observations", async ({
  page,
}) => {
  await openAnalytics(page, "closed-empty");
  const header = analyticsHeader(page);
  await expect(header).toContainText("No metrics collected yet");
  await expect(header.getByRole("button")).toHaveCount(0);
  await expect(header.locator("svg")).toHaveCount(0);
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.operations)).toEqual([]);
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
    const chart = page.getByRole("table", {
      name: new RegExp(`Spend per week, ${range}`, "i"),
    });
    await expect(chart.locator("tbody").getByRole("row")).toHaveCount(Number(range.split(" ")[1]));
  }
});

test("filters posts by creator and title and recovers from no results", async ({ page }) => {
  await openAnalytics(page);
  await page.getByRole("tab", { name: /^Posts/ }).click();
  const table = page.getByRole("table", { name: /Campaign posts/ });
  const rows = table.locator("tbody").getByRole("row");
  const search = page.getByRole("searchbox", {
    name: "Search creators or posts",
    exact: true,
  });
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

test("keeps an overlong search editable and resumes from the first page after correction", async ({
  page,
}, testInfo) => {
  await openAnalytics(page, "pagination");
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText("Page 2", { exact: true })).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search creators or posts", exact: true });
  for (const invalid of ["x".repeat(201), "İ".repeat(101)]) {
    await search.fill(invalid);
    await expect(search).toHaveAttribute("aria-invalid", "true");
    await expect(
      page.getByText("Search must be 200 characters or fewer.", { exact: true }),
    ).toBeVisible();
    await expect(search).toHaveValue(invalid);
    await expect(page.getByText("No matching posts", { exact: true })).toBeHidden();
    await expect(page.getByRole("navigation", { name: "Campaign posts pages" })).toBeHidden();
  }
  for (const viewport of [
    { width: 1512, height: 982 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await page.screenshot({
      path: testInfo.outputPath(`search-validation-${viewport.width}.png`),
      fullPage: true,
    });
  }
  await search.fill("  Assignment 01  ");
  await expect(search).not.toHaveAttribute("aria-invalid", "true");
  await expect(
    page.getByText("Search must be 200 characters or fewer.", { exact: true }),
  ).toBeHidden();
  await expect(page.getByRole("table", { name: /Campaign posts/ }).locator("tbody tr")).toHaveCount(
    1,
  );
  const queries = await page.evaluate(() =>
    window.campaignAnalyticsFixture.queries.filter(
      (query) => query.name === "campaignAnalytics:listPosts",
    ),
  );
  expect(
    queries.every(
      ({ args }) =>
        ((args as { search?: string }).search ?? "").trim().toLocaleLowerCase().length <= 200,
    ),
  ).toBe(true);
  expect(queries).toContainEqual(
    expect.objectContaining({
      args: expect.objectContaining({
        search: "assignment 01",
        paginationOpts: { cursor: null, numItems: 20 },
      }),
    }),
  );
  await search.fill("");
  await expect(page.getByRole("table", { name: /Campaign posts/ }).locator("tbody tr")).toHaveCount(
    20,
  );
  await expect(page.getByText("Page 1", { exact: true })).toBeVisible();
});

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
  const trigger = page.getByRole("button", {
    name: "Debugging with Opus",
    exact: true,
  });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: "Debugging with Opus",
    exact: true,
  });
  await expect(dialog.getByRole("heading", { name: "Performance", exact: true })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Spend", exact: true })).toBeVisible();
  await expect(
    dialog.getByRole("figure", { name: "Post views over time", exact: true }),
  ).toBeVisible();
  await dialog.getByRole("tab", { name: "Likes", exact: true }).click();
  await expect(
    dialog.getByRole("figure", { name: "Post likes over time", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", {
      name: "View assignment details",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "View post on X", exact: true })).toHaveAttribute(
    "href",
    /https:\/\/x.com/,
  );
  await dialog.getByRole("button", { name: "Post actions", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Open dispute", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  await page
    .getByRole("row", {
      name: "Debugging with Opus by Priya Raman",
      exact: true,
    })
    .click();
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

test("keeps fixture post history visible after the sample dates have aged out", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2027-01-13T14:00:00Z"));
  await openAnalytics(page, "company", { useInstalledClock: true });
  expect(await page.evaluate(() => Date.now())).toBe(Date.parse("2027-01-13T14:00:00Z"));
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Debugging with Opus", exact: true });
  await expect(
    dialog.getByRole("figure", { name: "Post views over time", exact: true }),
  ).toBeVisible();
  const detailQueries = await page.evaluate(() =>
    window.campaignAnalyticsFixture.queries.filter(
      (query) => query.name === "campaignAnalytics:getPost",
    ),
  );
  expect(detailQueries).toHaveLength(1);
  // The sample's actual final observation is December 2, regardless of today's date.
  expect(detailQueries[0].args).toMatchObject({
    from: Date.parse("2026-10-22T00:00:00Z"),
    to: Date.parse("2026-12-03T00:00:00Z"),
  });
});

test("reconciles historical spend in the opportunity breakdown", async ({ page }) => {
  await openAnalytics(page);
  const table = page.getByRole("table", { name: /By opportunity/ });
  const amounts = (await table.locator("tbody td:nth-child(5)").allTextContents()).map(
    displayedNumber,
  );
  expect(amounts).toHaveLength(4);
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  expect(total).toBe(1668);
  await expect(page.getByRole("group", { name: "Spent", exact: true })).toContainText("$1,668");
  await expect(table.getByRole("row").filter({ hasText: "Unavailable opportunity" })).toContainText(
    "$200",
  );
});

test("keeps the last pre-range post observation as the chart baseline", async ({ page }) => {
  await openAnalytics(page, "history-baseline");
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  const chart = page.getByRole("figure", { name: "Post views over time", exact: true });
  const first = chart.getByRole("table").locator("tbody tr").first();
  await expect(first).toContainText("Oct 16, 2026");
  await expect(first.getByRole("cell").last()).toHaveText("1");
});

test("withholds campaign reads until a company account is ready", async ({ page }) => {
  await openAnalytics(page, "auth");
  await expect(page.getByRole("status")).toContainText("Loading");
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.queries)).toEqual([]);
  await page.evaluate(() => window.campaignAnalyticsFixture.ready());
  await expect(page.getByRole("tab", { name: "Spend", exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => window.campaignAnalyticsFixture.queries.map((query) => query.name)),
  ).toEqual(["campaigns:get", "campaignAnalytics:overview", "campaignAnalytics:spendHistory"]);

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

test("updates the view when the reactive backend changes", async ({ page }) => {
  await openAnalytics(page);
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("empty"));
  await expect(page.getByText("No spend yet", { exact: true })).toBeVisible();
  await expect(page.getByText("Sample data", { exact: true })).toBeHidden();
  await page.evaluate(() => window.campaignAnalyticsFixture.ready());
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
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("empty"));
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
  const chart = page.getByRole("figure", {
    name: /Spend per week, past 12 weeks/i,
  });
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
      .getByRole("tab", {
        name: name === "Posts" ? /^Posts/ : name,
        exact: name !== "Posts",
      })
      .click();
    await expect(page.getByText("Sample data", { exact: true })).toBeHidden();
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
    await page.evaluate(() => window.campaignAnalyticsFixture.setMode("empty"));
    await page
      .getByRole("tab", {
        name: name === "Posts" ? /^Posts/ : name,
        exact: name !== "Posts",
      })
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

test("keeps transferred spend independent of paginated current posts and uses the campaign budget", async ({
  page,
}) => {
  await openAnalytics(page, "pagination");
  const spend = page.getByRole("group", { name: "Spent", exact: true });
  const initialSpend = await spend.textContent();
  await expect(
    page.getByRole("progressbar", {
      name: "Campaign budget used",
      exact: true,
    }),
  ).toHaveAttribute("aria-valuetext", "6.7% of budget used");
  await expect(
    page.getByRole("progressbar", {
      name: "Opus walkthrough budget used",
      exact: true,
    }),
  ).toHaveAttribute("aria-valuetext", "1.7% of budget used");
  await page.getByRole("tab", { name: /Posts.*23/ }).click();
  const rows = page.getByRole("table", { name: /Campaign posts/ }).locator("tbody tr");
  await expect(rows).toHaveCount(20);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(rows).toHaveCount(3);
  const detailTrigger = rows.first().getByRole("button").first();
  const detailTitle = await detailTrigger.textContent();
  await detailTrigger.click();
  const detail = page.getByRole("dialog", { name: detailTitle!, exact: true });
  await expect(detail.getByRole("heading", { name: "Performance", exact: true })).toBeVisible();
  await expect(
    detail.getByRole("figure", { name: "Post views over time", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await page.getByRole("searchbox").fill("Assignment 01");
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole("navigation", { name: "Campaign posts pages" })).toBeHidden();
  const requests = await page.evaluate(() =>
    window.campaignAnalyticsFixture.queries.filter(
      (query) => query.name === "campaignAnalytics:listPosts",
    ),
  );
  expect(requests).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        args: expect.objectContaining({
          paginationOpts: { cursor: "20", numItems: 20 },
        }),
      }),
      expect.objectContaining({
        args: expect.objectContaining({
          search: "assignment 01",
          paginationOpts: { cursor: null, numItems: 20 },
        }),
      }),
    ]),
  );
  await page.getByRole("searchbox").fill("");
  await expect(rows).toHaveCount(20);
  await expect(page.getByRole("button", { name: "Previous", exact: true })).toBeDisabled();
  await page.getByRole("tab", { name: "Spend", exact: true }).click();
  await expect(spend).toHaveText(initialSpend!);
});

test("shows missing observations as unavailable and gaps rather than fabricated zeroes", async ({
  page,
}) => {
  await openAnalytics(page, "missing");
  await expect(page.getByText("Update time unavailable", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Performance", exact: true }).click();
  await expect(page.getByRole("group", { name: "Views", exact: true })).toContainText("—");
  await expect(page.getByText("Views history unavailable", { exact: true })).toBeVisible();
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("gaps"));
  const chart = page.getByRole("figure", {
    name: "Views over time",
    exact: true,
  });
  await expect(chart).toBeVisible();
  await expect(chart.getByRole("table")).toContainText("Not available");
  await expect(
    page.getByText("Gaps indicate unavailable historical totals.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("partial"));
  await expect(
    page.getByText("Some records could not be included. These figures are partial.", {
      exact: true,
    }),
  ).toBeVisible();
});

test("distinguishes unavailable post spend from known zero when payment history is partial", async ({
  page,
}, testInfo) => {
  await openAnalytics(page, "partial-spend");
  await page.getByRole("tab", { name: /^Posts/ }).click();
  const table = page.getByRole("table", { name: /Campaign posts/ });
  const unknown = table.getByRole("row", {
    name: "Debugging with Opus by Priya Raman",
    exact: true,
  });
  const unpaid = table.getByRole("row", {
    name: "Launch-day thread by Linda Alvarez",
    exact: true,
  });
  await expect(unknown.getByRole("cell").last()).toHaveText("—");
  await expect(unpaid.getByRole("cell").last()).toHaveText("$0");
  await expect(
    page
      .getByText("Some records could not be included. These figures are partial.", { exact: true })
      .first(),
  ).toBeVisible();
  for (const direction of ["ascending", "descending"]) {
    await table.getByRole("button", { name: "Spent", exact: true }).click();
    await expect(table.getByRole("columnheader", { name: "Spent", exact: true })).toHaveAttribute(
      "aria-sort",
      direction,
    );
    await expect(table.locator("tbody tr").last()).toHaveAttribute(
      "aria-label",
      "Debugging with Opus by Priya Raman",
    );
  }
  await page.screenshot({ path: testInfo.outputPath("partial-spend-desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await unknown.getByRole("cell").last().scrollIntoViewIfNeeded();
  await expect(unknown.getByRole("cell").last()).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("partial-spend-mobile.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("withholds incomplete campaign money and budget progress while retaining known totals", async ({
  page,
}, testInfo) => {
  await openAnalytics(page, "partial-campaign-payments");
  for (const name of ["Spent", "Base Payments", "CPM earnings"])
    await expect(
      page.getByRole("group", { name, exact: true }).locator(".text-heading-md"),
    ).toHaveText("—");
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  const opportunities = page.getByRole("table", { name: /By opportunity/ });
  await expect(opportunities.locator("tbody tr")).toHaveCount(4);
  for (const column of [3, 4, 5, 6])
    await expect(opportunities.locator(`tbody td:nth-child(${column})`)).toHaveText([
      "—",
      "—",
      "—",
      "—",
    ]);
  for (const viewport of [
    { width: 1512, height: 982 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await page.screenshot({
      path: testInfo.outputPath(`unavailable-campaign-money-${viewport.width}.png`),
      fullPage: true,
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    );
  }
  await page.getByRole("tab", { name: "Performance", exact: true }).click();
  await expect(
    page.getByRole("table", { name: /By opportunity/ }).locator("tbody td:nth-child(6)"),
  ).toHaveText(["—", "—", "—", "—"]);
  // A different partial read does not make complete payment records unavailable.
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("partial"));
  await page.getByRole("tab", { name: "Spend", exact: true }).click();
  await expect(page.getByRole("group", { name: "Spent", exact: true })).toContainText("$1,668");
  await expect(
    page.getByRole("progressbar", { name: "Campaign budget used", exact: true }),
  ).toBeVisible();
});

test("distinguishes unknown weekly spend from a complete unpaid week", async ({
  page,
}, testInfo) => {
  await openAnalytics(page, "partial-spend-history");
  const weekly = page.getByRole("region", { name: "Spend per week", exact: true });
  await expect(weekly).toContainText("— spent this week");
  await expect(weekly.getByText("Spend history unavailable", { exact: true })).toBeVisible();
  await expect(weekly.getByRole("figure")).toHaveCount(0);
  await expect(weekly.getByText("No spend yet", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Spent", exact: true })).toContainText("$1,668");
  for (const viewport of [
    { width: 1512, height: 982 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await page.screenshot({
      path: testInfo.outputPath(`unavailable-weekly-money-${viewport.width}.png`),
      fullPage: true,
    });
  }
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("unpaid"));
  await expect(weekly).toContainText("$0 spent this week");
  await expect(weekly.getByText("No spend yet", { exact: true })).toBeVisible();
  await expect(weekly.getByText("Spend history unavailable", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("group", { name: "Spent", exact: true }).locator(".text-heading-md"),
  ).toHaveText("$0");
});

test("withholds incomplete post money and cap progress but preserves spend for partial metric history", async ({
  page,
}, testInfo) => {
  await openAnalytics(page, "partial-detail-payments");
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Debugging with Opus", exact: true });
  const spend = dialog.getByRole("region", { name: "Spend", exact: true });
  await expect(spend.locator("dd")).toHaveText(["—", "—", "—"]);
  await expect(spend.getByText("Payment cap progress unavailable", { exact: true })).toBeVisible();
  await expect(spend.getByRole("progressbar")).toHaveCount(0);
  for (const viewport of [
    { width: 1512, height: 982 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await spend.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: testInfo.outputPath(`unavailable-detail-money-${viewport.width}.png`),
      fullPage: true,
    });
    expect(
      await dialog.evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(1);
  }
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("partial-detail-history"));
  await expect(
    dialog.getByText("Some records could not be included. These figures are partial.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(spend.locator("dd")).toHaveText(["$300", "$133", "$433"]);
  await expect(spend.getByRole("progressbar", { name: "Payment cap", exact: true })).toBeVisible();
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("unpaid"));
  await expect(spend.locator("dd")).toHaveText(["$0", "$0", "$0"]);
  await expect(
    spend.getByRole("progressbar", { name: "Payment cap", exact: true }),
  ).toHaveAttribute("aria-valuenow", "0");
});

test("loads a reactive detail lazily and opens authorized company assignment and dispute flows", async ({
  page,
}) => {
  await openAnalytics(page);
  expect(
    await page.evaluate(() =>
      window.campaignAnalyticsFixture.queries.some(
        (query) => query.name === "campaignAnalytics:getPost",
      ),
    ),
  ).toBe(false);
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Debugging with Opus",
    exact: true,
  });
  const before = await dialog
    .getByText("Total Views", { exact: true })
    .evaluate((element) => element.parentElement!.textContent);
  await page.evaluate(() => window.campaignAnalyticsFixture.incrementViews());
  await expect
    .poll(() =>
      dialog
        .getByText("Total Views", { exact: true })
        .evaluate((element) => element.parentElement!.textContent),
    )
    .not.toBe(before);
  await expect(dialog.getByText("Tracking ends in 32 days", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "View assignment details", exact: true }).click();
  const assignment = page
    .getByRole("dialog", {
      name: "Debugging with Opus",
      exact: true,
    })
    .last();
  await expect(
    assignment.getByText("Saved approved caption, not the live post caption.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tab", { name: "Round 2", exact: true })).toBeHidden();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Post actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Open dispute", exact: true }).click();
  const dispute = page.getByRole("dialog", {
    name: "Create a Dispute",
    exact: true,
  });
  await expect(dispute.getByRole("group", { name: "Assignment", exact: true })).toContainText(
    "This post’s assignment",
  );
  expect(
    await page.evaluate(() =>
      window.campaignAnalyticsFixture.queries.some((query) =>
        /searchMine|assignments:listMine/.test(query.name),
      ),
    ),
  ).toBe(false);
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.operations)).toEqual([]);
  await dispute.getByRole("textbox", { name: "Title", exact: true }).fill("Metrics need review");
  await dispute
    .getByRole("textbox", { name: "Describe your dispute", exact: true })
    .fill("The reported views differ from the attached screenshot.");
  await dispute.locator('input[type="file"]').setInputFiles({
    name: "evidence.png",
    mimeType: "image/png",
    buffer: Buffer.from("fixture evidence"),
  });
  await dispute.getByRole("button", { name: "Submit Dispute", exact: true }).click();
  await expect(dispute).toBeHidden();
  // Closing alone would leave the company unsure the dispute went through.
  await expect(page.getByText(/^Dispute for .+ was successfully submitted$/)).toBeVisible();
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.operations)).toEqual(
    expect.arrayContaining([
      {
        name: "disputes:create",
        args: expect.objectContaining({
          assignmentId: "assignment-sample-priya-debugging",
          postId: "sample-priya-debugging",
          evidenceMediaIds: ["evidence1"],
        }),
      },
    ]),
  );
});

test("assignment popup shows the post's saved submission round and feedback", async ({ page }) => {
  await openAnalytics(page);
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  await page.getByRole("button", { name: "View assignment details", exact: true }).click();
  const submission = page.getByRole("dialog", { name: "Debugging with Opus", exact: true }).last();
  await expect(submission.getByRole("tab", { name: "Round 2", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(
    submission.getByText("Saved approved caption, not the live post caption.", { exact: true }),
  ).toBeVisible();
  await expect(
    submission.getByText("Real bug from my side project.", { exact: true }),
  ).toBeVisible();
  await expect(
    submission.getByText("Perfect. Post whenever you’re ready.", { exact: true }),
  ).toBeVisible();
  await expect(submission.getByText("Approved", { exact: true })).toBeVisible();
  await expect(submission.getByText("Base payment", { exact: true })).toHaveCount(0);
  await expect(submission.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
});

test("assignment popup switches saved rounds without exposing company review actions", async ({
  page,
}) => {
  await openAnalytics(page);
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  expect(
    await page.evaluate(() =>
      window.campaignAnalyticsFixture.queries.filter((query) =>
        query.name.startsWith("submissions:"),
      ),
    ),
  ).toEqual([]);
  await page.getByRole("button", { name: "View assignment details", exact: true }).click();
  const submission = page.getByRole("dialog", { name: "Debugging with Opus", exact: true }).last();
  await expect(submission.getByText("Company reviewer", { exact: true })).toBeVisible();
  await submission.getByRole("tab", { name: "Round 1", exact: true }).click();
  await expect(submission.getByText("Saved caption for round 1.", { exact: true })).toBeVisible();
  await expect(
    submission.getByText("Company feedback for round 1.", { exact: true }),
  ).toBeVisible();
  await expect(submission.getByText("Changes requested", { exact: true })).toBeVisible();
  await expect(
    submission.getByText("Perfect. Post whenever you’re ready.", { exact: true }),
  ).toHaveCount(0);
  await expect(
    submission.getByRole("button", { name: "Request changes", exact: true }),
  ).toHaveCount(0);
  await submission.getByRole("tab", { name: "Round 1", exact: true }).press("ArrowRight");
  await expect(submission.getByRole("tab", { name: "Round 2", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(submission.getByRole("tab", { name: "Round 2", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const historyQueries = await page.evaluate(() =>
    window.campaignAnalyticsFixture.queries.filter((query) => query.name === "submissions:list"),
  );
  expect(historyQueries.length).toBeGreaterThan(0);
  for (const query of historyQueries)
    expect(query.args).toMatchObject({
      assignmentId: "assignment-sample-priya-debugging",
      deliverableId: "deliverable-sample-priya-debugging",
    });
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.operations)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "View assignment details", exact: true }),
  ).toBeFocused();
});

test("assignment popup keeps the linked submission selected while loading earlier rounds", async ({
  page,
}) => {
  await openAnalytics(page, "submission-pagination");
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  await page.getByRole("button", { name: "View assignment details", exact: true }).click();
  const submission = page.getByRole("dialog", { name: "Debugging with Opus", exact: true }).last();
  await expect(
    submission.getByRole("tab", { name: "Post submission", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    submission.getByText("Saved approved caption, not the live post caption.", { exact: true }),
  ).toBeVisible();
  await submission.getByRole("button", { name: "Load earlier rounds", exact: true }).click();
  await expect(submission.getByRole("tab", { name: "Round 2", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(
    submission.getByRole("button", { name: "Load earlier rounds", exact: true }),
  ).toHaveCount(0);
  await submission.getByRole("tab", { name: "Round 10", exact: true }).click();
  await expect(submission.getByText("Saved caption for round 10.", { exact: true })).toBeVisible();
});

test("assignment popup preserves a linked submission when history is empty", async ({ page }) => {
  await openAnalytics(page, "submission-no-history");
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  await page.getByRole("button", { name: "View assignment details", exact: true }).click();
  const submission = page.getByRole("dialog", { name: "Debugging with Opus", exact: true }).last();
  await expect(
    submission.getByRole("tab", { name: "Post submission", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    submission.getByText("Saved approved caption, not the live post caption.", { exact: true }),
  ).toBeVisible();
});

test("assignment popup handles loading, missing data and retry without leaking a different deliverable", async ({
  page,
}) => {
  await openAnalytics(page, "submission-loading");
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  await page.getByRole("button", { name: "View assignment details", exact: true }).click();
  const submission = page.getByRole("dialog", { name: "Debugging with Opus", exact: true }).last();
  await expect(submission.getByRole("status")).toBeVisible();
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("submission-error"));
  await expect(
    submission.getByText("We couldn’t load this submission. It may no longer be available.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.evaluate(() => window.campaignAnalyticsFixture.ready());
  await submission.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    submission.getByText("Saved approved caption, not the live post caption.", { exact: true }),
  ).toBeVisible();
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("submission-mismatched"));
  await expect(
    submission.getByText("No submissions are available for this assignment.", { exact: true }),
  ).toBeVisible();
  await expect(
    submission.getByText("Saved approved caption, not the live post caption.", { exact: true }),
  ).toHaveCount(0);
});

test("assignment popup requests the selected round's private media and changes content with the round", async ({
  page,
}) => {
  await openAnalytics(page, "submission-media");
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.operations)).toEqual([]);
  await page.getByRole("button", { name: "View assignment details", exact: true }).click();
  const submission = page.getByRole("dialog", { name: "Debugging with Opus", exact: true }).last();
  await expect
    .poll(() => page.evaluate(() => window.campaignAnalyticsFixture.operations))
    .toContainEqual({
      name: "media:getVideoUrl",
      args: { mediaId: "round2-video" },
    });
  await submission.getByRole("tab", { name: "Round 1", exact: true }).click();
  await expect(submission.getByText("Saved caption for round 1.", { exact: true })).toBeVisible();
  await expect(submission.locator("video")).toHaveCount(0);
});

test("assignment popup stays usable on desktop and mobile", async ({ page }) => {
  await openAnalytics(page);
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  await page.getByRole("button", { name: "View assignment details", exact: true }).click();
  const submission = page.getByRole("dialog", { name: "Debugging with Opus", exact: true }).last();
  await expect(submission.getByRole("tab", { name: "Round 2", exact: true })).toBeVisible();
  for (const viewport of [
    { width: 1512, height: 982, name: "desktop" },
    { width: 390, height: 844, name: "mobile" },
  ]) {
    await page.setViewportSize(viewport);
    await expect(submission.getByRole("button", { name: "Close", exact: true })).toBeVisible();
    const bounds = await submission.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
    await submission
      .getByText("Perfect. Post whenever you’re ready.", { exact: true })
      .scrollIntoViewIfNeeded();
    await expect(
      submission.getByText("Perfect. Post whenever you’re ready.", { exact: true }),
    ).toBeVisible();
    // Fixture-based previews inspect production layout, not live media integration.
    await page.screenshot({
      path: test.info().outputPath(`assignment-submission-${viewport.name}.png`),
      animations: "disabled",
    });
  }
});

test("tracks posts through paused and closed campaigns until their individual windows expire", async ({
  page,
}) => {
  await openAnalytics(page, "ongoing");
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Debugging with Opus", exact: true });
  await expect(dialog.getByText("Tracking ends in 32 days", { exact: true })).toBeVisible();
  // Fixture-based previews show the actual production dialog's tracking copy.
  async function captureTracking(state: string, label: string) {
    for (const viewport of [
      { width: 1512, height: 982, name: "desktop" },
      { width: 390, height: 844, name: "mobile" },
    ]) {
      await page.setViewportSize(viewport);
      await dialog.getByText(label, { exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({
        animations: "disabled",
        path: test.info().outputPath(`analytics-tracking-${state}-${viewport.name}.png`),
        fullPage: true,
      });
    }
  }
  await captureTracking("ongoing", "Tracking ends in 32 days");
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("tracking-paused"));
  await expect(dialog.getByText("Tracking ends in 32 days", { exact: true })).toBeVisible();
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("tracking-closed"));
  await expect(dialog.getByText("Tracking ends in 32 days", { exact: true })).toBeVisible();
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("tracking-closed-no-date"));
  await expect(dialog.getByText("Tracking ends in 32 days", { exact: true })).toBeVisible();
  await captureTracking("closed", "Tracking ends in 32 days");
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("tracking-expired"));
  await expect(dialog.getByText("Tracking ended", { exact: true })).toBeVisible();
  await captureTracking("expired", "Tracking ended");
  // Removal can still stop this post even while the campaign itself remains open.
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("ongoing"));
  await expect(dialog.getByText("Tracking ends in 32 days", { exact: true })).toBeVisible();
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("tracking-post-removed"));
  await expect(dialog.getByText("Tracking ended", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(analyticsHeader(page)).toContainText("Updated 2 hours ago from");
});

test("shows analytics and post loading states and recovers from a failed detail read", async ({
  page,
}) => {
  await openAnalytics(page, "analytics-loading");
  await expect(page.getByRole("status", { name: "Loading analytics", exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "Spent", exact: true })).toHaveCount(0);
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("detail-loading"));
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  await expect(
    page.getByRole("status", { name: "Loading post details", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => window.campaignAnalyticsFixture.setMode("detail-error"));
  const failed = page.getByRole("dialog", { name: "Post details unavailable", exact: true });
  await expect(failed).toBeVisible();
  await page.evaluate(() => window.campaignAnalyticsFixture.ready());
  await failed.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Debugging with Opus", exact: true }),
  ).toBeVisible();
});

test("loads private submitted media only on explicit playback intent", async ({ page }) => {
  await openAnalytics(page, "media");
  await page.getByRole("tab", { name: /^Posts/ }).click();
  await page.getByRole("button", { name: "Debugging with Opus", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Debugging with Opus", exact: true });
  await expect(
    dialog.getByRole("button", { name: "View submitted video", exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.campaignAnalyticsFixture.operations)).toEqual([]);
  await dialog.getByRole("button", { name: "View submitted video", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.campaignAnalyticsFixture.operations))
    .toEqual([{ name: "media:getVideoUrl", args: { mediaId: "video1" } }]);
});
