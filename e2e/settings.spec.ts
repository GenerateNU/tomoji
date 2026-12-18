import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let fixtureDirectory: string;
let bundle: string;
let css: string;

const profilePicture = {
  name: "avatar.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
    "base64",
  ),
};

async function choosePhoto(page: Page) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Change photo", exact: true }).click();
  await (await chooser).setFiles(profilePicture);
}

/** Accepts the direct-to-S3 POST the upload makes, and records it. */
async function mockPhotoUploads(page: Page) {
  const posts: string[] = [];
  await page.route("https://uploads.example.test/photo", async (route) => {
    posts.push(route.request().postData() ?? "");
    await route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
  });
  return posts;
}

test.beforeAll(() => {
  fixtureDirectory = mkdtempSync(join(tmpdir(), "tomoji-settings-hifis-"));
  execFileSync("bun", ["e2e/fixtures/settings-build.mjs", fixtureDirectory]);
  bundle = readFileSync(join(fixtureDirectory, "settings-entry.js"), "utf8");
  css = readFileSync(join(fixtureDirectory, "settings.css"), "utf8");
});

test.afterAll(() => {
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

async function openSettings(page: Page, query = "") {
  await page.route("http://settings.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/settings.js") {
      await route.fulfill({ contentType: "application/javascript", body: bundle });
    } else if (path === "/settings.css") {
      await route.fulfill({ contentType: "text/css", body: css });
    } else {
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/settings.css"></head><body><div id="root"></div><script type="module" src="/settings.js"></script></body></html>',
      });
    }
  });
  await page.goto(`http://settings.test/settings${query}`);
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
}

async function expectSelectedIndicator(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const selected = page.getByRole("tab", { selected: true });
  const indicator = page.locator('[data-slot="tabs-list"] > span[aria-hidden="true"]');
  await expect
    .poll(async () => {
      const tab = await selected.boundingBox();
      const underline = await indicator.boundingBox();
      return tab && underline
        ? Math.max(Math.abs(tab.x - underline.x), Math.abs(tab.width - underline.width))
        : Infinity;
    })
    .toBeLessThanOrEqual(1);
}

test("Payment is the default tab and connects Stripe from Settings", async ({ page }) => {
  await openSettings(page);
  await expect(page.getByRole("tab", { name: "Payment", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByText("Connect your Stripe account", { exact: true })).toBeVisible();
  await expect(page.getByText("Stripe connected", { exact: true })).toHaveCount(0);
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await expect(page.getByText("zahra@example.test", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reset password", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.settingsAuthFixture.calls)).toEqual([]);

  // Stripe sends the creator back to Settings when they're done.
  await page.getByRole("tab", { name: "Payment", exact: true }).click();
  await page.getByRole("button", { name: /Connect Stripe/i }).click();
  await page.waitForURL("http://settings.test/stripe-onboarding?returnPath=/settings");
});

test("returning to Payment keeps the Stripe status instead of reloading it", async ({ page }) => {
  await openSettings(page, "?stripeStatus=ready");
  await expect(page.getByText("Stripe connected", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await page.getByRole("tab", { name: "Payment", exact: true }).click();

  // Checked once, right away: the glitch was a brief "Connect" card while the status reloaded.
  expect(await page.getByText("Stripe connected", { exact: true }).isVisible()).toBe(true);
  expect(await page.getByText("Connect your Stripe account", { exact: true }).count()).toBe(0);
});

test("a loading Stripe status shows a placeholder, not the Connect card", async ({ page }) => {
  await openSettings(page, "?stripeStatus=loading");
  await expect(page.getByText("Loading payment settings…", { exact: true })).toBeAttached();
  await expect(page.getByText("Connect your Stripe account", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Connect/i })).toHaveCount(0);
});

test("Payment shows each Stripe account state", async ({ page }) => {
  await openSettings(page, "?stripeStatus=ready");
  await expect(page.getByText("Stripe connected", { exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Connected" })).toBeVisible();

  await openSettings(page, "?stripeStatus=actionRequired");
  await expect(page.getByText("Finish setting up Stripe", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Continue on Stripe/i })).toBeEnabled();

  await openSettings(page, "?stripeStatus=inReview");
  await expect(page.getByText("Stripe is reviewing your account", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Stripe/i })).toHaveCount(0);
});

test("password reset sends the current account email once and shows pending then confirmation", async ({
  page,
}) => {
  await openSettings(page);
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await page.evaluate(() => window.settingsAuthFixture.delayReset());
  await page.getByRole("button", { name: "Reset password", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sending link…", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.settingsAuthFixture.calls)).toEqual([
    { name: "requestPasswordReset", email: "zahra@example.test" },
  ]);
  await page.evaluate(() => window.settingsAuthFixture.releaseReset());
  await expect(page.getByRole("button", { name: "Reset link sent", exact: true })).toBeDisabled();
  await expect(
    page.getByText("Check zahra@example.test for a link to set a new password."),
  ).toBeVisible();
});

test("a failed password reset stays retryable without claiming a link was sent", async ({
  page,
}) => {
  await openSettings(page);
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await page.evaluate(() => window.settingsAuthFixture.failNextReset());
  await page.getByRole("button", { name: "Reset password", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("We couldn't send your reset link");
  await expect(page.getByRole("button", { name: "Reset link sent", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Reset password", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reset link sent", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.settingsAuthFixture.calls)).toHaveLength(2);
});

test("switching tabs retains reset confirmation and changing accounts clears it", async ({
  page,
}) => {
  await openSettings(page);
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Reset password", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reset link sent", exact: true })).toBeDisabled();
  await page.getByRole("tab", { name: "Payment", exact: true }).click();
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reset link sent", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.settingsAuthFixture.calls)).toHaveLength(1);
  await page.evaluate(() => window.settingsFixture.setProfile({ email: "alex@example.test" }));
  await expect(page.getByText("alex@example.test", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reset password", exact: true })).toBeEnabled();
});

test("logout invokes the existing session action", async ({ page }) => {
  await openSettings(page);
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Log out of account", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.settingsAuthFixture.calls))
    .toEqual([{ name: "signOut" }]);
});

test("company accounts cannot access creator Settings", async ({ page }) => {
  await openSettings(page, "?role=company");
  await expect(
    page.getByText("Profile settings are currently available for creator accounts."),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Payment" })).toHaveCount(0);
  expect(await page.evaluate(() => window.settingsFixture.queries)).toEqual([
    { name: "users:me", args: {} },
    { name: "companies:me", args: {} },
  ]);
  expect(await page.evaluate(() => window.settingsAuthFixture.calls)).toEqual([]);
});

test("operators get account settings in place of the creator tabs", async ({ page }) => {
  await openSettings(page, "?role=operator");
  await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(
    "Zahra Wibisana",
  );
  await expect(page.getByText("zahra@example.test", { exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Payment" })).toHaveCount(0);
  await expect(
    page.getByText("Profile settings are currently available for creator accounts."),
  ).toHaveCount(0);
  // Operators have no creator row, so nothing creator-only may be read for them.
  expect(await page.evaluate(() => window.settingsFixture.queries)).toEqual([
    { name: "users:me", args: {} },
  ]);
});

test("an operator renames their account", async ({ page }) => {
  await openSettings(page, "?role=operator");
  const save = page.getByRole("button", { name: "Save changes", exact: true });
  // The save bar only appears once something actually changed.
  await expect(save).toHaveCount(0);
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Zahra Putri");
  await save.click();
  await expect
    .poll(() => page.evaluate(() => window.settingsFixture.calls))
    .toEqual([{ name: "users:updateMe", args: { name: "Zahra Putri" } }]);
  await expect(page.getByText("Profile updated.")).toBeVisible();
  await expect(save).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Zahra Putri");
});

test("a rename in flight does not discard what is typed after it", async ({ page }) => {
  await openSettings(page, "?role=operator");
  const field = page.getByRole("textbox", { name: "Name", exact: true });
  await page.evaluate(() => window.settingsFixture.delayNext("users:updateMe"));
  await field.fill("Zahra Putri");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("button", { name: "Saving…", exact: true })).toBeVisible();
  await field.fill("Zahra New");
  await page.evaluate(() => window.settingsFixture.release("users:updateMe"));
  await expect(page.getByText("Profile updated.")).toBeVisible();
  // The save landed, but the newer edit is still the operator's to save.
  await expect(field).toHaveValue("Zahra New");
  await expect(page.getByRole("button", { name: "Save changes", exact: true })).toBeEnabled();
});

test("a rename that fails keeps the draft and explains", async ({ page }) => {
  await openSettings(page, "?role=operator");
  await page.evaluate(() => window.settingsFixture.failNext("users:updateMe"));
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Zahra Putri");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Something went wrong. Try again.");
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Zahra Putri");
  await expect(page.getByRole("button", { name: "Save changes", exact: true })).toBeEnabled();
});

test("an operator changes their photo", async ({ page }) => {
  await openSettings(page, "?role=operator");
  const posts = await mockPhotoUploads(page);
  await choosePhoto(page);
  await expect(page.getByText("Photo updated.")).toBeVisible();
  expect(posts).toHaveLength(1);
  // Reserved, completed, then read back as the saved picture.
  await expect
    .poll(() => page.evaluate(() => window.settingsFixture.calls.map(({ name }) => name)))
    .toEqual(["media:requestUpload", "media:completeUpload", "media:getProfilePicture"]);
});

test("an operator resets their password and logs out", async ({ page }) => {
  await openSettings(page, "?role=operator");
  await page.getByRole("button", { name: "Reset password", exact: true }).click();
  await expect(page.getByRole("button", { name: "Reset link sent", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Log out of account", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.settingsAuthFixture.calls))
    .toEqual([{ name: "requestPasswordReset", email: "zahra@example.test" }, { name: "signOut" }]);
});

test("loading and unsynced accounts do not invoke creator services", async ({ page }) => {
  await openSettings(page, "?account=loading");
  await expect(page.getByText("Loading settings…", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.settingsFixture.queries)).toEqual([
    { name: "users:me", args: {} },
  ]);
  await page.evaluate(() =>
    window.settingsFixture.setSession({ userLoading: false, synced: false }),
  );
  await expect(
    page.getByText(
      "We’re finishing setting up your account. Your settings will appear here shortly.",
    ),
  ).toBeVisible();
  await page.evaluate(() => window.settingsFixture.setSession({ synced: true }));
  await expect(page.getByRole("tab", { name: "Payment" })).toBeVisible();
});

test("signed-out Settings asks for sign-in without loading private data", async ({ page }) => {
  await openSettings(page, "?auth=signed-out");
  await expect(page.getByRole("link", { name: "sign in", exact: true })).toHaveAttribute(
    "href",
    "/login?next=%2Fsettings",
  );
  expect(await page.evaluate(() => window.settingsFixture.queries)).toEqual([]);
});

test("Settings tabs work by keyboard and Payment and General fit desktop and mobile", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await openSettings(page);
  await expectSelectedIndicator(page);
  await page.screenshot({
    path: testInfo.outputPath("settings-payment-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("tab", { name: "Payment", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "General", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expectSelectedIndicator(page);
  await page.screenshot({
    path: testInfo.outputPath("settings-general-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() =>
    window.settingsFixture.setProfile({
      email: "a-very-long-email-address-for-a-creator-with-several-names@example.test",
    }),
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await expectSelectedIndicator(page);
  await page.screenshot({
    path: testInfo.outputPath("settings-general-mobile.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("tab", { name: "Payment", exact: true }).click();
  await expectSelectedIndicator(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({
    path: testInfo.outputPath("settings-payment-mobile.png"),
    fullPage: true,
    animations: "disabled",
  });
});

async function openInvitations(page: Page) {
  await openSettings(page, "?role=operator");
  await page.getByRole("tab", { name: "Invitations", exact: true }).click();
}

test("operators see pending creator invitations", async ({ page }) => {
  await openInvitations(page);
  const table = page.getByRole("table", { name: "Pending invitations" });
  await expect(table.getByRole("row")).toHaveCount(3); // header plus two invitations
  await expect(table.getByRole("cell", { name: "nadia@example.test" })).toBeVisible();
  // WorkOS sends no event when an invitation lapses, so the row stays and is marked.
  await expect(
    table.getByRole("row", { name: /lapsed@example.test/ }).getByText("Expired"),
  ).toBeVisible();
  await expect(
    table.getByRole("row", { name: /nadia@example.test/ }).getByText("Pending"),
  ).toBeVisible();
});

test("company user invitations name the company they join", async ({ page }) => {
  await openInvitations(page);
  await page.getByRole("radio", { name: "Company users", exact: true }).click();
  const table = page.getByRole("table", { name: "Pending invitations" });
  await expect(table.getByRole("row")).toHaveCount(2);
  await expect(table.getByText("Acme Tools", { exact: true })).toBeVisible();
  // The kind is a server argument, so the creator invitations are not merely hidden.
  await expect(table.getByRole("cell", { name: /nadia@example.test/ })).toHaveCount(0);
  await expect(table.getByRole("cell", { name: /lapsed@example.test/ })).toHaveCount(0);
});

test("revoking an invitation asks first, then removes it", async ({ page }) => {
  await openInvitations(page);
  const table = page.getByRole("table", { name: "Pending invitations" });
  await table
    .getByRole("row", { name: /nadia@example.test/ })
    .getByRole("button", { name: "Revoke", exact: true })
    .click();
  await expect(page.getByText("nadia@example.test will no longer be able to join")).toBeVisible();
  await page.getByRole("button", { name: "Revoke invitation", exact: true }).click();
  await expect(table.getByRole("row", { name: /nadia@example.test/ })).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.settingsFixture.calls))
    .toEqual([{ name: "invites:revoke", args: { inviteId: "invite-1" } }]);
});

test("a revoke that fails leaves the invitation in place", async ({ page }) => {
  await openInvitations(page);
  await page.evaluate(() => window.settingsFixture.failNext("invites:revoke"));
  const table = page.getByRole("table", { name: "Pending invitations" });
  await table
    .getByRole("row", { name: /nadia@example.test/ })
    .getByRole("button", { name: "Revoke", exact: true })
    .click();
  await page.getByRole("button", { name: "Revoke invitation", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(table.getByRole("row", { name: /nadia@example.test/ })).toHaveCount(1);
});

test("an operator invites a creator from the invitations tab", async ({ page }) => {
  await openInvitations(page);
  await page.getByRole("button", { name: "Invite creator", exact: true }).click();
  const modal = page.getByRole("dialog");
  await expect(modal.getByRole("heading", { name: "Invite a creator" })).toBeVisible();
  await modal.getByLabel("Email").fill("wren@example.test");
  await modal.getByRole("button", { name: "Send invitation", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.settingsFixture.calls))
    .toEqual([{ name: "invites:inviteCreator", args: { email: "wren@example.test" } }]);
  // The list is the same reactive query, so the new invitation shows up in it.
  await expect(
    page
      .getByRole("table", { name: "Pending invitations" })
      .getByRole("cell", { name: /wren@example.test/ }),
  ).toBeVisible();
});

test("the invite button follows the kind being viewed", async ({ page }) => {
  await openInvitations(page);
  await page.getByRole("radio", { name: "Company users", exact: true }).click();
  await page.getByRole("button", { name: "Invite company user", exact: true }).click();
  const modal = page.getByRole("dialog");
  await expect(modal.getByRole("heading", { name: "Invite a company user" })).toBeVisible();
  await expect(modal.getByLabel("Company")).toBeVisible();
});

test("operator invitations are listed and sent from the same tab", async ({ page }) => {
  await openInvitations(page);
  await page.getByRole("radio", { name: "Operators", exact: true }).click();
  const table = page.getByRole("table", { name: "Pending invitations" });
  await expect(table.getByRole("cell", { name: /kai@ohani.test/ })).toBeVisible();
  await expect(table.getByRole("cell", { name: /nadia@example.test/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Invite operator", exact: true }).click();
  const modal = page.getByRole("dialog");
  await expect(modal.getByRole("heading", { name: "Invite an operator" })).toBeVisible();
  await modal.getByLabel("Email").fill("sora@ohani.test");
  await modal.getByRole("button", { name: "Send invitation", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.settingsFixture.calls))
    .toEqual([{ name: "invites:inviteOperator", args: { email: "sora@ohani.test" } }]);
  await expect(table.getByRole("cell", { name: /sora@ohani.test/ })).toBeVisible();
});

test("no pending invitations says so for the kind being viewed", async ({ page }) => {
  await openInvitations(page);
  await page.evaluate(() => window.settingsFixture.setInvites([]));
  await expect(page.getByText("No creator invitations are pending.")).toBeVisible();
  await page.getByRole("radio", { name: "Company users", exact: true }).click();
  await expect(page.getByText("No company user invitations are pending.")).toBeVisible();
  await page.getByRole("radio", { name: "Operators", exact: true }).click();
  await expect(page.getByText("No operator invitations are pending.")).toBeVisible();
});

test("operator settings fit desktop and mobile", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await openSettings(page, "?role=operator");
  await expect(page.getByRole("heading", { name: "Account", exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("settings-operator-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("tab", { name: "Invitations", exact: true }).click();
  await expect(page.getByRole("table", { name: "Pending invitations" })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("settings-operator-invitations-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({
    path: testInfo.outputPath("settings-operator-invitations-mobile.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("tab", { name: "Account", exact: true }).click();
  await page.screenshot({
    path: testInfo.outputPath("settings-operator-mobile.png"),
    fullPage: true,
    animations: "disabled",
  });
});

test("signed-out visitors to the actual Settings route land on log in", async ({ page }) => {
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/login\?next=%2Fsettings$/);
  await expect(page.getByRole("heading", { name: "Welcome back!" })).toBeVisible();
});
