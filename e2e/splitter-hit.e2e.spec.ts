import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

/** A window wide enough for a first visit to a model to show the source beside the world with the blocks and a code view side by side. */
const WINDOW = { height: 1080, width: 1920 };
/** The least width across its line, in CSS pixels, of the strip a pointer takes a separator in, whatever the line's drawn width. */
const GRIP_MIN_PX = 8;
/** The step the strip across each separator is read at, in CSS pixels. */
const PROBE_STEP_PX = 0.5;
/** How far either side of the line the strip is read, in CSS pixels: well past the least width. */
const PROBE_REACH_PX = 20;
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The separators a first visit at {@link WINDOW} shows with the bottom panel open, by their accessible names. */
const SEPARATORS = [
  "Resize the side panel",
  "Resize the right panel",
  "Resize the bottom panel",
  "Width of the Blocks view",
] as const;

/**
 * Run in the page: for each separator, the width of the strip across its line, at the middle of its length, in which the point a pointer presses lands on the separator. The keyboard's range input inside a workbench separator does not take the pointer, so the strip belongs to the separator's own element: the input's parent, or the element with the separator role. Page script, as text: the checks are compiled without the DOM's types.
 */
const GRIPS = `(() => {
  const names = ${JSON.stringify(SEPARATORS)};
  return names.map((name) => {
    const input = document.querySelector('input[type="range"][aria-label="' + name + '"]');
    const element = input === null ? document.querySelector('[role="separator"][aria-label="' + name + '"]') : input.parentElement;
    if (element === null) return { grip: -1, name };
    const box = element.getBoundingClientRect();
    const vertical = (input?.getAttribute("aria-orientation") ?? element.getAttribute("aria-orientation")) === "vertical";
    let grip = 0;
    for (let offset = -${String(PROBE_REACH_PX)}; offset <= ${String(PROBE_REACH_PX)}; offset += ${String(PROBE_STEP_PX)}) {
      const x = vertical ? box.left + box.width / 2 + offset : box.left + box.width / 2;
      const y = vertical ? box.top + box.height / 2 : box.top + box.height / 2 + offset;
      const hit = document.elementFromPoint(x, y);
      if (hit !== null && element.contains(hit)) grip += ${String(PROBE_STEP_PX)};
    }
    return { grip, name };
  });
})()`;

test("every separator of a model's page takes the pointer across a strip at least 8 px wide, however thin its line", async ({
  page,
}) => {
  await page.setViewportSize(WINDOW);
  await page.goto("/#/model/life");
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
  await page.getByRole("button", { exact: true, name: "Show the bottom panel" }).click();
  await Promise.all(
    SEPARATORS.map(async (name) =>
      expect(
        page.getByRole("slider", { name }).or(page.getByRole("separator", { name })),
      ).toBeAttached({
        timeout: OPEN_MS,
      }),
    ),
  );
  const grips =
    await page.evaluate<readonly { readonly grip: number; readonly name: string }[]>(GRIPS);
  expect(
    grips
      .filter((separator) => separator.grip < GRIP_MIN_PX)
      .map((separator) => `${separator.name}: ${String(separator.grip)} px`),
  ).toEqual([]);
});
