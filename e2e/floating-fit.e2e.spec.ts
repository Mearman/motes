import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { bestPracticeViolationsInPlace, undersizedTargets } from "./support/axe.ts";
import {
  controlsCovered,
  fadedCount,
  focusObscured,
  outsideWindow,
  tooltipsOutsideWindow,
} from "./support/floating.ts";
import { POPUPS, TOOLTIP_STATES, TOOLTIPS } from "./support/floating-sites.ts";
import type { Popup, TooltipName, TooltipState } from "./support/floating-sites.ts";
import { OPEN, openModel, REACH, REST_ON } from "./support/floating-steps.ts";
import { hoverUntilShown } from "./support/hover.ts";
import { textProblems } from "./support/page-contrast.ts";
import { popupProblems, restingProblems } from "./support/popup-legibility.ts";
import { settleColoursInPlace } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";
import { scrollSideways, sidewaysOf } from "./support/views.ts";

const SCHEMES = ["light", "dark"] as const;
/** The windows a popup is read in: a phone, a small laptop, a desktop, and a screen wide enough for two views of the source but not three. */
const WINDOWS = {
  desktop: { height: 900, width: 1440 },
  laptop: { height: 800, width: 1280 },
  phone: { height: 812, width: 375 },
  wide: { height: 1080, width: 1920 },
} as const;
/** A phone narrow enough that the speed's value is hidden beside its slider: WCAG 2.2's width for reflow (SC 1.4.10). */
const SMALLEST_PHONE = { height: 568, width: 320 } as const;
/** The smallest window of common Android phones. */
const SMALL_PHONE = { height: 800, width: 360 } as const;
/** Gives up on tooltips that never stay open to be read, which is a defect worth failing on; it only guards against a hang. */
const READ_HANG_GUARD_MS = 60_000;
/** A sideways scroll of the code past the padding before a line's text and short of two letters, in pixels. */
const NAME_START_HIDDEN_PX = 12;
/** The least side of a pointer target, in pixels: WCAG 2.2 SC 2.5.8. */
const CLOSE_MIN_PX = 24;
/** The keys that take a slider to either end of its track. */
const ENDS = ["Home", "End"] as const;
/**
 * Run in the page: the words of the toolbar or panel a focused slider is in that its thumb, or the ring drawn around the thumb while it has the focus, lies over, each with the slider's name. The words over the thumb are the slider's own label, which is meant to be there. Page script, as text: the checks are compiled without the DOM's types.
 */
const WORDS_UNDER_THUMB = `(() => {
  const thumb = document.activeElement;
  const { outlineOffset, outlineStyle, outlineWidth } = getComputedStyle(thumb);
  if (outlineStyle === "none") return [thumb.getAttribute("aria-label") + ": no focus ring"];
  const reach = parseFloat(outlineOffset) + parseFloat(outlineWidth);
  const box = thumb.getBoundingClientRect();
  const root = thumb.closest('[role="toolbar"], [role="tabpanel"], .mantine-Popover-dropdown, [role="region"], section[aria-label]');
  if (root === null) return [thumb.getAttribute("aria-label") + ": in no toolbar or panel"];
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const under = [];
  while (texts.nextNode()) {
    const text = texts.currentNode;
    const parent = text.parentElement;
    if (!parent.checkVisibility({ visibilityProperty: true }) || parent.closest(".mantine-Slider-label") !== null) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    const over = [...range.getClientRects()].some((words) => words.width > 0 && words.left < box.right + reach && words.right > box.left - reach && words.top < box.bottom + reach && words.bottom > box.top - reach);
    if (over) under.push(thumb.getAttribute("aria-label") + " over " + parent.textContent);
  }
  return under;
})()`;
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

/**
 * Reads the page in the light scheme and then in the dark one, as a change of the system's scheme redraws it.
 * @param page - The page.
 * @param read - Reads it as it stands, giving one line for each problem.
 * @returns The problems of both, each starting with its scheme.
 */
async function inEachScheme(
  page: Page,
  read: () => Promise<readonly string[]>,
): Promise<readonly string[]> {
  const readIn = async (scheme: (typeof SCHEMES)[number]): Promise<readonly string[]> => {
    await page.emulateMedia({ colorScheme: scheme });

    return (await read()).map((problem) => `${scheme}: ${problem}`);
  };
  const [first, second] = SCHEMES;
  const problems = await readIn(first);

  return [...problems, ...(await readIn(second))];
}

/**
 * The buttons that close a part of the page, such as a toast, a dialog or a hint, and are smaller than WCAG 2.2's least target (SC 2.5.8). Each component that draws one gives it a size of its own.
 * @param page - The page.
 * @returns The name and the size of each.
 */
async function smallCloseButtons(page: Page): Promise<readonly string[]> {
  return page.evaluate<
    readonly string[]
  >(`[...document.querySelectorAll("button:is(.mantine-CloseButton-root, [class*=closeButton], [class*=CloseButton], [aria-label^=Close], [aria-label=Dismiss])")]
    .filter((button) => button.checkVisibility())
    .map((button) => ({ box: button.getBoundingClientRect(), name: button.getAttribute("aria-label") }))
    .filter(({ box }) => Math.min(box.width, box.height) < ${String(CLOSE_MIN_PX)} - 0.01)
    .map(({ box, name }) => name + " is " + box.width + " by " + box.height)`);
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
    expect(
      await inEachScheme(page, async () => {
        let problems: readonly string[] = [];
        // A tooltip that began to close as the scheme changed is drawn at no opacity, in no colour of its own, so they are opened again until every one is still whole after it was read. They are counted, not named, since one says what a press would do in the scheme it is read in.
        await expect(async () => {
          await tooltipsOutsideWindow(page, {});
          await settleColoursInPlace(page, "allowed");
          problems = [
            ...(await textProblems(page, "[role=tooltip]")),
            ...(await bestPracticeViolationsInPlace(page)).map((violation) => `axe: ${violation}`),
          ];
          expect(await fadedCount(page, "[role=tooltip]"), "a tooltip faded as it was read").toBe(
            0,
          );
          expect(await page.getByRole("tooltip").count()).toBeGreaterThanOrEqual(names.length);
        }).toPass({ timeout: READ_HANG_GUARD_MS });

        return problems;
      }),
    ).toEqual([]);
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
      expect(
        await inEachScheme(page, async () => {
          let problems: readonly string[] = [];
          await expect(async () => {
            await hoverUntilShown(page, target, popup);
            problems = await restingProblems(page, selector);
          }).toPass();

          return problems;
        }),
      ).toEqual([]);
    });
  }
}

for (const size of ["phone", "laptop"] as const) {
  const window = WINDOWS[size];
  test(`the words over every slider of a model are whole at both ends of its track in a window ${String(window.width)} wide`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await REACH["a model's world"](page);
    const sliders = page.getByRole("slider").filter({ visible: true });
    const count = await sliders.count();
    expect(count).toBeGreaterThan(0);
    const ends = Array.from({ length: count }, (_, index) =>
      ENDS.map((end) => ({ end, slider: sliders.nth(index) })),
    ).flat();
    const past = await ends.reduce<Promise<readonly string[]>>(async (before, { end, slider }) => {
      const found = await before;
      await slider.scrollIntoViewIfNeeded();
      await slider.press(end);
      await expect(
        page.locator(".mantine-Slider-label").filter({ visible: true }).first(),
      ).toBeVisible();

      return [...found, ...(await outsideWindow(page, ".mantine-Slider-label"))];
    }, Promise.resolve([]));
    expect(past).toEqual([]);
    const speed = page.getByRole("slider", { name: "Speed" });
    await speed.press("Home");
    await expect(speed).toHaveAttribute("aria-valuetext", "1 tick per second");
  });
}

/** Every window a slider's thumb and ring are measured in: each window a popup is read in, the narrowest phones, and the narrowest window with docks, since the list of parameters lays its rows out by its own width and not the window's. */
const SLIDER_WINDOWS = [
  WINDOWS.phone,
  WINDOWS.laptop,
  WINDOWS.desktop,
  WINDOWS.wide,
  NARROWEST_DOCKED,
  SMALL_PHONE,
  SMALLEST_PHONE,
] as const;
/** The models whose sliders are measured: short names, long ones that wrap under a logarithmic scale's tag, and a fourth axis with a slider of its own. */
const SLIDER_MODELS = ["life", "predator-prey", "life-hypercubic"] as const;

for (const window of SLIDER_WINDOWS.flatMap((size) =>
  SLIDER_MODELS.map((model) => ({ ...size, model })),
)) {
  test(`no slider's thumb or focus ring lies over the words beside it at either end of its track in the ${window.model} model in a window ${String(window.width)} wide`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await openModel(page, `#/model/${window.model}`);
    const sliders = page.getByRole("slider").filter({ visible: true });
    const count = await sliders.count();
    expect(count).toBeGreaterThan(0);
    const ends = Array.from({ length: count }, (_, index) =>
      ENDS.map((end) => ({ end, slider: sliders.nth(index) })),
    ).flat();
    const under = await ends.reduce<Promise<readonly string[]>>(async (before, { end, slider }) => {
      const found = await before;
      await slider.scrollIntoViewIfNeeded();
      await slider.press(end);

      return [...found, ...(await page.evaluate<readonly string[]>(WORDS_UNDER_THUMB))];
    }, Promise.resolve([]));
    expect(under).toEqual([]);
  });
}

for (const name of namesOf(OPEN)) {
  const popup: Popup = POPUPS[name];
  const { opening, selector, windows } = popup;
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
        // A drawer stands outside the window until its slide begins, which a busy page puts off, so the place is read again until it is the one the popup comes to rest in.
        await expect.poll(async () => outsideWindow(page, selector)).toEqual([]);
        expect(await popupProblems(page, popup)).toEqual([]);
        expect(await undersizedTargets(page, held)).toEqual([]);
        if (opening === "unasked") {
          expect(await controlsCovered(page, selector)).toEqual([]);
        }
        expect(await focusObscured(page, selector)).toEqual([]);
        expect(await smallCloseButtons(page)).toEqual([]);
      });
    }
  }
}

test("the completions of a name show while a sideways scroll had hidden the name's start", async ({
  page,
}) => {
  const popup = "code completions";
  const { selector } = POPUPS[popup];
  await page.setViewportSize(WINDOWS.desktop);
  await OPEN[popup](page);
  await page.keyboard.press("Escape");
  await expect(page.locator(selector)).toHaveCount(0);
  // As far as a caret two letters into a line lets the editor stay scrolled: the caret shows and the line's start does not.
  await scrollSideways(page, "TypeScript", NAME_START_HIDDEN_PX);
  expect(await sidewaysOf(page, "TypeScript")).toBe(NAME_START_HIDDEN_PX);
  await page.keyboard.type("n");
  await expect(page.locator(selector).filter({ visible: true }).first()).toBeVisible();
  await expect.poll(async () => outsideWindow(page, selector)).toEqual([]);
});
