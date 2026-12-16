import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

const SCHEMES = ["light", "dark"] as const;
/** The experiment pages that set the settings beside the run: a worked example and a new experiment on a model. */
const PAGES = [
  { hash: "#/experiments/example/predator-prey-coexistence", name: "a worked example" },
  { hash: "#/experiments/model/life", name: "a new experiment" },
] as const;
/** The least width in pixels from which the settings sit beside the results. */
const WIDE = { height: 900, width: 1440 } as const;
/** Pixels of rounding the layout may differ by, as engines place a box on a fraction of a pixel. */
const ROUNDING_PX = 1;
/** Opening a page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

for (const scheme of SCHEMES) {
  for (const route of PAGES) {
    test(`the Parameters and Run panels of ${route.name} start at the same height in the ${scheme} scheme`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(WIDE);
      await page.goto(`/${route.hash}`);
      const parameters = page.getByRole("region", { exact: true, name: "Parameters" });
      const run = page.getByRole("region", { exact: true, name: "Run" });
      await expect(parameters).toBeVisible({ timeout: OPEN_MS });
      await expect(run).toBeVisible();
      const left = await parameters.boundingBox();
      const right = await run.boundingBox();
      if (left === null || right === null) {
        throw new Error("the panels are not laid out");
      }
      expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(ROUNDING_PX);
    });
  }
}
