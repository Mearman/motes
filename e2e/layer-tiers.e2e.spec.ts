import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { codeLink } from "./support/code-links.ts";
import { settleColours } from "./support/settle.ts";
import { violations } from "./support/axe.ts";
import { textProblems } from "./support/page-contrast.ts";
import { TIERED_LAYERS, TIERED_SOURCE } from "../test/support/tiered-program.ts";

const SCHEMES = ["light", "dark"] as const;
/** The window the desktop workbench is read in, with its side panel beside the world. */
const WINDOW = { height: 800, width: 1280 };
/** Opening the page and building its world on a loaded machine; this only guards against a hang. */
const DRAW_MS = 90_000;
/** Every layer's picture, its inspector and the walks over both, on a loaded machine; this only guards against a hang. */
const SWEEP_MS = 240_000;
/** What the marks of each layer's cells start from, by its place among the layers. */
const BASE = 100;

/** A layer of the program, with its place among the layers. */
type PlacedLayer = (typeof TIERED_LAYERS)[number] & { readonly index: number };

/**
 * Shows a tab of the side panel.
 * @param page - The page.
 * @param name - The tab.
 */
async function showTab(page: Page, name: "Inspector" | "Layers"): Promise<void> {
  await page
    .getByRole("region", { name: "Left panel" })
    .getByRole("tab", { exact: true, name })
    .click();
}

/**
 * Chooses a layer and its slice, and checks the picture has the cells of the layer's own tier and the inspector names the tier's space.
 * @param page - The page.
 * @param layer - The layer.
 */
async function showsLayer(page: Page, layer: PlacedLayer): Promise<void> {
  const { height, index, label, space, width } = layer;
  const side = page.getByRole("region", { name: "Left panel" });
  await showTab(page, "Layers");
  await side.getByRole("combobox", { name: "Layer" }).selectOption({ label });
  const modes = page.getByRole("radiogroup", { name: "View mode" });
  if (space.startsWith("Lattice")) {
    await expect(modes).toHaveCount(0);
  } else {
    await modes.getByText("Slice", { exact: true }).click();
  }
  const picture = page.getByRole("img", { name: new RegExp(`^${label} at tick \\d+$`, "u") });
  await expect(picture).toBeVisible({ timeout: DRAW_MS });
  await expect(picture).toHaveAttribute("width", String(width));
  await expect(picture).toHaveAttribute("height", String(height));
  const box = await picture.boundingBox();
  if (box === null) {
    throw new Error("the picture has no box");
  }
  // The middle of the first cell.
  await picture.click({ position: { x: box.width / width / 2, y: box.height / height / 2 } });
  const readout = page.getByTestId("inspector-readout");
  await expect(readout).toContainText(`${label} ${String(index === 0 ? 1 : index * BASE)}`);
  await showTab(page, "Inspector");
  const row = side
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { exact: true, name: "Space" }) });
  await expect(row.getByRole("cell").last()).toHaveText(space);
  // The walkers are switched on throughout, and live on the last layer's tier.
  const walkers = side
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { exact: true, name: "Walkers" }) });
  await expect(walkers.getByRole("cell").last()).toHaveText(
    label === "Plots" ? "1 of 1 shown" : "on another tier than the layer shown",
  );
}

for (const scheme of SCHEMES) {
  test(`a model written with four tiers draws and inspects each layer on its own tier's space as its layers are switched, in the ${scheme} scheme`, async ({
    page,
  }) => {
    test.setTimeout(SWEEP_MS);
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      errors.push(error.message);
    });
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(WINDOW);
    await page.goto(`/${await codeLink("typescript", { source: TIERED_SOURCE })}`);
    await expect(page.getByTestId("metrics")).toContainText(/Tick \d+/u, { timeout: DRAW_MS });
    const layers = TIERED_LAYERS.map((layer, index) => ({ ...layer, index }));
    // There and back, so no picture of one tier is kept for another.
    await [...layers, ...layers.toReversed()].reduce<Promise<void>>(async (previous, layer) => {
      await previous;
      await showsLayer(page, layer);
      await settleColours(page);
      expect(await violations(page), `axe, ${layer.label}`).toEqual([]);
      expect(await textProblems(page), `contrast, ${layer.label}`).toEqual([]);
    }, Promise.resolve());
    expect(errors).toEqual([]);
  });
}
