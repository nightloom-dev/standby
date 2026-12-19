// AC-14: `/`, `/line/:id` and `/mom` have no serious or critical axe violation at 390, 768 and
// 1440 px. On the fixture preview, so only the web dev server runs. screens.spec.ts runs the same
// axe check on every state of every screen; this is the acceptance gate on the three named ones.
import { expect, test } from "@playwright/test";
import { expectNoGraveViolations, mapsDrawn, open } from "./checks.ts";

// Each screen with the first element that shows only once its reads have answered, and whether
// it shows a map (mom's first step, the wallet, has none).
const SCREENS = [
  { path: "/", loaded: ".quake", map: true },
  { path: "/line/1", loaded: ".payer", map: false },
  { path: "/mom", loaded: ".step-title", map: false },
];

for (const width of [390, 768, 1440]) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: 900 }, reducedMotion: "reduce" });

    for (const { path, loaded, map } of SCREENS) {
      test(`${path}: no serious or critical axe violation`, async ({ page }) => {
        await open(page, path);
        await expect(page.locator(loaded).first()).toBeVisible();
        await expect(page.locator(".map__frame")).toHaveCount(map ? 1 : 0);
        await mapsDrawn(page);
        await expectNoGraveViolations(page);
      });
    }
  });
}
