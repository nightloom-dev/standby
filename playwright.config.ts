// Playwright runs only e2e/, in Chromium. The screen specs run on the fixture preview and need
// only the web dev server (WEB_PORT, default 5173). The live specs (LIVE=1) also start the server
// runner on 8787 and need testnet. Not part of scripts/verify: CI has no browser.
import { globSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

/**
 * Browsers are never downloaded: PW_CHROMIUM names the binary, or the newest Chromium build
 * already in the Playwright cache is used.
 */
function chromium(): string | undefined {
  if (process.env.PW_CHROMIUM) return process.env.PW_CHROMIUM;
  const cache = join(homedir(), ".cache", "ms-playwright");
  const build = (path: string) => Number(/chromium-(\d+)/.exec(path)?.[1]);
  const [newest] = globSync("chromium-*/chrome-linux*/chrome", { cwd: cache }).sort((a, b) => build(b) - build(a));
  return newest && join(cache, newest);
}

const live = Boolean(process.env.LIVE);
// BASE_URL points the specs at a deployed site (AC-13 on prod): no local servers then.
const remote = process.env.BASE_URL;
const webPort = Number(process.env.WEB_PORT ?? 5173);
const web = {
  command: "npm run dev -w web",
  url: `http://localhost:${webPort}`,
  env: { WEB_PORT: String(webPort) },
  reuseExistingServer: false,
};

export default defineConfig({
  testDir: "e2e",
  // A testnet transaction needs a closed ledger.
  timeout: 90_000,
  use: {
    baseURL: remote ?? `http://localhost:${webPort}`,
    browserName: "chromium",
    launchOptions: { executablePath: chromium() },
  },
  webServer: remote
    ? []
    : live
      ? [{ command: "npm run dev -w server", url: "http://localhost:8787/api/health", reuseExistingServer: false }, web]
      : [web],
});
