import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { CODE_HEADINGS, codeLink } from "./support/code-links.ts";
import { showOnly } from "./support/views.ts";

/** A phone. */
const PHONE = { height: 812, width: 375 } as const;
/** The least side of a control a finger presses, in CSS pixels: WCAG 2.2's enhanced target size (2.5.5) and Apple's guidance. */
const TOUCH_TARGET_PX = 44;
/** How far a measured side may fall short of the target for sub-pixel rounding. */
const ROUNDING_PX = 0.5;
/** Opening a model on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The icon buttons of the header, the status bar and the readouts under the world, by their accessible names. */
const ICON_BUTTONS = [
  "Open the side panel",
  "Keyboard shortcuts",
  "Show the bottom panel",
  "Use the dark colour scheme",
  "Copy a link to this page",
  "Copy digest",
] as const;

test("the header's, the status bar's and the readouts' icon buttons are touch targets of at least 44 px on a phone", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/#/model/life");
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
  const small = (
    await Promise.all(
      ICON_BUTTONS.map(async (name) => {
        const button = page.getByRole("button", { exact: true, name });
        await expect(button).toBeVisible();
        const box = await button.boundingBox();
        if (box === null) {
          throw new Error(`${name} is not laid out`);
        }

        return { height: Math.round(box.height), name, width: Math.round(box.width) };
      }),
    )
  ).filter(
    (box) =>
      box.width < TOUCH_TARGET_PX - ROUNDING_PX || box.height < TOUCH_TARGET_PX - ROUNDING_PX,
  );
  expect(small).toEqual([]);
});

test("the side panel's hide button in the phone's drawer is a touch target of at least 44 px", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto("/#/model/life");
  await page.getByRole("button", { exact: true, name: "Open the side panel" }).click();
  await expect(page.getByRole("button", { exact: true, name: "Close the side panel" })).toBeVisible(
    {
      timeout: OPEN_MS,
    },
  );
  const hide = page.getByRole("button", { exact: true, name: "Hide the side panel" });
  await expect(hide).toBeVisible({ timeout: OPEN_MS });
  const box = await hide.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(TOUCH_TARGET_PX - ROUNDING_PX);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(TOUCH_TARGET_PX - ROUNDING_PX);
});

/** The pages and states a phone visitor works in, each with what shows it is ready and how it is reached from the address. */
const PHONE_STATES = [
  { hash: "#/", name: "the gallery", ready: { level: 1, name: "Models" } },
  {
    drawer: true,
    hash: "#/",
    name: "the side panel's drawer",
    ready: { level: 1, name: "Models" },
  },
  { hash: "#/model/life", name: "a model's world", ready: { level: 1, name: "Game of Life" } },
  {
    hash: "#/model/life",
    name: "a model's source as Python",
    ready: { level: 1, name: "Game of Life" },
    view: "Python",
  },
  {
    hash: "#/model/life",
    name: "a model's source as TypeScript",
    ready: { level: 1, name: "Game of Life" },
    view: "TypeScript",
  },
  {
    hash: "#/model/life",
    name: "a model's source as blocks",
    ready: { level: 1, name: "Game of Life" },
    view: "Blocks",
  },
  { hash: "#/experiments", name: "the experiments", ready: { level: 1, name: "Experiments" } },
  {
    hash: "#/experiments/model/life",
    name: "a new experiment",
    ready: { level: 1, name: "Experiment: Game of Life" },
  },
  {
    hash: "#/experiments/example/predator-prey-coexistence",
    name: "a worked example",
    ready: { level: 1, name: "Experiment: Predator and prey" },
  },
  {
    hash: await codeLink("typescript"),
    name: "a model written in TypeScript",
    ready: { level: 1, name: CODE_HEADINGS.typescript },
  },
  {
    hash: await codeLink("python"),
    name: "a model written in Python",
    ready: { level: 1, name: CODE_HEADINGS.python },
  },
] as const;

/**
 * Run in the page: every control a finger can reach on it whose box is less than the touch target high, as "name: width x height". A control counts when it is drawn and the point at its centre hits it, so a control behind a drawer, scrolled out of its pane or hidden does not; a field drawn by its label (a segment of a segmented control, a switch) is measured by the box that takes the press. Left out, each for its reason:
 * - a link inside a paragraph, which WCAG 2.5.8 exempts as inline and which would break its line of text at 44 px;
 * - the blocks' workspace and the code editors' own controls (Blockly's fields and scrollbars, CodeMirror's fold markers), drawn by those libraries at the size of a block or a line of code;
 * - a number field's step arrows, two of which stack in the field's height, while the field itself takes the value by typing and is a target of its own.
 * It is page script, so it is written as text, outside this file's types.
 */
const UNDERSIZED = (least: number): string => `(() => {
  const least = ${String(least)};
  const candidates = document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=radio], [role=checkbox], [role=switch], [role=slider], [role=menuitem], [role=option], [tabindex="0"]');
  const exempt = (element) =>
    (element.matches("a") && element.closest("p") !== null) ||
    element.closest(".injectionDiv, .blocklyToolbox, .blocklyToolboxDiv, .cm-editor") !== null ||
    element.closest(".mantine-NumberInput-controls") !== null;
  // The box a press lands on: a field drawn by its label is pressed on the label.
  const target = (element) => {
    const box = element.getBoundingClientRect();
    if ((box.width <= 1 || box.height <= 1 || getComputedStyle(element).opacity === "0") && element.labels?.length > 0) return element.labels[0];
    // A slider takes a press anywhere along its track, in the band around it, not only on its thumb.
    if (element.getAttribute("role") === "slider") return element.closest(".mantine-Slider-trackContainer");
    return element;
  };
  const seen = new Set();
  const small = [];
  for (const element of candidates) {
    if (exempt(element)) continue;
    const pressed = target(element);
    if (seen.has(pressed)) continue;
    seen.add(pressed);
    const box = pressed.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) continue;
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
    const hit = document.elementFromPoint(x, y);
    if (hit === null || !(pressed.contains(hit) || hit.contains(pressed) || element.contains(hit))) continue;
    if (box.height < least) {
      const name = (element.getAttribute("aria-label") ?? pressed.textContent ?? "").trim().replace(/\\s+/g, " ").slice(0, 40);
      small.push(name + " (" + element.tagName.toLowerCase() + (element.getAttribute("role") ? " " + element.getAttribute("role") : "") + "): " + Math.round(box.width) + " x " + Math.round(box.height));
    }
  }
  return small;
})()`;

for (const state of PHONE_STATES) {
  test(`every control on ${state.name} is at least 44 px high on a phone`, async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto(`/${state.hash}`);
    await expect(page.getByRole("heading", { exact: true, ...state.ready })).toBeVisible({
      timeout: OPEN_MS,
    });
    if ("drawer" in state) {
      await page.getByRole("button", { exact: true, name: "Open the side panel" }).click();
      await expect(
        page.getByRole("button", { exact: true, name: "Close the side panel" }),
      ).toBeVisible({ timeout: OPEN_MS });
    }
    if ("view" in state) {
      await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
      await page
        .getByRole("radiogroup", { name: "Show" })
        .getByText("Source", { exact: true })
        .click();
      await showOnly(page, state.view);
    }
    expect(
      await page.evaluate<readonly string[]>(UNDERSIZED(TOUCH_TARGET_PX - ROUNDING_PX)),
    ).toEqual([]);
  });
}
