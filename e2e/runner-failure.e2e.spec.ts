import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

test("a runner that fails to start is reported by the page at once, not after the watchdog's wait", async ({
  page,
}) => {
  // The worker's script throws as it starts, as one whose engine failed to load does.
  await page.route("**/assets/runner.worker-*.js", async (route) => {
    await route.fulfill({
      body: "throw new Error('the runner failed to start');",
      contentType: "text/javascript",
    });
  });
  await page.goto("./#/model/life");

  await expect(page.getByRole("alert")).toContainText("The model runner failed to start", {
    timeout: OPEN_MS,
  });
});
