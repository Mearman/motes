import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { waitForBlocksWhole } from "./support/blocks-whole.ts";
import { pressBlock } from "./support/press-block.ts";
import { CONTRAST_HELPERS } from "./support/page-contrast.ts";
import { storeLayout } from "./support/dock.ts";
import { test } from "./support/stall-diagnostics.ts";
import { showView, viewFrame } from "./support/views.ts";

const SCHEMES = ["light", "dark"] as const;
/** A large screen, whose main area shows a whole rule of the model. */
const DESKTOP = { height: 1080, width: 1920 } as const;
/** Opening the model page and drawing its blocks on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** A block of each shape in the Game of Life's rule: the hat, a statement, a round value and a pointed condition. */
const SHAPES = {
  condition: "b/rules/0/body/1/value/when",
  hat: "b/rules/0",
  statement: "b/rules/0/body/1",
  value: "b/rules/0/body/1/value",
} as const;
/** The least width of the selected block's outline at the workspace's full scale, in pixels: heavier than the one pixel every block's own outline has, so it is told by its weight as well as its colour. */
const OUTLINE_MIN_PX = 3;
/** The least contrast of a mark that says something against what it is drawn on: WCAG 2.2 SC 1.4.11 Non-text Contrast. */
const NON_TEXT_MIN = 3;

/** How a selected block is outlined. */
interface Outline {
  /** The filter over the outline, which could leave it out or blur it. */
  readonly filter: string;
  readonly stroke: string;
  /** The outline's width at the workspace's full scale, in pixels. */
  readonly width: number;
  /** The outline's contrast with the workspace. */
  readonly contrast: number;
}

/**
 * How the selected block of the page is outlined.
 * @param page - The page.
 * @returns The outline.
 */
async function outline(page: Page): Promise<Outline> {
  // Page script, as text: the checks are compiled without the DOM's types.
  return page.evaluate<Outline>(`(() => {
    ${CONTRAST_HELPERS}
    const path = document.querySelector(".blocklySelected > .blocklyPathSelected");
    const { filter, stroke, strokeWidth } = getComputedStyle(path);
    const ground = behind(path.closest("svg"));
    return { filter, stroke, width: Number.parseFloat(strokeWidth), contrast: ratio(drawn(rgba(stroke), ground), ground) };
  })()`);
}

for (const scheme of SCHEMES) {
  test(`a selected block of every shape has the same heavy outline, which stands out from the workspace in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(DESKTOP);
    await storeLayout(page, { active: { main: "source" }, placement: { source: "main" } });
    await page.goto("/#/model/life");
    await showView(page, "Blocks");
    await waitForBlocksWhole(page, OPEN_MS);
    const blocks = viewFrame(page, "Blocks");
    const outlines = await Object.entries(SHAPES).reduce<
      Promise<readonly (readonly [string, Outline])[]>
    >(async (previous, [shape, id]) => {
      const earlier = await previous;
      const block = blocks.locator(`[data-id="${id}"]`);
      await pressBlock(page, block);
      await expect(block).toHaveClass(/\bblocklySelected\b/u);

      return [...earlier, [shape, await outline(page)] as const];
    }, Promise.resolve([]));
    const [first] = outlines;
    if (first === undefined) {
      throw new Error("no block was selected");
    }
    const [, { contrast, stroke, width }] = first;
    expect(contrast).toBeGreaterThanOrEqual(NON_TEXT_MIN);
    expect(width).toBeGreaterThanOrEqual(OUTLINE_MIN_PX);
    expect(outlines).toEqual(
      Object.keys(SHAPES).map((shape) => [shape, { contrast, filter: "none", stroke, width }]),
    );
  });
}
