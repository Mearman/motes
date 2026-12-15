import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { storeLayout } from "./support/dock.ts";
import { hoverUntilShown } from "./support/hover.ts";
import { settleColours } from "./support/settle.ts";

/** Opening a model page draws its first frame on a loaded machine; this only guards against a hang. */
const DRAW_MS = 60_000;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** How many pages that do not exist are opened, each logging a problem, so the events overflow their panel. */
const MISSING_PAGES = 8;
/** The height of the bottom panel in pixels, short enough that the events overflow it. */
const SHORT_BOTTOM_PX = 96;
/** The longest a tooltip takes to show after a control is focused, in milliseconds, doubled so a tooltip that is going to appear has. */
const TOOLTIP_SETTLE_MS = 1000;
/** The gap in pixels a thumb at the end of the tick scrubber keeps from the label of the control after it. */
const SCRUBBER_GAP_PX = 8;
const TICKS = 4;
/** A point of the page no control is at, where the pointer rests once it has chosen. */
const MIDDLE = { x: 700, y: 600 };
/** The most empty space in pixels a model page's stage may leave between its lowest drawn content and the bottom of the workbench, where the side panel ends: the gap of the layout, not a band. */
const STAGE_FLOOR_GAP_PX = 48;
/** How long a stage may take to stop moving once it is drawn, in milliseconds, bounded so a layout that never settles fails. */
const SETTLE_MS = 15_000;
/** The models whose worlds are drawn as a flat grid, a box, a hypercube slice and a globe. */
const WORLD_MODELS = ["flocking", "life-cubic", "life-hypercubic", "planet"];

/**
 * Opens a model's page and waits until its world is drawn.
 * @param page - The page.
 */
async function openFlocking(page: Page): Promise<void> {
  await page.goto("/#/model/flocking");
  await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({ timeout: DRAW_MS });
}

test("the events list has no accessibility violation in the light scheme, with error lines in it", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ height: 900, width: 1440 });
  await storeLayout(page, {
    active: { bottom: "events" },
    bottomOpen: true,
    sizes: { bottom: SHORT_BOTTOM_PX },
  });
  await page.goto("/#/model/missing-0");
  await Array.from({ length: MISSING_PAGES }).reduce<Promise<void>>(async (previous, _, index) => {
    await previous;
    await page.evaluate(`window.location.hash = "#/model/missing-${String(index + 1)}"`);
  }, Promise.resolve());
  await expect(page.getByRole("region", { name: "Bottom panel" })).toContainText(
    "missing-" + String(MISSING_PAGES),
  );
  await settleColours(page);
  const results = await new AxeBuilder({ page })
    .include("[aria-label='Bottom panel']")
    .withTags(WCAG_TAGS)
    .analyze();
  expect(
    results.violations.map(
      (violation) =>
        `${violation.id}: ${violation.help}: ${violation.nodes.map((node) => `${node.html} ${node.any[0]?.message ?? ""}`).join("; ")}`,
    ),
  ).toEqual([]);
});

test("a move menu chosen with the pointer leaves no tooltip over the page", async ({ page }) => {
  await page.setViewportSize({ height: 900, width: 1440 });
  await openFlocking(page);
  await page.getByRole("button", { name: "Move Source" }).click();
  await page.getByRole("menuitem", { name: "Move to the left" }).click();
  await expect(page.getByRole("menu")).toBeHidden();
  await page.mouse.move(MIDDLE.x, MIDDLE.y);
  await page.waitForTimeout(TOOLTIP_SETTLE_MS);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
});

test("a move menu's tooltip is not shown over the page while the menu is open", async ({
  page,
}) => {
  await page.setViewportSize({ height: 900, width: 1440 });
  await openFlocking(page);
  const move = page.getByRole("button", { name: "Move Source" });
  await hoverUntilShown(page, move, page.getByRole("tooltip"));
  await move.click();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.waitForTimeout(TOOLTIP_SETTLE_MS);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
});

test("a move menu's tooltip shows once the pointer has entered its button again after a first entry the page did not see", async ({
  page,
}) => {
  // A pointer that arrives while the page is still laying out can be reported to a control that is then no longer under it, so the control never sees it enter. The page here is made to miss the first entry, up to the pointer leaving once.
  await page.addInitScript(() => {
    let missing = true;
    const onButton = (event: Event): boolean =>
      event.target instanceof Element && event.target.closest('[aria-label="Move Source"]') !== null;
    for (const type of ["pointerover", "pointerenter", "pointermove", "mouseover", "mouseenter", "mousemove"]) {
      window.addEventListener(
        type,
        (event) => {
          if (missing && onButton(event)) event.stopImmediatePropagation();
        },
        true,
      );
    }
    for (const type of ["pointerout", "pointerleave", "mouseout", "mouseleave"]) {
      window.addEventListener(
        type,
        (event) => {
          if (onButton(event)) missing = false;
        },
        true,
      );
    }
  });
  await page.setViewportSize({ height: 900, width: 1440 });
  await openFlocking(page);
  await hoverUntilShown(
    page,
    page.getByRole("button", { name: "Move Source" }),
    page.getByRole("tooltip"),
  );
});

test("the experiments page presses the experiments activity, and the models page no longer does", async ({
  page,
}) => {
  await page.goto("/#/experiments");
  const activities = page.getByRole("navigation", { name: "Activities" });
  await expect(activities.getByRole("button", { name: "Experiments" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(activities.getByRole("button", { name: "Models" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("the palette shows the key that does each command it lists one for", async ({ page }) => {
  await openFlocking(page);
  await page.getByRole("button", { name: "Search commands and models" }).click();
  const search = page.getByRole("textbox", { name: "Search commands and models" });
  const rowOf = async (label: string): Promise<string> => {
    await search.fill(label);
    const row = page.locator(".mantine-Spotlight-action", { hasText: label }).first();

    return row.innerText();
  };
  expect(await rowOf("Play")).toMatch(/Space/u);
  expect(await rowOf("Step forward")).toMatch(/Right/u);
  expect(await rowOf("Step back")).toMatch(/Left/u);
  expect(await rowOf("Show or hide the source")).toMatch(/E/u);
});

test("the tick scrubber is labelled where it is and keeps clear of the speed control", async ({
  page,
}) => {
  await page.setViewportSize({ height: 900, width: 1440 });
  await openFlocking(page);
  const step = page.getByRole("button", { name: "Step" });
  await Array.from({ length: TICKS }).reduce<Promise<void>>(async (previous) => {
    await previous;
    await step.click();
  }, Promise.resolve());
  await page.getByRole("slider", { name: "Tick" }).focus();
  await page.keyboard.press("End");
  const reading: unknown = await page.evaluate(`(() => {
    const thumb = document.querySelector("[role=slider][aria-label=Tick]");
    let bar = thumb;
    while (bar !== null && ![...bar.querySelectorAll("button")].some((button) => button.textContent.includes("Play"))) bar = bar.parentElement;
    const visible = (element) => element.getBoundingClientRect().width > 0;
    const texts = (pattern) => [...bar.querySelectorAll("*")].filter((element) => element.children.length === 0 && pattern.test(element.textContent.trim()) && visible(element));
    const speed = texts(/^Speed$/)[0].getBoundingClientRect();
    const handle = thumb.getBoundingClientRect();
    const sameRow = handle.top < speed.bottom && speed.top < handle.bottom;
    return {
      clear: !sameRow || speed.left - handle.right >= ${String(SCRUBBER_GAP_PX)},
      gap: speed.left - handle.right,
      labelled: texts(/^Tick$/).length > 0,
      sameRow,
    };
  })()`);
  expect(reading).toMatchObject({ clear: true, labelled: true });
});

test("forced colours keep the slider tracks and the selected tab and segment visible", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.setViewportSize({ height: 812, width: 375 });
  await openFlocking(page);
  const reading: unknown = await page.evaluate(`(() => {
    const drawn = (style) => style.borderTopStyle !== "none" && Number.parseFloat(style.borderTopWidth) > 0;
    const tracks = [...document.querySelectorAll(".mantine-Slider-track")];
    const indicator = document.querySelector(".mantine-SegmentedControl-indicator");
    const outlined = (element, pseudo) => { const style = getComputedStyle(element, pseudo); return drawn(style) || (style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0); };
    return {
      indicator: indicator !== null && outlined(indicator),
      tracks: tracks.length > 0 && tracks.every((track) => outlined(track) || outlined(track, "::before")),
    };
  })()`);
  expect(reading).toEqual({ indicator: true, tracks: true });
});

test("opening a model from the gallery logs it once", async ({ page }) => {
  await page.setViewportSize({ height: 900, width: 1440 });
  await storeLayout(page, { active: { bottom: "events" }, bottomOpen: true });
  await page.goto("/#/");
  await page
    .getByRole("link", { name: /Planet/u })
    .first()
    .click();
  const events = page.getByRole("region", { name: "Bottom panel" });
  await expect(events).toContainText("Opened Planet.", { timeout: DRAW_MS });
  await page.waitForTimeout(TOOLTIP_SETTLE_MS);
  expect(await events.getByText("Opened Planet.").count()).toBe(1);
});

test("forced colours show which activity of the rail is pressed", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.setViewportSize({ height: 900, width: 1440 });
  await openFlocking(page);
  const reading: unknown = await page.evaluate(`(() => {
    const outline = (element) => { const style = getComputedStyle(element); return style.outlineStyle === "none" ? 0 : Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.borderTopWidth); };
    const rail = [...document.querySelectorAll("nav[aria-label=Activities] [aria-pressed]")];
    const pressed = rail.filter((element) => element.getAttribute("aria-pressed") === "true");
    const unpressed = rail.filter((element) => element.getAttribute("aria-pressed") === "false");
    return {
      distinct: pressed.length > 0 && unpressed.length > 0 && Math.min(...pressed.map(outline)) > Math.max(...unpressed.map(outline)),
    };
  })()`);
  expect(reading).toEqual({ distinct: true });
});

for (const id of WORLD_MODELS) {
  test(`the stage of ${id} leaves no band of empty space under its world and metrics`, async ({
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(`/#/model/${id}`);
    await expect(page.getByTestId("metrics")).toBeVisible({ timeout: DRAW_MS });
    await expect(page.getByLabel("Snapshot digest")).toBeVisible({ timeout: DRAW_MS });
    const emptyBelow = async (): Promise<number> => {
      const reading: unknown = await page.evaluate(`(() => {
        const floor = document.querySelector('[aria-label="Side panel"]').getBoundingClientRect().bottom;
        const bottoms = [...document.querySelector('section[aria-label="Model pane"]').querySelectorAll("*")]
          .filter((element) => element.children.length === 0 || element instanceof HTMLCanvasElement)
          .map((element) => element.getBoundingClientRect())
          .filter((box) => box.width > 0 && box.height > 0)
          .map((box) => box.bottom);
        return floor - Math.max(...bottoms);
      })()`);

      return typeof reading === "number" ? reading : Number.NaN;
    };
    // A reading counts once the layout has stopped moving: the first paint of a page is a skeleton that fills the pane.
    let previous = Number.NaN;
    await expect
      .poll(
        async () => {
          const reading = await emptyBelow();
          const settled = Math.abs(reading - previous) < 1;
          previous = reading;

          return settled ? reading : Number.POSITIVE_INFINITY;
        },
        { timeout: SETTLE_MS },
      )
      .toBeLessThanOrEqual(STAGE_FLOOR_GAP_PX);
  });
}

/** One frame's reading of a loading page: the text of its alert, and where its first panel tab is. */
interface Reading {
  readonly alert: string;
  readonly top: number | null;
}

function isReading(value: unknown): value is Reading {
  return typeof value === "object" && value !== null && "alert" in value && "top" in value;
}

test("a model page opens on a phone with no error shown and its panel tabs where they stay", async ({
  page,
}) => {
  await page.setViewportSize({ height: 800, width: 375 });
  // Every frame from the first paint on, the page's alerts and where the first panel tab sits.
  await page.addInitScript(`window.__readings = [];
    const watch = () => {
      const tab = document.querySelector("[role=tab]");
      const alert = document.querySelector("[role=alert]");
      window.__readings.push({ alert: alert === null ? "" : alert.textContent, top: tab === null ? null : Math.round(tab.getBoundingClientRect().top) });
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);`);
  await page.goto("/#/model/life");
  await expect(page.getByTestId("metrics")).toBeVisible({ timeout: DRAW_MS });
  await page.waitForTimeout(TOOLTIP_SETTLE_MS);
  const readings: unknown = await page.evaluate("window.__readings");
  const seen = Array.isArray(readings) ? readings : [];
  const alerts = new Set(seen.flatMap((reading) => (isReading(reading) ? [reading.alert] : [])));
  alerts.delete("");
  const tops = new Set(seen.flatMap((reading) => (isReading(reading) ? [reading.top] : [])));
  tops.delete(null);
  expect([...alerts]).toEqual([]);
  expect([...tops]).toHaveLength(1);
});
