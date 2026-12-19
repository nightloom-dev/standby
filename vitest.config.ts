import { configDefaults, defineConfig } from "vitest/config";

// e2e/ is Playwright's. .longhaul/tmp/ and .claude/worktrees/ hold other worktrees of this repo
// (Longhaul workers and the test-count base): their tests are not ours to run.
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, "e2e/**", ".longhaul/**", ".claude/**"] },
});
