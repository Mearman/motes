import { availableParallelism } from "node:os";
import { defineConfig, devices } from "@playwright/test";
import type { PlaywrightTestConfig } from "@playwright/test";
import { FIREFOX_HEADLESS, launchOptionsFor } from "./e2e/engine-launch.ts";
import { NEXT_BUILD_COMMAND } from "./e2e/support/next-build.ts";

/** The browser engines the cross-engine checks run in; `MOTES_BROWSERS=chromium` limits a local run to engines that are installed. */
const ALL = ["chromium", "firefox", "webkit"] as const;
const requested = (process.env.MOTES_BROWSERS ?? ALL.join(",")).split(",");

/** Each engine as a desktop browser, launched to draw WebGL2 without a GPU (`e2e/engine-launch.ts`). */

const DEVICES = {
  chromium: { ...devices["Desktop Chrome"], launchOptions: launchOptionsFor("chromium") },
  firefox: {
    ...devices["Desktop Firefox"],
    headless: FIREFOX_HEADLESS,
  },
  webkit: { ...devices["Desktop Safari"], launchOptions: launchOptionsFor("webkit") },
};

/** The address the built app is previewed at. The viewer checks run against the production build, since the service worker exists only there. */
/** The preview's port: `MOTES_PREVIEW_PORT` moves it on a shared machine where another run holds the default, which a reused server would otherwise answer with someone else's app. */
const PREVIEW_PORT = process.env.MOTES_PREVIEW_PORT ?? "4173";
const PREVIEW_ORIGIN = `http://127.0.0.1:${PREVIEW_PORT}`;
/** Building the app and starting the preview server on a shared machine is slow, so this only guards against a hang. */
const SERVER_START_MS = 300_000;
/** The deployed site to check instead of a local build (`e2e/offline.e2e.spec.ts` only): nothing is built or served locally then. */
const DEPLOYED = process.env.MOTES_DEPLOYED_URL;
/** What a check waits for is bounded by what the page does, so these limits only guard against a hang; they are generous because the suite also runs on shared runners under load, where Playwright's default of five seconds per assertion was missed. */
const ASSERTION_HANG_GUARD_MS = 60_000;
const TEST_HANG_GUARD_MS = 180_000;
/** A click, fill, navigation or awaited event that never settles fails at that call, naming it, instead of holding the test until a spec's own longer limit: Playwright leaves both unbounded by default. */
const ACTION_HANG_GUARD_MS = 60_000;

/** The most browsers a run starts on a developer machine. Each one loads the app's multi-megabyte lazy chunks from the one preview server, and on a many-core machine shared with other work Playwright's default (half the cores) starts enough of them at once that the Model editor did not appear within its limit; with this many it did. CI is left to Playwright's default, as its jobs run on dedicated runners. `--workers` on the command line still overrides it. */
const LOCAL_WORKERS_CAP = 2;
const LOCAL_WORKERS = Math.min(
  LOCAL_WORKERS_CAP,
  Math.max(1, Math.floor(availableParallelism() / 2)),
);

/** Everything of the configuration but the server it checks the app against, which the checks that need no app (`playwright.wasm.config.ts`) share. */
export const commonConfig = {
  // Every test builds its own context and shares nothing, so tests run in parallel and a shard (`--shard`) takes whole tests, not whole files: one file holds most of the suite's work.
  fullyParallel: true,
  // A check left focused with `only` makes every other check not run, which a green run would hide.
  forbidOnly: true,
  ...(process.env.CI === undefined ? { workers: LOCAL_WORKERS } : {}),
  projects: ALL.filter((name) => requested.includes(name)).map((name) => ({
    name,
    use: DEVICES[name],
  })),
  expect: { timeout: ASSERTION_HANG_GUARD_MS },
  // The JSON report is what `scripts/assert-no-skipped-tests.ts` reads, so a run in which any check was skipped fails.
  reporter: [
    ["list"],
    ["html", { open: "never" }],
    ["json", { outputFile: "test-results/playwright.json" }],
    // Divides a sharded run's tests by what each costs where `MOTES_BALANCE_SHARDS=1` asks it to, and does nothing otherwise.
    ["./e2e/support/cost-sharding-reporter.ts"],
  ],
  testDir: "e2e",
  testMatch: "*.e2e.spec.ts",
  timeout: TEST_HANG_GUARD_MS,
  use: {
    actionTimeout: ACTION_HANG_GUARD_MS,
    baseURL: DEPLOYED ?? PREVIEW_ORIGIN,
    navigationTimeout: ACTION_HANG_GUARD_MS,
    // A failure leaves a trace (actions, DOM snapshots, network, console) to read afterwards; a passing test keeps nothing.
    trace: "retain-on-failure",
  },
} satisfies PlaywrightTestConfig;

export default defineConfig({
  ...commonConfig,
  ...(DEPLOYED === undefined
    ? {
        webServer: {
          // The first version is previewed; the second is built for the update check.
          command: `pnpm --filter motes-app build && ${NEXT_BUILD_COMMAND} && pnpm --filter motes-app preview`,
          reuseExistingServer:
            process.env.CI === undefined && process.env.MOTES_PREVIEW_PORT === undefined,
          timeout: SERVER_START_MS,
          url: PREVIEW_ORIGIN,
        },
      }
    : {}),
});
