import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";
import {
  decodeState,
  defaultCamera,
  deflateCodec,
  encodeState,
  ENGINE_MAJOR_VERSION,
} from "../src/web/index.ts";
import { hexShape } from "../app/src/model/picture-shape.ts";
import { diskTemplates } from "../test/support/documents.ts";
import type { ViewerState, ViewMode, ViewOptions } from "../src/web/index.ts";
import { storeLayout } from "./support/dock.ts";
import {
  neighbourProgram,
  RING_SEGMENTS,
  ringProgram,
  walkingProgram,
} from "./support/pen-programs.ts";

// The view mode and the cut are in the side panel's Layers tab; these checks open it there, as a returning visitor who left it there would.
test.beforeEach(async ({ page }) => {
  await storeLayout(page, { active: { left: "layers" } });
});

const PREFIX = "#/run/";
/** The ticks the walkers have stepped when the link opens: across the six-cell torus and over its seam. */
const TICKS = 8;
const SIDE = 6;
/** Where the middle of a cell lies from its corner. */
const HALF = 0.5;
/** Opening the page, whose program is of the block dialect and so runs as it opens, and building its world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** How long the address may take to follow the view: it is rewritten after a short pause in changes. */
const ADDRESS_MS = 10_000;
/** A lattice's middle along each held axis, where the slice opens. */
const MIDDLE = SIDE / 2;
/** The row the walkers of a box are placed in along each axis after the first two. */
const ROW = 2;
const SCHEMES = ["light", "dark"] as const;
/** The axes of the lattice the box and the three-axis slice draw. */
const BOX_AXES = 3;

/**
 * The link that opens a program at the tick above with a view.
 * @param source - The program.
 * @param view - How the world is shown.
 * @returns The fragment, starting with `#`.
 */
async function link(source: string, view: ViewOptions): Promise<string> {
  const state: ViewerState = {
    engine: ENGINE_MAJOR_VERSION,
    model: { kind: "source", source },
    seed: 1,
    tick: TICKS,
    values: {},
    view,
  };

  return `${PREFIX}${await encodeState(state, deflateCodec, diskTemplates)}`;
}

/**
 * The view of the slice through the first two axes.
 * @param fixed - Where the cut holds every axis.
 * @returns The view.
 */
function sliceView(fixed: readonly number[]): ViewOptions {
  return {
    axes: [0, 1],
    cells: true,
    fixed,
    hiddenAgents: [],
    layer: 0,
    world: { axes: [0, 1, 2], camera: defaultCamera("slice"), clip: undefined, mode: "slice" },
  };
}

/**
 * The view of a three-dimensional mode over the first three axes.
 * @param mode - The mode.
 * @param fixed - Where the cut holds every axis.
 * @returns The view.
 */
function worldView(mode: ViewMode, fixed: readonly number[]): ViewOptions {
  return {
    ...sliceView(fixed),
    world: { axes: [0, 1, 2], camera: defaultCamera(mode), clip: undefined, mode },
  };
}

/**
 * A count a canvas's test hook holds.
 * @param canvas - The canvas.
 * @param name - The hook, without `data-`.
 * @returns The count.
 */
async function hook(canvas: Readonly<Locator>, name: string): Promise<number> {
  return Number(await canvas.getAttribute(`data-${name}`));
}

/**
 * The pixels of the overlay that are not transparent: it draws the strokes and the agents, nothing else.
 * @param page - The page.
 * @returns The count.
 */
async function paintedPixels(page: Page): Promise<number> {
  // The tests are type-checked without the DOM's types, so the page-side code is source text. Every fourth byte of the image is a pixel's alpha.
  const painted: unknown = await page.evaluate(`(() => {
    const canvas = document.querySelector("[data-testid=agent-canvas]");
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    let painted = 0;
    for (let alpha = 3; alpha < data.length; alpha += 4) {
      if (data[alpha] !== 0) {
        painted += 1;
      }
    }
    return painted;
  })()`);

  return Number(painted);
}

/**
 * The view the address holds, decoded with the library's own decoder.
 * @param page - The page.
 * @returns The view.
 */
async function addressView(page: Page): Promise<ViewOptions> {
  const fragment = new URL(page.url()).hash;
  if (!fragment.startsWith(PREFIX)) {
    throw new Error(`the address holds no run: ${fragment}`);
  }

  return (await decodeState(fragment.slice(PREFIX.length), deflateCodec, diskTemplates)).view;
}

for (const scheme of SCHEMES) {
  test(`draws the walkers' strokes on the slice under their marks in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(await link(walkingProgram(2, "lattice"), sliceView([MIDDLE, MIDDLE])));
    const overlay = page.getByTestId("agent-canvas");
    // Each of the six walkers has stepped eight times, so its row holds eight strokes and one more where the seam cuts a step in two.
    await expect
      .poll(async () => hook(overlay, "stroke-count"), { timeout: OPEN_MS })
      .toBe(SIDE * (TICKS + 1));
    await expect(overlay).toHaveAttribute("data-scheme", scheme);
    await expect(overlay).toHaveAttribute(
      "aria-label",
      /Drawing: 54 lines shown from 54 strokes\./u,
    );
    expect(await paintedPixels(page)).toBeGreaterThan(0);
  });
}

/**
 * Checks that a click on the middle of a hexagon reads out its cell.
 * @param page - The page, which shows a hexagonal lattice of as many rows as columns.
 * @param cell - The cell's column and row in the lattice.
 */
async function expectPicked(
  page: Page,
  cell: Readonly<{ column: number; row: number }>,
): Promise<void> {
  const shape = hexShape({ height: SIDE, width: SIDE });
  const middle = shape.place({ x: cell.column + HALF, y: cell.row + HALF });
  const picture = page.getByRole("img", { name: / at tick \d+$/u });
  const box = await picture.boundingBox();
  if (box === null) {
    throw new Error("the picture has no box");
  }
  await picture.click({
    position: {
      x: (middle.x / shape.width) * box.width,
      y: (middle.y / shape.height) * box.height,
    },
  });
  await expect(page.getByTestId("inspector-readout")).toContainText(
    `Cell ${String(cell.row * SIDE + cell.column)} `,
  );
}

/** The slices that are not a lattice's plane of two axes, each with a program whose walkers draw on it, where its link holds the axes, the lines it shows when it opens and the strokes its tier holds, which are as many unless given. */
const OTHER_SLICES = [
  {
    fixed: [MIDDLE],
    name: "a strip of one axis",
    picks: undefined,
    program: walkingProgram(1, "lattice"),
    // Six walkers along the one row, each eight steps from the first cell, so each crosses the seam once.
    strokes: SIDE * (TICKS + 1),
  },
  {
    fixed: [0, 0],
    name: "the bins of a continuous space",
    picks: undefined,
    program: walkingProgram(2, "bins"),
    // Each walker steps half a bin eight times from half a step in, so it crosses the seam once.
    strokes: SIDE * (TICKS + 1),
  },
  {
    fixed: [],
    name: "a hexagonal lattice",
    // Off the first row and column, so a click tells the hexagons from a grid of squares.
    picks: { column: 1, row: 4 },
    program: walkingProgram(2, "hex"),
    // Six walkers, one along each row of the six-by-six lattice, each eight cells from the row's first, so each crosses the seam once and that step is drawn as a piece on each side of it.
    strokes: SIDE * (TICKS + 1),
  },
  {
    fixed: [],
    name: "the strip of a network",
    picks: undefined,
    program: neighbourProgram("network"),
    // A network has no seam: each of the six walkers' eight steps to a neighbouring node is one stroke.
    strokes: SIDE * TICKS,
  },
  {
    fixed: [],
    held: SIDE * TICKS,
    name: "a segment of a ring",
    picks: undefined,
    program: ringProgram(),
    // A share of the walkers is in the segment, and each crosses the seam around it once, where the picture cuts its step in two. The ring holds every walker's steps, one stroke each.
    strokes: (SIDE / RING_SEGMENTS) * (TICKS + 1),
  },
] as const;

for (const scheme of SCHEMES) {
  for (const slice of OTHER_SLICES) {
    test(`draws the walkers' strokes on ${slice.name} in the ${scheme} scheme`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(await link(slice.program, sliceView(slice.fixed)));
      const overlay = page.getByTestId("agent-canvas");
      await expect
        .poll(async () => hook(overlay, "stroke-count"), { timeout: OPEN_MS })
        .toBe(slice.strokes);
      await expect(overlay).toHaveAttribute("data-scheme", scheme);
      const count = String(slice.strokes);
      const held = String("held" in slice ? slice.held : slice.strokes);
      await expect(overlay).toHaveAttribute(
        "aria-label",
        new RegExp(`Drawing: ${count} lines shown from ${held} strokes\\.`, "u"),
      );
      expect(await paintedPixels(page)).toBeGreaterThan(0);
      if (slice.picks !== undefined) {
        await expectPicked(page, slice.picks);
      }
    });
  }
}

test("draws the strokes within half a cell of the cut of a lattice of three axes, and none away from it", async ({
  page,
}) => {
  const program = walkingProgram(BOX_AXES, "lattice");
  await page.goto(await link(program, sliceView([MIDDLE, MIDDLE, ROW])));
  const overlay = page.getByTestId("agent-canvas");
  await expect
    .poll(async () => hook(overlay, "stroke-count"), { timeout: OPEN_MS })
    .toBe(SIDE * (TICKS + 1));
  await page.goto(await link(program, sliceView([MIDDLE, MIDDLE, ROW + 1])));
  await expect
    .poll(async () => hook(page.getByTestId("agent-canvas"), "stroke-count"), {
      timeout: OPEN_MS,
    })
    .toBe(0);
});

test("draws the strokes in a box and keeps the box's mode, axes and camera in the address", async ({
  page,
}) => {
  const view = worldView("volume3d", [MIDDLE, MIDDLE, MIDDLE]);
  await page.goto(await link(walkingProgram(BOX_AXES, "lattice"), view));
  const canvas = page.getByTestId("world-canvas");
  await expect
    .poll(async () => hook(canvas, "stroke-count"), { timeout: OPEN_MS })
    .toBe(SIDE * (TICKS + 1));
  await expect
    .poll(async () => (await addressView(page)).world?.mode, { timeout: ADDRESS_MS })
    .toBe("volume3d");
  const kept = await addressView(page);
  expect(kept.world?.axes).toEqual([0, 1, 2]);
  expect(kept.world?.camera).toEqual(view.world?.camera);
});

test("draws the strokes on a globe", async ({ page }) => {
  await page.goto(await link(neighbourProgram("sphere"), worldView("globe", [])));
  const canvas = page.getByTestId("world-canvas");
  // Six walkers have each stepped eight times to a neighbouring cell, and a sphere's map and globe split nothing.
  await expect
    .poll(async () => hook(canvas, "stroke-count"), { timeout: OPEN_MS })
    .toBe(SIDE * TICKS);
});

test("draws the strokes on a sphere's map", async ({ page }) => {
  await page.goto(await link(neighbourProgram("sphere"), sliceView([])));
  const overlay = page.getByTestId("agent-canvas");
  await expect
    .poll(async () => hook(overlay, "stroke-count"), { timeout: OPEN_MS })
    .toBeGreaterThanOrEqual(SIDE * TICKS);
});

test("draws no strokes in the orbital and topopolis views, which show another tier than a drawing's", async ({
  page,
}) => {
  // Heaven's River is the model with these views. Its own world draws nothing, so this holds the views to drawing no strokes and the overlay's count to the frame the views are given, which the worker leaves empty for them whatever the world holds (`noStrokes` in `app/src/runner.ts`).
  await page.goto("/#/model/heavens-river");
  const canvas = page.getByTestId("world-canvas");
  const modes = page.getByRole("radiogroup", { name: "View mode" });
  await expect(canvas).toHaveAttribute("data-frames", /^[1-9]\d*$/u, { timeout: OPEN_MS });
  await expect(modes.getByRole("radio", { name: "Orbital" })).toBeChecked();
  await expect(canvas).toHaveAttribute("data-stroke-count", "0");
  await modes.getByText("Topopolis", { exact: true }).click();
  await expect(page.getByRole("region", { name: /^Topopolis segment/u })).toBeVisible({
    timeout: OPEN_MS,
  });
  await expect(page.getByTestId("world-canvas")).toHaveAttribute("data-stroke-count", "0");
});
