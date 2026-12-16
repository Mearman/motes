import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { createModelWorld } from "@mearman/motes-wasm";
import { fnv1a64 } from "../src/web/index.ts";
import { addLineAfter, showOnly, viewFrame } from "./support/views.ts";

/** Opening the model page and rebuilding the world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** A window wide enough for the editor beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** The setup's salt the edit gives the Game of Life, which seeds its first state differently from the registered model's. */
const NEW_SALT = "4242";

/**
 * The digest of the registered Game of Life's world at tick 0 for a seed, which the stage shows until the document is edited.
 * @param seed - The seed.
 * @returns The digest.
 */
function registeredDigest(seed: number): string {
  using world = createModelWorld("life", {}, seed);

  return fnv1a64(world.serialise());
}

test("an edit in the blocks rebuilds the stage from the program the document prints", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await page.goto("/#/model/life");
  const digest = page.getByRole("status", { name: "Snapshot digest" });
  await expect(digest).toHaveText(registeredDigest(1), { timeout: OPEN_MS });
  await showOnly(page, "Blocks");
  // The setup hat's own field, its salt, apart from the fields of the steps it holds.
  const salt = viewFrame(page, "Blocks").locator('[id^="b/setup_field"].blocklyEditableField');
  const input = page.locator(".blocklyHtmlInput");
  await expect
    .poll(async () => {
      await salt.click();

      return input.isVisible();
    })
    .toBe(true);
  await expect(input).toHaveValue(/^\d+$/u);
  await input.fill(NEW_SALT);
  await input.press("Enter");
  // The world is built again from the printed TypeScript, at tick 0, with the new salt: no longer the registered model's.
  await expect(digest).not.toHaveText(registeredDigest(1), { timeout: OPEN_MS });
  await expect(page.getByTestId("metrics")).toContainText("Tick 0");
});

test("the parameter panel follows the parameters a code edit declares", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto("/#/model/life");
  await expect(page.getByRole("status", { name: "Snapshot digest" })).toHaveText(
    registeredDigest(1),
    { timeout: OPEN_MS },
  );
  const density = page.getByRole("slider", { name: "density" });
  const gusts = page.getByRole("slider", { name: "gusts" });
  await expect(density).toBeVisible();
  await expect(gusts).toHaveCount(0);
  await showOnly(page, "TypeScript");
  await addLineAfter(
    page,
    "TypeScript",
    'life.integer("size"',
    'const gusts = life.integer("gusts", { initial: 3, min: 1, max: 9 });',
  );
  // The panel lists the parameter the code now declares, at its starting value, though the registered model has none like it.
  await expect(gusts).toBeVisible();
  await expect(gusts).toHaveAttribute("aria-valuetext", "3");
  await expect(density).toBeVisible();
});
