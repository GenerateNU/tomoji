import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let fixtureDirectory: string;
let bundle: string;
let css: string;

test.beforeAll(() => {
  fixtureDirectory = mkdtempSync(join(tmpdir(), "tomoji-onboarding-"));
  execFileSync("bun", ["e2e/fixtures/onboarding-build.mjs", fixtureDirectory]);
  bundle = readFileSync(join(fixtureDirectory, "onboarding-entry.js"), "utf8");
  css = readFileSync(join(fixtureDirectory, "onboarding.css"), "utf8");
});
test.afterAll(() => {
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

/** Renders one onboarding step with the real components and stubbed services. */
async function openStep(page: Page, slug: string, extra = "") {
  await page.route("http://onboarding.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/fixture.js")
      await route.fulfill({ contentType: "application/javascript", body: bundle });
    else if (path === "/fixture.css") await route.fulfill({ contentType: "text/css", body: css });
    // The artwork is supplied by the app, not the fixture.
    else if (path.endsWith(".webp")) await route.fulfill({ status: 204 });
    else if (path.endsWith(".png")) await route.fulfill({ path: join("public", path) });
    else
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
      });
  });
  await page.goto(`http://onboarding.test/?slug=${slug}${extra}`);
}

/** Types a `MM/DD/YYYY` date into the date of birth's month, day, and year inputs. */
async function fillBirthdate(page: Page, value: string) {
  const [month, day, year] = value.split("/");
  await page.getByRole("textbox", { name: "Month" }).fill(month);
  await page.getByRole("textbox", { name: "Day" }).fill(day);
  await page.getByRole("textbox", { name: "Year" }).fill(year);
}

test("the company hand-off screen fits the window without scrolling", async ({ page }) => {
  for (const size of [
    { width: 1470, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await openStep(page, "getting-ready");
    await expect(page.getByRole("heading", { name: /Hang tight/ })).toBeVisible();
    await page.waitForLoadState("load");
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(size.height);
  }
});

test("the first step offers connecting X and skipping ahead", async ({ page }) => {
  await openStep(page, "connect-x");

  await expect(
    page.getByRole("heading", { name: "Connect your X account to Ohani" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Skip for now" }).click();

  expect(await page.evaluate(() => window.onboardingFixture.pushes)).toEqual([
    "/onboarding/basic-info",
  ]);
});

test("an empty basic info step reports every field and saves nothing", async ({ page }) => {
  await openStep(page, "basic-info");

  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByText("Enter your date of birth as MM/DD/YYYY")).toBeVisible();
  await expect(page.getByText("Country required")).toBeVisible();
  await expect(page.getByText("Select at least one language")).toBeVisible();
  expect(await page.evaluate(() => window.onboardingFixture.calls)).toEqual([]);
});

test("correcting a field clears its own message", async ({ page }) => {
  await openStep(page, "basic-info");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Enter your date of birth as MM/DD/YYYY")).toBeVisible();

  await fillBirthdate(page, "09/10/2004");

  await expect(page.getByText("Enter your date of birth as MM/DD/YYYY")).toHaveCount(0);
  await expect(page.getByText("Country required")).toBeVisible();
});

test("an incorrect date is flagged on leaving the field, before Continue", async ({ page }) => {
  await openStep(page, "basic-info");
  await fillBirthdate(page, "09/10/2020");
  await expect(page.getByRole("alert")).toHaveCount(0);

  await page.keyboard.press("Tab");

  await expect(page.getByRole("alert")).toHaveText(/You must be at least/);
});

test("the preview fills in as the creator types", async ({ page }, testInfo) => {
  await openStep(page, "basic-info");
  const preview = page.getByRole("article", { name: "Profile preview" });
  await expect(preview.getByText("Zahra Wibisana")).toBeVisible();

  await fillBirthdate(page, "09/10/2004");
  await page.getByText("Select country", { exact: true }).click();
  await page.getByRole("option", { name: "United States" }).click();

  await expect(preview.getByText("United States")).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("onboarding-basic-info.png"),
    fullPage: true,
  });
});

test("saving basic info sends the date as a timestamp and moves on", async ({ page }) => {
  await openStep(page, "basic-info");
  await fillBirthdate(page, "09/10/2004");
  await page.getByText("Select country", { exact: true }).click();
  await page.getByRole("option", { name: "United States" }).click();
  await page.getByText("Select one or more languages").click();
  await page.getByRole("checkbox", { name: "English" }).click();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Continue" }).click();

  expect(await page.evaluate(() => window.onboardingFixture.calls)).toEqual([
    {
      name: "creators:update",
      args: {
        dateOfBirth: Date.UTC(2004, 8, 10),
        countryOfResidence: "US",
        languages: ["english"],
      },
    },
  ]);
  expect(await page.evaluate(() => window.onboardingFixture.pushes)).toEqual([
    "/onboarding/content",
  ]);
});

test("required onboarding fields are marked and optional ones are not", async ({ page }) => {
  // The marker is aria-hidden, so it is not in any accessible name. Reading the
  // label elements is the only way to see what a creator actually sees.
  await openStep(page, "basic-info");
  await expect(page.locator("label")).toHaveText([
    "Date of birth*",
    "Country of residence*",
    "Languages*",
  ]);

  await openStep(page, "content");
  await expect(page.locator("label")).toHaveText([
    "Niches*",
    "Skills*",
    "How many followers do you have on X?*",
  ]);

  // Every portfolio link is optional, so none of them carry a marker.
  await openStep(page, "portfolio");
  await expect(page.locator("label")).toHaveText(["GitHub Profile", "LinkedIn Profile"]);
});

test("an empty content step reports every selection", async ({ page }) => {
  await openStep(page, "content");

  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByText("Select at least one niche")).toBeVisible();
  await expect(page.getByText("Select at least one skill")).toBeVisible();
  await expect(page.getByText("Select your follower range")).toBeVisible();
  // Nothing was saved, so a half-filled step cannot move on.
  expect(await page.evaluate(() => window.onboardingFixture.calls)).toEqual([]);
  expect(await page.evaluate(() => window.onboardingFixture.pushes)).toEqual([]);
});

test("the preview shows the follower range as soon as it is chosen", async ({ page }) => {
  await openStep(page, "content");
  const preview = page.getByRole("article", { name: "Profile preview" });
  await expect(preview.getByText(/followers/)).toHaveCount(0);

  await page.getByRole("combobox", { name: "How many followers do you have on X?" }).click();
  await page.getByRole("option", { name: "10K–50K" }).click();

  // The range reads as a sentence, not a bare number: the preview's icons are
  // decorative, so "10K–50K" on its own would say nothing to a screen reader.
  await expect(preview.getByText("10K–50K followers")).toBeVisible();
});

test("the content step saves the follower range alongside niches and skills", async ({ page }) => {
  await openStep(page, "content");
  await page.getByRole("combobox", { name: "Niches", exact: true }).click();
  await page.getByRole("checkbox", { name: "Generative AI & LLMs" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("combobox", { name: "Skills", exact: true }).click();
  await page.getByRole("checkbox", { name: "Python" }).click();
  await page.keyboard.press("Escape");

  await page.getByRole("combobox", { name: "How many followers do you have on X?" }).click();
  await page.getByRole("option", { name: "10K–50K" }).click();
  await page.getByRole("button", { name: "Continue" }).click();

  expect(await page.evaluate(() => window.onboardingFixture.calls)).toEqual([
    {
      name: "creators:update",
      args: { niches: ["generative-ai"], skills: ["python"], followerRange: "10k-50k" },
    },
  ]);
  expect(await page.evaluate(() => window.onboardingFixture.pushes)).toEqual([
    "/onboarding/portfolio",
  ]);
});

test("a portfolio link that isn't a URL blocks the save", async ({ page }) => {
  await openStep(page, "portfolio");
  await page.getByRole("button", { name: "Add link" }).click();
  await page.getByLabel("Link 1", { exact: true }).fill("zahra design");

  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByText("Enter a valid URL")).toBeVisible();
  expect(await page.evaluate(() => window.onboardingFixture.calls)).toEqual([]);
});

test("finishing stores normalized links and completes onboarding", async ({ page }) => {
  await openStep(page, "portfolio");
  await page.getByLabel("GitHub Profile").fill("github.com/zahra");
  await page.getByRole("button", { name: "Add link" }).click();
  await page.getByLabel("Link 1", { exact: true }).fill("zahra.design");

  await page.getByRole("button", { name: "Continue" }).click();

  const calls = await page.evaluate(() => window.onboardingFixture.calls);
  expect(calls).toEqual([
    {
      name: "creators:update",
      args: {
        githubLink: "https://github.com/zahra",
        linkedinLink: null,
        additionalLinks: ["https://zahra.design/"],
      },
    },
    { name: "creators:completeOnboarding", args: {} },
  ]);
  expect(await page.evaluate(() => window.onboardingFixture.pushes)).toContain("/onboarding/ready");
});

test("onboarding selections collapse at rest and expand for keyboard removal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openStep(page, "content");
  const niches = page.getByRole("combobox", { name: "Niches", exact: true });
  await niches.click();
  const labels = [
    "Backend Development",
    "Generative AI & LLMs",
    "UI / UX Design",
    "Product Management",
  ];
  for (const label of labels) {
    await page.getByRole("checkbox", { name: label, exact: true }).click();
  }
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).focus();
  await expect(niches.getByText(/^\+\d+$/)).toBeVisible();

  await niches.focus();
  await expect(niches.getByText(/^\+\d+$/)).toHaveCount(0);
  for (const label of labels) {
    await expect(
      niches.getByRole("button", { name: `Remove ${label}`, exact: true }),
    ).toBeInViewport();
  }
  await niches.getByRole("button", { name: "Remove Backend Development", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(
    niches.getByRole("button", { name: "Remove Generative AI & LLMs", exact: true }),
  ).toBeFocused();
  expect(await page.evaluate(() => window.onboardingFixture.calls)).toEqual([]);
});

/** A 1×1 PNG, enough for the picker and the object-URL preview. */
const PIXEL = {
  name: "banner.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
};

for (const size of [
  { name: "phone", width: 390, height: 844 },
  { name: "desktop", width: 1470, height: 900 },
]) {
  test(`a company can upload its banner and logo on a ${size.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize(size);
    await openStep(page, "company-profile-photo", "&role=company");

    await expect(page.getByText("2/2", { exact: true })).toBeVisible();
    const banner = page.getByRole("button", { name: "Upload banner", exact: true });
    const logo = page.getByRole("button", { name: "Upload company logo", exact: true });
    // One copy of the preview at a time, whichever fits the width.
    await expect(banner).toHaveCount(1);
    await expect(banner).toBeVisible();
    await expect(logo).toHaveCount(1);
    await expect(logo).toBeVisible();
    await expect(page.getByRole("button", { name: "Later" })).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`onboarding-profile-photo-${size.name}.png`),
      fullPage: true,
    });

    const chooser = page.waitForEvent("filechooser");
    await banner.click();
    await (await chooser).setFiles(PIXEL);

    await expect(page.getByRole("button", { name: "Replace banner", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
    expect(
      (await page.evaluate(() => window.onboardingFixture.calls)).map((call) => call.name),
    ).toEqual(["media:requestUpload", "media:completeUpload"]);
  });
}

test("the company description step matches the design and saves", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1470, height: 900 });
  await openStep(page, "company-description", "&role=company");

  await expect(page.getByText("1/2", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Give us more details" })).toBeVisible();
  await expect(page.getByText(/connect you with the right creators/)).toHaveCount(0);
  await expect(page.getByLabel("Link your website")).toHaveAttribute(
    "placeholder",
    "www.yourdomain.com",
  );
  const description = page.getByLabel(/Describe your company/);
  await expect(description).toHaveAttribute("placeholder", "Who are you? What are you building?");
  // The first step: Back is shown but has nowhere to go.
  await expect(page.getByRole("button", { name: "Back" })).toBeDisabled();
  // The empty preview shows what each box will hold.
  await expect(page.getByText("www.yourdomain.com", { exact: true })).toBeVisible();
  await expect(page.getByText("Who you are and what you’re building.")).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("onboarding-company-description-desktop.png"),
    fullPage: true,
  });

  await description.fill("We build robots.");
  await expect(page.getByRole("article", { name: "Profile preview" })).toContainText(
    "We build robots.",
  );
  await page.getByRole("button", { name: "Continue" }).click();

  await expect
    .poll(() => page.evaluate(() => window.onboardingFixture.pushes))
    .toEqual(["/onboarding/company/profile-photo"]);
});

test("finishing company onboarding says you're all set, then goes home", async ({ page }) => {
  await page.clock.install();
  await openStep(page, "company-profile-photo", "&role=company");

  await page.getByRole("button", { name: "Later" }).click();

  await expect(page.getByRole("heading", { name: /Welcome Zahra, you.re all set!/ })).toBeVisible();
  expect(
    (await page.evaluate(() => window.onboardingFixture.calls)).map((call) => call.name),
  ).toEqual(["companies:completeOnboarding"]);
  expect(await page.evaluate(() => window.onboardingFixture.pushes)).toEqual([]);

  // It moves on by itself after five seconds.
  await page.clock.runFor(5_000);
  await expect.poll(() => page.evaluate(() => window.onboardingFixture.pushes)).toEqual(["/"]);
});

test("Let's go leaves the all set screen at once", async ({ page }) => {
  await openStep(page, "company-profile-photo", "&role=company");
  await page.getByRole("button", { name: "Later" }).click();

  await page.getByRole("button", { name: /Let.s go/ }).click();

  await expect.poll(() => page.evaluate(() => window.onboardingFixture.pushes)).toEqual(["/"]);
});

test("captures the responsive onboarding steps", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openStep(page, "content");
  await expect(page.getByRole("heading", { name: "What content do you make?" })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("onboarding-content-mobile.png"),
    fullPage: true,
  });
});
