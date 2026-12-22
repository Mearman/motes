import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { CODE_HEADINGS, codeLink } from "./support/code-links.ts";
import { storeLayout } from "./support/dock.ts";
import {
  experimentLink,
  finishExperiment,
  finishShortSearch,
} from "./support/experiment-search.ts";
import { CONTRAST_HELPERS } from "./support/page-contrast.ts";
import { settleColours } from "./support/settle.ts";

const SCHEMES = ["light", "dark"] as const;
/** The least contrast of text against its background: WCAG 2.2 SC 1.4.3 Contrast (Minimum), level AA. */
const TEXT_MIN = 4.5;
/** The least contrast of large text, 24px or 18.66px bold and over: the same criterion. */
const LARGE_TEXT_MIN = 3;
/** The least contrast of an icon against what it is drawn on: WCAG 2.2 SC 1.4.11 Non-text Contrast. */
const NON_TEXT_MIN = 3;
/** The window the desktop workbench is read in, with its rail, side panel, world, plots and source all drawn. */
const WINDOW = { height: 800, width: 1280 };
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/**
 * Run in the page: one line for each run of text drawn on the page whose colour, counting the opacity of the element and everything above it, contrasts with what it is drawn on by less than the least for its size, or one line saying no text was found. Text of a disabled control is exempt from the rule, as is pure decoration (hidden from assistive technology, such as the header's crumb separator), and text clipped away for assistive technology alone is not drawn. Page script, as text: the checks are compiled without the DOM's types.
 * @returns The page script.
 */
function pageText(): string {
  return `(() => {
    ${CONTRAST_HELPERS}
    const opacityOf = (element) => { let product = 1; for (let holder = element; holder !== null; holder = holder.parentElement) product *= Number(getComputedStyle(holder).opacity); return product; };
    const problems = [];
    let count = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const element = node.parentElement;
      if (node.data.trim() === "" || element === null) continue;
      if (element.closest("script, style, canvas, [aria-disabled=true], [disabled], [aria-hidden=true]") !== null) continue;
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (box.width <= 1 || box.height <= 1 || style.visibility === "hidden") continue;
      const background = behind(element);
      const foreground = rgba(style.color);
      const seen = drawn([foreground[0], foreground[1], foreground[2], foreground[3] * opacityOf(element)], background);
      const size = Number.parseFloat(style.fontSize);
      const bold = Number.parseInt(style.fontWeight, 10) >= 700;
      const least = size >= 24 || (bold && size >= 18.66) ? ${String(LARGE_TEXT_MIN)} : ${String(TEXT_MIN)};
      count += 1;
      const found = ratio(seen, background);
      if (found < least) problems.push(JSON.stringify(node.data.trim().slice(0, 30)) + " in " + element.tagName.toLowerCase() + (element.getAttribute("aria-label") ? "[" + element.getAttribute("aria-label") + "]" : "") + " is rgb(" + seen.slice(0, 3).map(Math.round) + ") on rgb(" + background.slice(0, 3).map(Math.round) + "): " + found.toFixed(2) + " under " + least);
    }
    // An icon is a graphical object drawn in the colour of its control's text, held to the non-text least (WCAG 2.2 SC 1.4.11).
    for (const icon of document.querySelectorAll("button svg, [role=button] svg")) {
      if (icon.closest("[aria-disabled=true], [disabled]") !== null) continue;
      const box = icon.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1) continue;
      const background = behind(icon.parentElement);
      const foreground = rgba(getComputedStyle(icon).color);
      const seen = drawn([foreground[0], foreground[1], foreground[2], foreground[3] * opacityOf(icon)], background);
      count += 1;
      const found = ratio(seen, background);
      if (found < ${String(NON_TEXT_MIN)}) problems.push("an icon in " + (icon.closest("button, [role=button]").getAttribute("aria-label") ?? "a control") + " is rgb(" + seen.slice(0, 3).map(Math.round) + ") on rgb(" + background.slice(0, 3).map(Math.round) + "): " + found.toFixed(2) + " under ${String(NON_TEXT_MIN)}");
    }
    if (count === 0) problems.push("no text was found to measure");
    return problems;
  })()`;
}

/** The pages of a model written as code, opened before Run: the source panel with no blocks and the line saying why, and the stage and the panels drawn from a world each saying why they are empty. */
const CODE_PAGES = [
  { heading: CODE_HEADINGS.typescript, link: await codeLink("typescript") },
  { heading: CODE_HEADINGS.python, link: await codeLink("python") },
] as const;

for (const scheme of SCHEMES) {
  for (const { heading, link } of CODE_PAGES) {
    test(`every run of text and every icon on the page of a ${heading.toLowerCase()} contrasts with its background in the ${scheme} scheme`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(WINDOW);
      await storeLayout(page, {
        active: { bottom: "plots" },
        bottomOpen: true,
        placement: { source: "right" },
        rightOpen: true,
      });
      await page.goto(`/${link}`);
      await expect(page.getByText(/^No blocks: /u)).toBeVisible({ timeout: OPEN_MS });
      await expect(page.getByText(/^Nothing to show/u).first()).toBeVisible();
      await settleColours(page);
      expect(await page.evaluate<readonly string[]>(pageText())).toEqual([]);
    });
  }
}

for (const scheme of SCHEMES) {
  test(`every run of text and every icon on the model page contrasts with its background in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(WINDOW);
    // The plots' series labels are drawn in the bottom panel, and the source beside the world.
    await storeLayout(page, {
      active: { bottom: "plots" },
      bottomOpen: true,
      placement: { source: "right" },
      rightOpen: true,
    });
    await page.goto("/#/model/sandpile");
    await expect(page.getByRole("button", { name: "Step" })).toBeEnabled({ timeout: OPEN_MS });
    await expect(page.locator("[data-series]").first()).toBeVisible({ timeout: OPEN_MS });
    await settleColours(page);
    expect(await page.evaluate<readonly string[]>(pageText())).toEqual([]);
  });
}

/** The experiment pages in the states a search leaves them in: the views of a finished search and analysis (the table of runs, the Pareto front of two objectives and the analysis's charts), and the best candidate of one objective. */
const FINISHED_EXPERIMENTS = [
  {
    finish: finishExperiment,
    heading: "Experiment: Predator and prey",
    link: await experimentLink("predator-prey-coexistence"),
    name: "an experiment link with its search and sensitivity analysis finished",
  },
  {
    finish: finishShortSearch,
    heading: "Experiment: Game of Life",
    link: "#/experiments/model/life",
    name: "a new experiment with a short search finished",
  },
] as const;

for (const scheme of SCHEMES) {
  for (const { finish, heading, link, name } of FINISHED_EXPERIMENTS) {
    test(`every run of text and every icon on the page of ${name} contrasts with its background in the ${scheme} scheme`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(WINDOW);
      await page.goto(`/${link}`);
      await expect(page.getByRole("heading", { exact: true, level: 1, name: heading })).toBeVisible(
        {
          timeout: OPEN_MS,
        },
      );
      await finish(page);
      await settleColours(page);
      expect(await page.evaluate<readonly string[]>(pageText())).toEqual([]);
    });
  }
}
