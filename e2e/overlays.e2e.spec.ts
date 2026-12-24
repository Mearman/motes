import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { settleColours } from "./support/settle.ts";

const SCHEMES = ["light", "dark"] as const;
/** A phone and a desktop: the overlays are laid out differently at each. */
const WINDOWS = [
  { height: 800, width: 375 },
  { height: 900, width: 1440 },
] as const;
/** The WCAG levels every overlay is held to. */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** How much of an offending element's markup a violation shows. */
const HTML_SHOWN = 160;
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The least contrast of a focus indicator against what it is drawn on: WCAG 2.2 SC 1.4.11 Non-text Contrast. */
const NON_TEXT_MIN = 3;

/**
 * The violations axe finds on the page as it stands, with an overlay open.
 * @param page - The page.
 * @returns One line for each violating element.
 */
async function violations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();

  return results.violations.flatMap((violation) =>
    violation.nodes.map((node) => `${violation.id}: ${node.html.slice(0, HTML_SHOWN)}`),
  );
}

for (const window of WINDOWS) {
  for (const scheme of SCHEMES) {
    test(`the command palette and the shortcuts dialog pass axe at ${String(window.width)} wide in the ${scheme} scheme`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(window);
      await page.goto("/#/model/life");
      await expect(
        page.getByRole("heading", { exact: true, level: 1, name: "Game of Life" }),
      ).toBeVisible({
        timeout: OPEN_MS,
      });
      await page.keyboard.press("ControlOrMeta+K");
      const search = page.getByRole("textbox", { name: "Search commands and models" });
      await expect(search).toBeFocused();
      await settleColours(page);
      expect(await violations(page)).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(search).toBeHidden();
      await page.keyboard.press("Shift+?");
      const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
      await expect(dialog).toBeVisible();
      await settleColours(page);
      expect(await violations(page)).toEqual([]);
    });
  }
}

for (const scheme of SCHEMES) {
  test(`a keyboard-focused control's ring contrasts with what it sits on in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(WINDOWS[1]);
    await page.goto("/#/model/life");
    await expect(page.getByRole("button", { name: "Play" })).toBeVisible({ timeout: OPEN_MS });
    // Past the link to the content, which is drawn only while it has the focus, and the brand, to a control of the header.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await settleColours(page);
    // Page script, as text: the focus ring is the outline of the focused element (Mantine draws it so), against the colour of the nearest ancestor that paints a background.
    const ratio: unknown = await page.evaluate(`(() => {
      const pixel = document.createElement("canvas");
      pixel.width = 1; pixel.height = 1;
      const context = pixel.getContext("2d", { willReadFrequently: true });
      const rgba = (css) => { context.clearRect(0, 0, 1, 1); context.fillStyle = css; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data]; };
      const channel = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      const focused = document.activeElement;
      const outline = getComputedStyle(focused);
      if (outline.outlineStyle === "none" || parseFloat(outline.outlineWidth) === 0) return "no focus ring on " + focused.outerHTML.slice(0, 80);
      let holder = focused.parentElement;
      while (holder !== null && rgba(getComputedStyle(holder).backgroundColor)[3] === 0) holder = holder.parentElement;
      const behind = holder === null ? [255, 255, 255, 255] : rgba(getComputedStyle(holder).backgroundColor);
      const ring = rgba(outline.outlineColor);
      const [hi, lo] = [luminance(ring), luminance(behind)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    })()`);
    expect(typeof ratio === "number" ? ratio : Number.NaN, String(ratio)).toBeGreaterThanOrEqual(
      NON_TEXT_MIN,
    );
  });
}
