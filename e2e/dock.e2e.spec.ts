import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";
import { STORAGE_KEY } from "../app/src/workbench/dock-layout.ts";
import { storeLayout } from "./support/dock.ts";
import { settleColours } from "./support/settle.ts";

/** Opening a model page draws its first frame on a loaded machine; this only guards against a hang. */
const DRAW_MS = 60_000;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const SCHEMES = ["light", "dark"] as const;
const SCREENSHOTS = join(import.meta.dirname, "..", "test-results", "dock");
/** The windows the arranged layout must fit without the document scrolling; the last is a phone, where the docks collapse to the page's own tabs. */
const SIZES = [
  { height: 900, name: "1440x900", width: 1440 },
  { height: 720, name: "1280x720", width: 1280 },
  { height: 768, name: "1024x768", width: 1024 },
  { height: 812, name: "375x812", width: 375 },
] as const;
const PHONE_PX = 768;
const WIDE = { height: 1080, width: 1920 };
/** The window the accessibility check runs at, the widest of the arranged layouts. */
const AXE_WIDTH_PX = 1440;
/** How much two panels may overlap, in pixels, for the rounding of their edges. */
const EDGE_PX = 1;
/** How many lines of a failed trial click's message say what covered the control. */
const CALL_LOG_LINES = 3;

/**
 * Opens a model's page and waits until its world is drawn and the side panel shows its panels.
 * @param page - The page.
 */
async function openModel(page: Page): Promise<void> {
  await page.goto("/#/model/flocking");
  await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({ timeout: DRAW_MS });
  await expect(page.getByRole("slider", { name: "alignment" })).toBeVisible();
}

/** The dock regions of the workbench, by name. */
function dock(page: Page, name: "Bottom panel" | "Left panel" | "Right panel"): Locator {
  return page.getByRole("region", { name });
}

/** Runs a command from the palette, opened from its button. */
async function runCommand(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "Search commands and models" }).click();
  const search = page.getByRole("textbox", { name: "Search commands and models" });
  await search.fill(label);
  await page.keyboard.press("Enter");
  await expect(search).toBeHidden();
}

/**
 * The layout a returning visitor has arranged, with a panel in every dock: parameters and the source below, layers on the right, plots on the left, and the run table beside the world as a tab.
 */
const ARRANGED = {
  bottomOpen: true,
  placement: {
    layers: "right",
    parameters: "bottom",
    plots: "left",
    source: "bottom",
    table: "main",
  },
  rightOpen: true,
  side: "model",
} as const;

test("moves Parameters to the bottom from the command palette, and the controls follow it", async ({
  page,
}) => {
  await openModel(page);
  await expect(dock(page, "Left panel").getByRole("tab", { name: "Parameters" })).toBeVisible();
  await runCommand(page, "Move Parameters to the bottom");
  const bottom = dock(page, "Bottom panel");
  await expect(bottom.getByRole("tab", { name: "Parameters" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(bottom.getByRole("slider", { name: "alignment" })).toBeVisible();
  await expect(dock(page, "Left panel").getByRole("tab", { name: "Parameters" })).toHaveCount(0);
  await expect(dock(page, "Left panel").getByRole("tab", { name: "Layers" })).toBeVisible();
});

test("moves a panel by the keyboard, keeping the focus on it, through every dock and back", async ({
  page,
}) => {
  await openModel(page);
  const layers = dock(page, "Left panel").getByRole("tab", { name: "Layers" });
  await layers.focus();
  await page.keyboard.press("Alt+Shift+ArrowRight");
  const right = dock(page, "Right panel").getByRole("tab", { name: "Layers" });
  await expect(right).toBeFocused();
  await expect(right).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Alt+Shift+ArrowDown");
  const bottom = dock(page, "Bottom panel").getByRole("tab", { name: "Layers" });
  await expect(bottom).toBeFocused();
  await page.keyboard.press("Alt+Shift+ArrowUp");
  const main = page.getByRole("radio", { name: "Layers" });
  await expect(main).toBeChecked();
  await expect(main).toBeFocused();
  await expect(page.getByRole("region", { name: "Layers pane" })).toBeVisible();
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  await expect(dock(page, "Left panel").getByRole("tab", { name: "Layers" })).toBeFocused();
});

test("moves a panel from the menu of its header", async ({ page }) => {
  await openModel(page);
  await dock(page, "Left panel").getByRole("tab", { name: "Inspector" }).click();
  await page.getByRole("button", { name: "Move Inspector" }).click();
  await page.getByRole("menuitem", { name: "Move to the right" }).click();
  await expect(dock(page, "Right panel").getByRole("tab", { name: "Inspector" })).toBeVisible();
});

test("keeps an arrangement across a reload, and the reset command restores the defaults", async ({
  page,
}) => {
  await openModel(page);
  await runCommand(page, "Move Plots to the left");
  await expect(dock(page, "Left panel").getByRole("tab", { name: "Plots" })).toBeVisible();
  await page.reload();
  await expect(dock(page, "Left panel").getByRole("tab", { name: "Plots" })).toHaveAttribute(
    "aria-selected",
    "true",
    { timeout: DRAW_MS },
  );
  expect(await page.evaluate(`window.localStorage.getItem("${STORAGE_KEY}") !== null`)).toBe(true);
  await runCommand(page, "Reset the layout");
  await expect(dock(page, "Left panel").getByRole("tab", { name: "Plots" })).toHaveCount(0);
  expect(await page.evaluate(`window.localStorage.getItem("${STORAGE_KEY}")`)).toBeNull();
});

test("opens as a first visit does, and says so in the events, when the saved layout is not a layout", async ({
  page,
}) => {
  await page.addInitScript(
    `window.localStorage.setItem("${STORAGE_KEY}", '{"version":1,"placement":{"source":"top"}}');`,
  );
  await openModel(page);
  await expect(dock(page, "Left panel").getByRole("tab", { name: "Parameters" })).toBeVisible();
  await runCommand(page, "Show the events");
  await expect(dock(page, "Bottom panel")).toContainText("The saved layout is not valid");
});

test("resizes the docks with their separators from the keyboard", async ({ page }) => {
  // Wide enough that a first visit docks the source on the right.
  await page.setViewportSize(WIDE);
  await openModel(page);
  const separator = page.getByRole("separator", { name: "Resize the right panel" });
  const before = await dock(page, "Right panel").boundingBox();
  await separator.focus();
  // The panel is to the right of its line, so the line moving right shrinks it.
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => (await dock(page, "Right panel").boundingBox())?.width ?? 0)
    .toBeLessThan(before?.width ?? Number.NEGATIVE_INFINITY);
});

/** Whether a locator lies wholly in the window and takes a pointer at its centre, without scrolling anything. */
async function reachable(control: Readonly<Locator>): Promise<string> {
  const box = await control.boundingBox();
  const size = control.page().viewportSize();
  if (box === null || size === null) {
    return "not laid out";
  }
  if (
    box.x < 0 ||
    box.y < 0 ||
    box.x + box.width > size.width + 1 ||
    box.y + box.height > size.height + 1
  ) {
    return `outside the window at ${JSON.stringify(box)}`;
  }
  try {
    await control.click({ trial: true });
  } catch (error) {
    return error instanceof Error
      ? error.message.split("\n").slice(0, CALL_LOG_LINES).join(" ")
      : String(error);
  }

  return "";
}

/**
 * The docks and the world's pane whose boxes overlap.
 * @param page - The page.
 * @returns The pairs that overlap by more than the rounding of their edges.
 */
async function overlapsOf(page: Page): Promise<string[]> {
  const boxes = await Promise.all(
    ["Model pane", "Left panel", "Right panel", "Bottom panel"].map(async (name) => ({
      box: await page.getByRole("region", { name, exact: true }).first().boundingBox(),
      name,
    })),
  );
  const shown = boxes.flatMap((entry) =>
    entry.box === null ? [] : [{ box: entry.box, name: entry.name }],
  );

  return shown.flatMap((first, index) =>
    shown.slice(index + 1).flatMap((second) => {
      const across =
        Math.min(first.box.x + first.box.width, second.box.x + second.box.width) -
        Math.max(first.box.x, second.box.x);
      const down =
        Math.min(first.box.y + first.box.height, second.box.y + second.box.height) -
        Math.max(first.box.y, second.box.y);

      return across > EDGE_PX && down > EDGE_PX
        ? [
            `${first.name} ${JSON.stringify(first.box)} and ${second.name} ${JSON.stringify(second.box)}`,
          ]
        : [];
    }),
  );
}

for (const size of SIZES) {
  for (const scheme of SCHEMES) {
    test(`an arrangement with a panel in every dock fits ${size.name} in the ${scheme} scheme: nothing overlaps or overflows, every control is reachable${size.width === AXE_WIDTH_PX ? " and axe passes" : ""}`, async ({
      page,
    }, info) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ colorScheme: scheme });
      await page.addInitScript(`window.localStorage.setItem("motes-color-scheme", "${scheme}");`);
      // On a phone the bottom dock would open as a drawer over the page, so it is left closed there.
      await storeLayout(
        page,
        size.width < PHONE_PX ? { ...ARRANGED, bottomOpen: false } : ARRANGED,
      );
      await page.goto("/#/model/flocking");
      await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({
        timeout: DRAW_MS,
      });
      const narrow = size.width < PHONE_PX;
      const controls = page.getByRole("toolbar", { name: "Run controls" });
      const named: Locator[] = [
        controls.getByRole("button", { name: "Play" }),
        controls.getByRole("slider", { name: "Tick" }),
        page.getByRole("img", { name: / at tick \d+$/u }),
      ];
      if (narrow) {
        // The docks collapse to the page's own tabs under the world.
        await expect(page.getByRole("tab", { name: "Params" })).toBeVisible();
        await expect(page.getByRole("region", { name: "Right panel" })).toHaveCount(0);
        named.push(page.getByRole("tab", { name: "Params" }));
      } else {
        await expect(dock(page, "Right panel").getByRole("tab", { name: "Layers" })).toBeVisible();
        await expect(
          dock(page, "Bottom panel").getByRole("tab", { name: "Parameters" }),
        ).toBeVisible();
        await expect(dock(page, "Left panel").getByRole("tab", { name: "Plots" })).toBeVisible();
        await expect(
          page.getByRole("radiogroup", { name: "Show" }).getByText("Run table"),
        ).toBeVisible();
        named.push(
          page.getByRole("button", { name: "Move Inspector" }),
          page.getByRole("button", { name: "Move Layers" }),
          page.getByRole("button", { name: "Move Parameters" }),
          page.getByRole("radiogroup", { name: "Show" }),
        );
      }
      mkdirSync(SCREENSHOTS, { recursive: true });
      await page.screenshot({
        path: join(SCREENSHOTS, `${info.project.name}-${size.name}-${scheme}.png`),
      });
      if (!narrow) {
        // The docks are compared as the page opens, once the side panel has stopped easing to its size, and again after every control has been exercised, since a dock must not overlap another after interaction either.
        await expect.poll(async () => overlapsOf(page)).toEqual([]);
      }
      // The body is hidden from scrolling, yet something reaching past it still lets a control scrolled into view move the whole page, so its own scroll extent must match the window's.
      expect({
        across: Number(
          await page.evaluate("document.body.scrollWidth - document.body.clientWidth"),
        ),
        down: Number(
          await page.evaluate("document.body.scrollHeight - document.body.clientHeight"),
        ),
      }).toEqual({ across: 0, down: 0 });
      const root = "document.documentElement";
      expect({
        across: Number(await page.evaluate(`${root}.scrollWidth - ${root}.clientWidth`)),
        down: Number(await page.evaluate(`${root}.scrollHeight - ${root}.clientHeight`)),
      }).toEqual({ across: 0, down: 0 });
      const found = await Promise.all(
        named.map(async (control) => `${String(control)}: ${await reachable(control)}`),
      );
      expect(found.filter((line) => !line.endsWith(": "))).toEqual([]);
      if (!narrow) {
        await expect.poll(async () => overlapsOf(page)).toEqual([]);
      }
      if (size.width === AXE_WIDTH_PX) {
        await settleColours(page);
        const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
        expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual(
          [],
        );
      }
    });
  }
}
