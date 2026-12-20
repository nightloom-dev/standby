// AC-13: the live path on the production URL (testnet). /api/health names the network, the latest
// ledger, both contracts and the settlement USDC balance; then mom's replay flow AC-07 → AC-08 →
// AC-10 runs end to end with passkeys on a virtual authenticator. The network log also checks
// AC-12 at level P: no host but our own origin and the map's.
//
// It spends sandbox orders and Channels fair use, so it never runs on push. By hand, or from a
// workflow_dispatch job, at each milestone:
//   LIVE=1 BASE_URL=https://<production host> QR='<sandbox merchant QR>' npx playwright test e2e/ac-13.spec.ts
// Needs, besides the deployed contracts and live watchers, at least one confirmed quake in the
// last 7 days. The spec runs `scripts/seed --recipient <address>` itself: a replay line
// (since = now − 7 d) for that wallet with three payers holding test USDC and allowances. The
// machine running the spec needs DEMO_PAYER_SECRETS (three seeds) and SETTLEMENT_SECRET in the
// repo's .env; both are naezo's (N7), and without them the run stops at the seed step.
import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { addVirtualAuthenticator } from "./passkey.ts";

const BASE_URL = process.env.BASE_URL;
const QR = process.env.QR ?? "";
test.skip(!process.env.LIVE || !BASE_URL, "the production path: run with LIVE=1 and BASE_URL");
test.use({ baseURL: BASE_URL });
// In order: a failed health check stops the run before any sandbox order is spent.
test.describe.configure({ mode: "serial" });

const CONTRACT = /^C[A-Z2-7]{55}$/;
const EXPLORER_TX = /^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}$/;
// The map's style and tiles are the one other host the page loads.
const TILES = "https://tiles.openfreemap.org";
// A refund waits until Gaian's payment can no longer land: its maxTime (at most 1 h) plus 60 s.
const REFUND_WAIT_MS = 65 * 60_000;

type Feed = {
  quakes: { quakeId: string; feeds: { usgs: { timeMs: number; lat: number; lon: number } }; onchain: { confirmed: boolean } }[];
};

test("health: testnet, the latest ledger, both contracts and the settlement balance", async ({ request }) => {
  const health = await (await request.get("/api/health")).json();
  expect(health).toEqual({
    network: "testnet",
    latestLedger: expect.any(Number),
    line: expect.stringMatching(CONTRACT),
    quakeRegistry: expect.stringMatching(CONTRACT),
    settlementUsdc: expect.stringMatching(/^\d+$/),
  });
  expect(health.latestLedger).toBeGreaterThan(0);
});

test("replay: mom's line opens on a past quake, pays a QR, then a failed payout is refunded", async ({ page, request }) => {
  test.setTimeout(REFUND_WAIT_MS + 15 * 60_000);
  expect(QR, "QR: a merchant QR the Gaian sandbox accepts").not.toBe("");
  await addVirtualAuthenticator(page);
  const origin = new URL(BASE_URL ?? "").origin;
  const otherHosts: string[] = [];
  page.on("request", (sent) => {
    const url = new URL(sent.url());
    if (url.protocol.startsWith("http") && url.origin !== origin && url.origin !== TILES) otherHosts.push(sent.url());
  });

  // Home is the epicentre of the newest confirmed quake, the one mom's screen offers first, so
  // the line opens on it as a replay.
  const { quakes }: Feed = await (await request.get("/api/feed?days=7")).json();
  const [quake] = quakes.filter((each) => each.onchain.confirmed).sort((a, b) => b.feeds.usgs.timeMs - a.feeds.usgs.timeMs);
  expect(quake, "a confirmed quake in the last 7 days").toBeDefined();
  const { lat, lon } = quake?.feeds.usgs ?? { lat: 0, lon: 0 };

  const title = page.locator(".step-title");
  await test.step("AC-03: a passkey wallet and a home kept on the phone", async () => {
    await page.goto("/mom");
    await page.getByRole("button", { name: "Create wallet" }).click();
    await expect(title).toHaveText("Tap your home", { timeout: 60_000 });
    await page.getByLabel("Latitude").fill(lat.toFixed(4));
    await page.getByLabel("Longitude").fill(lon.toFixed(4));
    await page.getByRole("button", { name: "Save home on this phone" }).click();
    await expect(title).toHaveText("No family line yet");
  });

  const lineId = await test.step("the family's replay line for her wallet, then her home linked to it", async () => {
    const link = new URL((await page.locator(".copy-link .mono").textContent()) ?? "");
    const mom = link.searchParams.get("recipient") ?? "";
    expect(mom).toMatch(CONTRACT);
    execFileSync("scripts/seed", ["--recipient", mom], { stdio: "inherit" });
    await page.reload();
    await expect(title).toHaveText(/^Link your home to line #\d+$/, { timeout: 30_000 });
    const id = Number(/#(\d+)/.exec((await title.textContent()) ?? "")?.[1]);
    await page.getByRole("button", { name: "Link home with passkey" }).click();
    return id;
  });

  await test.step("AC-07: the past quake opens the line, labelled REPLAY", async () => {
    await expect(title).toHaveText("A quake near home was confirmed", { timeout: 60_000 });
    await expect(page.locator(".mom-quake .replay")).toContainText(quake?.quakeId ?? "");
    await page.getByRole("button", { name: "Open my line" }).click();
    await expect(title).toHaveText("Ready to pay", { timeout: 120_000 });
    await page.goto(`/line/${lineId}?tab=unlocks`);
    await expect(page.locator(".row").filter({ hasText: "REPLAY" })).toContainText(quake?.quakeId ?? "");
  });

  await test.step("AC-08: a QR paid from three payers in one spend, with all three hashes", async () => {
    await page.goto("/mom");
    await page.getByRole("button", { name: "Pay a merchant" }).click();
    await page.getByLabel(/QR text/).fill(QR);
    await page.getByLabel(/^Amount in /).fill("100");
    await page.getByRole("button", { name: "Get a quote" }).click();
    for (const fee of ["Gaian protocol fee", "Gaian minimum fee"]) {
      await expect(page.locator(".quote")).toContainText(new RegExp(`${fee}\\s*[\\d.]+ USD`), { timeout: 30_000 });
    }
    await page.getByRole("button", { name: "Confirm with passkey" }).click();
    await expect(title).toHaveText(/^Paid .+ to /, { timeout: 180_000 });
    const receipt = page.locator(".receipt");
    await expect(receipt).toContainText("Spend transaction, 3 transfers");
    for (const name of [/Spend transaction/, /Gaian payment transaction/, /Settle transaction/]) {
      await expect(receipt.getByRole("link", { name })).toHaveAttribute("href", EXPLORER_TX);
    }
    await page.getByRole("button", { name: "Done" }).click();
  });

  await test.step("AC-10: a payout Gaian fails is refunded to each payer", async () => {
    await page.getByRole("button", { name: "Pay a merchant" }).click();
    await page.getByLabel(/QR text/).fill(QR);
    await page.getByLabel(/^Amount in /).fill("50");
    await page.getByRole("checkbox", { name: /ask Gaian to fail this payout/ }).check();
    await page.getByRole("button", { name: "Get a quote" }).click();
    const ordered = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/pay/order");
    await page.getByRole("button", { name: "Confirm with passkey" }).click();
    const { orderId } = await (await ordered).json();
    // Each read of the order's status is what makes the server settle it (server-api.md §7 step 6).
    const outcome = async () => (await (await request.get(`/api/pay/${orderId}`)).json()).outcome;
    await expect.poll(outcome, { timeout: REFUND_WAIT_MS, intervals: [15_000] }).toMatch(/^(refunded|review)$/);
    expect(await outcome(), "the payment went out before Gaian failed it").toBe("refunded");
    await page.goto(`/line/${lineId}?tab=spends`);
    await expect(page.locator(".row").first().getByText("Refunded", { exact: true })).toBeVisible();
  });

  expect(otherHosts, "AC-12: the browser called no other host").toEqual([]);
});
