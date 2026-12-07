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

/** Opens a signed-in page and counts how many times the browser loads /login. */
async function openSignedInPage(page: Page) {
  const logins: string[] = [];
  await page.route("http://session.test/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/fixture.js") {
      await route.fulfill({ contentType: "application/javascript", body: bundle });
    } else if (url.pathname === "/login") {
      logins.push(url.search);
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><body><h1>Log in</h1></body></html>',
      });
    } else {
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
      });
    }
  });
  await page.goto(PAGE);
  await expect(page.getByText("Convex: signed in")).toBeVisible();
  await expect(page.getByText("Session: active")).toBeVisible();
  return logins;
}

test("a session WorkOS won't refresh sends the user to log in, set to come back", async ({
  page,
}) => {
  const logins = await openSignedInPage(page);
  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("ended"));
  // Several subscriptions can see the expiry at once; only one redirect should start.
  await page.evaluate(() =>
    Promise.all([window.sessionFixture.expire(), window.sessionFixture.expire()]),
  );

  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("next")).toBe("/campaigns?application=abc");
  expect(logins).toHaveLength(1);
});

test("a refresh that can't reach the server waits and reconnects without signing out", async ({
  page,
}) => {
  const logins = await openSignedInPage(page);
  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("offline"));
  await page.evaluate(() => window.sessionFixture.expire());

  await expect(page.getByText("Session: reconnecting")).toBeVisible();
  expect(page.url()).toBe(PAGE);

  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("ok"));
  await page.evaluate(() => window.dispatchEvent(new Event("online")));

  await expect(page.getByText("Convex: signed in")).toBeVisible();
  await expect(page.getByText("Session: active")).toBeVisible();
  expect(page.url()).toBe(PAGE);
  expect(logins).toHaveLength(0);
});

test("an unreachable refresh is retried on a timer too", async ({ page }) => {
  await page.clock.install();
  await openSignedInPage(page);
  await page.evaluate(() => window.sessionFixture.authkit.setRefresh("offline"));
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
});
