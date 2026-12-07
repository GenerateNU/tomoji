import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let fixtureDirectory: string;
let bundle: string;
let css: string;

test.beforeAll(() => {
  fixtureDirectory = mkdtempSync(join(tmpdir(), "tomoji-creator-home-"));
  execFileSync("bun", [
    "e2e/fixtures/settings-build.mjs",
    fixtureDirectory,
    "e2e/fixtures/creator-home-entry.tsx",
  ]);
  bundle = readFileSync(join(fixtureDirectory, "creator-home-entry.js"), "utf8");
  css = readFileSync(join(fixtureDirectory, "settings.css"), "utf8");
});

test.afterAll(() => {
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

async function openHome(page: Page, query = "") {
  await page.route("http://home.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/home.js")
      await route.fulfill({ contentType: "application/javascript", body: bundle });
    else if (path === "/home.css") await route.fulfill({ contentType: "text/css", body: css });
    else
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/home.css"></head><body><div id="root"></div><script type="module" src="/home.js"></script></body></html>',
      });
  });
  await page.goto(`http://home.test/${query}`);
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
}

function completionRing(page: Page) {
  return page.getByRole("progressbar", { name: "Profile completion", exact: true });
}

// X only counts toward completion while the linked account is connected.
const connectedXAccount = {
  xAccountId: "x-account",
  xUserId: "123456789",
  username: "zahra",
  displayName: "Zahra",
  linkedAt: 0,
  updatedAt: 0,
  status: "connected",
};

test("Complete my profile opens the editor, and saving updates the percentage", async ({
  page,
}) => {
  await openHome(page);
  // The fixture profile has a GitHub link and a country: 2 of 8 items.
  await expect(completionRing(page)).toHaveAttribute("aria-valuenow", "25");
  await expect(page.getByText("Your profile is 25% complete.")).toBeVisible();

  const trigger = page.getByRole("button", { name: "Complete my profile", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Your profile", exact: true });
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeVisible();

  const birthdate = dialog.getByRole("group", { name: "Date of birth", exact: true });
  for (const [name, value] of [
    ["Month", "01"],
    ["Day", "15"],
    ["Year", "1995"],
  ] as const) {
    const field = birthdate.getByRole("textbox", { name, exact: true });
    await field.click();
    await field.fill(value);
  }
  await dialog.getByRole("button", { name: "Save", exact: true }).click();

  // Saving returns to view mode; closing shows the card has caught up.
  await expect(dialog.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(completionRing(page)).toHaveAttribute("aria-valuenow", "38");
});

test("a complete profile hides the completion card", async ({ page }) => {
  await openHome(page);
  await expect(completionRing(page)).toBeVisible();

  await page.evaluate(() =>
    window.shellFixture.setProfile({
      profilePictureMediaId: "picture" as never,
      dateOfBirth: Date.UTC(1995, 0, 15),
      languages: ["english"],
      niches: ["generative-ai-llms"],
      skills: ["python"],
    }),
  );
  await page.evaluate(
    (account) => window.shellFixture.setXAccount(account as never),
    connectedXAccount,
  );

  await expect(page.getByRole("heading", { name: "Complete your profile" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Opportunities for you" })).toBeVisible();
});

test("the opportunity row scrolls with its arrows", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openHome(page);
  const row = page.getByRole("list", { name: "Recommended opportunities", exact: true });
  await expect(row.getByRole("listitem")).toHaveCount(4);

  const previous = page.getByRole("button", { name: "Previous opportunities", exact: true });
  const next = page.getByRole("button", { name: "Next opportunities", exact: true });
  await expect(previous).toBeDisabled();
  // A disabled arrow keeps the normal pointer rather than the "not allowed" cursor.
  await expect(previous).toHaveCSS("cursor", "default");
  await next.click();
  await expect.poll(() => row.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  await expect(previous).toBeEnabled();

  await expect(page.getByRole("link", { name: "Browse new opportunities" })).toHaveAttribute(
    "href",
    "/opportunities",
  );
});

// The row hides opportunities the creator applied to or claimed, so an empty
// row can mean they've acted on everything, not that nothing is open.
test("an empty feed says the creator is all caught up", async ({ page }) => {
  await openHome(page, "?feed=empty");
  await expect(page.getByText("You're all caught up.")).toBeVisible();
  await expect(page.getByText("There are no open opportunities right now.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Next opportunities" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Browse new opportunities" })).toBeVisible();
});

test("creator home on desktop and mobile", async ({ page }, testInfo) => {
  for (const [name, size] of [
    ["desktop", { width: 1512, height: 982 }],
    ["mobile", { width: 390, height: 844 }],
  ] as const) {
    await page.setViewportSize(size);
    // Sample notifications too, so the screenshots show every card filled.
    await openHome(page, "?notifications=sample");
    await expect(page.getByRole("list", { name: "Recommended opportunities" })).toBeVisible();
    await expect(page.getByRole("list", { name: "Recent notifications" })).toBeVisible();
    // No sideways page scroll; only the row itself scrolls.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`creator-home-${name}.png`),
      fullPage: true,
    });
  }
});

test("on wide screens notifications and assignments sit beside the main column", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await openHome(page, "?notifications=sample");
  const opportunities = await page
    .getByRole("region", { name: "Opportunities for you" })
    .boundingBox();
  const earnings = await page.getByRole("region", { name: "Earnings" }).boundingBox();
  const notifications = await page.getByRole("region", { name: "Notifications" }).boundingBox();
  const assignments = await page.getByRole("region", { name: "Assignments" }).boundingBox();
  expect(notifications!.x).toBeGreaterThan(opportunities!.x + opportunities!.width);
  // Both columns start level, as in the design.
  expect(notifications!.y).toBeCloseTo(earnings!.y, 0);
  expect(assignments!.x).toBeCloseTo(notifications!.x, 0);
  expect(assignments!.y).toBeGreaterThan(notifications!.y + notifications!.height);
  // The narrower column still shows a full card and part of the next, so the row
  // reads as scrollable; cards keep their 300px minimum.
  const cardWidths = await page
    .getByRole("list", { name: "Recommended opportunities", exact: true })
    .getByRole("listitem")
    .evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().width));
  for (const width of cardWidths) expect(width).toBeGreaterThanOrEqual(300);
  await expect(page.getByRole("button", { name: "Next opportunities" })).toBeEnabled();
});

test("notifications show the newest four with the unread count", async ({ page }) => {
  await openHome(page, "?notifications=sample");
  const card = page.getByRole("region", { name: "Notifications" });
  await expect(card.getByText("2 unread")).toBeVisible();
  const items = card.getByRole("list", { name: "Recent notifications" }).getByRole("listitem");
  await expect(items).toHaveCount(4);
  await expect(items.first()).toContainText(
    "Your November 1, 2026 – November 7, 2026 earnings have been deposited",
  );
  // Titles only: the body is for the full panel.
  await expect(card.getByText("Open it to see what changed.")).toHaveCount(0);
  await expect(card.getByText("An older notification the card leaves to the panel")).toHaveCount(0);
});

test("an unread notification without a page is marked read from Home", async ({ page }) => {
  await openHome(page, "?notifications=sample");
  const card = page.getByRole("region", { name: "Notifications" });
  await card
    .getByRole("button", { name: "Your dispute needs updated information. Mark as read" })
    .click();
  await expect(card.getByText("1 unread")).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.shellFixture.calls.filter((call) => call.name === "notifications:markRead"),
    ),
  ).toEqual([{ name: "notifications:markRead", args: { notificationId: "notification-1" } }]);
});

test("View all notifications opens the panel on Unreads and returns focus on close", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await openHome(page, "?notifications=sample");
  const viewAll = page.getByRole("button", { name: "View all notifications", exact: true });
  await viewAll.click();
  const panel = page.getByRole("dialog", { name: "Notifications", exact: true });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("button", { name: /Unreads/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Only the two unread ones, with their bodies.
  await expect(panel.getByRole("listitem")).toHaveCount(2);
  await expect(panel.getByText("Open it to see what changed.").first()).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(viewAll).toBeFocused();
});

// The bell sits at the top of the page. Opened from Home's card once the page is
// scrolled down, the panel still lines up with the bell, held on screen until the
// bell scrolls back into view, and then hangs off the bell again.
for (const [name, size] of [
  ["desktop", { width: 1512, height: 982 }],
  ["short desktop", { width: 1280, height: 720 }],
  ["mobile", { width: 390, height: 844 }],
] as const) {
  test(`View all notifications opens the bell's panel fully on screen (${name})`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openHome(page, "?notifications=sample");
    const bell = page.getByRole("button", { name: /^Notifications/ });
    const panel = page.getByRole("dialog", { name: "Notifications", exact: true });
    const viewAll = page.getByRole("button", { name: "View all notifications", exact: true });
    await viewAll.scrollIntoViewIfNeeded();
    await viewAll.click();
    await expect(panel).toBeVisible();
    await expect(panel).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: test.info().outputPath(`view-all-notifications-${name.replace(" ", "-")}.png`),
    });
    // Lined up with the bell's right edge, kept 16px inside the window, as the bell
    // itself places it, and 8px below the bell once the bell is back in view.
    async function expectUnderBell({ belowBell }: { belowBell: boolean }) {
      const [box, bellBox] = [await panel.boundingBox(), await bell.boundingBox()];
      if (!box || !bellBox) throw new Error("panel or bell has no box");
      const bellRight = Math.min(bellBox.x + bellBox.width, size.width - 16);
      expect(box.x).toBeCloseTo(Math.max(16, bellRight - box.width), 0);
      if (belowBell)
        expect(Math.abs(box.y - (bellBox.y + bellBox.height) - 8)).toBeLessThanOrEqual(1);
    }
    await expectUnderBell({ belowBell: false });

    // Scrolled back to the top, it hangs off the bell again.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(async () => expectUnderBell({ belowBell: true })).toPass();
  });
}

test("assignments list each current assignment's stage and link to it", async ({ page }) => {
  await openHome(page);
  const card = page.getByRole("region", { name: "Assignments" });
  await expect(card.getByText("3 current")).toBeVisible();
  const rows = card.getByRole("list", { name: "Current assignments" }).getByRole("link");
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText("How-To Tutorial: Writing UX Copy on a Mobile App");
  await expect(rows.first()).toContainText("Not started");
  await expect(rows.first()).toHaveAttribute("href", "/assignments/assignment-1?status=notStarted");
  await expect(rows.nth(1)).toContainText("Changes needed");
  // The one the creator must act on is flagged red, and says so to screen readers.
  await expect(rows.nth(1)).toHaveAttribute("data-status", "changesNeeded");
  await expect(rows.nth(1)).toContainText("Needs your attention:");
  await expect(rows.first()).toHaveAttribute("data-status", "todo");
  await expect(rows.nth(2)).toContainText("In review");
  await expect(card.getByRole("link", { name: "View all assignments" })).toHaveAttribute(
    "href",
    "/assignments",
  );
});

test("assignments show five and say there are more", async ({ page }) => {
  await openHome(page, "?assignments=many");
  const card = page.getByRole("region", { name: "Assignments" });
  await expect(card.getByText("5+ current")).toBeVisible();
  await expect(
    card.getByRole("list", { name: "Current assignments" }).getByRole("listitem"),
  ).toHaveCount(5);
});

// The server filters before paging, so a first page can be short with more to come.
test("a short first page counts what's shown, not five", async ({ page }) => {
  await openHome(page, "?assignments=short");
  const card = page.getByRole("region", { name: "Assignments" });
  await expect(
    card.getByRole("list", { name: "Current assignments" }).getByRole("listitem"),
  ).toHaveCount(3);
  await expect(card.getByText("3+ current")).toBeVisible();
});

test("no current assignments explains how to get one", async ({ page }) => {
  await openHome(page, "?assignments=empty");
  const card = page.getByRole("region", { name: "Assignments" });
  await expect(
    card.getByText("No current assignments. Claim a spot on an opportunity to start one."),
  ).toBeVisible();
  await expect(card.getByText(/current$/)).toHaveCount(0);
});

test("a failed assignments read stays inside its card", async ({ page }) => {
  await openHome(page, "?failedQuery=assignments:listMineSummaries&notifications=sample");
  const card = page.getByRole("region", { name: "Assignments" });
  await expect(card.getByRole("alert")).toBeVisible();
  await expect(card.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Recent notifications" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Recommended opportunities" })).toBeVisible();
});

test("card banners keep the design's fixed 118px height", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await openHome(page);
  const card = page
    .getByRole("list", { name: "Recommended opportunities", exact: true })
    .getByRole("article")
    .first();
  const bannerHeight = await card.evaluate(
    (article) => article.firstElementChild!.getBoundingClientRect().height,
  );
  expect(bannerHeight).toBe(118);
});

test("cards match the design's 378px height", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await openHome(page);
  const heights = await page
    .getByRole("list", { name: "Recommended opportunities", exact: true })
    .getByRole("article")
    .evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().height));
  // 118 banner + 16 top + 24 company + 28 badge + 32 title + 44 pay + 45 button + 24 bottom + 4 × 12 gaps.
  for (const height of heights) expect(height).toBeCloseTo(378, 0);
});

test("a short first page loads more instead of claiming nothing is open", async ({ page }) => {
  await openHome(page, "?feed=sparse");
  const row = page.getByRole("list", { name: "Recommended opportunities", exact: true });
  await expect(row.getByRole("listitem")).toHaveCount(4);
  await expect(page.getByText("You're all caught up.")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.shellFixture.calls.some((call) => call.name === "opportunities:discover.loadMore"),
    ),
  ).toBe(true);
});

test("reaching 100% keeps the open profile editor and its draft", async ({ page }) => {
  await openHome(page);
  await page.getByRole("button", { name: "Complete my profile", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Your profile", exact: true });
  const github = dialog.getByLabel("GitHub profile", { exact: true });
  await github.fill("https://github.com/unsaved-draft");

  // Linking X saves on its own; here it is the last item, so completion hits 100%.
  await page.evaluate(() =>
    window.shellFixture.setProfile({
      profilePictureMediaId: "picture" as never,
      dateOfBirth: Date.UTC(1995, 0, 15),
      languages: ["english"],
      niches: ["generative-ai-llms"],
      skills: ["python"],
    }),
  );
  await page.evaluate(
    (account) => window.shellFixture.setXAccount(account as never),
    connectedXAccount,
  );

  await expect(dialog).toBeVisible();
  await expect(github).toHaveValue("https://github.com/unsaved-draft");

  // Once closed, the finished card goes away.
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Complete your profile" })).toHaveCount(0);
  // Its "Complete my profile" button went with it, so focus moves to the page heading
  // rather than falling back to the top of the document.
  await expect(page.getByRole("heading", { name: "Home", level: 1 })).toBeFocused();
});

test("a failed card shows a retry and leaves the rest of Home working", async ({ page }) => {
  await openHome(page, "?failedQuery=creators:completion");
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible();
  // The other card still loads.
  await expect(page.getByRole("list", { name: "Recommended opportunities" })).toBeVisible();

  // Once the read recovers, Retry brings the card back.
  await page.evaluate(() => window.shellFixture.setSession({ failedQuery: "" }));
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(completionRing(page)).toBeVisible();
});

test("arrows update when the row changes width without a window resize", async ({ page }) => {
  // At this width, three cards overflow with the sidebar open and fit once it collapses.
  await page.setViewportSize({ width: 1240, height: 900 });
  await openHome(page, "?feedSize=3");
  const next = page.getByRole("button", { name: "Next opportunities", exact: true });
  await expect(next).toBeEnabled();

  await page.getByRole("button", { name: "Collapse sidebar", exact: true }).click();
  // Move off the sidebar so hovering doesn't peek it open again.
  await page.mouse.move(900, 600);
  await expect(next).toBeDisabled();
});

// One pop-up serves the whole row, so a request still running for one opportunity
// must not change the screen of the next one opened.
test("a claim that finishes after another opportunity opens leaves that pop-up alone", async ({
  page,
}) => {
  await openHome(page);
  await page.getByRole("button", { name: "Claim spot: Bard AI", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Claim spot", exact: true }).click();
  await page.evaluate(() => window.shellFixture.delayNext("assignments:acceptTerms"));
  await page.getByRole("button", { name: "Accept terms & conditions", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Apply: Copilot Workspace", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeEnabled();
  await page.evaluate(() => window.shellFixture.release("assignments:acceptTerms"));

  await expect(page.getByText("You have 1 new assignment!")).toHaveCount(0);
  await expect(dialog).toContainText("Copilot Workspace");
  await expect(dialog.getByRole("button", { name: "Apply", exact: true })).toBeEnabled();
});

test("an application that finishes after another opportunity opens leaves that pop-up alone", async ({
  page,
}) => {
  await openHome(page);
  await page.getByRole("button", { name: "Apply: Copilot Workspace", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Application note" })
    .fill("I make short AI workflow videos.");
  await page.evaluate(() => window.shellFixture.delayNext("applications:create"));
  await page.getByRole("dialog").getByRole("button", { name: "Apply", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Claim spot: Bard AI", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Claim spot", exact: true })).toBeVisible();
  await page.evaluate(() => window.shellFixture.release("applications:create"));

  await expect(page.getByText("Application successfully sent!")).toHaveCount(0);
  await expect(dialog).toContainText("Bard AI");
  await expect(dialog.getByRole("button", { name: "Claim spot", exact: true })).toBeVisible();
});

test("earnings show the total, its change, and cheer the creator on when ahead", async ({
  page,
}) => {
  await openHome(page);
  const card = page.getByRole("region", { name: "Earnings" });
  await expect(card.getByText("Total earnings this month")).toBeVisible();
  await expect(
    card.getByRole("group", { name: "Earnings this month. Use the arrow keys to read values." }),
  ).toBeVisible();
  await expect(card.getByRole("link", { name: "View all earnings" })).toHaveAttribute(
    "href",
    "/earnings",
  );

  // The sample's latest week earned more than the one before.
  await card.getByRole("combobox").click();
  await page.getByRole("option", { name: "This week" }).click();
  await expect(card.getByText("Total earnings this week")).toBeVisible();
  const cheer = card.getByRole("status").filter({ hasText: "Way to go!" });
  await expect(cheer).toHaveText("Way to go! You're making more than you made last week.");
  // $1,400 against $1,250 the week before, read out with its direction.
  await expect(card.getByText("$1,400", { exact: true }).first()).toBeVisible();
  await expect(card.getByText("Up +12% from the previous week")).toBeVisible();
  await cheer.getByRole("button", { name: "Dismiss" }).click();
  await expect(cheer).toHaveCount(0);
});

test("posts show average views and likes and the best earner, with their change", async ({
  page,
}) => {
  await openHome(page);
  const card = page.getByRole("region", { name: "Posts" });
  await expect(card.getByText("Average performance per post, last 30 days")).toBeVisible();
  const views = card.locator('[data-slot="stat-tile"]').filter({ hasText: "Avg. views" });
  await expect(views).toContainText("356,930");
  await expect(views).toContainText("Up +429.3%");
  await expect(
    card.locator('[data-slot="stat-tile"]').filter({ hasText: "Avg. likes" }),
  ).toContainText("19,785");
  const best = card.locator('[data-slot="stat-tile"]').filter({ hasText: "Highest performing" });
  await expect(best).toContainText("$1,211");
  await expect(best).toContainText("Down −47.3%");
  await expect(card.getByText("Data pulled from X. Updates daily.")).toBeVisible();
});

test("without recent posts the posts card says so", async ({ page }) => {
  await openHome(page, "?earnings=empty");
  await expect(
    page
      .getByRole("region", { name: "Posts" })
      .getByText("No posts went live in the last 30 days.", { exact: false }),
  ).toBeVisible();
});

test("the left column runs earnings, posts, then opportunities", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await openHome(page);
  const top = async (name: string) =>
    (await page.getByRole("region", { name, exact: true }).boundingBox())!.y;
  expect(await top("Earnings")).toBeLessThan(await top("Posts"));
  expect(await top("Posts")).toBeLessThan(await top("Opportunities for you"));
});

// Each post tile is narrow beside the right column; a long amount and its tag
// must wrap inside the tile rather than spill past its edge.
test("post stat tags stay inside their tiles at every two-column width", async ({ page }) => {
  for (const width of [1280, 1366, 1512]) {
    await page.setViewportSize({ width, height: 982 });
    await openHome(page, "?earnings=long");
    const tiles = page.getByRole("region", { name: "Posts" }).locator('[data-slot="stat-tile"]');
    await expect(tiles).toHaveCount(3);
    const overflow = await tiles.evaluateAll((elements) =>
      elements.flatMap((tile) => {
        const edge = tile.getBoundingClientRect().right;
        return [...tile.querySelectorAll("*")]
          .filter((child) => child.getBoundingClientRect().right > edge + 0.5)
          .map((child) => child.textContent);
      }),
    );
    expect(overflow, `at ${width}px`).toEqual([]);
  }
});
