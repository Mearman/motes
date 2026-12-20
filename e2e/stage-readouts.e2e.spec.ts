import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

/** The windows a model is read in with the bottom panel open, and the models whose stage is a picture with metrics under it. */
const WINDOWS = [
  { height: 900, width: 1440 },
  { height: 1080, width: 1920 },
] as const;
const MODELS = ["ant-foraging", "life", "flocking"] as const;
/** Opening a model on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/**
 * Run in the page: one line for each part of the stage's readouts (the strip, each metric and the digest) that is not wholly inside the box the boxes around it leave visible. A readout cut through by the edge of the stage reads as broken, whether the stage scrolls or not. Page script, as text: the checks are compiled without the DOM's types.
 */
const CUT = `(() => {
  const strip = document.querySelector('[data-testid="metrics"]').parentElement;
  const parts = [strip, ...strip.querySelectorAll('[data-testid="metrics"] > span, output[aria-label="Snapshot digest"]')];
  /** The box that is left of the page after every box that clips or scrolls its content around the element. */
  const visible = (element) => {
    let left = 0, top = 0, right = innerWidth, bottom = innerHeight;
    for (let holder = element.parentElement; holder !== null; holder = holder.parentElement) {
      const style = getComputedStyle(holder);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const box = holder.getBoundingClientRect();
      left = Math.max(left, box.left); top = Math.max(top, box.top);
      right = Math.min(right, box.right); bottom = Math.min(bottom, box.bottom);
    }
    return { bottom, left, right, top };
  };
  const out = [];
  for (const part of parts) {
    const box = part.getBoundingClientRect();
    const room = visible(part);
    const past = Math.max(room.top - box.top, box.bottom - room.bottom, room.left - box.left, box.right - room.right);
    if (past > 1) {
      out.push((part.textContent ?? "").trim().replace(/\\s+/g, " ").slice(0, 30) + " is cut by " + Math.round(past) + " px");
    }
  }
  return out;
})()`;

for (const size of WINDOWS) {
  for (const model of MODELS) {
    test(`no readout under the ${model} world is cut through by the stage's edge with the bottom panel open at ${String(size.width)} wide`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await page.goto(`/#/model/${model}`);
      await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
      await page.getByRole("button", { exact: true, name: "Show the bottom panel" }).click();
      await expect(page.getByRole("region", { exact: true, name: "Bottom panel" })).toBeVisible();
      // The world draws and the readouts are laid out around it.
      await expect(page.getByTestId("metrics")).toContainText("Tick");
      const cut: unknown = await page.evaluate(CUT);
      expect(cut).toEqual([]);
    });
  }
}
