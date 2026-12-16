import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { GIZMO_SOURCES } from "../app/src/components/world-view/gizmo-sources.ts";
import { storeLayout } from "./support/dock.ts";
import { settleColours } from "./support/settle.ts";

const SCHEMES = ["light", "dark"] as const;
/** The least contrast of a graphical object against what it is drawn on: WCAG 2.2 SC 1.4.11 Non-text Contrast. */
const NON_TEXT_MIN = 3;
/** How many ticks the run takes, so every metric has a line to measure. */
const TICKS = 6;
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The window the plots are read in. */
const WINDOW = { height: 1080, width: 1920 };

/**
 * Run in the page: the description of each plotted line and legend swatch whose contrast with the plot's own background is below the least, or one line saying nothing was measured.
 * It is page script, so it is written as text, outside this file's types.
 */
const measure = (least: number): string => `(() => {
  const least = ${String(least)};
  const pixel = document.createElement("canvas");
  pixel.width = 1; pixel.height = 1;
  const context = pixel.getContext("2d", { willReadFrequently: true });
  const rgb = (css) => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = css;
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data.subarray(0, 3)];
  };
  const channel = (value) => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  const failures = [];
  let count = 0;
  for (const figure of document.querySelectorAll("figure")) {
    const frame = figure.querySelector("svg rect");
    if (frame === null) continue;
    const background = rgb(getComputedStyle(frame).fill);
    for (const line of figure.querySelectorAll("svg polyline")) {
      const colour = rgb(getComputedStyle(line).stroke);
      count += 1; const r = ratio(colour, background); if (r < least) failures.push("a plotted line rgb(" + colour + ") on rgb(" + background + "): " + r.toFixed(2));
    }
    for (const swatch of figure.querySelectorAll("figcaption span span:first-child")) {
      const colour = rgb(getComputedStyle(swatch).backgroundColor);
      count += 1; const r = ratio(colour, background); if (r < least) failures.push("a legend swatch rgb(" + colour + ") on rgb(" + background + "): " + r.toFixed(2));
    }
  }
  if (count === 0) failures.push("no plotted line or legend swatch was found to measure");
  return failures;
})()`;

for (const scheme of SCHEMES) {
  test(`every plotted line and legend swatch contrasts with the plot's background in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(WINDOW);
    // The plot is drawn in the Plots panel, which is open: the stage draws its own only where the panel is not.
    await storeLayout(page, { active: { bottom: "plots" }, bottomOpen: true });
    await page.goto("/#/model/predator-prey");
    const step = page.getByRole("button", { name: "Step" });
    await expect(step).toBeVisible({ timeout: OPEN_MS });
    await Array.from({ length: TICKS }).reduce<Promise<void>>(async (previous) => {
      await previous;
      await step.click();
    }, Promise.resolve());
    await settleColours(page);
    const failures: unknown = await page.evaluate(measure(NON_TEXT_MIN));
    expect(failures).toEqual([]);
  });
}

/** The colours the three-dimensional views draw their gizmo's axes and box edges with. */
const GIZMO_COLOURS = [...GIZMO_SOURCES.axes, GIZMO_SOURCES.frame];

for (const scheme of SCHEMES) {
  test(`the 3D views' gizmo axes and box edges contrast with their stage in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(WINDOW);
    await page.goto("/#/model/life-cubic");
    await expect(page.getByTestId("world-canvas")).toBeVisible({ timeout: OPEN_MS });
    await settleColours(page);
    const failures: unknown = await page.evaluate(`(() => {
      const pixel = document.createElement("canvas");
      pixel.width = 1; pixel.height = 1;
      const context = pixel.getContext("2d", { willReadFrequently: true });
      const rgb = (css) => {
        const probe = document.createElement("span");
        probe.style.color = css;
        document.body.append(probe);
        const resolved = getComputedStyle(probe).color;
        probe.remove();
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = resolved;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data.subarray(0, 3)];
      };
      const channel = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
      const stage = rgb(getComputedStyle(document.documentElement).getPropertyValue("--motes-stage") || "white");
      return ${JSON.stringify(GIZMO_COLOURS)}
        .map((source) => [source, ratio(rgb(source), stage)])
        .filter(([, r]) => r < ${String(NON_TEXT_MIN)})
        .map(([source, r]) => source + " on the stage: " + r.toFixed(2));
    })()`);
    expect(failures).toEqual([]);
  });
}
