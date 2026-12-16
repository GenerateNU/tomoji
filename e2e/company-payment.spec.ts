import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let fixtureDirectory: string;
let bundle: string;
let css: string;

test.beforeAll(() => {
  fixtureDirectory = mkdtempSync(join(tmpdir(), "tomoji-company-payment-"));
  execFileSync("bun", [
    "e2e/fixtures/settings-build.mjs",
    fixtureDirectory,
    "e2e/fixtures/company-payment-entry.tsx",
  ]);
  bundle = readFileSync(join(fixtureDirectory, "company-payment-entry.js"), "utf8");
  css = readFileSync(join(fixtureDirectory, "settings.css"), "utf8");
});

test.afterAll(() => {
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

async function openShell(page: Page, query = "") {
  await page.route("http://shell.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/shell.js")
      await route.fulfill({ contentType: "application/javascript", body: bundle });
    else if (path === "/shell.css") await route.fulfill({ contentType: "text/css", body: css });
    else
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/shell.css"></head><body><div id="root"></div><script type="module" src="/shell.js"></script></body></html>',
      });
  });
  await page.goto(`http://shell.test/${query}`);
  await expect(page.locator("h1")).toHaveText("Company home");
}

test("company admins can open Payment from settings", async ({ page }) => {
  await openShell(page, "?role=company");
  await page.getByRole("button", { name: "Account menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Payment", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Payment", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add card", exact: true })).toBeEnabled();
});

async function openPayment(page: Page, parameters = "") {
  await openShell(page, `?role=company&modal=settings/payment${parameters}`);
  await expect(page.getByRole("heading", { name: "Payment", exact: true })).toBeVisible();
}

test("Checkout preserves the current page, filters, and Payment panel", async ({ page }) => {
  await openPayment(page, "&campaign=sample");
  await page.getByRole("button", { name: "Add card", exact: true }).click();
  await page.waitForURL(/\/stripe-checkout\?/);
  const target = new URL(page.url());
  const returnPath = new URL(target.searchParams.get("returnPath")!, target.origin);
  expect(returnPath.searchParams.get("modal")).toBe("settings/payment");
  expect(returnPath.searchParams.get("campaign")).toBe("sample");
  expect(returnPath.searchParams.has("stripe")).toBe(false);
});

test("return waits for the webhook and updates live", async ({ page }) => {
  await openPayment(page, "&stripe=return");
  await expect(page.getByRole("status")).toContainText("Waiting for Stripe to confirm");
  await expect(page.getByText("Card saved", { exact: true })).toHaveCount(0);
  await page.evaluate(() => window.shellFixture.setSession({ paymentStatus: "ready" }));
  await expect(page.getByRole("heading", { name: "Payment card", exact: true })).toBeVisible();
  await expect(page.getByText(/Waiting for Stripe/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Replace card" })).toBeEnabled();
  await page.getByRole("button", { name: "Close settings", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("members see the status without payment actions", async ({ page }) => {
  await openPayment(page, "&companyRole=member&paymentStatus=ready");
  await expect(page.getByRole("heading", { name: "Payment card", exact: true })).toBeVisible();
  await expect(
    page.getByText("Only a company admin can add or replace the payment card."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Add card|Replace card/ })).toHaveCount(0);
});

test("loading and expired cards have distinct states", async ({ page }) => {
  await openPayment(page, "&paymentStatus=loading");
  await expect(page.getByRole("status")).toContainText("Loading payment settings");
  await expect(page.getByRole("button", { name: "Add card" })).toHaveCount(0);
  await page.evaluate(() => window.shellFixture.setSession({ paymentStatus: "expired" }));
  await expect(page.getByText("Your card expired", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Replace card" })).toBeEnabled();
});

test("Checkout failures can retry and pending requests cannot duplicate", async ({ page }) => {
  await openPayment(page);
  await page.evaluate(() => window.shellFixture.failNext("stripeCustomers:setupPaymentMethod"));
  const connect = page.getByRole("button", { name: "Add card", exact: true });
  await connect.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(connect).toBeEnabled();
  await page.evaluate(() => window.shellFixture.delayNext("stripeCustomers:setupPaymentMethod"));
  await connect.click();
  await expect(page.getByRole("button", { name: "Opening Stripe…" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Account", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Close settings", exact: true })).toBeDisabled();
  await page.evaluate(() => window.shellFixture.release("stripeCustomers:setupPaymentMethod"));
  await page.waitForURL(/\/stripe-checkout\?/);
});

test("canceling Checkout preserves the connected state", async ({ page }) => {
  await openPayment(page, "&stripe=cancel&paymentStatus=ready");
  await expect(
    page.getByRole("status").filter({ hasText: "Payment setup was canceled" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Payment card", exact: true })).toBeVisible();
});

for (const width of [1512, 390]) {
  for (const state of ["missing", "ready"]) {
    test(`Payment ${state} layout at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 982 });
      await openPayment(page, `&paymentStatus=${state}`);
      await expect(
        page.getByRole("button", {
          name: state === "ready" ? "Replace card" : "Add card",
          exact: true,
        }),
      ).toBeInViewport();
      await expect(page.getByRole("button", { name: "Payment", exact: true })).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({
        path: testInfo.outputPath(`company-payment-${state}-${width}.png`),
        fullPage: true,
      });
    });
  }
}

test("leaving for Stripe asks before losing an account draft", async ({ page }) => {
  await openPayment(page);
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Updated company user");
  await page.getByRole("button", { name: "Payment", exact: true }).click();
  await page.getByRole("button", { name: "Add card", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Leave settings?", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(
    "Updated company user",
  );
});

test("a creator cannot open company Payment through the return URL", async ({ page }) => {
  await openShell(page, "?role=creator&modal=settings/payment");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.shellFixture.queries.some(({ name }) => name === "stripeCustomers:me"),
    ),
  ).toBe(false);
});

test("Payment stays in view when resizing from desktop to mobile", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await openPayment(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "Payment", exact: true })).toBeInViewport();
});

test("saved cards show their details and badge", async ({ page }) => {
  await openPayment(page, "&paymentStatus=ready");
  await expect(page.getByText("Visa •••• 4242, expires 12/30", { exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Card saved" })).toBeVisible();
});

test("a cached page restore clears the pending Checkout state", async ({ page }) => {
  // Keep the same document so its pre-redirect state can be restored deterministically.
  await openPayment(page, "&checkout=hash");
  await page.getByRole("button", { name: "Add card", exact: true }).click();
  await expect(page.getByRole("button", { name: "Opening Stripe…" })).toBeDisabled();
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false })),
  );
  await expect(page.getByRole("button", { name: "Opening Stripe…" })).toBeDisabled();
  // Restoring the document from the back-forward cache preserves React state.
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
  );
  await expect(page.getByRole("button", { name: "Add card", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Close settings", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Add card", exact: true }).click();
  expect(
    await page.evaluate(
      () =>
        window.shellFixture.calls.filter(
          ({ name }) => name === "stripeCustomers:setupPaymentMethod",
        ).length,
    ),
  ).toBe(2);
});
