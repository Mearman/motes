import { defineConfig, devices } from "@playwright/test";

/** The browser engines the cross-engine checks run in; `MOTES_BROWSERS=chromium` limits a local run to engines that are installed. */
const ALL = ["chromium", "firefox", "webkit"] as const;
const requested = (process.env.MOTES_BROWSERS ?? ALL.join(",")).split(",");

const DEVICES = {
  chromium: devices["Desktop Chrome"],
  firefox: devices["Desktop Firefox"],
  webkit: devices["Desktop Safari"],
};

export default defineConfig({
  projects: ALL.filter((name) => requested.includes(name)).map((name) => ({
    name,
    use: DEVICES[name],
  })),
  reporter: "list",
  testDir: "e2e",
  testMatch: "*.e2e.spec.ts",
});
