import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The run controls that act on the built model, by their accessible names. */
const BUTTONS = ["Play", "Back to tick 0", "Back one tick", "Step"] as const;

test("the run controls that act on the model are disabled, with the reason, until it is built", async ({
  page,
}) => {
  // The worker's script is held back until the check lets it through, so the model stays unbuilt for as long as the check looks at it.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/assets/runner.worker-*.js", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("./#/model/life");

  const toolbar = page.getByRole("toolbar", { name: "Run controls" });
  await expect(toolbar).toBeVisible({ timeout: OPEN_MS });
  await Promise.all(
    BUTTONS.map(async (name) => {
      const button = toolbar.getByRole("button", { name });
      await expect(button).toBeDisabled();
      await expect(button).toHaveAccessibleDescription(
        "The run controls are unavailable until the model is built.",
      );
    }),
  );
  // By attribute: the browsers leave a disabled slider's thumb out of the role query, though it keeps its role and its aria-disabled.
  const tick = toolbar.locator('[role="slider"][aria-label="Tick"]');
  await expect(tick).toBeDisabled();
  await expect(tick).toHaveAccessibleDescription(
    "The run controls are unavailable until the model is built.",
  );

  const running = page.getByRole("contentinfo", { name: "Status bar" });
  await expect(running).toContainText("Building");

  release();

  const step = toolbar.getByRole("button", { name: "Step" });
  await expect(step).toBeEnabled({ timeout: OPEN_MS });
  await Promise.all(
    BUTTONS.map(async (name) => {
      const button = toolbar.getByRole("button", { name });
      await expect(button).toBeEnabled();
      await expect(button).toHaveAccessibleDescription("");
    }),
  );
  await expect(tick).toBeEnabled();
  await expect(running).toContainText("Paused");
  await step.click();
  await expect(toolbar.getByText("1", { exact: true })).toBeVisible();
});
