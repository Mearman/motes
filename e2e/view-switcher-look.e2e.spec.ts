import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { CONTRAST_HELPERS } from "./support/page-contrast.ts";
import { settleColours } from "./support/settle.ts";
import { viewControl } from "./support/views.ts";

const SCHEMES = ["light", "dark"] as const;
/** The window widths at which the editor offers its views as a switcher of one (a segmented control) and as toggles of several, with the height a desktop has. */
const NARROWER = 1440;
const WIDER = 1920;
const WIDTHS = [NARROWER, WIDER] as const;
const HEIGHT = 1000;
/** The least contrast of text against its background: WCAG 2.2 SC 1.4.3 Contrast (Minimum), level AA. */
const TEXT_MIN = 4.5;
/** The least ratio between the luminance of a selected view's background and an unselected one's, so the two read as different: a selected view is the raised one, and the lightest raised fill the schemes have, white on the light track, is about 1.1 times as light as it. */
const DISTINCT_MIN = 1.05;
/** The flare WCAG adds to both luminances before it takes their ratio. */
const FLARE = 0.05;
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/** What one view's control looks like: its text colour against what is drawn behind its middle. */
interface Reading {
  readonly contrast: number;
  readonly lightness: number;
  readonly selected: boolean;
}

for (const scheme of SCHEMES) {
  for (const width of WIDTHS) {
    test(`the selected view is the raised one, in the ${scheme} scheme at ${String(width)} px`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ height: HEIGHT, width });
      await page.goto("/#/model/life");
      await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
      await expect(viewControl(page)).toBeVisible({ timeout: OPEN_MS });
      await settleColours(page);
      // Page script, as text: for each view's control (a radio's label or a toggle), whether it is the selected one, the contrast of its text with what is drawn behind its middle, and the luminance of that background. What is behind a segmented control's label is its selection indicator, a sibling under it, so the background is read from every element at the point and not from the label's ancestors.
      const controls = await page.evaluate<readonly Reading[]>(`(() => {
        ${CONTRAST_HELPERS}
        const controls = [
          ...document.querySelectorAll('[role="radiogroup"][aria-label="View shown"] label'),
          ...document.querySelectorAll('[role="group"][aria-label="Views"] button'),
        ];
        return controls.map((control) => {
          const box = control.getBoundingClientRect();
          const stack = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          const layers = [];
          for (const element of stack) {
            const colour = rgba(getComputedStyle(element).backgroundColor);
            if (colour[3] > 0) { layers.push(colour); if (colour[3] === 1) break; }
          }
          const background = layers.reduceRight((under, layer) => [...over(layer, under), 1], [255, 255, 255, 1]);
          const text = drawn(rgba(getComputedStyle(control).color), background);
          return {
            contrast: ratio(text, background),
            lightness: luminance(background),
            selected: control.hasAttribute("data-active") || control.getAttribute("aria-pressed") === "true",
          };
        });
      })()`);
      const selected = controls.filter((control) => control.selected);
      const unselected = controls.filter((control) => !control.selected);
      expect(selected.length).toBeGreaterThan(0);
      expect(unselected.length).toBeGreaterThan(0);
      // Every control's words are readable on its own background.
      expect(controls.filter((control) => control.contrast < TEXT_MIN)).toEqual([]);
      // A selected view is lighter than an unselected one in both schemes: the switcher looks the same at every width.
      for (const on of selected) {
        for (const off of unselected) {
          expect(on.lightness).toBeGreaterThan(off.lightness);
          expect((on.lightness + FLARE) / (off.lightness + FLARE)).toBeGreaterThanOrEqual(
            DISTINCT_MIN,
          );
        }
      }
    });
  }
}
