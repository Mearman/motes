import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { violations } from "./support/axe.ts";
import { unfocusableScrollers } from "./support/scroll-focus.ts";
import { ROUTE_PAGES } from "./support/route-pages.ts";
import { settleColours } from "./support/settle.ts";
import { pageReady } from "./support/page-ready.ts";

/** The window widths the interface is held to, from a phone to a wide desktop; the height is a typical one for each. */
const WINDOWS = [
  { height: 800, width: 375 },
  { height: 1024, width: 768 },
  { height: 768, width: 1024 },
  { height: 900, width: 1440 },
  { height: 1080, width: 1920 },
] as const;
/** The smallest phone the interface is held to, the width of the narrowest viewport WCAG 2.2 SC 1.4.10 Reflow names; it is swept beside the windows above but is not one of them, since the checks that take the windows from the tablet up skip the phone. */
const SMALLEST_PHONE = { height: 568, width: 320 } as const;
const SCHEMES = ["light", "dark"] as const;
/** The pages a visitor moves between, one or more of every kind of route the router reads, each with the heading that shows it has drawn. */
const PAGES = Object.values(ROUTE_PAGES).flat();
/** A lazily loaded page on a loaded machine is slow to show its heading; this only guards against a hang. */
const PAGE_OPEN_MS = 60_000;

for (const window of [SMALLEST_PHONE, ...WINDOWS]) {
  for (const scheme of SCHEMES) {
    for (const route of PAGES) {
      test(`the ${route.name} page at ${String(window.width)} wide in the ${scheme} scheme passes axe and does not scroll sideways`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize(window);
        await page.goto(`/${route.hash}`);
        await pageReady(page, route.heading, PAGE_OPEN_MS);
        await settleColours(page);
        expect(await violations(page)).toEqual([]);
        expect(await unfocusableScrollers(page)).toEqual([]);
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

/** The pages that load their code apart from the viewer (`app/src/App.tsx`), each opened from the gallery as a visitor first opens it, with the heading of the open page. */
const LAZY_PAGES = [
  { hash: "#/experiments", heading: "Experiments", name: "experiments" },
  { hash: "#/mine", heading: "My models", name: "my models" },
  { hash: "#/experiments/model/life", heading: "Experiment: Game of Life", name: "new experiment" },
] as const;

// The service worker answers the page's requests out of the route's sight, so the page goes without one.
test.describe("the skeletons of the pages that load their code", () => {
  test.use({ serviceWorkers: "block" });

  for (const scheme of SCHEMES) {
    for (const lazy of LAZY_PAGES) {
      test(`the ${lazy.name} skeleton passes axe at ${String(SMALLEST_PHONE.width)} wide in the ${scheme} scheme`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize(SMALLEST_PHONE);
        await page.goto("/#/");
        await pageReady(page, "Models", PAGE_OPEN_MS);
        // The code of every page opened from here is held back until the check lets it through, so the skeleton stays for as long as the check reads it. The skeleton is the page's only content then, and nothing in it takes the focus.
        let release: () => void = () => undefined;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route("**/assets/*.js", async (route) => {
          await held;
          await route.continue();
        });
        await page.evaluate(`location.hash = ${JSON.stringify(lazy.hash)}`);
        await expect(page.locator("[data-page-loading]")).toBeVisible({ timeout: PAGE_OPEN_MS });
        await settleColours(page);
        expect(await violations(page)).toEqual([]);
        expect(await unfocusableScrollers(page)).toEqual([]);
        release();
        await pageReady(page, lazy.heading, PAGE_OPEN_MS);
      });
    }
  }
});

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
