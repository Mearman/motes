import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  decodeState,
  defaultCamera,
  deflateCodec,
  encodeState,
  ENGINE_MAJOR_VERSION,
} from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import type { ViewerState, WorldView } from "../src/web/index.ts";
import { storeLayout } from "./support/dock.ts";
import { settleColours } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";

/** Where the share link starts. */
const PREFIX = "#/run/";
/** How long the address may take to follow the view: it is rewritten after a short pause in changes. */
const ADDRESS_MS = 10_000;
/** Building the world from the link's code and drawing its first frame on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The motes the model scatters, every one inside the space, so a slice or a box through every bin shows them all. */
const MOTES = 40;
/** Each axis is eight long in bins of two, so it has four bins. */
const BINS = 4;
const THREE_DIMENSIONS = 3;
const FOUR_DIMENSIONS = 4;
/** The fourth axis, named w. */
const W_AXIS = 3;
const SCHEMES = ["light", "dark"] as const;
/** The WCAG levels the view is held to. */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** How much of an offending element's markup a violation shows. */
const HTML_SHOWN = 160;

/**
 * A model written as code on a continuous space whose dimensions are a parameter, with motes scattered over it and a layer of their heat.
 * @param dimensions - The dimensions the parameter starts at.
 * @returns The code.
 */
const source = (
  dimensions: number,
): string => `import { f64, model, random, range, spawn, withAppended } from "@mearman/motes-wasm/model";

const drift = model("drift");
const dimensions = drift.integer("dimensions", { initial: ${String(dimensions)}, min: 1, max: 4 });
drift.continuous(dimensions, 8, 2);
const dot = drift.agents("dot", { heat: f64(0) });
drift.setup(1, () => {
  for (const placed of range(${String(MOTES)})) {
    let point: number[] = [];
    for (const axis of range(dimensions.value)) {
      point = withAppended(point, random() * 8);
    }
    spawn(dot, { heat: random() }, point);
  }
});
drift.layer(dot.heat, "Heat", "sequential", [0, 1]);
drift.agentLayer(dot, "Dots", { class: 1 });
export const build = drift.build;
`;

// The view mode and the axes are in the side panel's Layers tab; these checks open it there.
test.beforeEach(async ({ page }) => {
  await storeLayout(page, { active: { left: "layers" } });
});

/**
 * A link to the model at some dimensions, with a three-dimensional view or the slice.
 * @param dimensions - The number of axes.
 * @param world - The view, or `undefined` for the slice.
 * @returns The fragment.
 */
async function link(dimensions: number, world: WorldView | undefined): Promise<string> {
  const state: ViewerState = {
    engine: ENGINE_MAJOR_VERSION,
    model: { kind: "source", source: source(dimensions) },
    seed: 1,
    tick: 0,
    values: {},
    view: {
      axes: [0, Math.min(1, dimensions - 1)],
      cells: true,
      fixed: Array.from({ length: dimensions }, () => 0),
      hiddenAgents: [],
      layer: 0,
      ...(world === undefined ? {} : { world }),
    },
  };

  return `/${PREFIX}${await encodeState(state, deflateCodec, diskTemplates)}`;
}

/**
 * The state the address holds once it holds a run.
 * @param page - The viewer.
 * @returns The state.
 */
async function addressState(page: Page): Promise<ViewerState> {
  await expect
    .poll(() => new URL(page.url()).hash.startsWith(PREFIX), { timeout: ADDRESS_MS })
    .toBe(true);

  return decodeState(new URL(page.url()).hash.slice(PREFIX.length), deflateCodec, diskTemplates);
}

/**
 * Opens a link and runs its code, which a link to a model written as code waits for.
 * @param page - The page.
 * @param dimensions - The number of axes.
 * @param world - The view, or `undefined` for the slice.
 */
async function open(page: Page, dimensions: number, world: WorldView | undefined): Promise<void> {
  await page.goto(await link(dimensions, world));
  await page
    .getByRole("region", { name: "Model source" })
    .getByRole("button", { exact: true, name: "Run" })
    .click({ timeout: OPEN_MS });
}

/**
 * A box view over the first three axes.
 * @param mode - The box's mode.
 * @returns The view.
 */
function box(mode: "volume3d" | "volume4d"): WorldView {
  return { axes: [0, 1, 2], camera: defaultCamera(mode), clip: undefined, mode };
}

test.describe("a continuous space in the viewer", () => {
  for (const dimensions of [1, 2]) {
    test(`in ${String(dimensions)} dimensions is a slice of bins with every mote drawn on it`, async ({
      page,
    }) => {
      await open(page, dimensions, undefined);
      const agents = page.getByTestId("agent-canvas");
      await expect(agents).toHaveAttribute("data-agent-count", String(MOTES), {
        timeout: OPEN_MS,
      });
      // A slice is the only view of a space of fewer than three axes, so there is no mode to choose.
      await expect(page.getByRole("radiogroup", { name: "View mode" })).toHaveCount(0);
      await expect(page.getByTestId("world-canvas")).toHaveCount(0);
    });
  }

  test("in three dimensions opens as a box of bins whose camera and mode the link keeps", async ({
    page,
  }) => {
    await open(page, THREE_DIMENSIONS, box("volume3d"));
    const canvas = page.getByTestId("world-canvas");
    await expect(canvas).toHaveAttribute("data-agents", String(MOTES), { timeout: OPEN_MS });
    await expect(page.getByTestId("world-summary")).toContainText(
      `Box of ${[BINS, BINS, BINS].join(" by ")} cells`,
    );
    const modes = page.getByRole("radiogroup", { name: "View mode" });
    await expect(modes.getByText("Globe", { exact: true })).toHaveCount(0);
    await canvas.focus();
    await canvas.press("ArrowUp");
    await expect
      .poll(async () => (await addressState(page)).view.world?.camera.pitch, {
        timeout: ADDRESS_MS,
      })
      .toBeGreaterThan(defaultCamera("volume3d").pitch);
    expect((await addressState(page)).view.world?.mode).toBe("volume3d");
    await modes.getByText("Slice", { exact: true }).click();
    await expect(page.getByTestId("agent-canvas")).toBeVisible();
    await expect.poll(async () => (await addressState(page)).view.world).toBeUndefined();
  });

  test("in four dimensions offers the hypercube and picks the axes of its slice into the link", async ({
    page,
  }) => {
    await open(page, FOUR_DIMENSIONS, undefined);
    const modes = page.getByRole("radiogroup", { name: "View mode" });
    await expect(modes.getByText("4D", { exact: true })).toBeVisible({ timeout: OPEN_MS });
    await expect(modes.getByText("3D", { exact: true })).toBeVisible();
    await page.getByLabel("Vertical axis").selectOption(String(W_AXIS));
    await expect.poll(async () => (await addressState(page)).view.axes).toEqual([0, W_AXIS]);
    await modes.getByText("4D", { exact: true }).click();
    await expect(page.getByTestId("world-canvas")).toHaveAttribute("data-frames", /^[1-9]\d*$/u, {
      timeout: OPEN_MS,
    });
    await expect.poll(async () => (await addressState(page)).view.world?.mode).toBe("volume4d");
  });

  for (const scheme of SCHEMES) {
    for (const view of [undefined, box("volume3d")]) {
      test(`passes axe in the ${scheme} scheme as ${view === undefined ? "a slice" : "a box"}`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await open(page, THREE_DIMENSIONS, view);
        await expect(
          view === undefined ? page.getByTestId("agent-canvas") : page.getByTestId("world-canvas"),
        ).toBeVisible({ timeout: OPEN_MS });
        await settleColours(page);
        const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
        expect(
          results.violations.flatMap((violation) =>
            violation.nodes.map((node) => `${violation.id}: ${node.html.slice(0, HTML_SHOWN)}`),
          ),
        ).toEqual([]);
      });
    }
  }
});
