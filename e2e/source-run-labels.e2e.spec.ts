import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { showOnly } from "./support/views.ts";

/** A phone, where the Source panel is narrow and its header is most crowded. */
const PHONE = { height: 812, width: 375 } as const;
/** Opening a model and its source on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The least width, in pixels, of a drawn word: a word hidden to a one-pixel clip is narrower. */
const WORD_MIN_PX = 8;

test("the Source panel's Run button and the Python form's run button each show their own word on a phone, and are drawn differently", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto("/#/model/life");
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
  await page.getByRole("radiogroup", { name: "Show" }).getByText("Source", { exact: true }).click();
  // The Python view carries the form that runs the model in Python, under the header's Run button.
  await showOnly(page, "Python");
  const source = page.getByRole("region", { name: "Model source" });
  const run = source.getByRole("button", { exact: true, name: "Run" });
  const python = source.getByRole("button", { exact: true, name: "Run in Python" });
  await expect(run).toBeVisible({ timeout: OPEN_MS });
  await expect(python).toBeVisible({ timeout: OPEN_MS });
  // The width of the box that holds each button's word, which a word kept only for assistive technology clips to a pixel, and the button's fill. Page script, as text: the checks are compiled without the DOM's types.
  const words = await page.evaluate<
    readonly { readonly fill: string; readonly text: string; readonly width: number }[]
  >(`(() => {
    const region = document.querySelector('[aria-label="Model source"]');
    return ["Run", "Run in Python"].map((name) => {
      const button = [...region.querySelectorAll("button")].find((element) => element.textContent.trim() === name);
      const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
      const widths = [];
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (node.data.trim() !== "") {
          widths.push(node.parentElement.getBoundingClientRect().width);
        }
      }
      return { fill: getComputedStyle(button).backgroundColor, text: name, width: Math.min(...widths) };
    });
  })()`);
  const narrow = words.filter((word) => word.width < WORD_MIN_PX);
  expect(narrow, "every run button's word is drawn").toEqual([]);
  const fills = words.map((word) => word.fill);
  expect(fills[0], "the two run buttons are filled differently").not.toBe(fills[1]);
});
