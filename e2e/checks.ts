/// <reference lib="dom" />
// What every screen test checks on the preview entry: no horizontal scroll, nothing cut off by a
// card's edge, no serious or critical axe violation (AC-14), a full-page shot for a person to look
// at, and the keyboard helpers that walk mom's flow without a mouse.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";

const CARDS = ".card, .summary, .quake, .row, .payer, .dialog";
export const MOM = "C7KNOT6F3GBNNN5TJ5G573KPXLSO4RJTCP7BXVY2BCCMJQQJU4TIR4Y2";
export const EXPLORER = "https://stellar.expert/explorer/testnet/tx/";

// The map's tiles are not under test: the style answers with one flat layer and nothing else leaves the page.
const EMPTY_STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: "ground", type: "background", paint: { "background-color": "#14110f" } }],
};

export async function open(page: Page, path: string): Promise<void> {
  await page.route("https://tiles.openfreemap.org/**", (route) => route.fulfill({ json: EMPTY_STYLE }));
  await page.goto(`/preview${path}`);
}

/** Every map frame on the page has drawn or given up. MapLibre is a lazy chunk, so a frame can still be empty. */
export async function mapsDrawn(page: Page): Promise<void> {
  for (const frame of await page.locator(".map__frame").all()) {
    await expect(frame.locator(".map__canvas")).toHaveAttribute("data-state", /^(ready|failed)$/);
  }
}

/** AC-14: axe finds no serious or critical violation on the page as it stands. */
export async function expectNoGraveViolations(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const grave = violations.filter(({ impact }) => impact === "serious" || impact === "critical");
  expect(grave.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** A full-page shot once every map has drawn; toasts (fixed to the viewport) are left out. */
async function shot(page: Page, name: string): Promise<void> {
  const width = page.viewportSize()?.width ?? 0;
  await mapsDrawn(page);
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

/** The screen as it stands: sound at this width, and a full-page shot of it unless `name` is null. */
export async function check(page: Page, name: string | null): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "the page scrolls sideways").toBeLessThanOrEqual(0);
  await expectNothingClipped(page);
  await expectNoGraveViolations(page);
  if (name !== null) await shot(page, name);
}

/** Presses Tab until `target` has focus: proof that the keyboard reaches it in order. */
export async function tabTo(page: Page, target: Locator, most = 80): Promise<void> {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < most; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab never reached ${target.toString()}`);
}

export async function press(page: Page, target: Locator, key = "Enter"): Promise<void> {
  await tabTo(page, target);
  await page.keyboard.press(key);
}

export async function type(page: Page, target: Locator, text: string): Promise<void> {
  await tabTo(page, target);
  await page.keyboard.type(text);
}
