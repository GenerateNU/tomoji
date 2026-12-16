import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

let directory: string;
let bundle: string;
let css: string;
test.beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tomoji-payouts-tests-"));
  execFileSync("bun", ["e2e/fixtures/payouts-build.mjs", directory]);
  bundle = readFileSync(join(directory, "payouts-entry.js"), "utf8");
  css = readFileSync(join(directory, "payouts.css"), "utf8");
});
test.afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});
test.use({ timezoneId: "America/New_York" });

/** Renders the real Pay out page against local responses, never live payouts or Stripe. */
async function openPayouts(page: Page, scenario = "ready", query = "") {
  await page.route("http://payouts.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/app.js")
      await route.fulfill({ contentType: "application/javascript", body: bundle });
    else if (path === "/app.css") await route.fulfill({ contentType: "text/css", body: css });
    else
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><main id="root"></main><script type="module" src="/app.js"></script></body></html>',
      });
  });
  await page.goto(`http://payouts.test/payouts?scenario=${scenario}${query}`);
}

// A 1×1 PNG, so evidence previews render a real image.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const calls = (page: Page) => page.evaluate(() => window.payoutsFixture.calls);
const earningsTable = (page: Page) => page.getByRole("table", { name: "Earnings to pay" });

test("shows totals and what's waiting to be paid, but not the saved card", async ({ page }) => {
  await openPayouts(page);
  await expect(page.getByRole("heading", { name: "Pay out" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "card" })).toHaveCount(0);
  await expect(page.getByText(/4242|Visa/)).toHaveCount(0);
  await expect(page.getByText(/was declined for/)).toHaveCount(0);
  // Paid out is what reached creators; owed is everything else, approved or not.
  const tiles = page.locator('[data-slot="stat-tile"]');
  await expect(tiles.filter({ hasText: "Total paid out" }).getByLabel("$650.00")).toBeVisible();
  await expect(tiles.filter({ hasText: "Total owed" }).getByLabel("$1,550.00")).toBeVisible();
  const table = earningsTable(page);
  await expect(table.getByRole("row")).toHaveCount(4);
  await expect(table.getByRole("columnheader", { name: "Amount" })).toBeVisible();
  await expect(table.getByText("$300.00 • $4.00 CPM")).toBeVisible();
  // A disputed payout can't be paid until the dispute closes, so it's held, not unpaid.
  await expect(table.getByText("Zahra Wibisana")).toHaveCount(0);
  await expect(table.getByRole("button", { name: "Pay", exact: true })).toHaveCount(3);
});

test("Held payments lists disputed payouts with a way to the dispute", async ({ page }) => {
  await openPayouts(page);
  await page.getByRole("tab", { name: "Held payments" }).click();
  const held = page.getByRole("table", { name: "Held payments" });
  await expect(held.getByRole("row")).toHaveCount(2);
  await expect(held.getByText("Zahra Wibisana")).toBeVisible();
  await expect(held.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
  // The status sits where Pay would; it isn't a link. The menu has View dispute,
  // black (not destructive) with no divider.
  await expect(held.getByText("Dispute open").first()).toBeVisible();
  await expect(held.getByRole("link", { name: "Dispute open" })).toHaveCount(0);
  await held.getByRole("button", { name: "Payout actions" }).first().click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["View earnings", "View dispute"]);
  await expect(menu.getByRole("separator")).toHaveCount(0);
  const viewDispute = menu.getByRole("menuitem", { name: "View dispute" });
  await expect(viewDispute).toHaveAttribute("data-variant", "default");
  // Opens that dispute's own modal, not the Disputes page.
  await viewDispute.click();
  const disputeModal = page.getByRole("dialog", { name: "Views look inflated" });
  await expect(disputeModal.getByText("Creator")).toBeVisible();
  await expect(disputeModal.getByText("Zahra Wibisana")).toBeVisible();
  await expect(disputeModal.getByText("Nov 29, 2026")).toBeVisible();
  await expect(disputeModal.getByText(/Views on this post jumped/)).toBeVisible();
  // Image evidence shows in place; the whole tile opens the viewer, with an
  // expand icon that appears on hover as the cue.
  const tile = disputeModal.getByRole("button", { name: "Expand File 1" });
  await expect(tile.getByRole("img", { name: "File 1" })).toBeVisible();
  const cue = tile.locator("span[aria-hidden]");
  await expect(cue).toHaveCSS("opacity", "0");
  await tile.hover();
  await expect(cue).toHaveCSS("opacity", "1");
  await tile.click();
  // Full screen, with arrows, the arrow keys, and a counter to step through.
  // The dispute modal steps aside while a file is open.
  await expect(page.getByRole("dialog", { name: "File 1, 1 of 3" })).toBeVisible();
  await expect(disputeModal).toBeHidden();
  await expect(page.getByText("1 / 3")).toBeVisible();
  await page.getByRole("button", { name: "Next file" }).click();
  await expect(page.getByRole("dialog", { name: "File 2, 2 of 3" })).toBeVisible();
  await expect(page.getByText("2 / 3")).toBeVisible();
  // PDFs open in the same viewer, in a frame, rather than a new tab.
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("dialog", { name: "File 3, 3 of 3" })).toBeVisible();
  await expect(page.locator('iframe[title="File 3"]')).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("dialog", { name: "File 1, 1 of 3" })).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog", { name: /of 3/ })).toHaveCount(0);
  await expect(disputeModal).toBeVisible();
  // The PDF tile opens the viewer too.
  await disputeModal.getByRole("button", { name: "Open File 3" }).click();
  await expect(page.getByRole("dialog", { name: "File 3, 3 of 3" })).toBeVisible();
  expect(page.url()).toContain("/payouts");
  // Over a PDF, keys go to the PDF frame, so close with the button.
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog", { name: /of 3/ })).toHaveCount(0);
  await expect(disputeModal).toBeVisible();
  expect(page.url()).toContain("/payouts");
  expect(await page.evaluate(() => window.payoutsFixture.openedDispute)).toBe("dispute-zahra");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // No banner: each row's info icon explains the hold on hover.
  await expect(page.getByRole("status").filter({ hasText: "on hold" })).toHaveCount(0);
  await held.getByRole("button", { name: "Why this payment is on hold" }).first().hover();
  // One line, no subtext.
  const info = page.getByText("Payment is withheld while a dispute is open");
  await expect(info).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(info).toBeHidden();
  // Hover only: clicking doesn't pin it open, and it isn't a dialog.
  const icon = held.getByRole("button", { name: "Why this payment is on hold" }).first();
  await icon.click();
  await page.mouse.move(0, 0);
  await expect(info).toBeHidden();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Pay confirms one creator, processes, then shows the receipt", async ({ page }) => {
  await openPayouts(page);
  await page.evaluate(() => (window.payoutsFixture.holding = true));
  await earningsTable(page).getByRole("button", { name: "Pay", exact: true }).first().click();
  const modal = page.getByRole("dialog", { name: "Release payment?" });
  await expect(modal.getByText("1 creator will be paid $300.00.")).toBeVisible();
  await expect(modal.getByRole("listitem")).toHaveCount(1);
  await modal.getByRole("button", { name: "Release payment" }).click();
  // While the payment goes through: the spinning logo and a wait message.
  await expect(page.getByText("Hang on a moment while we process your request.")).toBeVisible();
  await expect(page.getByRole("status", { name: "Releasing payment" })).toBeVisible();
  await page.evaluate(() => window.payoutsFixture.release());
  const receipt = page.getByRole("dialog", { name: "Payment Receipt" });
  await expect(receipt.getByText("Julia Rowniewski")).toBeVisible();
  await expect(receipt.getByText("$300.00").first()).toBeVisible();
  expect(await calls(page)).toEqual([
    { name: "payouts:approveMany", args: { payoutIds: ["payout-0"] } },
  ]);
  await page.keyboard.press("Escape");
  await expect(receipt).toBeHidden();

  await page.getByRole("tab", { name: "Past payments" }).click();
  await expect(page.getByText("Total owed")).toBeVisible();
  const past = page.getByRole("table", { name: "Past payments" });
  await expect(past.getByText("$300.00 • $4.00 CPM")).toBeVisible();
  await expect(past.getByText("Oct 30, 2026").first()).toBeVisible();
  await expect(past.getByText("Processing").first()).toBeVisible();
});

test("View earnings shows the split and nothing to act on", async ({ page }) => {
  await openPayouts(page);
  await earningsTable(page).getByRole("button", { name: "Payout actions" }).first().click();
  await page.getByRole("menuitem", { name: "View earnings" }).click();
  const modal = page.getByRole("dialog", { name: "Weekly Earnings" });
  await expect(modal.getByText("Julia Rowniewski")).toBeVisible();
  await expect(modal.getByText("$250.00")).toBeVisible(); // CPM
  await expect(modal.getByText("$50.00")).toBeVisible(); // Bonus
  await expect(modal.getByRole("button", { name: /Approve|Reject/ })).toHaveCount(0);
});

test("the row menu has View earnings, a divider, then a red Open dispute", async ({ page }) => {
  await openPayouts(page);
  await earningsTable(page).getByRole("button", { name: "Payout actions" }).first().click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["View earnings", "Open dispute"]);
  await expect(menu.getByRole("separator")).toHaveCount(1);
  await expect(menu.getByRole("menuitem", { name: "Open dispute" })).toHaveAttribute(
    "data-variant",
    "destructive",
  );
});

test("totals count to their new value when a payment is confirmed", async ({ page }) => {
  await openPayouts(page);
  const paid = page.locator('[data-slot="stat-tile"]').filter({ hasText: "Total paid out" });
  await expect(paid.getByLabel("$650.00")).toBeVisible();
  // Zahra's $250.00 is processing; Stripe confirms it.
  await page.evaluate(() => window.payoutsFixture.confirmPaid("payout-6"));
  // Mid-count, the visible number is between the old and new totals.
  const counting = paid.locator("span[aria-hidden]");
  await expect(counting).toBeVisible();
  // Then it settles on the new total.
  await expect(paid.getByLabel("$900.00")).toBeVisible();
  await expect(paid.getByText("$900.00")).toBeVisible();
});

test("column headers sort the rows both ways", async ({ page }) => {
  await openPayouts(page);
  const table = earningsTable(page);
  const amounts = () => table.locator("tbody tr td:nth-child(4)").allInnerTexts();
  const amount = table.getByRole("columnheader", { name: "Amount" });
  await amount.getByRole("button").click();
  await expect(amount).toHaveAttribute("aria-sort", "ascending");
  expect(await amounts()).toEqual(["$250.00", "$300.00", "$500.00"]);
  await amount.getByRole("button").click();
  await expect(amount).toHaveAttribute("aria-sort", "descending");
  expect(await amounts()).toEqual(["$500.00", "$300.00", "$250.00"]);
  // Other columns show they can sort too.
  await expect(table.getByRole("columnheader", { name: "Creator" })).toHaveAttribute(
    "aria-sort",
    "none",
  );
});

test("Pay all confirms who gets paid and leaves disputed payouts out", async ({ page }) => {
  await openPayouts(page);
  await page.getByRole("button", { name: "Pay all" }).click();
  const modal = page.getByRole("dialog", { name: "Release payment?" });
  await expect(modal.getByText("2 creators will be paid $1,050.00.")).toBeVisible();
  await expect(modal.getByRole("listitem")).toHaveCount(3);
  await expect(modal.getByText("Zahra Wibisana")).toBeHidden();
  await modal.getByRole("button", { name: "Release payment" }).click();
  // The modal closes and a toast sums up what was released.
  await expect(modal).toBeHidden({ timeout: 5_000 });
  await expect(page.getByText("3 payments released,")).toContainText(
    "3 payments released, $1,050.00 in total.",
  );
  // In the bottom right corner, with no close button; it goes away on its own.
  const toast = page.locator("[data-sonner-toast]");
  await expect(toast.getByRole("button", { name: "Close toast" })).toHaveCount(0);
  const box = (await toast.boundingBox())!;
  const viewport = page.viewportSize()!;
  // Sonner's default 24px corner offset, at the bottom right.
  expect(Math.abs(viewport.width - (box.x + box.width) - 24)).toBeLessThan(4);
  expect(Math.abs(viewport.height - (box.y + box.height) - 24)).toBeLessThan(4);
  await expect(toast).toBeHidden({ timeout: 10_000 });
  expect(await calls(page)).toEqual([
    { name: "payouts:approveMany", args: { payoutIds: ["payout-0", "payout-1", "payout-2"] } },
  ]);
  await expect(page.getByRole("button", { name: "Pay all" })).toBeDisabled();
});

test("while the card is declined, Pay and Pay all are disabled", async ({ page }) => {
  await openPayouts(page, "failed");
  await expect(page.getByRole("alert").filter({ hasText: "Your card was declined" })).toBeVisible();
  const reason = "Your card was declined. Use a different card first.";
  const payAll = page.getByRole("button", { name: "Pay all" });
  await expect(payAll).toBeDisabled();
  await expect(payAll).toHaveAttribute("title", reason);
  const pays = await earningsTable(page).getByRole("button", { name: "Pay", exact: true }).all();
  expect(pays.length).toBeGreaterThan(0);
  for (const pay of pays) {
    await expect(pay).toBeDisabled();
    await expect(pay).toHaveAttribute("title", reason);
  }
});

test("without a card, paying is disabled and the admin is sent to Stripe to add one", async ({
  page,
}) => {
  // Pay out is where a company adds its first card, which publishing needs too.
  await openPayouts(page, "missing");
  const banner = page.getByRole("alert").filter({ hasText: "No payment card added" });
  await expect(banner).toContainText("Add one to publish opportunities and pay creators.");
  await expect(page.getByRole("button", { name: "Pay all" })).toBeDisabled();
  for (const pay of await earningsTable(page)
    .getByRole("button", { name: "Pay", exact: true })
    .all()) {
    await expect(pay).toBeDisabled();
  }
  await banner.getByRole("button", { name: "Add card" }).click();
  await expect(page).toHaveURL(/#stripe-checkout$/);
  expect(await calls(page)).toEqual([
    { name: "stripeCustomers:setupPaymentMethod", args: { returnPath: "/payouts" } },
  ]);
});

test("back from Stripe, the card shows as saving until the webhook stores it", async ({ page }) => {
  await openPayouts(page, "missing", "&stripe=return");
  await expect(page.getByText("Saving your card with Stripe.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add card" })).toHaveCount(0);
});

test("an expired card asks to be replaced", async ({ page }) => {
  await openPayouts(page, "expired");
  await expect(page.getByText("Your payment card has expired.")).toBeVisible();
  await expect(page.getByText(/4242/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Replace card" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay all" })).toBeDisabled();
  // A payment the expired card couldn't cover doesn't add a second banner.
  await expect(page.getByText(/was declined for/)).toHaveCount(0);
});

test("members can see payouts but not pay or add a card", async ({ page }) => {
  await openPayouts(page, "member");
  await expect(earningsTable(page).getByRole("row")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Pay all" })).toBeDisabled();
  await expect(earningsTable(page).getByRole("button", { name: "Pay", exact: true })).toHaveCount(
    0,
  );
  await earningsTable(page).getByRole("button", { name: "Payout actions" }).first().click();
  await expect(page.getByRole("menuitem", { name: "Open dispute" })).toHaveCount(0);
});

test("shows the spinning logo while payouts load", async ({ page }) => {
  await openPayouts(page, "loading");
  await expect(page.getByRole("status", { name: "Loading payouts" }).first()).toBeVisible();
});

test("a refused payment explains why", async ({ page }) => {
  await openPayouts(page);
  await page.evaluate(() => (window.payoutsFixture.failWith = "payment_method_required"));
  await earningsTable(page).getByRole("button", { name: "Pay", exact: true }).first().click();
  await page.getByRole("button", { name: "Release payment" }).click();
  await expect(page.getByText("Add a valid payment card before paying creators.")).toBeVisible();
});

test("Open dispute asks why, then holds the payment", async ({ page }) => {
  await openPayouts(page);
  await earningsTable(page).getByRole("button", { name: "Payout actions" }).nth(2).click();
  await page.getByRole("menuitem", { name: "Open dispute" }).click();
  const confirm = page.getByRole("dialog", { name: "Open a dispute?" });
  await expect(
    confirm.getByText("$250.00 for Abby S. won't be paid while the dispute is open."),
  ).toBeVisible();
  await confirm.getByRole("button", { name: "Open dispute" }).click();
  await expect(confirm.getByText("Say what's wrong with these earnings.")).toBeVisible();
  // Evidence is optional: no required mark, and no error without files.
  await expect(confirm.getByText("Upload at least one file as evidence.")).toHaveCount(0);
  await expect(confirm.getByText("Evidence", { exact: true })).toBeVisible();
  await expect(confirm.getByText("Evidence*")).toHaveCount(0);
  expect(await calls(page)).toEqual([]);

  await page.evaluate(() => (window.payoutsFixture.holding = true));
  await confirm.getByLabel("What's wrong with these earnings?").fill("The post was taken down.");
  const chooser = page.waitForEvent("filechooser");
  await confirm.getByRole("button", { name: "Upload files" }).click();
  await (
    await chooser
  ).setFiles([
    { name: "post-removed.png", mimeType: "image/png", buffer: TINY_PNG },
    { name: "views-report.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") },
  ]);
  // Several files at once, each a preview tile, removable before submitting.
  await expect(confirm.getByRole("button", { name: "Open views-report.pdf" })).toBeVisible();
  await confirm.getByRole("button", { name: "Remove views-report.pdf" }).click();
  await expect(confirm.getByRole("img", { name: "post-removed.png" })).toBeVisible();
  await expect(confirm.getByRole("button", { name: "Remove post-removed.png" })).toBeVisible();
  // Clicking the preview opens it in the same full-screen viewer.
  await confirm.getByRole("button", { name: "Expand post-removed.png" }).click();
  await expect(page.getByRole("dialog", { name: "post-removed.png" })).toBeVisible();
  // One file still shows its counter, so the viewer always looks the same.
  await expect(page.getByText("1 / 1")).toBeVisible();
  await expect(page.getByRole("button", { name: "Next file" })).toHaveCount(0);
  await expect(confirm).toBeHidden();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog", { name: "post-removed.png" })).toHaveCount(0);
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Open dispute" }).click();
  // The same processing state as paying, then a confirmation, then the Held payments tab.
  await expect(page.getByText("Hang on a moment while we process your request.")).toBeVisible();
  // Release only once the dispute call is waiting (evidence uploads first).
  await expect
    .poll(async () => (await calls(page)).some((call) => call.name === "disputes:create"))
    .toBe(true);
  await page.evaluate(() => window.payoutsFixture.release());
  await expect(page.getByText("Dispute opened for Abby S.")).toBeVisible();
  await expect(page.getByText("Their payments are on hold until it's resolved.")).toBeVisible();
  await expect(page.getByText("Dispute opened for Abby S.")).toBeHidden({ timeout: 5_000 });
  // Then the same toast as the Disputes page, whose View opens the new dispute.
  const toast = page.getByText("was successfully submitted");
  await expect(toast).toContainText("Dispute for Abby Stevenson was successfully submitted");
  await page.getByRole("button", { name: "View" }).click();
  await expect(page.getByRole("dialog", { name: "Views look inflated" })).toBeVisible();
  expect(await page.evaluate(() => window.payoutsFixture.openedDispute)).toBe("dispute-1");
  await page
    .getByRole("dialog", { name: "Views look inflated" })
    .getByRole("button", { name: "Close" })
    .click();
  await expect(page.getByRole("tab", { name: "Held payments" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // (Viewing the dispute afterwards loads its evidence; that's not part of opening it.)
  const opening = (await calls(page)).filter((call) => call.name !== "media:getDisputeEvidence");
  expect(opening).toEqual([
    {
      name: "media:requestUpload",
      args: { kind: "dispute-evidence", contentType: "image/png", assignmentId: "k17assignment2" },
    },
    { name: "media:completeUpload", args: { uploadId: "upload-1" } },
    {
      name: "disputes:create",
      args: {
        assignmentId: "k17assignment2",
        postId: "post-2",
        reason: "other",
        customReason: "Disputed weekly earnings of $250.00",
        description: "The post was taken down.",
        evidenceMediaIds: ["media-1"],
      },
    },
  ]);
  const held = page.getByRole("table", { name: "Held payments" });
  await expect(held.getByText("Abby Stevenson")).toBeVisible();
  await expect(held.getByText("Dispute open")).toHaveCount(2);
});

test("cancelling Open dispute closes it without opening one", async ({ page }) => {
  await openPayouts(page);
  await earningsTable(page).getByRole("button", { name: "Payout actions" }).first().click();
  await page.getByRole("menuitem", { name: "Open dispute" }).click();
  const confirm = page.getByRole("dialog", { name: "Open a dispute?" });
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await calls(page)).toEqual([]);
});

test("a declined card is flagged, explained, and can be retried", async ({ page }) => {
  await openPayouts(page, "failed");
  const banner = page
    .getByRole("alert")
    .filter({ hasText: "Your card was declined for 1 payment." });
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: "Review" }).click();
  await expect(page.getByRole("tab", { name: "Past payments" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const past = page.getByRole("table", { name: "Past payments" });
  await expect(past.getByText("Card declined")).toBeVisible();
  // The payout a dispute stopped is held, not a failure: not here, nor in the banner's count.
  await expect(past.getByText("$43.40")).toHaveCount(0);

  await past
    .getByRole("row")
    .filter({ hasText: "Card declined" })
    .getByRole("button", { name: "Payout actions" })
    .click();
  await page.getByRole("menuitem", { name: "View receipt" }).click();
  const receipt = page.getByRole("dialog", { name: "Payment Receipt" });
  await expect(receipt.getByText(/Your card was declined/)).toBeVisible();
  await receipt.getByRole("button", { name: "Try again" }).click();
  await expect(receipt).toBeHidden();
  await expect(page.getByText(/Trying the charge again/)).toBeVisible();
  expect((await calls(page)).map((call) => call.name)).toEqual(["payments:retry"]);
  await expect(banner).toBeHidden();
});

test("an approved payout a dispute stopped is under Held payments", async ({ page }) => {
  await openPayouts(page, "failed");
  await page.getByRole("tab", { name: "Held payments" }).click();
  const held = page.getByRole("table", { name: "Held payments" });
  const row = held.getByRole("row").filter({ hasText: "$43.40" });
  await expect(row.getByText("Dispute open")).toBeVisible();
  await row.getByRole("button", { name: "Payout actions" }).click();
  await page.getByRole("menuitem", { name: "View receipt" }).click();
  // Held, not failed: Date Paid says why, with no declined alert.
  const receipt = page.getByRole("dialog", { name: "Payment Receipt" });
  await expect(receipt.getByText("On hold: dispute open")).toBeVisible();
  await expect(receipt.getByRole("alert")).toHaveCount(0);
});

test("rows don't open anything when clicked", async ({ page }) => {
  await openPayouts(page);
  await earningsTable(page).getByText("Julia Rowniewski").first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("closing the dispute confirmation moves on straight away", async ({ page }) => {
  await openPayouts(page);
  await earningsTable(page).getByRole("button", { name: "Payout actions" }).nth(2).click();
  await page.getByRole("menuitem", { name: "Open dispute" }).click();
  const confirm = page.getByRole("dialog", { name: "Open a dispute?" });
  await confirm.getByLabel("What's wrong with these earnings?").fill("The post was taken down.");
  const chooser = page.waitForEvent("filechooser");
  await confirm.getByRole("button", { name: "Upload files" }).click();
  await (
    await chooser
  ).setFiles({ name: "post-removed.png", mimeType: "image/png", buffer: TINY_PNG });
  await confirm.getByRole("button", { name: "Open dispute" }).click();
  await expect(page.getByText("Dispute opened for Abby S.")).toBeVisible({ timeout: 5_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Held payments" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("Past payments opens a receipt", async ({ page }) => {
  await openPayouts(page);
  await page.getByRole("tab", { name: "Past payments" }).click();
  await page
    .getByRole("table", { name: "Past payments" })
    .getByRole("row")
    .filter({ hasText: "Cole Abrams" })
    .getByRole("button", { name: "Payout actions" })
    .click();
  await page.getByRole("menuitem", { name: "View receipt" }).click();
  const receipt = page.getByRole("dialog", { name: "Payment Receipt" });
  await expect(receipt.getByText("Oct 30, 2026")).toBeVisible();
  await expect(receipt.getByText("$400.00")).toBeVisible();
});

test("Held payments says when nothing is on hold", async ({ page }) => {
  await openPayouts(page, "empty");
  await page.getByRole("tab", { name: "Held payments" }).click();
  await expect(page.getByText("Nothing on hold")).toBeVisible();
});

test("shows an empty state and fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPayouts(page, "empty");
  await expect(page.getByText("Nothing owed right now")).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
});

test("Pay all includes payable earnings past the first page", async ({ page }) => {
  await openPayouts(page, "many");
  // The first page holds 25 rows, one of them held, so Unpaid shows 24 (plus the
  // header); 33 are payable in all.
  await expect(earningsTable(page).getByRole("row")).toHaveCount(25);
  await page.getByRole("button", { name: "Pay all" }).click();
  const modal = page.getByRole("dialog", { name: "Release payment?" });
  await expect(modal.getByRole("listitem")).toHaveCount(33);
  await expect(modal.getByText(/Pay all again for the rest/)).toHaveCount(0);
  await modal.getByRole("button", { name: "Release payment" }).click();
  await expect(page.getByText("33 payments released")).toBeVisible();
  const [call] = await calls(page);
  expect((call.args.payoutIds as string[]).length).toBe(33);
});

test("an open receipt shows a charge that fails after it opened", async ({ page }) => {
  await openPayouts(page);
  await earningsTable(page).getByRole("button", { name: "Pay", exact: true }).first().click();
  await page
    .getByRole("dialog", { name: "Release payment?" })
    .getByRole("button", { name: "Release payment" })
    .click();
  const receipt = page.getByRole("dialog", { name: "Payment Receipt" });
  await expect(receipt.getByText("Processing")).toBeVisible();
  await page.evaluate(() => window.payoutsFixture.failCharge("payout-0"));
  await expect(receipt.getByText(/Your card was declined/)).toBeVisible();
  await expect(receipt.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a declined card can be replaced from its receipt", async ({ page }) => {
  await openPayouts(page, "failed");
  await page.getByRole("tab", { name: "Past payments" }).click();
  await page
    .getByRole("table", { name: "Past payments" })
    .getByRole("row")
    .filter({ hasText: "Card declined" })
    .getByRole("button", { name: "Payout actions" })
    .click();
  await page.getByRole("menuitem", { name: "View receipt" }).click();
  const receipt = page.getByRole("dialog", { name: "Payment Receipt" });
  await receipt.getByRole("button", { name: "Use a different card" }).click();
  await expect
    .poll(() => calls(page))
    .toEqual([{ name: "stripeCustomers:setupPaymentMethod", args: { returnPath: "/payouts" } }]);
});

test("a deactivated creator's receipt still opens", async ({ page }) => {
  await openPayouts(page, "gone");
  await page.getByRole("tab", { name: "Past payments" }).click();
  await page
    .getByRole("table", { name: "Past payments" })
    .getByRole("row")
    .filter({ hasText: "$120.00" })
    .getByRole("button", { name: "Payout actions" })
    .click();
  await page.getByRole("menuitem", { name: "View receipt" }).click();
  const receipt = page.getByRole("dialog", { name: "Payment Receipt" });
  await expect(receipt.getByText("Unavailable creator")).toBeVisible();
  await expect(receipt.getByText("Total Amount")).toBeVisible();
});

test("the open tab survives a refresh", async ({ page }) => {
  await openPayouts(page);
  await page.getByRole("tab", { name: "Held payments" }).click();
  await expect(page).toHaveURL(/[?&]tab=held/);
  await page.reload();
  await expect(page.getByRole("tab", { name: "Held payments" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByRole("tab", { name: "Past payments" }).click();
  await expect(page).toHaveURL(/[?&]tab=past/);
  // Unpaid is the default, so it needs nothing in the address.
  await page.getByRole("tab", { name: "Unpaid" }).click();
  await expect(page).not.toHaveURL(/tab=/);
});

test("a link to a tab opens it", async ({ page }) => {
  await openPayouts(page, "ready", "&tab=past");
  await expect(page.getByRole("tab", { name: "Past payments" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
