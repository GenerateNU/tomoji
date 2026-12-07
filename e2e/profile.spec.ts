import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { Id } from "../convex/_generated/dataModel";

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

const linkedXAccount = {
  xAccountId: "test-x-account" as Id<"xAccounts">,
  xUserId: "123456",
  username: "zahra",
  displayName: "Zahra Wibisana",
  linkedAt: Date.UTC(2026, 10, 1),
  updatedAt: Date.UTC(2026, 10, 14),
  status: "connected" as const,
};

test.beforeAll(() => {
  fixtureDirectory = mkdtempSync(join(tmpdir(), "tomoji-profile-tests-"));
  execFileSync("bun", [
    "e2e/fixtures/settings-build.mjs",
    fixtureDirectory,
    "e2e/fixtures/profile-entry.tsx",
  ]);
  bundle = readFileSync(join(fixtureDirectory, "profile-entry.js"), "utf8");
  css = readFileSync(join(fixtureDirectory, "settings.css"), "utf8");
});

test.afterAll(() => {
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

// Real Profile components with isolated query/media responses; no account writes.
async function openProfile(page: Page, query = "") {
  await page.route("http://profile.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/profile.js") {
      await route.fulfill({ contentType: "application/javascript", body: bundle });
    } else if (path === "/profile.css") {
      await route.fulfill({ contentType: "text/css", body: css });
    } else {
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/profile.css"></head><body><div id="root"></div><script type="module" src="/profile.js"></script></body></html>',
      });
    }
  });
  await page.goto(`http://profile.test/profile${query}`);
  if (!query.includes("navOnly")) {
    await expect(page.getByRole("heading", { name: "Profile", exact: true })).toBeVisible();
  }
}

function birthdateFields(page: Page) {
  const group = page.getByRole("group", { name: "Date of birth", exact: true });
  return {
    group,
    month: group.getByRole("textbox", { name: "Month", exact: true }),
    day: group.getByRole("textbox", { name: "Day", exact: true }),
    year: group.getByRole("textbox", { name: "Year", exact: true }),
  };
}

async function fillBirthdate(page: Page, value: string) {
  const { month, day, year } = birthdateFields(page);
  const parts = value.split("/");
  for (const [index, field] of [month, day, year].entries()) {
    await field.click();
    await field.fill(parts[index] ?? "");
  }
}

async function chooseProfilePhoto(page: Page, file = profilePicture) {
  const fileChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Change photo", exact: true }).click();
  await (await fileChooser).setFiles(file);
}

async function mockPhotoUploads(page: Page) {
  const posts: string[] = [];
  await page.route("https://uploads.example.test/photo", async (route) => {
    expect(route.request().method()).toBe("POST");
    posts.push(route.request().postData() ?? "");
    await route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
  });
  return posts;
}

test("editing profile opens one form and cancelling preserves the saved profile", async ({
  page,
}) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page
    .getByLabel("GitHub profile", { exact: true })
    .fill("https://github.com/unsaved-profile");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("link", { name: /GitHub/ })).toHaveAttribute(
    "href",
    "https://github.com/zahra",
  );
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

test("creators see saved profile details and statistics without private email", async ({
  page,
}) => {
  await openProfile(page);
  await expect(page.getByRole("heading", { name: "Zahra Wibisana", exact: true })).toBeVisible();
  await expect(page.getByText("Indonesia", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /GitHub profile/ })).toHaveAttribute(
    "href",
    "https://github.com/zahra",
  );
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByText("zahra@example.test", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Followers", { exact: true })).toBeVisible();
  await expect(page.getByText("231,221", { exact: true })).toBeVisible();
  await expect(page.getByText("Joined November 2026", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

test("the follower range can be set and cleared from the profile", async ({ page }) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();

  const field = page.getByRole("combobox", { name: "Follower range", exact: true });
  await expect(field).toContainText("Select follower range");
  await field.click();
  await page.getByRole("option", { name: "50K–100K", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();

  // Clearing it sends null, not an empty string, so the server unsets the field
  // rather than rejecting a value outside the range list.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(field).toContainText("50K–100K");
  await field.click();
  await page.getByRole("option", { name: "Not selected", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();

  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "creators:update", args: { followerRange: "50k-100k" } },
    { name: "creators:update", args: { followerRange: null } },
  ]);
});

test("content type preview can be saved locally and cancelling discards its draft", async ({
  page,
}) => {
  await openProfile(page);
  await expect(page.getByText("Tutorials & how-to", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("combobox", { name: "Content type", exact: true }).click();
  await page.getByRole("checkbox", { name: "Tutorials & how-to", exact: true }).uncheck();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(page.getByText("Tutorials & how-to", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("combobox", { name: "Content type", exact: true }).click();
  await page.getByRole("checkbox", { name: "Tutorials & how-to", exact: true }).check();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByText("Tutorials & how-to", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

test("mixed profile edits save only real fields and preserve demo edits across a failed save", async ({
  page,
}) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("combobox", { name: "Content type", exact: true }).click();
  await page.getByRole("checkbox", { name: "Tutorials & how-to", exact: true }).uncheck();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByLabel("GitHub profile", { exact: true }).fill("https://github.com/mixed");
  await page.evaluate(() => window.profileFixture.failNext("creators:update"));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("GitHub profile", { exact: true })).toHaveValue(
    "https://github.com/mixed",
  );
  await page.getByRole("combobox", { name: "Content type", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "Tutorials & how-to", exact: true }),
  ).not.toBeChecked();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /GitHub profile/ })).toHaveAttribute(
    "href",
    "https://github.com/mixed",
  );
  await expect(page.getByText("Tutorials & how-to", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "creators:update", args: { githubLink: "https://github.com/mixed" } },
    { name: "creators:update", args: { githubLink: "https://github.com/mixed" } },
  ]);
});

test("a failed navigation query preserves the shared shell and Profile returns when it recovers", async ({
  page,
}) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await openProfile(page, "?navOnly&failedQuery=users%3Ame");
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Home", exact: true })).toHaveAttribute("href", "/");
  await expect(page.getByRole("link", { name: "Settings", exact: true })).toHaveAttribute(
    "href",
    "/settings",
  );
  await expect(page.getByRole("link", { name: "Profile", exact: true })).toHaveCount(0);
  await page.evaluate(() => window.profileFixture.setSession({ failedQuery: "" }));
  await expect(page.getByRole("link", { name: "Profile", exact: true })).toHaveAttribute(
    "href",
    "/profile",
  );
  expect(errors).toEqual([]);
});

test("signed-out component state prompts sign-in without requesting profile data", async ({
  page,
}) => {
  await openProfile(page, "?auth=signed-out");
  await expect(page.getByRole("link", { name: "sign in", exact: true })).toHaveAttribute(
    "href",
    "/login?next=%2Fprofile",
  );
  await expect(page.getByRole("navigation").getByRole("link", { name: "Profile" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.profileFixture.queries)).toEqual([]);
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

test("authentication, user, and profile loading each resolve before displaying creator details", async ({
  page,
}) => {
  await openProfile(page, "?auth=loading&account=loading&profile=loading");
  await expect(page.getByText("Loading profile…", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.profileFixture.queries)).toEqual([]);

  await page.evaluate(() =>
    window.profileFixture.setSession({ isAuthenticated: true, isLoading: false }),
  );
  await expect(page.getByText("Loading profile…", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.profileFixture.queries)).toEqual([
    { name: "users:me", args: {} },
  ]);

  await page.evaluate(() => window.profileFixture.setSession({ userLoading: false }));
  await expect(page.getByText("Loading profile…", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.profileFixture.queries)).toEqual([
    { name: "users:me", args: {} },
    { name: "creators:me", args: {} },
  ]);
  await page.evaluate(() => window.profileFixture.setSession({ profileLoading: false }));
  await expect(page.getByRole("heading", { name: "Zahra Wibisana" })).toBeVisible();
});

test("unsynced accounts wait for account setup before requesting creator data", async ({
  page,
}) => {
  await openProfile(page, "?account=unsynced");
  await expect(page.getByRole("status")).toHaveText(
    "We’re finishing setting up your account. Your profile will appear here shortly.",
  );
  await expect(page.getByRole("navigation").getByRole("link", { name: "Profile" })).toHaveCount(0);
  expect(await page.evaluate(() => window.profileFixture.queries)).toEqual([
    { name: "users:me", args: {} },
  ]);
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
  await page.evaluate(() => window.profileFixture.setSession({ synced: true }));
  await expect(page.getByRole("heading", { name: "Zahra Wibisana" })).toBeVisible();
});

for (const role of ["company", "operator"]) {
  test(`${role} accounts do not load creator profiles or pictures`, async ({ page }) => {
    const errors: Error[] = [];
    page.on("pageerror", (error) => errors.push(error));
    await openProfile(page, `?role=${role}`);
    await expect(
      page.getByText("Creator profiles are currently available for creator accounts."),
    ).toBeVisible();
    await expect(page.getByRole("navigation").getByRole("link", { name: "Profile" })).toHaveCount(
      0,
    );
    await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => window.profileFixture.queries)).toEqual([
      { name: "users:me", args: {} },
    ]);
    expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("missing profile fields have clear empty states without exposing email fallback names", async ({
  page,
}) => {
  await openProfile(page);
  await page.evaluate(() =>
    window.profileFixture.setProfile({
      firstName: "zahra@example.test",
      lastName: "",
      githubLink: undefined,
      countryOfResidence: undefined,
    }),
  );
  await expect(page.getByRole("heading", { name: "Your profile", exact: true })).toBeVisible();
  await expect(page.getByText("Indonesia", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /GitHub profile/ })).toHaveCount(0);
  await expect(page.getByAltText("Your profile picture", { exact: true })).toHaveCount(0);
  await expect(page.getByText("zahra@example.test", { exact: true })).toHaveCount(0);
  await expect(page.getByText("+1 617 555 0100", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
});

test("unsafe legacy GitHub URLs are never rendered as clickable links", async ({ page }) => {
  await openProfile(page);
  for (const githubLink of [
    "javascript:alert(1)",
    "https://github.com.evil.test/zahra",
    "https://example.test/zahra",
  ]) {
    await page.evaluate((link) => window.profileFixture.setGithubLink(link), githubLink);
    await expect(page.getByRole("link", { name: /GitHub profile/ })).toHaveCount(0);
    await expect(page.getByRole("link").filter({ hasText: githubLink })).toHaveCount(0);
    expect(
      await page
        .locator("a")
        .evaluateAll((links) => links.map((link) => link.getAttribute("href"))),
    ).toEqual(["/profile"]);
  }
});

test("live updates refresh the displayed name, country, and GitHub URL", async ({ page }) => {
  await openProfile(page);
  await page.evaluate(() =>
    window.profileFixture.setProfile({
      firstName: "Alex",
      lastName: "Chen",
      githubLink: "https://github.com/alex-builds",
      countryOfResidence: "JP",
    }),
  );
  await expect(page.getByRole("heading", { name: "Alex Chen", exact: true })).toBeVisible();
  await expect(page.getByText("Japan", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /GitHub profile/ })).toHaveAttribute(
    "href",
    "https://github.com/alex-builds",
  );
  await expect(page.getByText("Indonesia", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

test("a selected profile photo stays a draft and Cancel discards it without uploads", async ({
  page,
}) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const changePhoto = page.getByRole("button", { name: "Change photo", exact: true });
  await expect(changePhoto).toBeEnabled();
  await chooseProfilePhoto(page);
  await expect(page.getByAltText("Your profile picture", { exact: true })).toHaveJSProperty(
    "naturalWidth",
    1,
  );
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(page.getByAltText("Your profile picture", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

test("profile Save waits for photo decoding before allowing an upload", async ({ page }) => {
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode;
    const ready = new Promise<void>((resolve) =>
      window.addEventListener("fixture:finish-photo-decoding", () => resolve(), { once: true }),
    );
    HTMLImageElement.prototype.decode = async function () {
      await ready;
      return decode.call(this);
    };
  });
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("GitHub profile", { exact: true }).fill("https://github.com/decoding");
  await chooseProfilePhoto(page);
  await expect(page.getByText("Checking photo…", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
  await page.evaluate(() => window.dispatchEvent(new Event("fixture:finish-photo-decoding")));
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await expect(page.getByAltText("Your profile picture", { exact: true })).toHaveJSProperty(
    "naturalWidth",
    1,
  );
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

for (const invalid of [
  {
    name: "unsupported format",
    file: { name: "avatar.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") },
    message: "Choose a JPEG, PNG, or WebP image.",
  },
  {
    name: "over 2 MiB",
    file: { name: "large.png", mimeType: "image/png", buffer: Buffer.alloc(2 * 1024 * 1024 + 1) },
    message: "Choose a picture smaller than 2 MB.",
  },
  {
    name: "unreadable image",
    file: { name: "broken.png", mimeType: "image/png", buffer: Buffer.from("not an image") },
    message: "We couldn't read that picture. Choose another image.",
  },
]) {
  test(`invalid profile photo ${invalid.name} is rejected before uploading`, async ({ page }) => {
    await openProfile(page);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await chooseProfilePhoto(page, invalid.file);
    await expect(page.getByRole("alert")).toHaveText(invalid.message);
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await expect(page.getByAltText("Your profile picture", { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
  });
}

test("saving a profile photo uploads and completes once without an empty profile mutation", async ({
  page,
}) => {
  const posts = await mockPhotoUploads(page);
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await chooseProfilePhoto(page);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  expect(posts).toHaveLength(0);
  await page.evaluate(() => window.profileFixture.delayNext("media:completeUpload"));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Saving…", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Change photo", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.profileFixture.calls.filter(({ name }) => name === "media:completeUpload"),
      ),
    )
    .toHaveLength(1);
  expect(posts).toHaveLength(1);
  expect(posts[0]).toContain('filename="avatar.png"');
  await page.evaluate(() => window.profileFixture.release("media:completeUpload"));
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(page.getByAltText("Your profile picture", { exact: true })).toHaveJSProperty(
    "naturalWidth",
    1,
  );
  expect(
    await page.evaluate(() =>
      window.profileFixture.calls.filter(({ name }) => name !== "media:getProfilePicture"),
    ),
  ).toEqual([
    { name: "media:requestUpload", args: { kind: "profile-picture", contentType: "image/png" } },
    { name: "media:completeUpload", args: { uploadId: "test-upload" } },
  ]);
});

test("profile photo completion retries reuse the upload and preserve unsaved form fields", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  const posts = await mockPhotoUploads(page);
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("GitHub profile", { exact: true }).fill("https://github.com/photo-draft");
  await chooseProfilePhoto(page);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await page.evaluate(() => window.profileFixture.failNext("media:completeUpload"));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "We couldn't confirm your photo was saved. Try saving again.",
  );
  await expect(page.getByLabel("GitHub profile", { exact: true })).toHaveValue(
    "https://github.com/photo-draft",
  );
  await expect(page.getByAltText("Your profile picture", { exact: true })).toBeVisible();
  expect(posts).toHaveLength(1);
  await page.screenshot({
    path: testInfo.outputPath("fixture-profile-photo-error-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({
    path: testInfo.outputPath("fixture-profile-photo-error-mobile.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /GitHub profile/ })).toHaveAttribute(
    "href",
    "https://github.com/photo-draft",
  );
  expect(posts).toHaveLength(1);
  expect(
    await page.evaluate(() =>
      window.profileFixture.calls.filter(({ name }) => name !== "media:getProfilePicture"),
    ),
  ).toEqual([
    { name: "media:requestUpload", args: { kind: "profile-picture", contentType: "image/png" } },
    { name: "media:completeUpload", args: { uploadId: "test-upload" } },
    { name: "media:completeUpload", args: { uploadId: "test-upload" } },
    { name: "creators:update", args: { githubLink: "https://github.com/photo-draft" } },
  ]);
});

test("profile field failure after a saved photo retries only the remaining fields", async ({
  page,
}) => {
  const posts = await mockPhotoUploads(page);
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("GitHub profile", { exact: true }).fill("https://github.com/photo-partial");
  await chooseProfilePhoto(page);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  await page.evaluate(() => window.profileFixture.failNext("creators:update"));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Your photo was saved, but your other changes weren't. Try saving again.",
  );
  await expect(page.getByLabel("GitHub profile", { exact: true })).toHaveValue(
    "https://github.com/photo-partial",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(
    await page.evaluate(() =>
      window.profileFixture.calls.filter(({ name }) => name !== "media:getProfilePicture"),
    ),
  ).toEqual([
    { name: "media:requestUpload", args: { kind: "profile-picture", contentType: "image/png" } },
    { name: "media:completeUpload", args: { uploadId: "test-upload" } },
    { name: "creators:update", args: { githubLink: "https://github.com/photo-partial" } },
    { name: "creators:update", args: { githubLink: "https://github.com/photo-partial" } },
  ]);
});

test("private pictures load through the existing media reader and recover after a failed request", async ({
  page,
}) => {
  await openProfile(page);
  await page.evaluate(() => {
    window.profileFixture.failNext("media:getProfilePicture");
    window.profileFixture.setProfile({
      profilePictureMediaId: "test-picture" as Id<"mediaUploads">,
    });
  });
  await expect(
    page.getByText("We couldn't load your picture. Try again or choose another one."),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Zahra Wibisana" })).toBeVisible();
  await page.getByRole("button", { name: "Retry picture", exact: true }).click();
  const picture = page.getByAltText("Your profile picture", { exact: true });
  await expect(picture).toBeVisible();
  await expect(picture).toHaveJSProperty("naturalWidth", 1);
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "media:getProfilePicture", args: { mediaId: "test-picture" } },
    { name: "media:getProfilePicture", args: { mediaId: "test-picture" } },
  ]);
});

test("removing a picture while its request is pending does not restore stale image data", async ({
  page,
}) => {
  await openProfile(page);
  await page.evaluate(() => {
    window.profileFixture.delayNext("media:getProfilePicture");
    window.profileFixture.setProfile({
      profilePictureMediaId: "test-picture" as Id<"mediaUploads">,
    });
  });
  await expect.poll(() => page.evaluate(() => window.profileFixture.calls.length)).toBe(1);
  await page.evaluate(() => {
    window.profileFixture.setProfile({ profilePictureMediaId: undefined });
    window.profileFixture.release("media:getProfilePicture");
  });
  await expect(page.getByAltText("Your profile picture", { exact: true })).toHaveCount(0);
  await expect(page.getByAltText("Your profile picture", { exact: true })).toHaveCount(0);
});

test("creator profile fits desktop and mobile with long names and links", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await openProfile(page);
  await expect(page.getByRole("heading", { name: "Zahra Wibisana", exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("profile-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() =>
    window.profileFixture.setProfile({
      firstName: "AnExtremelyLongFirstNameForResponsiveLayout",
      lastName: "AnEquallyLongLastNameForTheCreatorProfile",
      githubLink: "https://github.com/an-extremely-long-creator-username",
    }),
  );
  await page.getByRole("link", { name: /GitHub profile/ }).focus();
  await expect(page.getByRole("link", { name: /GitHub profile/ })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({
    path: testInfo.outputPath("profile-mobile.png"),
    fullPage: true,
    animations: "disabled",
  });
});

test("signed-out visitors to the actual Profile route land on log in", async ({ page }) => {
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/login\?next=%2Fprofile$/);
  await expect(page.getByRole("heading", { name: "Welcome back!" })).toBeVisible();
});

test("profile saves only changed fields and can clear GitHub without changing other data", async ({
  page,
}) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await page.getByLabel("GitHub profile", { exact: true }).fill("github.com/new-profile");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: /GitHub profile/ })).toHaveAttribute(
    "href",
    "https://github.com/new-profile",
  );
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("GitHub profile", { exact: true }).fill("");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: /GitHub profile/ })).toHaveCount(0);
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "creators:update", args: { githubLink: "https://github.com/new-profile" } },
    { name: "creators:update", args: { githubLink: null } },
  ]);
});

test("external updates preserve a draft and cancelling reveals the latest saved data", async ({
  page,
}) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("GitHub profile", { exact: true }).fill("https://github.com/draft");
  await page.evaluate(() =>
    window.profileFixture.setGithubLink("https://github.com/updated-elsewhere"),
  );
  await expect(page.getByLabel("GitHub profile", { exact: true })).toHaveValue(
    "https://github.com/draft",
  );
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("link", { name: /GitHub profile/ })).toHaveAttribute(
    "href",
    "https://github.com/updated-elsewhere",
  );
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

test("validation blocks invalid GitHub and a failed save preserves the draft for retry", async ({
  page,
}) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const github = page.getByLabel("GitHub profile", { exact: true });
  await github.fill("https://example.test/not-github");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(github).toHaveAttribute("aria-invalid", "true");
  await expect(github).toBeFocused();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
  await github.fill("https://github.com/updated");
  await page.evaluate(() => window.profileFixture.failNext("creators:update"));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Something went wrong");
  await expect(github).toHaveValue("https://github.com/updated");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("link", { name: /GitHub profile/ })).toHaveAttribute(
    "href",
    "https://github.com/updated",
  );
});

test("saving disables editing and duplicate submissions until the mutation completes", async ({
  page,
}) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("GitHub profile", { exact: true }).fill("https://github.com/pending");
  await page.evaluate(() => window.profileFixture.delayNext("creators:update"));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Saving…", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
  await expect(page.getByLabel("GitHub profile", { exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Link X", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.profileFixture.calls)).toHaveLength(1);
  await page.evaluate(() => window.profileFixture.release("creators:update"));
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
});

test("birthdate keeps fixed separators and advances through month day and year while typing", async ({
  page,
}) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const { group, month, day, year } = birthdateFields(page);
  await expect(group.getByRole("textbox", { name: /^(Month|Day|Year)$/ })).toHaveCount(3);
  await expect(group.getByText("/", { exact: true })).toHaveCount(2);
  await month.focus();
  await page.keyboard.type("06152001");
  await expect(year).toBeFocused();
  await expect(month).toHaveValue("06");
  await expect(day).toHaveValue("15");
  await expect(year).toHaveValue("2001");
  await expect(group.getByText("/", { exact: true })).toHaveCount(2);
  await fillBirthdate(page, "");
  await month.focus();
  await page.keyboard.type("06/15/2001");
  await expect(month).toHaveValue("06");
  await expect(day).toHaveValue("15");
  await expect(year).toHaveValue("2001");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "creators:update", args: { dateOfBirth: Date.UTC(2001, 5, 15) } },
  ]);
});

test("birthdate calendar selection and manual segments stay synchronized and save UTC", async ({
  page,
}) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const { group, month, day, year } = birthdateFields(page);
  await group.getByRole("button", { name: "Choose date of birth", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(month).toBeFocused();
  const picker = group.getByLabel("Date of birth calendar", { exact: true });
  await expect(picker).toHaveAttribute("type", "date");
  await picker.fill("2000-02-29");
  await expect(month).toHaveValue("02");
  await expect(day).toHaveValue("29");
  await expect(year).toHaveValue("2000");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "creators:update", args: { dateOfBirth: Date.UTC(2000, 1, 29) } },
  ]);

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await fillBirthdate(page, "06/15/2001");
  await expect(picker).toHaveValue("2001-06-15");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "creators:update", args: { dateOfBirth: Date.UTC(2000, 1, 29) } },
    { name: "creators:update", args: { dateOfBirth: Date.UTC(2001, 5, 15) } },
  ]);
});

test("birthdate calendar opens by mouse and keyboard without extra tab stops", async ({ page }) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await fillBirthdate(page, "06/15/2001");
  const { group, month, day, year } = birthdateFields(page);
  const button = group.getByRole("button", { name: "Choose date of birth", exact: true });
  const picker = group.getByLabel("Date of birth calendar", { exact: true });

  // Select the next day through the real native popup, without replacing showPicker.
  await button.click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(picker).toHaveValue("2001-06-16");
  await expect(day).toHaveValue("16");

  await button.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(picker).toHaveValue("2001-06-17");
  await expect(day).toHaveValue("17");

  await button.focus();
  for (const field of [month, day, year]) {
    await page.keyboard.press("Tab");
    await expect(field).toBeFocused();
  }
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("combobox", { name: "Country of residence", exact: true }),
  ).toBeFocused();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

test("birthdate segments support independent edits, numeric limits, and backwards navigation", async ({
  page,
}) => {
  await openProfile(page);
  await page.evaluate(() =>
    window.profileFixture.setProfile({ dateOfBirth: Date.UTC(2001, 5, 15) }),
  );
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const { group, month, day, year } = birthdateFields(page);
  await year.fill("1990");
  await expect(month).toHaveValue("06");
  await expect(day).toHaveValue("15");
  await expect(year).toHaveValue("1990");
  await page.keyboard.type("a9");
  await expect(year).toHaveValue("1990");
  await month.fill("");
  await page.keyboard.type("a0");
  await expect(month).toHaveValue("0");
  await expect(month).toBeFocused();
  await page.keyboard.type("6");
  await expect(month).toHaveValue("06");
  await expect(day).toBeFocused();
  await day.fill("");
  await day.press("Backspace");
  await expect(month).toBeFocused();
  await expect(month).toHaveValue("06");
  await expect(group.getByText("/", { exact: true })).toHaveCount(2);
  await day.fill("315");
  await expect(day).toHaveValue("31");
  await expect(year).toBeFocused();
  await month.fill("123");
  await expect(month).toHaveValue("12");
  await expect(group.getByText("/", { exact: true })).toHaveCount(2);
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

test.describe("saved birthdates", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("prefill the stored UTC calendar date without shifting to the previous day", async ({
    page,
  }) => {
    await openProfile(page);
    await page.evaluate(() =>
      window.profileFixture.setProfile({ dateOfBirth: Date.UTC(2001, 5, 15) }),
    );
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const { month, day, year } = birthdateFields(page);
    await expect(month).toHaveValue("06");
    await expect(day).toHaveValue("15");
    await expect(year).toHaveValue("2001");
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
  });
});

for (const invalid of ["9/1/2004", "09/10/04", "02/31/2000"]) {
  test(`invalid birthdate ${invalid} identifies the required format and never saves`, async ({
    page,
  }) => {
    await openProfile(page);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const { group, month, day, year } = birthdateFields(page);
    await fillBirthdate(page, invalid);
    const [expectedMonth, expectedDay, expectedYear] = invalid.split("/");
    await expect(month).toHaveValue(expectedMonth);
    await expect(day).toHaveValue(expectedDay);
    await expect(year).toHaveValue(expectedYear);
    await expect(month).toHaveAttribute("aria-invalid", "false");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(month).toBeFocused();
    await expect(month).toHaveAttribute("aria-invalid", "true");
    await expect(group).toHaveAccessibleDescription("Enter your date of birth as MM/DD/YYYY");
    await expect(page.getByRole("alert")).toHaveText("Enter your date of birth as MM/DD/YYYY");
    expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
  });
}

test("an invalid birthdate shows its error once focus leaves the field", async ({ page }) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const { group, month, day, year } = birthdateFields(page);
  await fillBirthdate(page, "01/01/0000");
  // Moving between segments isn't leaving the field.
  await day.click();
  await year.click();
  await expect(page.getByRole("alert")).toHaveCount(0);

  await page.keyboard.press("Tab");
  await expect(page.getByRole("alert")).toHaveText("Enter your date of birth as MM/DD/YYYY");
  await expect(month).toHaveAttribute("aria-invalid", "true");
  await expect(group).toHaveAccessibleDescription("Enter your date of birth as MM/DD/YYYY");
  // The error doesn't pull focus back; only Save does that.
  await expect(year).not.toBeFocused();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

test("a valid birthdate shows no error when focus leaves the field", async ({ page }) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await fillBirthdate(page, "06/15/2001");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("correcting an impossible birthdate to a valid leap day clears the error and saves UTC", async ({
  page,
}) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const { month, year } = birthdateFields(page);
  await fillBirthdate(page, "02/29/2001");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Enter your date of birth as MM/DD/YYYY");
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
  await year.fill("2000");
  await expect(month).toHaveAttribute("aria-invalid", "false");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "creators:update", args: { dateOfBirth: Date.UTC(2000, 1, 29) } },
  ]);
});

test("future birthdates cannot be saved", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-14T12:00:00Z"));
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const { month } = birthdateFields(page);
  await fillBirthdate(page, "11/15/2026");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Your date of birth can't be in the future.");
  await expect(month).toBeFocused();
  await expect(month).toHaveAttribute("aria-invalid", "true");
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

test("birthdate and country edits use the existing API fields", async ({ page }) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await fillBirthdate(page, "01/01/1990");
  await page.getByRole("combobox", { name: "Country of residence", exact: true }).click();
  await page.getByRole("option", { name: "Japan", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Japan", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    {
      name: "creators:update",
      args: { dateOfBirth: Date.UTC(1990, 0, 1), countryOfResidence: "JP" },
    },
  ]);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("combobox", { name: "Country of residence", exact: true }).click();
  await page.getByRole("option", { name: "Not selected", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Japan", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.profileFixture.calls.at(-1))).toEqual({
    name: "creators:update",
    args: { countryOfResidence: null },
  });
});

test("underage birthdates and clearing an existing birthdate cannot be saved", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-14T12:00:00Z"));
  await openProfile(page);
  await page.evaluate(() =>
    window.profileFixture.setProfile({ dateOfBirth: Date.UTC(1990, 0, 1) }),
  );
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const { month } = birthdateFields(page);
  await fillBirthdate(page, "11/14/2009");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("at least 18");
  await expect(month).toBeFocused();
  await expect(month).toHaveAttribute("aria-invalid", "true");
  await fillBirthdate(page, "");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("can't be removed");
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

for (const viewport of [
  { name: "desktop", width: 1512, height: 982 },
  { name: "mobile", width: 375, height: 812 },
]) {
  test(`profile editor preserves header spacing while scrolling on ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await openProfile(page);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const header = page.locator("form header");
    const scrollArea = page.getByRole("region", { name: "Basic info", exact: true }).locator("..");
    const headerBefore = await header.boundingBox();
    expect(headerBefore).not.toBeNull();
    await page.screenshot({
      path: testInfo.outputPath(`fixture-profile-edit-${viewport.name}.png`),
      fullPage: true,
      animations: "disabled",
    });

    await fillBirthdate(page, "02/31/2000");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("Enter your date of birth as MM/DD/YYYY");
    await page.screenshot({
      path: testInfo.outputPath(`fixture-profile-birthdate-error-${viewport.name}.png`),
      fullPage: true,
      animations: "disabled",
    });

    await scrollArea.hover();
    await page.mouse.wheel(0, 700);
    await expect.poll(() => scrollArea.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect(header).toBeInViewport();
    const headerAfter = await header.boundingBox();
    expect(headerAfter?.y).toBe(headerBefore?.y);
    const gap = await scrollArea.evaluate((element) => {
      const headerElement = element.previousElementSibling!;
      const contentBottom = Math.max(
        ...Array.from(headerElement.children, (child) => child.getBoundingClientRect().bottom),
      );
      return element.getBoundingClientRect().top - contentBottom;
    });
    expect(gap).toBeGreaterThanOrEqual(24);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`fixture-profile-edit-scrolled-${viewport.name}.png`),
      fullPage: true,
      animations: "disabled",
    });
    expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
  });
}

test("LinkedIn and additional links normalize and preserve their order", async ({ page }) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("LinkedIn profile", { exact: true }).fill("  linkedin.com/in/zahra  ");
  await page.getByRole("button", { name: "Add link", exact: true }).click();
  await page.getByLabel("Link 1", { exact: true }).fill("https://zahra.example.test/work");
  await page.getByRole("button", { name: "Add link", exact: true }).click();
  await page.getByLabel("Link 2", { exact: true }).fill("https://notes.example.test");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    {
      name: "creators:update",
      args: {
        linkedinLink: "https://linkedin.com/in/zahra",
        additionalLinks: ["https://zahra.example.test/work", "https://notes.example.test/"],
      },
    },
  ]);
});

test("invalid additional links identify the field and adding links respects the backend limit", async ({
  page,
}) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const add = page.getByRole("button", { name: "Add link", exact: true });
  for (let index = 0; index < 3; index++) await add.click();
  await expect(add).toBeDisabled();
  await page.getByLabel("Link 1", { exact: true }).fill("https://fine.example.test");
  await page.getByLabel("Link 2", { exact: true }).fill("http://insecure.example.test");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("secure URL");
  await expect(page.getByLabel("Link 2", { exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
  await page.getByRole("button", { name: "Remove link 2", exact: true }).click();
  await expect(add).toBeEnabled();
});

test("supported taxonomy selections persist and render labels on the profile", async ({ page }) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const nicheTrigger = page.getByRole("combobox", { name: "Niches", exact: true });
  await expect(nicheTrigger).toHaveText("Select niches");
  for (const [field, option] of [
    ["Languages", "English"],
    ["Niches", "Backend Development"],
    ["Skills", "TypeScript"],
  ]) {
    await page.getByRole("combobox", { name: field, exact: true }).click();
    await page.getByRole("checkbox", { name: option, exact: true }).click();
    await page.getByRole("button", { name: "Done", exact: true }).click();
  }
  await expect(nicheTrigger.getByText("Backend Development", { exact: true })).toBeVisible();
  await expect(nicheTrigger.getByText(/^\+\d+$/)).toHaveCount(0);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("English", { exact: true })).toBeVisible();
  await expect(page.getByText("Backend Development", { exact: true })).toBeVisible();
  await expect(page.getByText("TypeScript", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    {
      name: "creators:update",
      args: { languages: ["english"], niches: ["backend-development"], skills: ["typescript"] },
    },
  ]);
  expect(
    await page.evaluate(() =>
      window.profileFixture.queries.filter(({ name }) => name.endsWith(":list")),
    ),
  ).toEqual([]);
});

test("niches summarize hidden selections without removing them from the dropdown or save", async ({
  page,
}) => {
  await openProfile(page);
  await page.evaluate(() =>
    window.profileFixture.setProfile({
      niches: ["backend-development", "generative-ai", "design", "frontend-development"],
    }),
  );
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const trigger = page.getByRole("combobox", { name: "Niches", exact: true });
  await expect(trigger.getByText("Backend Development", { exact: true })).toBeVisible();
  await expect(trigger.getByText("+3", { exact: true })).toBeVisible();
  await expect(trigger.getByRole("button", { name: /^Remove / })).toHaveCount(1);
  for (const label of ["Generative AI & LLMs", "UI / UX Design", "Frontend Development"]) {
    await expect(trigger.getByText(label, { exact: true })).toHaveCount(0);
  }
  await trigger.click();
  for (const label of [
    "Backend Development",
    "Generative AI & LLMs",
    "UI / UX Design",
    "Frontend Development",
  ]) {
    await expect(page.getByRole("checkbox", { name: label, exact: true })).toBeChecked();
  }
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await trigger.getByRole("button", { name: "Remove Backend Development", exact: true }).click();
  await expect(
    trigger.getByRole("button", { name: "Remove Generative AI & LLMs", exact: true }),
  ).toBeFocused();
  await expect(trigger.getByText("Generative AI & LLMs", { exact: true })).toBeVisible();
  await expect(trigger.getByText("+2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    {
      name: "creators:update",
      args: { niches: ["generative-ai", "design", "frontend-development"] },
    },
  ]);
});

test("Link X opens a separate authorization tab once and preserves the profile draft", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await page
    .context()
    .route("https://x.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<h1>Fixture X authorization</h1>" }),
    );
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page
    .getByLabel("GitHub profile", { exact: true })
    .fill("https://github.com/unsaved-x-draft");
  const linkX = page.getByRole("button", { name: "Link X", exact: true });
  await expect(linkX).toBeEnabled();
  await page.evaluate(() => window.profileFixture.delayNext("xAccounts:start"));
  const popupEvent = page.waitForEvent("popup");
  await linkX.click();
  const popup = await popupEvent;
  await expect(page.getByRole("button", { name: "Opening X…", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "xAccounts:start", args: {} },
  ]);
  await page.evaluate(() => window.profileFixture.release("xAccounts:start"));
  await expect(popup).toHaveURL("https://x.com/i/oauth2/authorize?state=fixture");
  expect(await popup.evaluate(() => window.opener)).toBeNull();
  await expect(page.getByRole("button", { name: "Connecting to X…", exact: true })).toBeDisabled();
  await page.screenshot({
    path: testInfo.outputPath("fixture-profile-x-waiting-desktop.png"),
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page
    .getByRole("button", { name: "Connecting to X…", exact: true })
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("fixture-profile-x-waiting-mobile.png"),
    fullPage: true,
    animations: "disabled",
  });
  await expect(page.getByLabel("GitHub profile", { exact: true })).toHaveValue(
    "https://github.com/unsaved-x-draft",
  );
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "xAccounts:start", args: {} },
  ]);
  await page.evaluate((account) => window.profileFixture.setXAccount(account), linkedXAccount);
  await expect(page.getByText("@zahra connected", { exact: true })).toBeVisible();
  await expect(page.getByLabel("GitHub profile", { exact: true })).toHaveValue(
    "https://github.com/unsaved-x-draft",
  );
  await popup.close();
});

test("blocked X popups make no authorization calls and can be retried", async ({ page }) => {
  await page.addInitScript(() => {
    const open = window.open;
    let blocked = true;
    window.open = (...args) => {
      if (blocked) {
        blocked = false;
        return null;
      }
      return open.apply(window, args);
    };
  });
  await page
    .context()
    .route("https://x.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<h1>Fixture X authorization</h1>" }),
    );
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Link X", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Allow pop-ups to connect X, then try again.");
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
  const popupEvent = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Link X", exact: true }).click();
  const popup = await popupEvent;
  await expect(popup).toHaveURL("https://x.com/i/oauth2/authorize?state=fixture");
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "xAccounts:start", args: {} },
  ]);
  await popup.close();
  await expect(page.getByRole("button", { name: "Link X", exact: true })).toBeEnabled();
});

test("failed X authorization closes its blank tab and preserves the draft for retry", async ({
  page,
}) => {
  await page
    .context()
    .route("https://x.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<h1>Fixture X authorization</h1>" }),
    );
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("GitHub profile", { exact: true }).fill("https://github.com/x-retry");
  await page.evaluate(() => window.profileFixture.failNext("xAccounts:start"));
  const failedPopupEvent = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Link X", exact: true }).click();
  const failedPopup = await failedPopupEvent;
  await expect.poll(() => failedPopup.isClosed()).toBe(true);
  await expect(page.getByRole("alert")).toHaveText("Something went wrong. Try again.");
  await expect(page.getByLabel("GitHub profile", { exact: true })).toHaveValue(
    "https://github.com/x-retry",
  );
  const popupEvent = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Link X", exact: true }).click();
  const popup = await popupEvent;
  await expect(popup).toHaveURL("https://x.com/i/oauth2/authorize?state=fixture");
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "xAccounts:start", args: {} },
    { name: "xAccounts:start", args: {} },
  ]);
  await popup.close();
});

test("X connection status comes from account data and reconnect remains available", async ({
  page,
}) => {
  await openProfile(page, "?x=connected");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("button", { name: "Link X", exact: true })).toBeEnabled();
  await expect(page.getByText(/@zahra connected/)).toHaveCount(0);
  await page.evaluate((account) => window.profileFixture.setXAccount(account), linkedXAccount);
  await expect(page.getByText("@zahra connected", { exact: true })).toBeVisible();
  await page.evaluate(
    (account) => window.profileFixture.setXAccount({ ...account, status: "reconnect_required" }),
    linkedXAccount,
  );
  await expect(page.getByRole("button", { name: "Reconnect X", exact: true })).toBeEnabled();
  await expect(page.getByText("@zahra connected", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});

for (const outcome of ["connected", "denied"] as const) {
  test(`X callback ${outcome} never replaces verified account metadata`, async ({ page }) => {
    await page
      .context()
      .route("https://x.com/**", (route) =>
        route.fulfill({ contentType: "text/html", body: "<h1>Fixture X authorization</h1>" }),
      );
    await page
      .context()
      .route(/^http:\/\/profile\.test\/\?x_link=/, (route) =>
        route.fulfill({ contentType: "text/html", body: "<h1>Fixture X callback</h1>" }),
      );
    await openProfile(page);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const popupEvent = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Link X", exact: true }).click();
    const popup = await popupEvent;
    await expect(popup).toHaveURL("https://x.com/i/oauth2/authorize?state=fixture");
    await popup.goto(`http://profile.test/?x_link=${outcome}`);
    await page.bringToFront();
    await expect(page.getByText("@zahra connected", { exact: true })).toHaveCount(0);
    if (outcome === "denied") {
      // Provider navigation can isolate the tab handle, so closing it must allow recovery.
      await popup.close();
      await expect(page.getByRole("button", { name: "Link X", exact: true })).toBeEnabled();
    } else {
      await page.getByRole("button", { name: "Check connection", exact: true }).click();
      await expect(page.getByRole("alert")).toHaveText(
        "No new X connection was confirmed. Finish authorization or try again.",
      );
      await page.evaluate((account) => window.profileFixture.setXAccount(account), linkedXAccount);
      await expect(page.getByText("@zahra connected", { exact: true })).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
      await popup.close();
    }
    expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
      { name: "xAccounts:start", args: {} },
    ]);
  });
}

test("slow X authorization stays locked across reopening until its request settles", async ({
  page,
}) => {
  await page.clock.install();
  await page
    .context()
    .route("https://x.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<h1>Fixture X authorization</h1>" }),
    );
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.evaluate(() => window.profileFixture.delayNext("xAccounts:start"));
  const popupEvent = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Link X", exact: true }).click();
  const popup = await popupEvent;
  await expect(page.getByRole("button", { name: "Opening X…", exact: true })).toBeDisabled();
  await expect
    .poll(() => page.evaluate(() => window.profileFixture.calls))
    .toEqual([{ name: "xAccounts:start", args: {} }]);
  await page.clock.fastForward(30_001);
  await expect(page.getByRole("alert")).toHaveText(
    "X did not respond in time. Check your connection, then try again.",
  );
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(page.getByRole("button", { name: "Waiting for X…", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Check connection", exact: true })).toBeEnabled();
  await page
    .getByLabel("GitHub profile", { exact: true })
    .fill("https://github.com/still-editable");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("button", { name: "Waiting for X…", exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "xAccounts:start", args: {} },
  ]);
  await page.evaluate(() => window.profileFixture.delayNext("xAccounts:me"));
  await page.getByRole("button", { name: "Check connection", exact: true }).click();
  await expect(page.getByRole("button", { name: "Checking X…", exact: true })).toBeDisabled();
  await page.clock.fastForward(30_001);
  await expect(page.getByRole("alert")).toHaveText(
    "X did not respond in time. Check your connection, then try again.",
  );
  await expect(page.getByRole("button", { name: "Waiting for X…", exact: true })).toBeDisabled();
  await page.evaluate(() => window.profileFixture.release("xAccounts:me"));
  await page.evaluate(() => window.profileFixture.release("xAccounts:start"));
  await expect(page.getByRole("button", { name: "Link X", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Connecting to X…", exact: true })).toHaveCount(0);
  expect(popup.isClosed()).toBe(true);
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "xAccounts:start", args: {} },
  ]);
  const retryPopupEvent = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Link X", exact: true }).click();
  const retryPopup = await retryPopupEvent;
  await expect(retryPopup).toHaveURL("https://x.com/i/oauth2/authorize?state=fixture");
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([
    { name: "xAccounts:start", args: {} },
    { name: "xAccounts:start", args: {} },
  ]);
  await retryPopup.close();
});

test("more than five languages is rejected and focuses the invalid selector", async ({ page }) => {
  await openProfile(page);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("combobox", { name: "Languages", exact: true }).click();
  for (const language of ["English", "Spanish", "French", "Japanese", "German", "Italian"]) {
    await page.getByRole("checkbox", { name: language, exact: true }).click();
  }
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Choose up to 5 languages.", { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Languages", exact: true })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.getByRole("combobox", { name: "Languages", exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.profileFixture.calls)).toEqual([]);
});
