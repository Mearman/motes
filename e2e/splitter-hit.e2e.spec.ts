import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

/** A window wide enough for a first visit to a model to show the source beside the world with the blocks and a code view side by side. */
const WINDOW = { height: 1080, width: 1920 };
/** The least width across its line, in CSS pixels, of the strip a pointer takes a separator in, whatever the line's drawn width. */
const GRIP_MIN_PX = 8;
/** The least width of the strip at the middle of the line, and how far along the line it stays that wide, in CSS pixels: WCAG 2.2's least target size (SC 2.5.8). */
const HANDLE_MIN_PX = 24;
/** How far from the line the square at its middle is read along, in CSS pixels: past half the narrower strip, so only the square answers there, and inside half the square. */
const BESIDE_PX = 8;
/** The share of a separator's length at which its strip is read away from its middle. */
const AWAY = 0.25;
/** The share at its middle. */
const MIDDLE = 0.5;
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
 * Run in the page: for each separator, the width of the strip across its line, at the middle of its length and away from it, in which the point a pointer presses lands on the separator, and how far along the line it does so beside the middle, on the side where that is shorter. The strip belongs to the element with the separator role. Page script, as text: the checks are compiled without the DOM's types.
 */
const GRIPS = `(() => {
  const names = ${JSON.stringify(SEPARATORS)};
  return names.map((name) => {
    const element = document.querySelector('[role="separator"][aria-label="' + name + '"]');
    if (element === null) return { grip: -1, length: -1, middle: -1, name };
    const box = element.getBoundingClientRect();
    const vertical = element.getAttribute("aria-orientation") === "vertical";
    const gripAt = (share) => {
      let grip = 0;
      for (let offset = -${String(PROBE_REACH_PX)}; offset <= ${String(PROBE_REACH_PX)}; offset += ${String(PROBE_STEP_PX)}) {
        const x = vertical ? box.left + box.width / 2 + offset : box.left + box.width * share;
        const y = vertical ? box.top + box.height * share : box.top + box.height / 2 + offset;
        const hit = document.elementFromPoint(x, y);
        if (hit !== null && element.contains(hit)) grip += ${String(PROBE_STEP_PX)};
      }
      return grip;
    };
    const lengthAt = (beside) => {
      let length = 0;
      for (let offset = -${String(PROBE_REACH_PX)}; offset <= ${String(PROBE_REACH_PX)}; offset += ${String(PROBE_STEP_PX)}) {
        const x = box.left + box.width / 2 + (vertical ? beside : offset);
        const y = box.top + box.height / 2 + (vertical ? offset : beside);
        const hit = document.elementFromPoint(x, y);
        if (hit !== null && element.contains(hit)) length += ${String(PROBE_STEP_PX)};
      }
      return length;
    };
    const length = Math.min(lengthAt(-${String(BESIDE_PX)}), lengthAt(${String(BESIDE_PX)}));
    return { grip: gripAt(${String(AWAY)}), length, middle: gripAt(${String(MIDDLE)}), name };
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
      expect(page.getByRole("separator", { name })).toBeAttached({
        timeout: OPEN_MS,
      }),
    ),
  );
  const grips =
    await page.evaluate<
      readonly {
        readonly grip: number;
        readonly length: number;
        readonly middle: number;
        readonly name: string;
      }[]
    >(GRIPS);
  expect(
    grips
      .filter(
        ({ grip, length, middle }) =>
          grip < GRIP_MIN_PX || middle < HANDLE_MIN_PX || length < HANDLE_MIN_PX,
      )
      .map(
        ({ grip, length, middle, name }) =>
          `${name}: ${String(grip)} px, ${String(middle)} at its middle for ${String(length)} along it`,
      ),
  ).toEqual([]);
});
