import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";
import { FIRST_FRAME } from "../app/src/editor/framing.ts";
import {
  BLOCKS_MIN_PX,
  BOTTOM_BLOCKS_HEIGHT,
  SOURCE_BESIDE_PX,
} from "../app/src/workbench/sizes.ts";
import { layoutEntry } from "./support/dock.ts";
import { settleBox } from "./support/settle.ts";
import { showView, viewControl } from "./support/views.ts";

/** The window sizes the workbench must fit without the document scrolling: a large and a small laptop, a tablet held sideways, and a phone. */
const SIZES = [
  { height: 900, name: "1440x900", width: 1440 },
  { height: 720, name: "1280x720", width: 1280 },
  { height: 768, name: "1024x768", width: 1024 },
  { height: 812, name: "375x812", width: 375 },
] as const;
const SCHEMES = ["light", "dark"] as const;
/** Where the source is docked; a narrow screen shows the panes one at a time, so the dock does not change it. */
const DOCKS = ["right", "bottom", "main"] as const;
/** The width below which the workbench shows one pane at a time, in pixels: Mantine's `sm` breakpoint. */
const NARROW_PX = 768;
/** How long the model may take to build and draw its first frame: this only guards against a hang. */
const DRAW_MS = 60_000;
/** How long one try at giving the blocks their height waits for the button or the blocks, in milliseconds: the button goes once the blocks have their height. */
const ENLARGE_TRY_MS = 5000;
/** The attribute that marks the element a point reaches, for a moment, so a locator can find it. */
const HIT_MARK = "data-layout-hit";
/** The program drawn as blocks; a gallery model without example source says it has none instead. */
const SOURCE_SHOWN = ".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas > .blocklyBlock";
const SCREENSHOTS = join(import.meta.dirname, "..", "test-results", "layout");

/**
 * Writes entries to local storage before every load of the page. A string, as the e2e checks are compiled without the DOM's types.
 * @param page - The page.
 * @param entries - Each key and the text stored under it.
 */
async function store(page: Page, entries: Readonly<Record<string, string>>): Promise<void> {
  await page.addInitScript(
    Object.entries(entries)
      .map(
        ([key, value]) =>
          `window.localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)});`,
      )
      .join("\n"),
  );
}

/**
 * The layout a test opens the workbench in, written to local storage before the page loads, as a returning visitor's choices are: the source docked where the test says and shown there (in a bottom panel as tall as the blocks need), and the colour scheme.
 * @param page - The page.
 * @param choices - The dock and the colour scheme.
 */
async function arrange(
  page: Page,
  choices: Readonly<{
    dock: (typeof DOCKS)[number];
    scheme: (typeof SCHEMES)[number];
    /** The tab the side panel shows, which is Parameters unless said. */
    left?: "layers";
    /** The width of the right dock, in pixels, where the test needs more than a first visit gives it. */
    rightWidth?: number;
  }>,
): Promise<void> {
  await store(page, {
    "motes-color-scheme": choices.scheme,
    ...layoutEntry({
      active: {
        ...(choices.dock === "bottom" ? { bottom: "source" as const } : {}),
        ...(choices.left === undefined ? {} : { left: choices.left }),
      },
      bottomOpen: choices.dock === "bottom",
      placement: { source: choices.dock },
      rightOpen: choices.dock === "right",
      side: "model",
      sizes: {
        ...(choices.dock === "bottom" ? { bottom: BOTTOM_BLOCKS_HEIGHT } : {}),
        ...(choices.rightWidth === undefined ? {} : { right: choices.rightWidth }),
      },
    }),
  });
  await page.emulateMedia({ colorScheme: choices.scheme });
}

/**
 * How far the document reaches past the window, which a fixed-viewport application never does.
 * @param page - The page.
 * @returns The overflow down and across, in pixels; zero when the document fits.
 */
async function documentOverflow(page: Page): Promise<{ down: number; across: number }> {
  const root = "document.documentElement";

  return {
    across: Number(await page.evaluate(`${root}.scrollWidth - ${root}.clientWidth`)),
    down: Number(await page.evaluate(`${root}.scrollHeight - ${root}.clientHeight`)),
  };
}

/**
 * The gallery's models, by their address in the app, for a check that opens each in turn on one page, with the check's time limit set to one {@link DRAW_MS} for each model and one for the gallery: each wait in a visit is bounded by its own, so the limit only stops a check that keeps making progress short of the last model on a slow machine from running on without end.
 * @param page - A page.
 * @returns Each model's address.
 */
async function everyModel(page: Page): Promise<string[]> {
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("link").first()).toBeVisible({ timeout: DRAW_MS });
  // Strings, as the e2e checks are compiled without the DOM's types.
  const found: unknown = await page.evaluate(
    "[...new Set([...document.querySelectorAll('main a[href^=\"#/model/\"]')].map((link) => link.getAttribute('href')))]",
  );
  if (!Array.isArray(found) || found.length === 0) {
    throw new Error("the gallery lists no models");
  }
  const models = found.map(String);
  test.setTimeout(DRAW_MS * (models.length + 1));

  return models;
}

/**
 * Whether a control lies wholly in the window and is what a pointer at its centre reaches, rather than something drawn over it.
 * @param control - The control.
 * @returns A description of what is wrong, or an empty string when it is reachable.
 */
async function unreachable(control: Readonly<Locator>): Promise<string> {
  // A control in a floating panel is placed a frame after its content changes, so its box is read once it holds still.
  await settleBox(control);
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
  // The element at the control's centre is marked and looked for in the control, without scrolling anything: a covered or clipped control is reached by another element there. A string, as the e2e checks are compiled without the DOM's types.
  const page = control.page();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const hit = String(
    await page.evaluate(`(() => {
      const hit = document.elementFromPoint(${String(x)}, ${String(y)});
      if (hit === null) return "nothing";
      hit.setAttribute("${HIT_MARK}", "");
      return hit.tagName.toLowerCase() + (hit.getAttribute("aria-label") ? " " + hit.getAttribute("aria-label") : "");
    })()`),
  );
  const reached =
    (await control.and(page.locator(`[${HIT_MARK}]`)).count()) +
    (await control.locator(`[${HIT_MARK}]`).count());
  await page.evaluate(
    `document.querySelectorAll("[${HIT_MARK}]").forEach((each) => each.removeAttribute("${HIT_MARK}"))`,
  );

  return reached > 0 ? "" : `covered by ${hit}`;
}

/**
 * The controls the model needs to be operated, each of which must be in view and reachable without scrolling.
 * @param page - The model's page.
 * @returns Each control by name.
 */
function keyControls(page: Page): readonly (readonly [string, Locator])[] {
  const controls = page.getByRole("toolbar", { name: "Run controls" });

  return [
    ["Play", controls.getByRole("button", { name: "Play" })],
    ["Step", controls.getByRole("button", { name: "Step" })],
    ["tick scrubber", controls.getByRole("slider", { name: "Tick" })],
    ["seed", controls.getByRole("textbox", { name: "Seed" })],
    ["Copy link", controls.getByRole("button", { name: "Copy link" })],
    ["world", page.getByRole("img", { name: / at tick \d+$/u })],
    ["status bar", page.getByRole("contentinfo", { name: "Status bar" })],
  ];
}

for (const size of SIZES) {
  for (const scheme of SCHEMES) {
    const docks = size.width < NARROW_PX ? DOCKS.slice(0, 1) : DOCKS;
    for (const dock of docks) {
      test(`the model page fits ${size.name} in the ${scheme} scheme with the source docked ${dock}, every control in view and uncovered`, async ({
        page,
      }, info) => {
        await page.setViewportSize(size);
        await arrange(page, { dock, scheme });
        await page.goto("/#/model/flocking");
        await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({
          timeout: DRAW_MS,
        });
        if (size.width >= NARROW_PX && dock !== "main") {
          // The picture shows the source drawn as blocks, as a visitor sees it once it has loaded, not the placeholders it loads behind.
          await expect(page.locator(SOURCE_SHOWN).first()).toBeVisible({ timeout: DRAW_MS });
        }
        mkdirSync(SCREENSHOTS, { recursive: true });
        await page.screenshot({
          path: join(SCREENSHOTS, `${info.project.name}-${size.name}-${scheme}-${dock}.png`),
        });
        expect(await documentOverflow(page)).toEqual({ across: 0, down: 0 });
        const problems = await keyControls(page).reduce<Promise<string[]>>(
          async (previous, [name, control]) => {
            const found = await previous;
            const problem = await unreachable(control);

            return problem === "" ? found : [...found, `${name}: ${problem}`];
          },
          Promise.resolve([]),
        );
        expect(problems).toEqual([]);
      });
    }
  }
}

test("the layer switches sit beside the world without scrolling at 1440x900", async ({ page }) => {
  await page.setViewportSize(SIZES[0]);
  await arrange(page, { dock: "right", left: "layers", scheme: "light" });
  await page.goto("/#/model/flocking");
  await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({ timeout: DRAW_MS });
  const switches = page.getByRole("group", { name: "Layers" }).getByRole("checkbox");
  await expect(switches.first()).toBeVisible();
  const problems = await Promise.all(
    (await switches.all()).map(async (control) => unreachable(control)),
  );
  expect(problems.filter((problem) => problem !== "")).toEqual([]);
});

/** The ticks the model runs for in the shift check before the controls are measured again. */
const SHIFT_TICKS = 5;

/**
 * Where each run control lies, to the pixel, as a press would find it.
 * @param page - The model's page.
 * @returns Each control's name and box.
 */
async function controlBoxes(page: Page): Promise<Record<string, string>> {
  const controls = page.getByRole("toolbar", { name: "Run controls" });
  // A slider is measured by its track, which holds still; its thumb moves with the value by design.
  const sliders = controls.locator(".mantine-Slider-root");
  const named: readonly (readonly [string, Locator])[] = [
    ["Play or Pause", controls.getByRole("button", { name: /^(?:Play|Pause)$/u })],
    ["Step", controls.getByRole("button", { name: "Step" })],
    ["back one tick", controls.getByRole("button", { name: "Back one tick" })],
    ["tick scrubber", sliders.nth(0)],
    ["speed", sliders.nth(1)],
    ["seed", controls.getByRole("textbox", { name: "Seed" })],
    ["Copy link", controls.getByRole("button", { name: "Copy link" })],
  ];
  const boxes = await Promise.all(named.map(async ([, control]) => control.boundingBox()));

  return Object.fromEntries(
    named.map(([name], index) => {
      const box = boxes[index];

      return [
        name,
        box === null || box === undefined
          ? "not laid out"
          : [box.x, box.y, box.width, box.height].map((value) => value.toFixed(1)).join(" "),
      ];
    }),
  );
}

for (const size of SIZES) {
  test(`a first visit at ${size.name} shows every control to run and tune the model without opening anything, and they hold still as it loads and runs`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto("/#/model/life");
    const controls = page.getByRole("toolbar", { name: "Run controls" });
    // The run controls are recorded the moment the page shows them, and must not move as the first frame, the plots and the run arrive, or a press could land on one control and be released on another.
    await expect(controls.getByRole("button", { name: "Play" })).toBeVisible({ timeout: DRAW_MS });
    const first = await controlBoxes(page);
    await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({
      timeout: DRAW_MS,
    });
    expect(await controlBoxes(page), "after the first frame").toEqual(first);
    const fundamental: readonly (readonly [string, Locator])[] = [
      ["Play", controls.getByRole("button", { name: "Play" })],
      ["Step", controls.getByRole("button", { name: "Step" })],
      ["back one tick", controls.getByRole("button", { name: "Back one tick" })],
      ["tick scrubber", controls.getByRole("slider", { name: "Tick" })],
      ["speed", controls.getByRole("slider", { name: "Speed" })],
      ["seed", controls.getByRole("textbox", { name: "Seed" })],
      ["reroll", controls.getByRole("button", { name: "Reroll the seed" })],
      ["Copy link", controls.getByRole("button", { name: "Copy link" })],
      ["first parameter", page.getByRole("slider", { name: "density" })],
    ];
    await Promise.all(fundamental.map(async ([, control]) => expect(control).toBeVisible()));
    const problems = await fundamental.reduce<Promise<string[]>>(
      async (previous, [name, control]) => {
        const found = await previous;
        const problem = await unreachable(control);

        return problem === "" ? found : [...found, `${name}: ${problem}`];
      },
      Promise.resolve([]),
    );
    expect(problems).toEqual([]);
    mkdirSync(SCREENSHOTS, { recursive: true });
    await page.screenshot({
      path: join(SCREENSHOTS, `first-visit-${test.info().project.name}-${size.name}.png`),
    });
    await controls.getByRole("button", { name: "Play" }).click();
    await expect
      .poll(async () =>
        Number(/Tick (\d+)/u.exec((await page.getByTestId("metrics").textContent()) ?? "")?.[1]),
      )
      .toBeGreaterThan(SHIFT_TICKS);
    expect(await controlBoxes(page), "while running").toEqual(first);
  });
}

test("the model's tabs keep to one row on a phone", async ({ page }) => {
  const [, , , phone] = SIZES;
  await page.setViewportSize(phone);
  await page.goto("/#/model/life");
  const tabs = page.getByRole("tab");
  // The tabs are measured once the world is drawn, which sets the height above them; read while it loads, a tab can be caught mid-move.
  await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({ timeout: DRAW_MS });
  const tops = new Set(
    (await Promise.all((await tabs.all()).map(async (tab) => tab.boundingBox()))).map((box) =>
      box === null ? "not laid out" : box.y.toFixed(0),
    ),
  );
  expect([...tops]).toHaveLength(1);
});

/** The least share of a phone's window height the world is drawn at, as the stage reserves it (a square of the width, up to a share of the height), less a margin for the frame's border. */
const PHONE_WORLD_SHARE = 0.19;
/** The least share of the stage's smaller side a wide screen draws the world at. */
const WIDE_WORLD_SHARE = 0.6;

test("the world takes its share of a phone and of a wide stage", async ({ page }) => {
  const [wide, , , phone] = SIZES;
  const world = page.getByRole("img", { name: / at tick \d+$/u });
  await page.setViewportSize(phone);
  await page.goto("/#/model/life");
  await expect(world).toBeVisible({ timeout: DRAW_MS });
  const small = await world.boundingBox();
  expect(small?.height ?? 0).toBeGreaterThanOrEqual(phone.height * PHONE_WORLD_SHARE);
  // The model's summary, cut short under its name, is whole in the inspector, so a touch screen reaches it without hovering.
  const summary = await page.locator("header p[title]").getAttribute("title");
  await page.getByRole("tab", { name: "Inspect" }).click();
  await expect(page.getByRole("tabpanel", { name: "Inspect" })).toContainText(
    summary ?? "no summary",
  );
  await page.setViewportSize(wide);
  const stage = page.getByRole("region", { name: "Model pane" });
  await expect
    .poll(async () => {
      const [drawn, pane] = await Promise.all([world.boundingBox(), stage.boundingBox()]);

      return drawn === null || pane === null
        ? 0
        : Math.max(drawn.width, drawn.height) / Math.min(pane.width, pane.height);
    })
    .toBeGreaterThanOrEqual(WIDE_WORLD_SHARE);
});

test("no model's parameter name is cut short in the side panel at its first width", async ({
  page,
}) => {
  await page.setViewportSize(SIZES[0]);
  const cut = await (
    await everyModel(page)
  ).reduce<Promise<string[]>>(async (previous, href) => {
    const found = await previous;
    await page.goto(`/${href}`);
    const labels = page.locator("[data-parameter-label]");
    await expect(labels.first()).toBeVisible({ timeout: DRAW_MS });
    const clipped: unknown = await page.evaluate(
      "[...document.querySelectorAll('[data-parameter-label]')].filter((label) => label.scrollWidth > label.clientWidth).map((label) => label.textContent)",
    );

    return [
      ...found,
      ...(Array.isArray(clipped) ? clipped.map((name) => `${href}: ${String(name)}`) : []),
    ];
  }, Promise.resolve([]));
  expect(cut).toEqual([]);
});

/** The most empty space in pixels between the run controls and the world, or the world and the metrics, on a stage taller than wide: the gaps of the layout, not a band. */
const STAGE_GAP_PX = 24;
/** The least share of a parameter's row its slider spans. */
const SLIDER_SHARE = 0.7;
/** How far apart in pixels controls on one row may sit, for their different heights. */
const ONE_ROW_PX = 8;

for (const size of [SIZES[0], SIZES[2]]) {
  test(`a stage taller than wide at ${size.name} keeps the world under the controls, with the metrics and the plot below it`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await arrange(page, { dock: "right", scheme: "light" });
    await page.goto("/#/model/flocking");
    const world = page.getByRole("img", { name: / at tick \d+$/u });
    await expect(world).toBeVisible({ timeout: DRAW_MS });
    const [controls, drawn, metrics] = await Promise.all([
      page.getByRole("toolbar", { name: "Run controls" }).boundingBox(),
      world.boundingBox(),
      page.getByTestId("metrics").boundingBox(),
    ]);
    if (controls === null || drawn === null || metrics === null) {
      throw new Error("the stage is not laid out");
    }
    expect(drawn.y - (controls.y + controls.height)).toBeLessThanOrEqual(STAGE_GAP_PX);
    expect(metrics.y - (drawn.y + drawn.height)).toBeLessThanOrEqual(STAGE_GAP_PX);
  });
}

test("a parameter's slider spans its row, with the value beside the name", async ({ page }) => {
  await page.setViewportSize(SIZES[0]);
  await page.goto("/#/model/flocking");
  const label = page.locator("[data-parameter-label]").first();
  await expect(label).toBeVisible({ timeout: DRAW_MS });
  const shares: unknown = await page.evaluate(
    "[...document.querySelectorAll('[data-parameter-label]')].map((label) => { const row = label.parentElement.parentElement; const slider = row.querySelector('.mantine-Slider-root'); return slider === null ? 0 : slider.getBoundingClientRect().width / row.getBoundingClientRect().width; })",
  );
  expect(Array.isArray(shares) && shares.length > 0).toBe(true);
  expect(
    (Array.isArray(shares) ? shares : []).filter((share) => Number(share) < SLIDER_SHARE),
  ).toEqual([]);
});

test("the Source panel's header keeps to one row beside the world at 1024x768, and its workspace to the pane", async ({
  page,
}) => {
  await page.setViewportSize(SIZES[2]);
  await arrange(page, { dock: "right", scheme: "light" });
  await page.goto("/#/model/flocking");
  const source = page.getByRole("region", { name: "Model source" });
  const run = source.getByRole("button", { exact: true, name: "Run model" });
  await expect(run).toBeVisible({ timeout: DRAW_MS });
  const controls = [run, viewControl(page)];
  // The editor picks its view control from its own width, which it measures after it is first drawn, so the row is read once the control has settled.
  await expect
    .poll(async () => {
      const tops = await Promise.all(
        controls.map(async (control) => (await control.boundingBox())?.y ?? Number.NaN),
      );

      return Math.max(...tops) - Math.min(...tops);
    })
    .toBeLessThanOrEqual(ONE_ROW_PX);
  await showView(page, "Blocks");
  const workspace = source.locator(".injectionDiv").first();
  await expect(workspace).toBeVisible({ timeout: DRAW_MS });
  const [pane, drawn] = await Promise.all([
    page.getByRole("region", { name: "Right panel" }).boundingBox(),
    workspace.boundingBox(),
  ]);
  expect((drawn?.x ?? 0) + (drawn?.width ?? 0)).toBeLessThanOrEqual(
    (pane?.x ?? 0) + (pane?.width ?? 0) + 1,
  );
});

/** The narrowest phone the tab row must fit, in pixels: the small-phone width, below the phone in {@link SIZES}. */
const SMALL_PHONE_PX = 320;

for (const width of [SIZES[3].width, SMALL_PHONE_PX]) {
  test(`the model's five tabs fit a ${String(width)} px phone without scrolling`, async ({
    page,
  }) => {
    await page.setViewportSize({ height: SIZES[3].height, width });
    await page.goto("/#/model/life");
    await expect(page.getByRole("tab", { name: "Table" })).toBeVisible({ timeout: DRAW_MS });
    const overflow = Number(
      await page.evaluate(
        "(() => { const list = document.querySelector('[role=tablist]'); return list.scrollWidth - list.clientWidth; })()",
      ),
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

/** How far in pixels a block may sit past the edge of the workspace for rounding. */
const EDGE_PX = 1;

/** How far the measured scale may sit from the one the framing rule gives, for rounding in the measurement. */
const SCALE_TOLERANCE = 0.01;

/** The framing of the program on first show, as measured in the page: the visible block area beside the toolbox, the scale, the left and right edges of the blocks in view, each measured without the blocks inside or below it, and the scale the framing rule gives for the blocks the first screen can show. */
interface Framing {
  readonly expected: number;
  readonly lefts: readonly number[];
  readonly right: number;
  readonly scale: number;
  readonly visible: readonly [number, number];
}

/**
 * Measures how the block view framed the program on first show, and works out from the drawn blocks the scale the framing rule gives: the width of the blocks the first screen can show at the least scale, fitted to the visible width less a margin each side, between the least and the greatest scales.
 * @param page - A model's page with its source docked beside the stage.
 * @returns The framing.
 */
async function framing(page: Page): Promise<Framing> {
  const measured: unknown = await page.evaluate(`(() => {
    const svg = document.querySelector(".blocklySvg").getBoundingClientRect();
    const toolbox = document.querySelector(".blocklyToolbox");
    const canvas = document.querySelector(".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas");
    const scale = Number(/scale\\(([0-9.]+)\\)/u.exec(canvas.getAttribute("transform"))[1]);
    // A toolbox that is put away has no box, and the blocks have the whole view.
    const left = Math.max(svg.left, toolbox === null ? svg.left : toolbox.getBoundingClientRect().right);
    // A block's own shape: the box an element is drawn in counts its outline as well, which the framing leaves to the margin.
    const all = [...canvas.querySelectorAll(".blocklyBlock")].map((block) => {
      const path = block.querySelector(":scope > .blocklyPath");
      const shape = path.getBBox();
      const place = path.getScreenCTM();
      const left = place.a * shape.x + place.e;
      const top = place.d * shape.y + place.f;
      return { bottom: top + place.d * shape.height, left, right: left + place.a * shape.width, top };
    });
    const top = Math.min(...all.map((rect) => rect.top));
    const start = Math.min(...all.map((rect) => rect.left));
    const firstScreen = all.filter((rect) => (rect.top - top) / scale < svg.height / ${String(FIRST_FRAME.minScale)});
    const need = (Math.max(...firstScreen.map((rect) => rect.right)) - start) / scale;
    const fit = (svg.right - left - 2 * ${String(FIRST_FRAME.margin)}) / need;
    const shown = all.filter((rect) => rect.top < svg.bottom && rect.bottom > svg.top);
    return {
      expected: Math.min(${String(FIRST_FRAME.maxScale)}, Math.max(${String(FIRST_FRAME.minScale)}, fit)),
      lefts: shown.map((rect) => rect.left),
      right: Math.max(...shown.map((rect) => rect.right)),
      scale,
      visible: [left, svg.right],
    };
  })()`);
  if (
    typeof measured !== "object" ||
    measured === null ||
    !("expected" in measured) ||
    !("lefts" in measured) ||
    !("right" in measured) ||
    !("scale" in measured) ||
    !("visible" in measured) ||
    !Array.isArray(measured.lefts) ||
    !Array.isArray(measured.visible) ||
    typeof measured.expected !== "number" ||
    typeof measured.right !== "number" ||
    typeof measured.scale !== "number"
  ) {
    throw new TypeError("the block view did not draw a program to measure");
  }

  return {
    expected: measured.expected,
    lefts: measured.lefts.map(Number),
    right: measured.right,
    scale: measured.scale,
    visible: [Number(measured.visible[0]), Number(measured.visible[1])],
  };
}

/**
 * What is wrong with a program's framing on first show: a block in view that starts left of the workspace, a scale other than the framing rule's, or, where the rule fitted the blocks above the least scale, a block in view that ends past the workspace.
 * @param framed - The measured framing.
 * @returns A description of each problem, none when the framing is right.
 */
function framingProblems(framed: Framing): readonly string[] {
  const [left, right] = framed.visible;
  const cut = framed.lefts.filter((edge) => edge < left - EDGE_PX).length;

  return [
    ...(cut > 0 ? [`${String(cut)} blocks start left of the workspace`] : []),
    ...(Math.abs(framed.scale - framed.expected) > SCALE_TOLERANCE
      ? [`drawn at ${String(framed.scale)}, not ${String(framed.expected)}`]
      : []),
    ...(framed.scale > FIRST_FRAME.minScale && framed.right > right + EDGE_PX
      ? [
          `fitted at ${String(framed.scale)} yet ends ${String(framed.right - right)} px past the workspace`,
        ]
      : []),
  ];
}

for (const size of [SIZES[1], SIZES[2]]) {
  test(`every model's blocks start in view at ${size.name} with the source docked right, fitted where the least scale allows`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await arrange(page, { dock: "right", scheme: "light" });
    const problems = await (
      await everyModel(page)
    ).reduce<Promise<string[]>>(async (previous, href) => {
      const found = await previous;
      const id = href.slice(href.lastIndexOf("/") + 1);
      await page.goto(`/${href}`);
      // The route changes without a page load, so the previous model's blocks are still drawn until this model's replace them: wait for the workspace that has drawn this model's document.
      await expect(page.locator(`[data-document="${id}"][data-ready="true"]`)).toBeAttached({
        timeout: DRAW_MS,
      });
      const blocks = page.locator(SOURCE_SHOWN).first();
      await expect(blocks).toBeVisible({ timeout: DRAW_MS });

      return [
        ...found,
        ...framingProblems(await framing(page)).map((problem) => `${href}: ${problem}`),
      ];
    }, Promise.resolve([]));
    expect(problems).toEqual([]);
  });
}

/** The widest source pane the workbench keeps, in pixels: the most room the blocks can be given. */
const WIDEST_SOURCE_PX = 1400;
/** A window wide enough to hold the widest source pane beside the stage and the side panel. */
const WIDE_WINDOW = { height: 1440, width: 2560 } as const;

test("the widest source pane draws the first screen's blocks above the least scale, as large as fits them", async ({
  browserName,
  page,
}) => {
  await page.setViewportSize(WIDE_WINDOW);
  await arrange(page, { dock: "right", rightWidth: WIDEST_SOURCE_PX, scheme: "light" });
  // The blocks are the one view chosen, so they take the whole of the widest pane.
  await store(page, { "motes-layout-panes": "blocks" });
  await page.goto("/#/model/flocking");
  await expect(page.locator(SOURCE_SHOWN).first()).toBeVisible({ timeout: DRAW_MS });
  mkdirSync(SCREENSHOTS, { recursive: true });
  await page.screenshot({ path: join(SCREENSHOTS, `${browserName}-widest-source.png`) });
  const framed = await framing(page);
  expect(framed.expected).toBeGreaterThan(FIRST_FRAME.minScale);
  expect(framingProblems(framed)).toEqual([]);
});

/** Finds, in the page, each parameter label whose wrapped lines break inside a word: a line may start only after a space, an underscore or a hyphen, or at a capital that follows a small letter or a digit, where a camelCase name's next word starts. */
const MID_WORD_BREAKS = `[...document.querySelectorAll("[data-parameter-label]")].flatMap((label) => {
  const text = label.textContent;
  const range = document.createRange();
  const tops = [];
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    for (let at = 0; at < node.data.length; at += 1) {
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      tops.push(range.getBoundingClientRect().top);
    }
  }
  return tops.flatMap((top, at) => {
    if (at === 0 || top <= tops[at - 1] + 1) return [];
    const before = text[at - 1];
    const here = text[at];
    const legal = /[ _-]/u.test(before) || here === " " || (/[A-Z]/u.test(here) && /[a-z0-9]/u.test(before));
    return legal ? [] : [text.slice(0, at) + " / " + text.slice(at)];
  });
})`;

/** The narrowest side panel the workbench keeps, in pixels, where a parameter's name has the least room. */
const NARROWEST_SIDE_PX = 208;
/** Finds, in the page, each parameter label whose text reaches past its box, or whose value field its name pushes out of the row. */
const CLIPPED_LABELS =
  "[...document.querySelectorAll('[data-parameter-label]')].flatMap((label) => { const row = label.parentElement.getBoundingClientRect(); const field = label.parentElement.querySelector('.mantine-NumberInput-root'); return [...(label.scrollWidth > label.clientWidth ? [label.textContent + ' is cut short'] : []), ...(field !== null && field.getBoundingClientRect().right > row.right + 1 ? [label.textContent + ' pushes its value out of the row'] : [])]; })";

for (const side of [undefined, NARROWEST_SIDE_PX]) {
  test(`no model's parameter name wraps inside a word or is cut short in the ${side === undefined ? "first" : "narrowest"} side panel`, async ({
    page,
  }) => {
    await page.setViewportSize(SIZES[1]);
    if (side !== undefined) {
      await store(page, layoutEntry({ sizes: { left: side } }));
    }
    const broken = await (
      await everyModel(page)
    ).reduce<Promise<string[]>>(async (previous, href) => {
      const found = await previous;
      await page.goto(`/${href}`);
      await expect(page.locator("[data-parameter-label]").first()).toBeVisible({
        timeout: DRAW_MS,
      });
      const breaks: unknown = await page.evaluate(`[...${MID_WORD_BREAKS}, ...${CLIPPED_LABELS}]`);

      return [
        ...found,
        ...(Array.isArray(breaks) ? breaks.map((name) => `${href}: ${String(name)}`) : []),
      ];
    }, Promise.resolve([]));
    expect(broken).toEqual([]);
  });
}

for (const size of [SIZES[1], SIZES[2]]) {
  test(`the editor's view control keeps its views to one row at ${size.name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await arrange(page, { dock: "right", scheme: "light" });
    await page.goto("/#/model/flocking");
    const control = viewControl(page);
    await expect(control).toBeVisible({ timeout: DRAW_MS });
    // A toggle is a button; a switcher's choice is drawn by its label.
    const views = await control.getByRole("button").or(control.locator("label")).all();
    expect(views.length).toBeGreaterThan(1);
    const middles = await Promise.all(
      views.map(async (view) => {
        const box = await view.boundingBox();

        return box === null ? Number.NaN : box.y + box.height / 2;
      }),
    );
    expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(ONE_ROW_PX);
  });
}

/** Windows too narrow for the source beside the stage: tablets held sideways. */
const SOURCE_BELOW = [{ height: 820, name: "1180x820", width: 1180 }, SIZES[2]] as const;

for (const size of SOURCE_BELOW) {
  test(`a first visit at ${size.name}, too narrow for the source beside the stage, opens it below with room for its first blocks`, async ({
    page,
  }) => {
    expect(size.width).toBeLessThan(SOURCE_BESIDE_PX);
    await page.setViewportSize(size);
    await page.goto("/#/model/flocking");
    const source = page.getByRole("region", { name: "Model source" });
    // A window too short for the blocks' workspace and a stage opens with the code, and a button that gives the blocks their height.
    const enlarge = source.getByRole("button", { name: "Enlarge the panel for the blocks" });
    await expect(async () => {
      if (await enlarge.isVisible()) {
        await enlarge.click({ timeout: ENLARGE_TRY_MS });
      }
      await expect(page.locator(SOURCE_SHOWN).first()).toBeVisible({ timeout: ENLARGE_TRY_MS });
    }).toPass({ timeout: DRAW_MS });
    await expect(page.getByRole("tab", { name: "Source" })).toBeVisible();
    await expect(source.getByRole("button", { exact: true, name: "Run model" })).toContainText(
      "Run model",
    );
    await expect(source.getByRole("button", { exact: true, name: "Run model" })).toBeVisible();
    const framed = await framing(page);
    expect(framed.visible[1] - framed.visible[0]).toBeGreaterThanOrEqual(BLOCKS_MIN_PX);
    // A statement the least scale cannot fit ends past the workspace, and the view says there is more to scroll to.
    if (framed.right > framed.visible[1] + EDGE_PX) {
      await expect(page.locator('[data-cue="right"]')).toBeVisible();
    }
    expect(framingProblems(framed)).toEqual([]);
    expect(await documentOverflow(page)).toEqual({ across: 0, down: 0 });
    const problems = await keyControls(page).reduce<Promise<string[]>>(
      async (previous, [name, control]) => {
        const found = await previous;
        const problem = await unreachable(control);

        return problem === "" ? found : [...found, `${name}: ${problem}`];
      },
      Promise.resolve([]),
    );
    expect(problems).toEqual([]);
    await expect(page.locator("[data-parameter-label]").first()).toBeInViewport();
  });
}

test("the activity bar names its activities at 1024x768", async ({ page }) => {
  await page.setViewportSize(SIZES[2]);
  await page.goto("/#/model/flocking");
  const activities = page.getByRole("navigation", { name: "Activities" });
  await expect(activities.getByRole("button", { name: "Models" })).toBeVisible({
    timeout: DRAW_MS,
  });
  await Promise.all(
    ["Models", "Experiments", "Model", "Source", "Settings", "Help"].map(async (name) => {
      await expect(
        activities.getByRole("button", { exact: true, name }).getByText(name, { exact: true }),
      ).toBeVisible();
    }),
  );
});

/** How far in pixels the Play button's width and height may differ from the transport buttons', for rounding. */
const SAME_SIZE_PX = 1;

test("on a phone the Play button is the size of the transport buttons beside it", async ({
  page,
}) => {
  await page.setViewportSize(SIZES[3]);
  await page.goto("/#/model/flocking");
  const controls = page.getByRole("toolbar", { name: "Run controls" });
  const play = controls.getByRole("button", { name: "Play" });
  await expect(play).toBeVisible({ timeout: DRAW_MS });
  const [played, stepped] = await Promise.all([
    play.boundingBox(),
    controls.getByRole("button", { name: "Step" }).boundingBox(),
  ]);
  if (played === null || stepped === null) {
    throw new Error("the run controls are not laid out");
  }
  expect(Math.abs(played.width - stepped.width)).toBeLessThanOrEqual(SAME_SIZE_PX);
  expect(Math.abs(played.height - stepped.height)).toBeLessThanOrEqual(SAME_SIZE_PX);
});

/** The least side of a pointer target, in CSS pixels: WCAG 2.2 SC 2.5.8 Target Size (Minimum). */
const TARGET_MIN_PX = 24;
/** Finds, in the page, each visible pointer target smaller than the least target size that no SC 2.5.8 exception covers: not inline in a line of text, not a native checkbox or radio left unstyled, and not spaced so that a circle of the least size centred on it meets no other target and no other undersized target's circle. The block editor's own drawn parts are left to the editor. */
const SMALL_TARGETS = `(() => {
  const least = ${String(TARGET_MIN_PX)};
  const selector = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[role=option],[tabindex]:not([tabindex="-1"])';
  const targets = [...document.querySelectorAll(selector)]
    .filter((el) => !el.disabled && !el.closest(".blocklySvg, .blocklyToolbox, .blocklyFlyout, .blocklyWidgetDiv"))
    .map((el) => ({ el, rect: el.getBoundingClientRect(), style: getComputedStyle(el) }))
    .filter(({ rect, style }) => style.visibility !== "hidden" && rect.width > 0 && rect.height > 0)
    .filter(({ el, style }) => !(style.display === "inline" && !["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)))
    .filter(({ el, style }) => !(el.tagName === "INPUT" && ["checkbox", "radio"].includes(el.type) && style.appearance !== "none"));
  const small = targets.filter(({ rect }) => rect.width < least - 0.01 || rect.height < least - 0.01);
  const centre = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const intersects = (a, b) => {
    if (a.el.contains(b.el) || b.el.contains(a.el)) return false;
    const c = centre(a.rect);
    const dx = Math.max(b.rect.left - c.x, 0, c.x - b.rect.right);
    const dy = Math.max(b.rect.top - c.y, 0, c.y - b.rect.bottom);
    if (Math.hypot(dx, dy) < least / 2) return true;
    const other = centre(b.rect);
    return small.includes(b) && Math.hypot(c.x - other.x, c.y - other.y) < least;
  };
  return small
    .filter((t) => targets.some((o) => o !== t && intersects(t, o)))
    .map(({ el, rect }) => (el.getAttribute("aria-label") || el.textContent.trim().slice(0, 40) || el.tagName.toLowerCase()) + " is " + Math.round(rect.width) + "x" + Math.round(rect.height));
})()`;

for (const [view, address] of [
  ["gallery", "/"],
  ["model page with its bottom panel open", "/#/model/flocking"],
  ["experiments", "/#/experiments"],
] as const) {
  test(`every pointer target on the ${view} is at least ${String(TARGET_MIN_PX)} px across`, async ({
    page,
  }) => {
    await page.setViewportSize(SIZES[2]);
    await page.goto(address);
    await expect(page.getByRole("main")).toBeVisible({ timeout: DRAW_MS });
    await expect(page.getByRole("navigation", { name: "Activities" })).toBeVisible();
    if (address.includes("model")) {
      await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({
        timeout: DRAW_MS,
      });
      await expect(page.getByRole("region", { name: "Bottom panel" })).toBeVisible();
    }
    const small: unknown = await page.evaluate(SMALL_TARGETS);
    expect(Array.isArray(small) ? small : ["the page could not be measured"]).toEqual([]);
  });
}

/** The widest window, in pixels, that shows the depth views' controls as a strip: 30em. */
const COMPACT_MAX_PX = 480;
/** The depth views: a model that opens in 3D and the controls its view keeps on screen, by name; `cut` says the cut controls are checked, in the strip's menu on a phone. */
const DEPTH_MODELS = [
  { cut: true, model: "life-cubic", on: [] },
  {
    cut: false,
    model: "life-hypercubic",
    on: ["Position along w", "Play through the fourth axis"],
  },
  { cut: false, model: "planet", on: ["Reset camera"] },
] as const;

/**
 * Why any of a list of controls is not in view and uncovered.
 * @param controls - Each control by name.
 * @returns The problems, each with its control's name.
 */
async function unreachableAmong(
  controls: readonly (readonly [string, Locator])[],
): Promise<string[]> {
  return controls.reduce<Promise<string[]>>(async (previous, [name, control]) => {
    const found = await previous;
    const problem = await unreachable(control);

    return problem === "" ? found : [...found, `${name}: ${problem}`];
  }, Promise.resolve([]));
}

for (const size of SIZES) {
  for (const scheme of SCHEMES) {
    for (const depth of DEPTH_MODELS) {
      test(`the ${depth.model} depth view fits ${size.name} in the ${scheme} scheme, every control in view and uncovered`, async ({
        page,
      }, info) => {
        await page.setViewportSize(size);
        // Beside the picture the view controls sit in the Layers tab, with the layer switches.
        await arrange(page, { dock: "right", left: "layers", scheme });
        await page.goto(`/#/model/${depth.model}`);
        const world = page.getByRole("region", { name: /^(?:Box|Globe) of / });
        await expect(world).toBeVisible({ timeout: DRAW_MS });
        await expect(page.getByTestId("world-canvas")).toHaveAttribute(
          "data-frames",
          /^[1-9]\d*$/u,
          { timeout: DRAW_MS },
        );
        const view = page.getByRole("region", { name: "View" });
        // Under 480 pixels the view is a strip under the picture, and the axes and the cut are in a menu it opens.
        const strip = size.width <= COMPACT_MAX_PX;
        const onScreen: readonly (readonly [string, Locator])[] = [
          ...keyControls(page).filter(([name]) => name !== "world"),
          ["world", world],
          ["view mode", view.getByRole("radiogroup", { name: "View mode" })],
          ...(strip && depth.model !== "planet"
            ? [["Axes and cut", view.getByRole("button", { name: "Axes and cut" })] as const]
            : []),
          ...depth.on.map((name): readonly [string, Locator] => [
            name,
            view.getByRole("slider", { name }).or(view.getByRole("button", { name })),
          ]),
        ];
        mkdirSync(SCREENSHOTS, { recursive: true });
        await page.screenshot({
          path: join(SCREENSHOTS, `${depth.model}-${info.project.name}-${size.name}-${scheme}.png`),
        });
        expect(await documentOverflow(page)).toEqual({ across: 0, down: 0 });
        expect(await unreachableAmong(onScreen)).toEqual([]);
        if (depth.cut) {
          const menu = strip ? page.getByRole("dialog") : view;
          if (strip) {
            await view.getByRole("button", { name: "Axes and cut" }).click();
            await expect(menu).toBeVisible();
          }
          await menu.getByRole("switch", { name: "Cut away part of the box" }).check();
          expect(
            await unreachableAmong([
              ["Cut away", menu.getByRole("switch", { name: "Cut away part of the box" })],
              ["Cut along", menu.getByRole("radiogroup", { name: "Cut along" })],
              ["Last position kept", menu.getByRole("slider", { name: "Last position kept" })],
            ]),
          ).toEqual([]);
          await page.screenshot({
            path: join(
              SCREENSHOTS,
              `${depth.model}-menu-${info.project.name}-${size.name}-${scheme}.png`,
            ),
          });
        }
      });
    }
  }
}
