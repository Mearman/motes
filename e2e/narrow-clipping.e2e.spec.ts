import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { clippedText } from "./support/clipped-text.ts";
import { openModel, openPanel, openSourceView } from "./support/floating-steps.ts";
import { pageReady } from "./support/page-ready.ts";
import { ROUTE_PAGES } from "./support/route-pages.ts";
import { settleColours } from "./support/settle.ts";
import { staleLink } from "./support/stale-link.ts";

/** A phone, and WCAG 2.2's width for reflow (SC 1.4.10). */
const WINDOWS = [
  { height: 667, width: 375 },
  { height: 568, width: 320 },
] as const;
/** Opening a page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/** The pages that say what cannot be shown, beside the routes: one of each kind of problem a link meets. */
const PROBLEM_PAGES = [
  {
    hash: await staleLink(),
    heading: "This link is from another version",
    name: "edited link of another release",
  },
  {
    hash: "#/run/99.e30",
    heading: "This link is from another version",
    name: "link of another engine version",
  },
  { hash: "#/run/nonsense", heading: "This link cannot be read", name: "unreadable link" },
  { hash: "#/model/no-such-model", heading: "No such model", name: "unknown model" },
] as const;

for (const window of WINDOWS) {
  const at = `at ${String(window.width)} wide`;

  for (const route of [...Object.values(ROUTE_PAGES).flat(), ...PROBLEM_PAGES]) {
    test(`no words of the ${route.name} page ${at} are cut off sideways`, async ({ page }) => {
      await page.setViewportSize(window);
      await page.goto(`/${route.hash}`);
      await pageReady(page, route.heading, OPEN_MS);
      await settleColours(page);
      expect(await clippedText(page)).toEqual([]);
    });
  }

  for (const panel of ["Inspector", "Layers", "Table"] as const) {
    test(`no words of the ${panel} panel ${at} are cut off sideways`, async ({ page }) => {
      await page.setViewportSize(window);
      await openModel(page, "#/model/predator-prey");
      await openPanel(page, panel);
      await settleColours(page);
      expect(await clippedText(page)).toEqual([]);
    });
  }

  for (const view of ["Blocks", "Python", "TypeScript"] as const) {
    test(`no words around the ${view} view of the source ${at} are cut off sideways`, async ({
      page,
    }) => {
      await page.setViewportSize(window);
      await openModel(page, "#/model/predator-prey");
      await openSourceView(page, view);
      await settleColours(page);
      expect(await clippedText(page)).toEqual([]);
    });
  }
}
