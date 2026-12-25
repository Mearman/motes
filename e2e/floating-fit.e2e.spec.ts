import { expect } from "@playwright/test";
import { undersizedTargets } from "./support/axe.ts";
import {
  controlsCovered,
  focusObscured,
  outsideWindow,
  tooltipsOutsideWindow,
} from "./support/floating.ts";
import { POPUPS, TOOLTIP_STATES, TOOLTIPS } from "./support/floating-sites.ts";
import type { TooltipName, TooltipState } from "./support/floating-sites.ts";
import { OPEN, REACH, REST_ON } from "./support/floating-steps.ts";
import { hoverUntilShown } from "./support/hover.ts";
import { test } from "./support/stall-diagnostics.ts";

const SCHEMES = ["light", "dark"] as const;
/** The windows a popup is read in: a phone, a desktop, and a screen wide enough for two views of the source but not three. */
const WINDOWS = {
  desktop: { height: 900, width: 1440 },
  phone: { height: 812, width: 375 },
  wide: { height: 1080, width: 1920 },
} as const;
/** The narrowest window with the workbench's docks, which a phone has not. */
const NARROWEST_DOCKED = { height: 1024, width: 768 } as const;
/** The state whose tooltips belong to a dock. */
const DOCKED: TooltipState = "a model's docked source";

/**
 * The names a table's keys hold, as their own type.
 * @param table - The table.
 * @returns Its keys.
 */
function namesOf<Name extends string>(table: Readonly<Record<Name, unknown>>): readonly Name[] {
  return Object.keys(table).filter((key): key is Name => key in table);
}

for (const state of namesOf(TOOLTIP_STATES)) {
  const window = state === DOCKED ? NARROWEST_DOCKED : WINDOWS.phone;
  test(`every tooltip of ${state} is whole in a window ${String(window.width)} wide and does not widen the page`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await REACH[state](page);
    const names: readonly TooltipName[] = TOOLTIP_STATES[state];
    const expected = Object.fromEntries(names.map((name) => [name, TOOLTIPS[name]]));
    expect(await tooltipsOutsideWindow(page, expected)).toEqual([]);
  });
}

for (const name of namesOf(REST_ON)) {
  const { selector, windows } = POPUPS[name];
  for (const size of windows) {
    const window = WINDOWS[size];
    test(`${name} is whole in a window ${String(window.width)} wide`, async ({ page }) => {
      await page.setViewportSize(window);
      const target = await REST_ON[name](page);
      const popup = page.locator(selector).filter({ visible: true }).first();
      let past: readonly string[] = [];
      // What the page is still drawing can close a popup under a pointer at rest, so the pointer comes back until one stays open to be read.
      await expect(async () => {
        await hoverUntilShown(page, target, popup);
        past = await outsideWindow(page, selector);
      }).toPass();
      expect(past).toEqual([]);
    });
  }
}

for (const name of namesOf(OPEN)) {
  const { opening, selector, windows } = POPUPS[name];
  // One the user opened is held to its own controls, since what is behind it waits until it is closed; one that shows by itself is held to the page's as well.
  const held = opening === "asked" ? selector : undefined;
  for (const size of windows) {
    const window = WINDOWS[size];
    for (const scheme of SCHEMES) {
      test(`${name} is whole in a window ${String(window.width)} wide in the ${scheme} scheme, with every control in reach`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize(window);
        await OPEN[name](page);
        await expect(page.locator(selector).filter({ visible: true }).first()).toBeVisible();
        expect(await outsideWindow(page, selector)).toEqual([]);
        expect(await undersizedTargets(page, held)).toEqual([]);
        if (opening === "unasked") {
          expect(await controlsCovered(page, selector)).toEqual([]);
        }
        expect(await focusObscured(page, selector)).toEqual([]);
      });
    }
  }
}
