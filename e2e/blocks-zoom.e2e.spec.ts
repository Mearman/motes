import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { failingModel } from "../test/support/failing-models.ts";
import { waitForBlocksWhole } from "./support/blocks-whole.ts";
import { codeLink } from "./support/code-links.ts";
import { pressBlock } from "./support/press-block.ts";
import { test } from "./support/stall-diagnostics.ts";
import { pageTo, showOnly, viewFrame } from "./support/views.ts";

/** A phone, whose workspace is narrower than a rule's blocks are at the largest scale, and a small laptop. */
const PHONE = { height: 812, width: 375 } as const;
const LAPTOP = { height: 800, width: 1280 } as const;
const WINDOWS = [PHONE, LAPTOP] as const;
type Window = (typeof WINDOWS)[number];
/** Opening the model page and drawing its blocks on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** Opening the page and taking the blocks through every zoom, on a loaded machine; this only guards against a hang. */
const SWEEP_MS = 240_000;
/** How many rules stand before the one that fails, enough that a block among them is far from both ends of the program. */
const FAR = 60;
/** The step the rule fails at. */
const FAILING_BLOCK = `b/rules/${String(FAR + 1)}/body/0/clauses/0/body/0`;
/** A rule in the middle of the program, by its number among those that do nothing, and its hat; the model's own first rule comes before them. */
const PICKED_RULE = 30;
const PICKED_BLOCK = `b/rules/${String(PICKED_RULE + 1)}`;
/** The scales the zoom stops at. */
const GREATEST_SCALE = 2;
const LEAST_SCALE = 0.4;
/** The presses of a zoom button that take the blocks from either end of the scale to the other: a press scales by 1.2, and the ends are a factor of 5 apart. */
const PRESSES = 9;
/** One turn of the wheel, in pixels, and how many take the blocks from either end to the other: a turn scales by 1.2 squared. */
const WHEEL_PX = 100;
const TURNS = 5;
/** How far inside the workspace's corner the pointers are, in pixels, which is far from the block looked at. */
const CORNER_PX = 24;
/** How far apart a pinch holds its pointers, in pixels, at its nearest and its farthest, and how many pinches take the blocks from either end to the other. */
const PINCH = { far: 220, near: 40 } as const;
const PINCHES = 2;
/** How far a block's edge may pass the workspace's for rounding, in pixels. */
const ROUNDING_PX = 2;

/** Where the workspace shows its blocks, and at what scale. */
interface Shown {
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly scale: number;
  readonly top: number;
}

/** Run in the page: the part of the workspace the blocks show in, which is right of the toolbox, and the scale they are drawn at. Page script, as text: the checks are compiled without the DOM's types. */
const SHOWN = `(() => {
  const blocks = document.querySelector('section[aria-label="Blocks"]');
  const svg = blocks.querySelector(".blocklySvg").getBoundingClientRect();
  const toolbox = blocks.querySelector(".blocklyToolbox");
  const canvas = blocks.querySelector(".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas");
  return {
    bottom: svg.bottom,
    left: Math.max(svg.left, toolbox === null ? svg.left : toolbox.getBoundingClientRect().right),
    right: svg.right,
    scale: Number(/scale\\(([\\d.]+)/u.exec(canvas.getAttribute("transform"))[1]),
    top: svg.top,
  };
})()`;

/**
 * Where the workspace shows its blocks.
 * @param page - The page, with the blocks drawn.
 * @returns The place and the scale.
 */
async function shown(page: Page): Promise<Shown> {
  return page.evaluate<Shown>(SHOWN);
}

/**
 * How a block is out of view: a side of it past the workspace's edge, where the workspace has room for the whole of it on that axis, and its start out of sight where it has not.
 * @param page - The page, with the blocks drawn.
 * @param id - The block.
 * @returns One line for each way, with the block's place and the workspace's; none while the block is in view.
 */
async function outOfView(page: Page, id: string): Promise<readonly string[]> {
  const box = await viewFrame(page, "Blocks")
    .locator(`[data-id="${id}"] > .blocklyPath`)
    .first()
    .boundingBox();
  if (box === null) {
    throw new Error(`the block ${id} is not drawn`);
  }
  const view = await shown(page);
  const axes = [
    { end: view.right, from: box.x, name: "across", size: box.width, start: view.left },
    { end: view.bottom, from: box.y, name: "down", size: box.height, start: view.top },
  ];

  return axes.flatMap(({ end, from, name, size, start }) => {
    const fits = size <= end - start;
    const inside =
      from >= start - ROUNDING_PX && (fits ? from + size <= end + ROUNDING_PX : from < end);

    return inside
      ? []
      : [
          `${name}: ${from.toFixed(0)} to ${(from + size).toFixed(0)} in ${start.toFixed(0)} to ${end.toFixed(0)}`,
        ];
  });
}

/**
 * Does something some times, one after another.
 * @param times - How many times.
 * @param step - What to do.
 */
async function repeat(times: number, step: () => Promise<void>): Promise<void> {
  await Array.from({ length: times }).reduce<Promise<void>>(async (before) => {
    await before;
    await step();
  }, Promise.resolve());
}

/**
 * Presses a block tool some times.
 * @param page - The page.
 * @param name - The tool.
 * @param times - How many times.
 */
async function press(page: Page, name: string, times: number): Promise<void> {
  const tool = page
    .getByRole("toolbar", { name: "Block tools" })
    .getByRole("button", { exact: true, name });
  await repeat(times, async () => tool.click());
}

/**
 * Turns the wheel over the corner of the workspace with Control held, which zooms.
 * @param page - The page.
 * @param by - How far each turn goes, in pixels: up, which zooms in, when negative.
 */
async function turnWheel(page: Page, by: number): Promise<void> {
  const view = await shown(page);
  const end = by < 0 ? GREATEST_SCALE : LEAST_SCALE;
  await page.mouse.move(view.right - CORNER_PX, view.bottom - CORNER_PX);
  await page.keyboard.down("Control");
  await repeat(TURNS, async () => {
    const { scale } = await shown(page);
    await page.mouse.wheel(0, by);
    // The page takes a turn after the call for it returns; one past the end changes nothing to wait for.
    if (scale !== end) {
      await expect.poll(async () => (await shown(page)).scale).not.toBe(scale);
    }
  });
  await page.keyboard.up("Control");
}

/**
 * Pinches the workspace with two pointers on its background.
 * @param page - The page.
 * @param from - How far apart the pointers start, in pixels.
 * @param to - How far apart they end.
 * @param look - What is looked at while the pointers are still held there: Blockly scrolls to no block during a gesture.
 */
async function pinch(
  page: Page,
  from: number,
  to: number,
  look: () => Promise<void>,
): Promise<void> {
  const send = async (type: string, apart: number, pointers: readonly number[]): Promise<void> => {
    await page.evaluate(`(() => {
      const type = ${JSON.stringify(type)};
      const ground = document.querySelector('section[aria-label="Blocks"] .blocklyMainBackground');
      const box = document.querySelector('section[aria-label="Blocks"] .blocklySvg').getBoundingClientRect();
      for (const id of ${JSON.stringify(pointers)}) {
        ground.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            button: type === "pointermove" ? -1 : 0,
            buttons: type === "pointerup" ? 0 : 1,
            cancelable: true,
            clientX: box.right - ${String(CORNER_PX)},
            clientY: box.bottom - ${String(CORNER_PX)} - (id === 1 ? 0 : ${String(apart)}),
            isPrimary: id === 1,
            pointerId: id,
            pointerType: "touch",
          }),
        );
      }
    })()`);
  };
  await send("pointerdown", from, [1, 2]);
  // The first move only sets what the next is measured from.
  await send("pointermove", from, [2]);
  await send("pointermove", (from + to) / 2, [2]);
  await send("pointermove", to, [2]);
  await look();
  await send("pointerup", to, [1, 2]);
}

/** Run in the page: a place of the workspace with no block on it, as its x and y; none when blocks cover it all. */
const EMPTY_PLACE = `(() => {
  const ground = document.querySelector('section[aria-label="Blocks"] .blocklyMainBackground');
  const { bottom, left, right, top } = document.querySelector('section[aria-label="Blocks"] .blocklySvg').getBoundingClientRect();
  for (let y = bottom - 8; y > top; y -= 8) {
    for (let x = right - 24; x > left; x -= 8) {
      if (document.elementFromPoint(x, y) === ground) {
        return { x, y };
      }
    }
  }
  return null;
})()`;

/**
 * Selects a block and puts it down again by pressing the workspace where it is empty, so no block is the one last looked at.
 * @param page - The page, with the block in view.
 * @param id - The block.
 */
async function putDown(page: Page, id: string): Promise<void> {
  const block = viewFrame(page, "Blocks").locator(`[data-id="${id}"]`);
  await pressBlock(page, block);
  await expect(block).toHaveClass(/\bblocklySelected\b/u);
  const place = await page.evaluate<{ readonly x: number; readonly y: number } | null>(EMPTY_PLACE);
  if (place === null) {
    throw new Error("the workspace has no empty place to press");
  }
  await page.mouse.click(place.x, place.y);
  await expect(block).not.toHaveClass(/\bblocklySelected\b/u);
}

/**
 * The heaviest line drawn round a block, which marks the selected one.
 * @param page - The page, with the blocks drawn.
 * @param id - The block.
 * @returns Its width and colour.
 */
async function outlineOf(page: Page, id: string): Promise<string> {
  return page.evaluate<string>(`(() => {
    const paths = [...document.querySelectorAll('section[aria-label="Blocks"] [data-id="${id}"] > .blocklyPath')];
    const lines = paths.map((path) => getComputedStyle(path)).map(({ stroke, strokeWidth }) => ({ stroke, width: Number.parseFloat(strokeWidth) }));
    const { stroke, width } = lines.reduce((widest, line) => (line.width > widest.width ? line : widest));
    return width + " px of " + stroke;
  })()`);
}

/** A way to zoom the blocks and the scale it ends at. */
interface Zoom {
  readonly ends: number;
  readonly name: string;
  /** Zooms from any scale to the end, looking at the block at each point it rests at on the way. */
  readonly run: (page: Page, look: () => Promise<void>) => Promise<void>;
}

/** Every control that zooms the blocks, each way, and the one that centres them, with zooming out from there. */
const ZOOMS: readonly Zoom[] = [
  {
    ends: LEAST_SCALE,
    name: "the zoom out button",
    run: async (page) => press(page, "Zoom out", PRESSES),
  },
  {
    ends: GREATEST_SCALE,
    name: "the zoom in button",
    run: async (page) => press(page, "Zoom in", PRESSES),
  },
  {
    ends: LEAST_SCALE,
    name: "centring the blocks and then the zoom out button",
    run: async (page, look) => {
      await press(page, "Centre the blocks", 1);
      await look();
      await press(page, "Zoom out", PRESSES);
    },
  },
  {
    ends: GREATEST_SCALE,
    name: "the wheel turned up",
    run: async (page) => turnWheel(page, -WHEEL_PX),
  },
  {
    ends: LEAST_SCALE,
    name: "the wheel turned down",
    run: async (page) => turnWheel(page, WHEEL_PX),
  },
  {
    ends: GREATEST_SCALE,
    name: "a pinch opened",
    run: async (page, look) =>
      repeat(PINCHES, async () => pinch(page, PINCH.near, PINCH.far, look)),
  },
  {
    ends: LEAST_SCALE,
    name: "a pinch closed",
    run: async (page, look) =>
      repeat(PINCHES, async () => pinch(page, PINCH.far, PINCH.near, look)),
  },
];

/**
 * Zooms the blocks and expects the scale to reach its end with a block in view.
 * @param page - The page, with the block in view.
 * @param zoom - How.
 * @param id - The block.
 */
async function expectKept(page: Page, zoom: Zoom, id: string): Promise<void> {
  const look = async (): Promise<void> => {
    expect(await outOfView(page, id), zoom.name).toEqual([]);
  };
  await look();
  await zoom.run(page, look);
  expect((await shown(page)).scale, zoom.name).toBe(zoom.ends);
  await look();
}

/**
 * Shows one of the two panes of a phone.
 * @param page - The page.
 * @param pane - The pane.
 */
async function showPane(page: Page, pane: "Source" | "World"): Promise<void> {
  await page
    .getByRole("radiogroup", { name: "Show" })
    .getByText(pane, { exact: true })
    .click({ timeout: OPEN_MS });
}

/**
 * Opens a page at a size on the model whose last rule fails, and shows its source, which a phone shows in turn with the world.
 * @param page - The page.
 * @param window - The window's size.
 * @param tick - The tick the model opens at, 0 for one before it fails; one it has failed by when left out.
 */
async function openSource(page: Page, window: Window, tick?: number): Promise<void> {
  await page.setViewportSize(window);
  const source = failingModel("rule", FAR);
  await page.goto(
    `/${await codeLink("typescript", tick === undefined ? { source } : { source, tick })}`,
  );
  if (window === PHONE) {
    await showPane(page, "Source");
  }
}

/**
 * Brings the rule in the middle of the program into the blocks' view by picking it in the TypeScript, which outlines it there.
 * @param page - The page.
 * @param window - The window's size.
 */
async function pickRule(page: Page, window: Window): Promise<void> {
  await openSource(page, window, 0);
  await showOnly(page, "TypeScript");
  const text = `rule("rest${String(PICKED_RULE)}"`;
  await pageTo(page, "TypeScript", text);
  await viewFrame(page, "TypeScript").locator(".cm-line").filter({ hasText: text }).click();
  await showOnly(page, "Blocks");
  await waitForBlocksWhole(page, OPEN_MS);
  await expect(
    viewFrame(page, "Blocks").locator(`[data-linked][data-id="${PICKED_BLOCK}"]`),
  ).toBeVisible();
  await expect.poll(async () => outOfView(page, PICKED_BLOCK)).toEqual([]);
}

/**
 * Shows the step the last rule fails at from the alert that the model stopped.
 * @param page - The page.
 * @param window - The window's size.
 */
async function showFailure(page: Page, window: Window): Promise<void> {
  await openSource(page, window);
  await showOnly(page, "Blocks");
  await waitForBlocksWhole(page, OPEN_MS);
  if (window === PHONE) {
    await showPane(page, "World");
  }
  await page
    .getByRole("alert")
    .filter({ hasText: "The model stopped" })
    .getByRole("button", { name: "Show in source" })
    .click({ timeout: OPEN_MS });
  await expect.poll(async () => outOfView(page, FAILING_BLOCK)).toEqual([]);
}

/**
 * Takes the blocks through every zoom in turn, with a block in view throughout.
 * @param page - The page, with the block in view.
 * @param id - The block.
 */
async function expectKeptByAll(page: Page, id: string): Promise<void> {
  await ZOOMS.reduce(async (before, zoom) => {
    await before;
    await expectKept(page, zoom, id);
  }, Promise.resolve());
}

for (const window of WINDOWS) {
  const at = `at ${String(window.width)} wide`;

  for (const zoom of ZOOMS) {
    test(`the block a rule fails at, shown from the alert, stays in view through ${zoom.name} ${at}`, async ({
      page,
    }) => {
      await showFailure(page, window);
      await expectKept(page, zoom, FAILING_BLOCK);
    });
  }

  test(`a block marked with a failure, with no block selected, stays in view through every zoom ${at}`, async ({
    page,
  }) => {
    test.setTimeout(SWEEP_MS);
    await showFailure(page, window);
    await putDown(page, FAILING_BLOCK);
    await expectKeptByAll(page, FAILING_BLOCK);
  });

  test(`a block picked in another view stays in view through every zoom ${at}`, async ({
    page,
  }) => {
    test.setTimeout(SWEEP_MS);
    await pickRule(page, window);
    await expectKeptByAll(page, PICKED_BLOCK);
  });

  test(`a selected block stays in view through every zoom ${at}`, async ({ page }) => {
    test.setTimeout(SWEEP_MS);
    await pickRule(page, window);
    const block = viewFrame(page, "Blocks").locator(`[data-id="${PICKED_BLOCK}"]`);
    await pressBlock(page, block);
    await expect(block).toHaveClass(/\bblocklySelected\b/u);
    const outline = await outlineOf(page, PICKED_BLOCK);
    await expectKeptByAll(page, PICKED_BLOCK);
    expect(await outlineOf(page, PICKED_BLOCK)).toBe(outline);
    // From the keyboard the focus has to leave the block for the button.
    await page
      .getByRole("toolbar", { name: "Block tools" })
      .getByRole("button", { exact: true, name: "Zoom in" })
      .press("Enter");
    expect(await outlineOf(page, PICKED_BLOCK)).toBe(outline);
  });
}
