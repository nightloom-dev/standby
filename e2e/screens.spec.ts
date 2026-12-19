/// <reference lib="dom" />
// Every screen and state on the preview entry (fixture ports: no server, no chain), at three
// widths: click through, no horizontal scroll, nothing cut off by a card's edge, no serious or
// critical axe violation (AC-14), and mom's whole flow by keyboard alone. One full-page shot per
// screen and width goes to test-results/screens/ (git-ignored) for a person to look at.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";

const WIDTHS = [390, 768, 1440];
const CARDS = ".card, .summary, .quake, .row, .payer, .dialog";
const MOM = "C7KNOT6F3GBNNN5TJ5G573KPXLSO4RJTCP7BXVY2BCCMJQQJU4TIR4Y2";
const EXPLORER = "https://stellar.expert/explorer/testnet/tx/";

// The map's tiles are not under test: the style answers with one flat layer and nothing else leaves the page.
const EMPTY_STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: "ground", type: "background", paint: { "background-color": "#14110f" } }],
};

async function open(page: Page, path: string): Promise<void> {
  await page.route("https://tiles.openfreemap.org/**", (route) => route.fulfill({ json: EMPTY_STYLE }));
  await page.goto(`/preview${path}`);
}

/** A full-page shot once every map has drawn; toasts (fixed to the viewport) are left out. */
async function shot(page: Page, name: string): Promise<void> {
  const width = page.viewportSize()?.width ?? 0;
  for (const map of await page.locator(".map__canvas").all()) await expect(map).not.toHaveAttribute("data-state", "loading");
  // From the top, so the sticky header sits where it belongs in the stitched shot.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `test-results/screens/${width}-${name}.png`, fullPage: true, style: ".toasts { display: none; }" });
}

/** Every text or control inside a key card ends inside that card; scroll areas and hidden text are skipped. */
async function expectNothingClipped(page: Page): Promise<void> {
  const clipped = await page.evaluate((cards) => {
    const found: string[] = [];
    for (const card of document.querySelectorAll(cards)) {
      const box = card.getBoundingClientRect();
      if (box.width === 0) continue;
      if (box.left < -0.5 || box.right > window.innerWidth + 0.5) found.push(`${card.className} leaves the page`);
      for (const inner of card.querySelectorAll("*")) {
        if (inner.closest(".sr-only, .map, svg, [hidden]")) continue;
        const style = getComputedStyle(inner);
        if (style.display === "inline" || style.display === "contents" || style.visibility === "hidden") continue;
        // A text field scrolls its own text by design.
        const scrolls = style.overflowX === "auto" || style.overflowX === "scroll" || inner.matches("input, textarea, select");
        if (inner.scrollWidth > inner.clientWidth + 1 && !scrolls) {
          found.push(`${inner.className || inner.tagName} overflows inside ${card.className}`);
        }
        const at = inner.getBoundingClientRect();
        if (at.width > 0 && (at.left < box.left - 0.5 || at.right > box.right + 0.5)) {
          found.push(`${inner.className || inner.tagName} crosses the edge of ${card.className}`);
        }
      }
    }
    return found;
  }, CARDS);
  expect(clipped).toEqual([]);
}

/** The screen as it stands: sound at this width, and a full-page shot of it. */
async function check(page: Page, name: string): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "the page scrolls sideways").toBeLessThanOrEqual(0);
  await expectNothingClipped(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  const grave = violations.filter(({ impact }) => impact === "serious" || impact === "critical");
  expect(grave.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
  await shot(page, name);
}

/** Presses Tab until `target` has focus: proof that the keyboard reaches it in order. */
async function tabTo(page: Page, target: Locator, most = 80): Promise<void> {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < most; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab never reached ${target.toString()}`);
}

async function press(page: Page, target: Locator, key = "Enter"): Promise<void> {
  await tabTo(page, target);
  await page.keyboard.press(key);
}

async function type(page: Page, target: Locator, text: string): Promise<void> {
  await tabTo(page, target);
  await page.keyboard.type(text);
}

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
      await check(page, "mom-7-quote");
      await press(page, page.getByRole("button", { name: "Confirm with passkey" }));

      await expect(title).toHaveText("Paid ₱1,500.00 to Santos Pharmacy", { timeout: 15_000 });
      const receipt = page.locator(".receipt");
      await expect(receipt.getByText("Paid", { exact: true })).toBeVisible();
      for (const name of [/Spend transaction/, /Gaian payment transaction/, /Settle transaction/]) {
        await expect(receipt.getByRole("link", { name })).toHaveAttribute("href", new RegExp(`^${EXPLORER}[0-9a-f]{64}$`));
      }
      await check(page, "mom-8-receipt");
      await press(page, page.getByRole("button", { name: "Done" }));

      // A second payment set to fail in the sandbox: the family gets every share back.
      await expect(title).toHaveText("Ready to pay");
      await press(page, page.getByRole("button", { name: "Pay a merchant" }));
      await type(page, page.getByLabel(/QR text/), qr);
      await type(page, page.getByLabel("Amount in PHP"), "800");
      await press(page, page.getByRole("checkbox", { name: /make this payout fail/ }), "Space");
      await press(page, page.getByRole("button", { name: "Get a quote" }));
      await press(page, page.getByRole("button", { name: "Confirm with passkey" }));
      await expect(title).toHaveText("The payout failed, and the family got every share back", { timeout: 15_000 });
      await expect(page.locator(".receipt").getByRole("link", { name: /Refund transaction/ })).toBeVisible();
      await check(page, "mom-9-refund");
      await press(page, page.getByRole("button", { name: "Done" }));

      await press(page, page.getByRole("link", { name: "See the family line #1" }));
      await expect(page.getByRole("heading", { level: 1 })).toContainText(/Line #1, open for 4\d h\./);
      await page.getByRole("tab", { name: /Spends/ }).click();
      await expect(page.locator(".row")).toHaveCount(4);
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
