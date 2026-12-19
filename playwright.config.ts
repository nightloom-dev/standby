// Playwright runs only e2e/. The specs need live services, so they are not part of scripts/verify.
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

export default defineConfig({
  testDir: "e2e",
  // A testnet transaction needs a closed ledger.
  timeout: 90_000,
  use: {
    baseURL: "http://localhost:5173",
    browserName: "chromium",
    launchOptions: { executablePath: chromium() },
  },
  webServer: [
    { command: "npm run dev -w server", url: "http://localhost:8787/api/health", reuseExistingServer: false },
    { command: "npm run dev -w web", url: "http://localhost:5173", reuseExistingServer: false },
  ],
});
