import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let directory: string;
let bundle: string;
let css: string;
test.beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tomoji-verification-"));
  execFileSync("bun", ["e2e/fixtures/verification-build.mjs", directory]);
  bundle = readFileSync(join(directory, "verification-entry.js"), "utf8");
  css = readFileSync(join(directory, "verification.css"), "utf8");
});
test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

async function openVerification(page: Page, role: "company" | "creator") {
  await page.route("http://verification.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/app.js")
      await route.fulfill({ contentType: "application/javascript", body: bundle });
    else if (path === "/app.css") await route.fulfill({ contentType: "text/css", body: css });
    else if (path === "/onboarding/onboarding.png")
      await route.fulfill({
        contentType: "image/png",
        body: readFileSync("public/onboarding/onboarding.png"),
      });
    else
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>',
      });
  });
  await page.goto(`http://verification.test/?role=${role}`);
}

for (const role of ["company", "creator"] as const) {
  test(`${role} preserves its code through verification and session refresh`, async ({ page }) => {
    await openVerification(page, role);
    const code = page.getByRole("textbox", { name: "Code", exact: true });
    const submit = page.getByRole("button", { name: "Verify email", exact: true });
    await code.fill("012345");
    await submit.click();
    await expect(submit).toBeDisabled();
    await expect(code).toBeDisabled();
    await expect(code).toHaveValue("012345");
    await expect
      .poll(() => page.evaluate(() => window.verificationFixture.submittedCode))
      .toBe("012345");
    await page.getByRole("button", { name: "Accept code (fixture)", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.verificationFixture.refreshing)).toBe(true);
    await expect(code).toHaveValue("012345");
    await expect(submit).toBeDisabled();
    await expect(code).toBeDisabled();
    await page
      .getByRole("button", { name: "Finish session refresh (fixture)", exact: true })
      .click();
    await expect
      .poll(() => page.evaluate(() => window.verificationFixture.destinations))
      .toEqual([role === "company" ? "/onboarding/company/preparing" : "/onboarding/connect-x"]);
  });

  test(`${role} can correct an invalid code and retry without a blank field`, async ({ page }) => {
    await openVerification(page, role);
    const code = page.getByRole("textbox", { name: "Code", exact: true });
    await code.fill("111111");
    await page.getByRole("button", { name: "Verify email", exact: true }).click();
    await page.getByRole("button", { name: "Reject code (fixture)", exact: true }).click();
    await expect(code).toHaveValue("111111");
    await expect(code).toHaveAttribute("aria-invalid", "true");
    await code.fill("012345");
    await expect(code).not.toHaveAttribute("aria-invalid", "true");
    await page.getByRole("button", { name: "Verify email", exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => window.verificationFixture.submittedCode))
      .toBe("012345");
  });
}

test("empty and expired verification attempts stay recoverable", async ({ page }) => {
  await openVerification(page, "creator");
  const code = page.getByRole("textbox", { name: "Code", exact: true });
  const submit = page.getByRole("button", { name: "Verify email", exact: true });
  await submit.click();
  await expect(page.getByText("Enter the code from your email", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.verificationFixture.verifying)).toBe(false);
  await code.fill("012345");
  await submit.click();
  await page.getByRole("button", { name: "Expire sign-in (fixture)", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Your sign-in expired.");
  await expect(code).toHaveValue("012345");
  await expect(code).toBeEnabled();
  await expect(submit).toBeEnabled();
  await expect(page.getByRole("link", { name: "Log in again", exact: true })).toHaveAttribute(
    "href",
    "/login",
  );
});
