/// <reference lib="dom" />
// Every screen and state on the preview entry (fixture ports: no server, no chain), at three
// widths: click through, no horizontal scroll, nothing cut off by a card's edge, no serious or
// critical axe violation (AC-14), and mom's whole flow by keyboard alone. One full-page shot per
// screen and width goes to test-results/screens/ (git-ignored) for a person to look at.
import { expect, test } from "@playwright/test";
import { check, EXPLORER, MOM, open, press, tabTo, type } from "./checks.ts";

const WIDTHS = [390, 768, 1440];

for (const width of WIDTHS) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    // An axe run and a shot per state add up over mom's dozen states.
    test.describe.configure({ timeout: 120_000 });

    test("Feed: list, selection in the URL, days filter, a confirmation arriving", async ({ page }) => {
      await open(page, "/");
      await expect(page.getByRole("heading", { level: 1 })).toContainText("confirmed on-chain");
      const sarangani = page.getByRole("button", { name: /Sarangani/ });
      await expect(sarangani).toBeVisible();
      await expect(page.locator(".quake")).toHaveCount(10);
      await check(page, "feed");

      await sarangani.click();
      await expect(page).toHaveURL(/quake=us7000u7c4/);
      await expect(sarangani).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByRole("link", { name: /us7000u7c4/ })).toBeVisible();
      await check(page, "feed-selected");

      await page.getByRole("radio", { name: "24 hours" }).click();
      await expect(page).toHaveURL(/days=1/);
      await expect(page.locator(".quake")).toHaveCount(4);

      // The second answer of the fixture feed has the Masohi event confirmed by the registry.
      await page.getByRole("button", { name: "Refresh" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Masohi" })).toBeVisible();
      await check(page, "feed-day");

      await page.reload();
      await expect(page.getByRole("radio", { name: "24 hours" })).toBeChecked();
      await expect(sarangani).toHaveAttribute("aria-expanded", "true");
    });

    test("LineView: on standby, payers, ledger, spends with a receipt, unlocks with REPLAY", async ({ page }) => {
      await open(page, "/line/1");
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Line #1, on standby.");
      await expect(page.locator(".payer")).toHaveCount(3);
      await expect(page.getByText("€120.00")).toBeVisible();
      await expect(page.getByRole("table", { name: /Fairness ledger/ })).toBeVisible();
      await check(page, "line-payers");

      await page.getByRole("tab", { name: /Spends/ }).click();
      await expect(page).toHaveURL(/tab=spends/);
      await expect(page.getByText("Refunded", { exact: true })).toBeVisible();
      await expect(page.getByText("Paid", { exact: true })).toBeVisible();
      await check(page, "line-spends");

      await page.getByRole("button", { name: "Receipt of spend #2" }).click();
      const receipt = page.getByRole("dialog");
      await expect(receipt).toContainText("25.8461539");
      await expect(receipt).toContainText("Returned to each payer");
      await expect(receipt.getByRole("link", { name: /fe5733/ })).toHaveAttribute("href", `${EXPLORER}fe573305206078e9d65af83bac55a312b942183c44ae7c28d0b2fcf2c33ac5b1`);
      await check(page, "line-receipt");
      await page.keyboard.press("Escape");
      await expect(receipt).toBeHidden();

      await page.getByRole("tab", { name: /Unlocks/ }).click();
      await expect(page).toHaveURL(/tab=unlocks/);
      await expect(page.getByText("REPLAY", { exact: true })).toHaveCount(1);
      await expect(page.locator(".row").filter({ hasText: "REPLAY" })).toContainText("us7000u5ab");
      await check(page, "line-unlocks");
    });

    test("Mom, by keyboard alone: wallet, home, link, unlock, pay, refund, then the line shows it", async ({ page }) => {
      await open(page, "/mom");
      const qr = (await page.locator(".preview-note code").textContent()) ?? "";
      const title = page.locator(".step-title");
      await expect(title).toHaveText("Create your wallet");
      await check(page, "mom-1-wallet");
      await press(page, page.getByRole("button", { name: "Create wallet" }));

      await expect(title).toHaveText("Tap your home");
      await expect(title).toBeFocused();
      await check(page, "mom-2-home");
      await press(page, page.getByRole("button", { name: "Save home on this phone" }));
      await expect(page.getByText("Degrees north, −90 to 90")).toBeVisible();
      await type(page, page.getByLabel("Latitude"), "6.1164");
      await type(page, page.getByLabel("Longitude"), "125.1716");
      await press(page, page.getByRole("button", { name: "Save home on this phone" }));

      await expect(title).toHaveText("Link your home to line #1");
      await check(page, "mom-3-link");
      await press(page, page.getByRole("button", { name: "Link home with passkey" }));

      await expect(title).toHaveText("A quake near home was confirmed");
      await expect(page.locator(".mom-quake")).toContainText("14 km W of Sarangani");
      await expect(page.getByRole("heading", { level: 1 })).toContainText("confirmed.");
      await check(page, "mom-4-unlock");
      await press(page, page.getByRole("button", { name: "Open my line" }));
      await expect(page.getByRole("list", { name: "Opening the line" })).toBeVisible();

      await expect(title).toHaveText("Ready to pay", { timeout: 10_000 });
      await expect(page.locator(".mom-open__figure")).toHaveText("₱10,277.25");
      await expect(page.locator(".step--open")).toContainText("from Ana · Madrid, Luis · Toronto and Marta · London");
      await check(page, "mom-5-open");
      // Her map stops at zone level, so no tile request shows the tile server her street.
      const zoomIn = page.getByRole("button", { name: "Zoom in" });
      for (let clicks = 0; clicks < 4 && (await zoomIn.isEnabled()); clicks += 1) await zoomIn.click();
      await expect(zoomIn).toBeDisabled();

      await press(page, page.getByRole("button", { name: "Pay a merchant" }));
      await expect(title).toHaveText("Scan the merchant’s QR");
      await type(page, page.getByLabel(/QR text/), "not a merchant code");
      await type(page, page.getByLabel("Amount in PHP"), "1500");
      await press(page, page.getByRole("button", { name: "Get a quote" }));
      await expect(page.getByRole("alert")).toContainText("That QR is not a merchant code");
      await check(page, "mom-6-scan");
      await tabTo(page, page.getByLabel(/QR text/));
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type(qr);
      await press(page, page.getByRole("button", { name: "Get a quote" }));

      await expect(title).toHaveText("Pay ₱1,500.00 to Santos Pharmacy?");
      await expect(page.locator(".quote")).toContainText("25.7262 USDC");
      await expect(page.locator(".quote")).toContainText("0.05 USD");
      await expect(page.locator(".quote__shares tr")).toHaveCount(3);
      // Luis's wallet is empty in the fixture family: the quote says who covered his share.
      const covered = "Luis · Toronto has an empty wallet, so Ana · Madrid and Marta · London covered that share.";
      await expect(page.getByText(covered)).toBeVisible();
      await check(page, "mom-7-quote");
      await press(page, page.getByRole("button", { name: "Confirm with passkey" }));

      await expect(title).toHaveText("Paid ₱1,500.00 to Santos Pharmacy", { timeout: 15_000 });
      const receipt = page.locator(".receipt");
      await expect(receipt.getByText("Paid", { exact: true })).toBeVisible();
      await expect(receipt.locator(".receipt__amount")).toContainText("25.7262");
      await expect(receipt).toContainText("Spend transaction, 2 transfers");
      await expect(page.getByText(covered)).toBeVisible();
      // Beside it, the same transactions as they landed; and the summary is read again.
      const trail = page.getByRole("region", { name: "This payment on testnet" });
      for (const name of [/Spend transaction/, /Gaian payment transaction/, /Settle transaction/]) {
        await expect(receipt.getByRole("link", { name })).toHaveAttribute("href", new RegExp(`^${EXPLORER}[0-9a-f]{64}$`));
        await expect(trail.getByRole("link", { name })).toHaveAttribute("href", new RegExp(`^${EXPLORER}[0-9a-f]{64}$`));
      }
      await expect(page.locator(".summary")).toContainText("150.19 USDC from 3 payers");
      await check(page, "mom-8-receipt");
      await press(page, page.getByRole("button", { name: "Done" }));

      // A second payment Gaian is asked to fail: in the fixture it fails after our payment went
      // out and Gaian keeps the USDC, so the server advances the refund (Day-1 check 1c).
      await expect(title).toHaveText("Ready to pay");
      await press(page, page.getByRole("button", { name: "Pay a merchant" }));
      await type(page, page.getByLabel(/QR text/), qr);
      await type(page, page.getByLabel("Amount in PHP"), "800");
      await press(page, page.getByRole("checkbox", { name: /ask Gaian to fail this payout/ }), "Space");
      await press(page, page.getByRole("button", { name: "Get a quote" }));
      await expect(page.getByText(/Gaian keeps that USDC, so Standby advances the refund/)).toBeVisible();
      await press(page, page.getByRole("button", { name: "Confirm with passkey" }));
      await expect(title).toHaveText("The payout failed, and each share went back", { timeout: 15_000 });
      await expect(page.locator(".receipt")).toContainText("Standby advanced the refund: each share is back with its payer.");
      await expect(page.locator(".receipt").getByText("Refunded", { exact: true })).toBeVisible();
      await expect(page.locator(".receipt")).toContainText("Returned to each payer");
      for (const name of [/Gaian payment transaction/, /Refund transaction/]) {
        await expect(page.locator(".receipt").getByRole("link", { name })).toHaveAttribute("href", new RegExp(`^${EXPLORER}[0-9a-f]{64}$`));
        await expect(trail.getByRole("link", { name })).toHaveAttribute("href", new RegExp(`^${EXPLORER}[0-9a-f]{64}$`));
      }
      await check(page, "mom-9-refund");
      await press(page, page.getByRole("button", { name: "Done" }));

      // A third payment, which the fixture cancels after our payment landed (REVIEW_FIAT): nothing
      // is settled and the shares stay held, so a person decides.
      await expect(title).toHaveText("Ready to pay");
      await press(page, page.getByRole("button", { name: "Pay a merchant" }));
      await type(page, page.getByLabel(/QR text/), qr);
      await type(page, page.getByLabel("Amount in PHP"), "404");
      await press(page, page.getByRole("button", { name: "Get a quote" }));
      await press(page, page.getByRole("button", { name: "Confirm with passkey" }));
      await expect(title).toHaveText("Gaian closed the order, and it needs review", { timeout: 15_000 });
      await expect(page.locator(".receipt").getByText("Needs review", { exact: true })).toBeVisible();
      await expect(page.locator(".receipt")).toContainText("Gaian closed the order after our payment to it went out.");
      await check(page, "mom-10-review");
      await press(page, page.getByRole("button", { name: "Done" }));

      await press(page, page.getByRole("link", { name: "See the family line #1" }));
      await expect(page.getByRole("heading", { level: 1 })).toContainText(/Line #1, open for 4\d h\./);
      await page.getByRole("tab", { name: /Spends/ }).click();
      await expect(page.locator(".row")).toHaveCount(5);
      await expect(page.locator(".row").first().getByText("Needs review", { exact: true })).toBeVisible();
      await page.getByRole("tab", { name: /Unlocks/ }).click();
      await expect(page.locator(".row")).toHaveCount(2);
      await expect(page.getByText("REPLAY", { exact: true })).toHaveCount(1);
      await expect(page.getByText("Open now")).toBeVisible();
    });

    test("Join: a passkey wallet, a cap in euros with its live USDC value, one signature", async ({ page }) => {
      await open(page, "/join/1");
      await expect(page.getByRole("heading", { level: 1 })).toContainText("in your own currency.");
      await expect(page.locator(".step-title")).toHaveText("First, a passkey wallet");
      await check(page, "join-1-wallet");
      await page.getByRole("button", { name: "Create wallet" }).click();

      await expect(page.locator(".step-title")).toHaveText("Your cap");
      await page.getByLabel("Cap", { exact: true }).fill("100");
      await expect(page.locator(".cap-preview__figure")).toHaveText("≈ 108.50 USDC");
      await expect(page.locator(".cap-preview")).toContainText("at 1 EUR = 1.0850 USD");
      await check(page, "join-2-cap");
      await page.getByLabel("Currency of your cap").selectOption("GBP");
      await expect(page.locator(".cap-preview__figure")).toHaveText("≈ 126.40 USDC");
      await page.getByRole("button", { name: "Join with passkey" }).click();

      await expect(page.locator(".step-title")).toHaveText("You joined line #1");
      await expect(page.getByRole("link", { name: /Join transaction/ })).toHaveAttribute("href", new RegExp(`^${EXPLORER}`));
      await check(page, "join-3-done");
      await page.getByRole("link", { name: "See line #1" }).click();
      await expect(page.locator(".payer")).toHaveCount(4);
    });

    test("NewLine: a line for mom's address, a replay rule, then its join link", async ({ page }) => {
      await open(page, `/family/new?recipient=${MOM}`);
      await expect(page.getByRole("heading", { level: 1 })).toContainText("before it is needed.");
      await page.getByRole("button", { name: "Create wallet" }).click();
      await expect(page.locator(".step-title")).toHaveText("The rule");
      await expect(page.getByLabel("Parent's wallet address")).toHaveValue(MOM);
      await page.getByRole("checkbox", { name: /Replay/ }).check();
      await check(page, "new-1-rule");
      await page.getByLabel("Within").fill("900");
      await page.getByRole("button", { name: "Create the line with passkey" }).click();
      await expect(page.getByText("Whole kilometres, 1 to 500.")).toBeVisible();
      await page.getByLabel("Within").fill("150");
      await page.getByRole("button", { name: "Create the line with passkey" }).click();

      await expect(page.locator(".step-title")).toHaveText("Line #2 is on testnet");
      await expect(page.locator(".copy-link")).toContainText("/preview/join/2");
      await check(page, "new-2-created");
      await page.getByRole("link", { name: "See line #2" }).click();
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Line #2, on standby.");
      await expect(page.getByText("Nobody has joined yet")).toBeVisible();
      await expect(page.getByText("within 150 km of home")).toBeVisible();
    });
  });
}

test("loading states: each screen while its first read is on the way", async ({ page }) => {
  // `?hold` makes the preview's fixture ports never answer, so each screen stays on its loading state.
  const states: [string, string][] = [
    ["/", "Loading events"],
    ["/line/1", "Loading the line"],
    ["/mom", "Loading"],
    ["/join/1", "Loading the line"],
    ["/family/new", "Loading your wallet"],
  ];
  for (const [path, label] of states) {
    await open(page, `${path}?hold`);
    await expect(page.locator(`[role=status][aria-busy=true][aria-label="${label}"]`)).toBeVisible();
    await check(page, null);
  }
});

test("a line the contract does not have, and an address with no screen, say so plainly", async ({ page }) => {
  await open(page, "/line/7");
  await expect(page.getByRole("alert")).toContainText("No such line on testnet");
  await check(page, "error-line");
  await open(page, "/join/7");
  await expect(page.getByRole("alert")).toContainText("No such line on testnet");
  await open(page, "/nowhere");
  await expect(page.getByText("There is no such page")).toBeVisible();
  await check(page, "error-page");
});
