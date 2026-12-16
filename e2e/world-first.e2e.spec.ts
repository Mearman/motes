import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import {
  HEADER_HEIGHT,
  SOURCE_BELOW_SHARE,
  STATUS_HEIGHT,
  WORLD_STAGE_SHARE,
} from "../app/src/workbench/sizes.ts";

/** The windows narrower than three columns that a first visit opens the source below the stage in: a small laptop and a tablet held sideways. */
const BELOW_THREE_COLUMNS = [
  { height: 720, name: "1280x720", width: 1280 },
  { height: 768, name: "1024x768", width: 1024 },
] as const;
/** How long the model may take to build and draw its first frame: this only guards against a hang. */
const DRAW_MS = 60_000;
/** How far in pixels a readout may sit inside the world's edge for rounding. */
const EDGE_PX = 1;
/** The world as drawn, named by its layer and tick. */
const WORLD = / at tick \d+$/u;

for (const size of BELOW_THREE_COLUMNS) {
  test(`a first visit at ${size.name} gives the world its share of the stage above the source`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto("/#/model/flocking");
    const world = page.getByRole("img", { name: WORLD });
    await expect(world).toBeVisible({ timeout: DRAW_MS });
    await expect(page.getByRole("region", { name: "Bottom panel" })).toBeVisible();
    const drawn = await world.boundingBox();
    if (drawn === null) {
      throw new Error("the world is not laid out");
    }
    const share =
      (size.height - HEADER_HEIGHT - STATUS_HEIGHT) * (1 - SOURCE_BELOW_SHARE) * WORLD_STAGE_SHARE;
    expect(Math.min(drawn.width, drawn.height)).toBeGreaterThanOrEqual(Math.floor(share));
    const overflow = Number(
      await page.evaluate(
        "Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, document.documentElement.scrollHeight - document.documentElement.clientHeight)",
      ),
    );
    expect(overflow).toBe(0);
    await expect(page.locator("[data-parameter-label]").first()).toBeInViewport();
    await expect(
      page.getByRole("toolbar", { name: "Run controls" }).getByRole("button", { name: "Play" }),
    ).toBeInViewport();
  });

  test(`a first visit at ${size.name} sets the metrics and digest beside the world on a stage wider than tall`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto("/#/model/flocking");
    const world = page.getByRole("img", { name: WORLD });
    await expect(world).toBeVisible({ timeout: DRAW_MS });
    const [drawn, metrics, digest] = await Promise.all([
      world.boundingBox(),
      page.getByTestId("metrics").boundingBox(),
      page.getByRole("status", { name: "Snapshot digest" }).boundingBox(),
    ]);
    if (drawn === null || metrics === null || digest === null) {
      throw new Error("the stage is not laid out");
    }
    expect(metrics.x).toBeGreaterThanOrEqual(drawn.x + drawn.width - EDGE_PX);
    expect(metrics.y).toBeLessThan(drawn.y + drawn.height);
    expect(digest.x).toBeGreaterThanOrEqual(drawn.x + drawn.width - EDGE_PX);
  });
}
