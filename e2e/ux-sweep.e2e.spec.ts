import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { CODE_HEADINGS, codeLink } from "./support/code-links.ts";
import { settleColours } from "./support/settle.ts";

/** The window widths the interface is held to, from a phone to a wide desktop; the height is a typical one for each. */
const WINDOWS = [
  { height: 800, width: 375 },
  { height: 1024, width: 768 },
  { height: 768, width: 1024 },
  { height: 900, width: 1440 },
  { height: 1080, width: 1920 },
] as const;
const SCHEMES = ["light", "dark"] as const;
/** The pages a visitor moves between, each with the heading that shows it has drawn. */
const PAGES = [
  { hash: "#/", heading: "Models", name: "gallery" },
  { hash: "#/model/life", heading: "Game of Life", name: "model" },
  { hash: "#/experiments", heading: "Experiments", name: "experiments" },
  { hash: "#/experiments/model/life", heading: "Experiment: Game of Life", name: "new experiment" },
  {
    hash: await codeLink("typescript"),
    heading: CODE_HEADINGS.typescript,
    name: "TypeScript code-only model",
  },
  { hash: await codeLink("python"), heading: CODE_HEADINGS.python, name: "Python code-only model" },
] as const;
/** The WCAG levels every page is held to. */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** How much of an offending element's markup a violation shows. */
const HTML_SHOWN = 160;
/** A lazily loaded page on a loaded machine is slow to show its heading; this only guards against a hang. */
const PAGE_OPEN_MS = 60_000;

/**
 * The accessibility violations axe finds on the page.
 * @param page - The page.
 * @returns One line for each violating element: the rule and the start of its markup.
 */
async function violations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();

  return results.violations.flatMap((violation) =>
    violation.nodes.map((node) => `${violation.id}: ${node.html.slice(0, HTML_SHOWN)}`),
  );
}

for (const window of WINDOWS) {
  for (const scheme of SCHEMES) {
    for (const route of PAGES) {
      test(`the ${route.name} page at ${String(window.width)} wide in the ${scheme} scheme passes axe and does not scroll sideways`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize(window);
        await page.goto(`/${route.hash}`);
        await expect(
          page.getByRole("heading", { exact: true, level: 1, name: route.heading }),
        ).toBeVisible({ timeout: PAGE_OPEN_MS });
        await settleColours(page);
        expect(await violations(page)).toEqual([]);
        expect(
          Number(
            await page.evaluate(
              "document.documentElement.scrollWidth - document.documentElement.clientWidth",
            ),
          ),
        ).toBeLessThanOrEqual(0);
      });
    }
  }
}

test("every activity's name is drawn whole inside its button", async ({ page }) => {
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto("/#/model/life");
  const activities = page.getByRole("navigation", { name: "Activities" });
  await expect(activities.getByRole("button", { name: "Models" })).toBeVisible({
    timeout: PAGE_OPEN_MS,
  });
  await page.evaluate("document.fonts.ready.then(() => true)");
  // Page script, as text, since the checks are compiled without the DOM's types: each name's text range must lie inside its button, which clips what overflows it.
  const clipped: unknown = await page.evaluate(`(() => {
    const bar = document.querySelector('nav[aria-label="Activities"]');
    return [...bar.querySelectorAll("button")].flatMap((button) => {
      const box = button.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(button);
      const text = range.getBoundingClientRect();
      return text.left >= box.left && text.right <= box.right
        ? []
        : [button.textContent + ": " + text.width + " wide in a button " + box.width + " wide"];
    });
  })()`);
  expect(clipped).toEqual([]);
});

/** The window widths of a tablet held upright and of one held sideways. */
const TABLET = 768;
const TABLET_WIDE = 1024;
/** The width of a large laptop. */
const LAPTOP = 1440;
/** The tablet widths at which the side panel is narrowest beside the world. */
const TABLET_WIDTHS = [TABLET, TABLET_WIDE] as const;
/** The widths at which the model's side panel tabs sit beside the world. */
const SIDE_PANEL_WIDTHS = [TABLET, TABLET_WIDE, LAPTOP] as const;
/** The tabs the model's side panel holds. */
const SIDE_TABS = 3;

for (const width of TABLET_WIDTHS) {
  test(`the link to search the parameters in an experiment shows its whole label at ${String(width)} wide`, async ({
    page,
  }) => {
    await page.setViewportSize({ height: 900, width });
    await page.goto("/#/model/life");
    const link = page.getByRole("link", { name: "Search them in an experiment" });
    await expect(link).toBeVisible({ timeout: PAGE_OPEN_MS });
    // Page script, as text: the label's text is clipped when it is wider than the box that holds it.
    const clipped: unknown = await page.evaluate(`(() => {
      const label = [...document.querySelectorAll("a")]
        .find((a) => a.textContent.includes("Search them in an experiment"))
        .querySelector("[class*=label]");
      return label.scrollWidth - label.clientWidth;
    })()`);
    expect(clipped).toBeLessThanOrEqual(0);
  });
}

for (const width of SIDE_PANEL_WIDTHS) {
  test(`the side panel's tabs share one row at ${String(width)} wide`, async ({ page }) => {
    await page.setViewportSize({ height: 900, width });
    await page.goto("/#/model/life");
    const tabs = page.getByRole("tab", { name: /^(?:Parameters|Layers|Inspector)$/u });
    await expect(tabs).toHaveCount(SIDE_TABS, { timeout: PAGE_OPEN_MS });
    const tops = await Promise.all(
      (await tabs.all()).map(async (tab) => (await tab.boundingBox())?.y ?? Number.NaN),
    );
    expect(new Set(tops.map(Math.round)).size).toBe(1);
    // Page script, as text: each tab must end inside the list that holds it, not spill into the pane beside it.
    const spill: unknown = await page.evaluate(`(() => {
      const list = document.querySelector('[role=tablist]');
      const edge = list.getBoundingClientRect().right;
      return [...list.querySelectorAll('[role=tab]')]
        .map((tab) => [tab.textContent, Math.round(tab.getBoundingClientRect().right - edge)])
        .filter(([, past]) => past > 0);
    })()`);
    expect(spill).toEqual([]);
  });
}

/** The most space the world may leave between the run controls and its own top edge, in pixels: the stage's own gaps, never a band the picture is centred in. */
const WORLD_GAP_MAX_PX = 24;

for (const window of WINDOWS.slice(1)) {
  test(`the world sits under the run controls at ${String(window.width)} wide, with no blank band above it`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await page.goto("/#/model/life");
    const picture = page.getByRole("img", { name: /^Alive at tick/u });
    await expect(picture).toBeVisible({ timeout: PAGE_OPEN_MS });
    const controls = await page.getByRole("toolbar", { name: "Run controls" }).boundingBox();
    const world = await picture.boundingBox();
    if (controls === null || world === null) {
      throw new Error("the run controls or the world are not laid out");
    }
    expect(world.y - (controls.y + controls.height)).toBeLessThanOrEqual(WORLD_GAP_MAX_PX);
    expect(controls.y).toBeLessThan(world.y);
  });
}

/** The models whose readouts, legends and controls carry the longest names. */
const NAMED_MODELS = ["flocking", "planet", "predator-prey", "ant-foraging"] as const;

for (const model of NAMED_MODELS) {
  for (const window of WINDOWS.slice(1)) {
    test(`no text of the ${model} model's world pane runs past the pane at ${String(window.width)} wide`, async ({
      page,
    }) => {
      await page.setViewportSize(window);
      await page.goto(`/#/model/${model}`);
      const pane = page.getByRole("region", { name: "Model pane" });
      await expect(pane).toBeVisible({ timeout: PAGE_OPEN_MS });
      await expect(page.getByRole("toolbar", { name: "Run controls" })).toBeVisible();
      // Page script, as text: each element that holds text of its own must end inside the pane, a pixel of rounding aside.
      const spill: unknown = await page.evaluate(`(() => {
        const pane = document.querySelector('[aria-label="Model pane"]');
        const out = [];
        for (const element of pane.querySelectorAll("*")) {
          const own = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim() !== "");
          // Text for assistive technology alone is clipped to a pixel on purpose.
          if (!own || element.getBoundingClientRect().width <= 1) continue;
          const range = document.createRange();
          range.selectNodeContents(element);
          const box = range.getBoundingClientRect();
          if (box.width === 0) continue;
          // The boundary is the pane or the nearest ancestor that clips, whichever the text reaches past first.
          for (let holder = element; holder !== null; holder = holder.parentElement) {
            const clips = holder === pane || getComputedStyle(holder).overflowX !== "visible";
            if (clips && box.right > holder.getBoundingClientRect().right + 1) {
              out.push(element.textContent.trim().slice(0, 40) + " ends " + Math.round(box.right - holder.getBoundingClientRect().right) + " px past its box");
              break;
            }
            if (holder === pane) break;
          }
        }
        return out;
      })()`);
      expect(spill).toEqual([]);
    });
  }
}
