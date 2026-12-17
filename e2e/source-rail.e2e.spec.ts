import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { hoverUntilShown } from "./support/hover.ts";
import { CONTRAST_HELPERS } from "./support/page-contrast.ts";
import { settleColours } from "./support/settle.ts";

/** What the rail's Source item says while no model is open, in its tooltip and to assistive technology as its description. */
const REASON = "Open a model to see its source";
/** What the rail says under the unavailable Source item, in a note that fits the rail's width: the start of the reason. */
const REASON_SHORT = "Open a model";
/** The pages that open no model. */
const PAGES = ["#/", "#/experiments", "#/nowhere"] as const;
/** Opening a page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

for (const hash of PAGES) {
  test(`the Source item of the rail, shown unavailable on ${hash}, says why in a tooltip and to assistive technology`, async ({
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await page.goto(`/${hash}`);
    const source = page.getByRole("navigation", { name: "Activities" }).getByRole("button", {
      name: "Source",
    });
    await expect(source).toBeVisible({ timeout: OPEN_MS });
    await expect(source).toHaveAttribute("aria-disabled", "true");
    await expect(source).toHaveAccessibleDescription(REASON);
    await hoverUntilShown(page, source, page.getByRole("tooltip").filter({ hasText: REASON }));
  });
}

/** The least contrast of the unavailable Source item's words against the rail: WCAG 2.2 SC 1.4.3 Contrast (Minimum), level AA, for text of the label's size. An unavailable control is exempt from the rule, but this one is the only word on the rail that says the source exists, so it is held to it. */
const TEXT_MIN = 4.5;
/** The least width, in pixels, of a drawn line of words: a line kept only for assistive technology is clipped to a pixel. */
const WORDS_MIN_PX = 8;
const SCHEMES = ["light", "dark"] as const;

/** A phone, where the rail is in the side panel's drawer, and a desktop. */
const WINDOWS = [
  { height: 900, width: 375 },
  { height: 900, width: 1440 },
] as const;
/** The width below which the rail is in a drawer the header's button opens. */
const DRAWER_PX = 768;

/**
 * Run in the page: each line of words drawn in the unavailable Source item and in the note that describes it, with its width and its contrast against what it is drawn on, counting the opacity of the item and of every element above the words, as the eye sees them; and the colour of the words of an available activity that is not open, Help, which the unavailable item must be told apart from. Page script, as text: the checks are compiled without the DOM's types.
 */
const READ_ITEM = `(() => {
  ${CONTRAST_HELPERS}
  const item = document.querySelector('nav[aria-label="Activities"] button[aria-label="Source"]');
  const available = document.querySelector('nav[aria-label="Activities"] button[aria-label="Help"]');
  const shown = (element) => {
    let alpha = 1;
    for (let holder = element; holder !== null; holder = holder.parentElement) alpha *= Number(getComputedStyle(holder).opacity);
    const colour = rgba(getComputedStyle(element).color);
    const background = behind(element);
    return { background, colour: drawn([colour[0], colour[1], colour[2], colour[3] * alpha], background) };
  };
  const words = [];
  for (const holder of [item, document.getElementById(item.getAttribute("aria-describedby"))]) {
    if (holder === null) continue;
    const walker = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (node.data.trim() === "") continue;
      const { background, colour } = shown(node.parentElement);
      words.push({ contrast: ratio(colour, background), text: node.data.trim(), width: node.parentElement.getBoundingClientRect().width });
    }
  }
  const label = (button) => [...button.querySelectorAll("span")].find((span) => span.textContent.trim() !== "" && span.children.length === 0);
  const availableColour = shown(label(available)).colour.slice(0, 3).map(Math.round).join(",");
  const unavailableColour = shown(label(item)).colour.slice(0, 3).map(Math.round).join(",");
  return { availableColour, unavailableColour, words };
})()`;

for (const window of WINDOWS) {
  for (const scheme of SCHEMES) {
    for (const hash of PAGES) {
      const { width } = window;
      test(`the unavailable Source item of the rail on ${hash} shows why in words drawn on the rail, legible yet told apart from an available item, at ${String(width)} wide in the ${scheme} scheme`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize(window);
        await page.goto(`/${hash}`);
        if (width < DRAWER_PX) {
          await page.getByRole("button", { exact: true, name: "Open the side panel" }).click();
          await expect(
            page.getByRole("button", { exact: true, name: "Close the side panel" }),
          ).toBeVisible({ timeout: OPEN_MS });
        }
        const source = page.getByRole("navigation", { name: "Activities" }).getByRole("button", {
          name: "Source",
        });
        await expect(source).toBeVisible({ timeout: OPEN_MS });
        await settleColours(page);
        const read = await page.evaluate<{
          readonly availableColour: string;
          readonly unavailableColour: string;
          readonly words: readonly {
            readonly contrast: number;
            readonly text: string;
            readonly width: number;
          }[];
        }>(READ_ITEM);
        const drawnWords = read.words.filter((word) => word.width >= WORDS_MIN_PX);
        expect
          .soft(
            drawnWords.map((word) => word.text),
            "the item's name and a line saying why it is unavailable are drawn, with no pointer over it",
          )
          .toEqual(["Source", REASON_SHORT]);
        expect
          .soft(
            drawnWords
              .filter((word) => word.contrast < TEXT_MIN)
              .map((word) => `${word.text}: ${word.contrast.toFixed(2)}`),
            "every drawn word of the item contrasts with the rail",
          )
          .toEqual([]);
        expect
          .soft(read.unavailableColour, "the item is drawn unlike an available one")
          .not.toBe(read.availableColour);
      });
    }
  }
}

for (const window of WINDOWS) {
  const { width } = window;
  test(`the unavailable Source item of the rail shows its whole reason when it is pressed, without a pointer over it, at ${String(width)} wide`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await page.goto("/#/");
    if (width < DRAWER_PX) {
      await page.getByRole("button", { exact: true, name: "Open the side panel" }).click();
      await expect(
        page.getByRole("button", { exact: true, name: "Close the side panel" }),
      ).toBeVisible({ timeout: OPEN_MS });
    }
    const source = page.getByRole("navigation", { name: "Activities" }).getByRole("button", {
      name: "Source",
    });
    await expect(source).toBeVisible({ timeout: OPEN_MS });
    // A tap or a click delivered without hovering, as a touch screen gives it.
    await source.dispatchEvent("click");
    await expect(page.getByRole("tooltip").filter({ hasText: REASON })).toBeVisible();
  });
}
