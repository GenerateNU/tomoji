import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let fixtureDirectory: string;
let bundle: string;

test.beforeAll(() => {
  fixtureDirectory = mkdtempSync(join(tmpdir(), "tomoji-session-expiry-"));
  execFileSync("bun", ["e2e/fixtures/session-expiry-build.mjs", fixtureDirectory]);
  bundle = readFileSync(join(fixtureDirectory, "session-expiry-entry.js"), "utf8");
});

test.afterAll(() => {
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

const PAGE = "http://session.test/campaigns?application=abc";

/**
 * Opens a signed-in page. `logins` records each load of /login; `pageLoads`
 * counts loads of the page itself, so a reload shows up as a second one.
 */
async function openSignedInPage(page: Page) {
  const loads = { logins: [] as string[], pageLoads: 0 };
  await page.route("http://session.test/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/fixture.js") {
      await route.fulfill({ contentType: "application/javascript", body: bundle });
    } else if (url.pathname === "/login") {
      loads.logins.push(url.search);
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><body><h1>Log in</h1></body></html>',
      });
    } else {
      loads.pageLoads += 1;
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
      });
    }
  });
  await page.goto(PAGE);
  await expect(page.getByText("Convex: signed in")).toBeVisible();
  await expect(page.getByText("Session: active")).toBeVisible();
  return loads;
}

test("a session WorkOS won't refresh sends the user to log in, set to come back", async ({
  page,
}) => {
  const loads = await openSignedInPage(page);
  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("ended"));
  // Several subscriptions can see the expiry at once; only one redirect should start.
  await page.evaluate(() =>
    Promise.all([window.sessionFixture.expire(), window.sessionFixture.expire()]),
  );

  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("next")).toBe("/campaigns?application=abc");
  expect(loads.logins).toHaveLength(1);
});

test("a rate-limited refresh waits instead of sending the user to log in", async ({ page }) => {
  const loads = await openSignedInPage(page);
  // AuthKit reports a 429 with the same message as a session WorkOS refused.
  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("ended"));
  await page.evaluate(() => window.sessionFixture.server.setRetry("rate-limited"));
  await page.evaluate(() => window.sessionFixture.expire());

  await expect(page.getByText("Session: reconnecting")).toBeVisible();
  expect(page.url()).toBe(PAGE);
  expect(loads).toEqual({ logins: [], pageLoads: 1 });
});

test("a refresh the server can complete keeps the session going", async ({ page }) => {
  const loads = await openSignedInPage(page);
  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("ended"));
  // The trouble passed between AuthKit's attempt and the server's retry.
  await page.evaluate(() => window.sessionFixture.server.setRetry("ok"));
  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("ok"));
  await page.evaluate(() => window.sessionFixture.expire());

  await expect(page.getByText("Session: active")).toBeVisible();
  await expect(page.getByText("Convex: signed in")).toBeVisible();
  expect(loads).toEqual({ logins: [], pageLoads: 1 });
});

test("going offline waits and reconnects without signing out", async ({ page, context }) => {
  const loads = await openSignedInPage(page);
  await context.setOffline(true);
  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("offline"));
  await page.evaluate(() => window.sessionFixture.expire());

  await expect(page.getByText("Session: reconnecting")).toBeVisible();
  expect(page.url()).toBe(PAGE);

  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("ok"));
  await context.setOffline(false);

  await expect(page.getByText("Convex: signed in")).toBeVisible();
  await expect(page.getByText("Session: active")).toBeVisible();
  expect(page.url()).toBe(PAGE);
  expect(loads).toEqual({ logins: [], pageLoads: 1 });
});

test("staying offline keeps waiting and never reloads the page", async ({ page, context }) => {
  await page.clock.install();
  const loads = await openSignedInPage(page);
  await context.setOffline(true);
  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("offline"));
  await page.evaluate(() => window.sessionFixture.expire());

  await expect(page.getByText("Session: reconnecting")).toBeVisible();
  // More retries than MAX_ONLINE_FAILURES, one timer at a time: React sets up
  // each retry's timer after the previous one fails.
  for (let retry = 0; retry < 5; retry += 1) {
    const calls = await page.evaluate(() => window.sessionFixture.authkit.refreshCalls);
    await page.clock.runFor(30_000);
    await expect
      .poll(() => page.evaluate(() => window.sessionFixture.authkit.refreshCalls))
      .toBeGreaterThan(calls);
  }
  await expect(page.getByText("Session: reconnecting")).toBeVisible();
  expect(loads).toEqual({ logins: [], pageLoads: 1 });
});

test("a refresh failing while online is retried on a timer and recovers", async ({ page }) => {
  await page.clock.install();
  const loads = await openSignedInPage(page);
  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("stale-deploy"));
  await page.evaluate(() => window.sessionFixture.expire());
  await expect(page.getByText("Session: reconnecting")).toBeVisible();

  const calls = await page.evaluate(() => window.sessionFixture.authkit.refreshCalls);
  await page.clock.runFor(30_000);
  await expect
    .poll(() => page.evaluate(() => window.sessionFixture.authkit.refreshCalls))
    .toBeGreaterThan(calls);
  await expect(page.getByText("Session: reconnecting")).toBeVisible();

  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("ok"));
  await page.clock.runFor(30_000);
  await expect(page.getByText("Session: active")).toBeVisible();
  expect(loads).toEqual({ logins: [], pageLoads: 1 });
});

test("refreshes that keep failing while online reload the page instead of hanging", async ({
  page,
}) => {
  // After a deploy, an open tab's AuthKit refresh fails until the page loads the new code.
  await page.clock.install();
  const loads = await openSignedInPage(page);
  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("stale-deploy"));
  // A failure seen by several callers at once counts once.
  await page.evaluate(() =>
    Promise.all([window.sessionFixture.expire(), window.sessionFixture.expire()]),
  );
  await expect(page.getByText("Session: reconnecting")).toBeVisible();

  await page.clock.runFor(30_000);
  await expect
    .poll(() => page.evaluate(() => window.sessionFixture.authkit.refreshCalls))
    .toBeGreaterThanOrEqual(2);
  expect(loads.pageLoads).toBe(1);

  await page.clock.runFor(30_000);
  await expect.poll(() => loads.pageLoads).toBe(2);
  // The reloaded page starts fresh, signed in.
  await expect(page.getByText("Convex: signed in")).toBeVisible();
  expect(loads.logins).toEqual([]);
});
