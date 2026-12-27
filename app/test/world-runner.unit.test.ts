import { describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import type { Values } from "@mearman/motes-wasm";
import {
  defaultCamera,
  defaultSlice,
  defaultWorldView,
  readSlice,
  spaceShape,
  volumeLayout,
} from "@mearman/motes/web";
import type {
  DrawnSpace,
  ViewMode,
  ViewSelection,
  WorkerRequest,
  WorkerResponse,
} from "@mearman/motes/web";
import { shapeChanges } from "../../test/support/shape-changes.ts";
import { failingModel, FAILS_AFTER } from "../../test/support/failing-models.ts";
import { budgetFor } from "../../test/support/test-budget.ts";
import { loadPrintedModel } from "../src/runtime/printed-model.ts";
import { createRunner } from "../src/runner.ts";

const SEED = 3;
const CUBE_SIDE = 6;
const HYPER_SIDE = 5;
const PLANET_FREQUENCY = 3;
const HELD = 1;
const OTHER_HELD = 3;
const INSPECTED = 7;
const UNIT_DIGITS = 5;
const DIMENSIONS = 3;
const HEAVENS_RIVER_SEGMENTS = 1_800_000;
const TEST_SEGMENT = 123_456;
const TOPOPOLIS_CELLS = 384;
/** The worlds a check of a rebuild builds: the opening view of its first values, the first build, the rebuild, the opening view of its second values and the build a link to them opens. */
const WORLDS_PER_REBUILD = 5;
/** What building one of those worlds and drawing its frames costs in milliseconds, taken as the slowest such check observed on a CI runner (a lattice of 256 by 256 reaction-diffusion cells, 665 ms) shared over its worlds. */
const MS_PER_REBUILT_WORLD = 140;
const SLICE_WIDTH = 16;
const SLICE_HEIGHT = 8;
const SLICE_CELLS = SLICE_WIDTH * SLICE_HEIGHT;
const DOCK_COUNT = 9;
const TOPOPOLIS_COORD_PARTS = 4;

function frames(received: readonly WorkerResponse[]): Extract<WorkerResponse, { type: "frame" }>[] {
  return received.flatMap((response) => (response.type === "frame" ? [response] : []));
}

function worldView(mode: ViewMode, fixed: readonly number[]): ViewSelection {
  return {
    axes: [0, 1],
    cells: true,
    fixed,
    hiddenAgents: [],
    layer: 0,
    world: { axes: [0, 1, 2], camera: defaultCamera(mode), clip: undefined, mode },
  };
}

function started(
  model: string,
  values: Values,
  view: ViewSelection,
): { readonly received: WorkerResponse[]; readonly handle: ReturnType<typeof createRunner> } {
  const received: WorkerResponse[] = [];
  const handle = createRunner((response) => {
    received.push(response);
  });
  handle({ model, seed: SEED, tick: 0, type: "init", values, view });

  return { handle, received };
}

/**
 * The space a registered model's layers are all drawn on, as the runner says it.
 * @param received - What the runner said.
 * @returns The space.
 * @throws Error when it said no other than one.
 */
function onlySpace(received: readonly WorkerResponse[]): DrawnSpace {
  const [space, ...others] = received.flatMap((response) =>
    response.type === "ready" ? response.spaces : [],
  );
  if (space === undefined || others.length > 0) {
    throw new Error("the runner says one space");
  }

  return space;
}

describe("the runner's three-dimensional drawings", () => {
  it("offers the box for a cube and draws its every cell in box order", () => {
    const { received } = started(
      "life-cubic",
      { size: CUBE_SIDE },
      worldView("volume3d", [0, 0, 0]),
    );
    const { globe, modes } = onlySpace(received);
    expect(modes).toEqual(["volume3d", "slice"]);
    expect(globe).toBeUndefined();
    const [shown] = frames(received);
    expect(shown?.mode).toBe("volume3d");
    expect([shown?.width, shown?.height, shown?.depth]).toEqual([CUBE_SIDE, CUBE_SIDE, CUBE_SIDE]);
    using reference = createModelWorld("life-cubic", { size: CUBE_SIDE }, SEED);
    const expected = readSlice(reference, volumeLayout(reference, [0, 1, 2], [0, 0, 0]), {
      field: "alive",
      kind: "cell",
    });
    expect(Array.from(shown?.values ?? [])).toEqual(Array.from(expected.values));
  });

  it("moves through the fourth axis of a hypercube by its held coordinate", () => {
    const { handle, received } = started(
      "life-hypercubic",
      { density: 0.5, size: HYPER_SIDE },
      worldView("volume4d", [0, 0, 0, HELD]),
    );
    handle({ type: "view", view: worldView("volume4d", [0, 0, 0, OTHER_HELD]) });
    const [first, second] = frames(received);
    using reference = createModelWorld("life-hypercubic", { density: 0.5, size: HYPER_SIDE }, SEED);
    const layer = { field: "alive", kind: "cell" };
    for (const [shown, held] of [
      [first, HELD],
      [second, OTHER_HELD],
    ] as const) {
      const expected = readSlice(
        reference,
        volumeLayout(reference, [0, 1, 2], [0, 0, 0, held]),
        layer,
      );
      expect(Array.from(shown?.values ?? [])).toEqual(Array.from(expected.values));
      expect(shown?.depth).toBe(HYPER_SIDE);
    }
  });

  it("draws a planet as a globe: a mesh of its cells, its values in cell order, its organisms on the sphere", () => {
    const { received } = started("planet", { size: PLANET_FREQUENCY }, worldView("globe", []));
    const { globe } = onlySpace(received);
    if (globe === undefined) {
      throw new Error("the planet has a globe");
    }
    using reference = createModelWorld("planet", { size: PLANET_FREQUENCY }, SEED);
    const { cellCount, centres } = reference.space();
    expect(Array.from(globe.centres)).toEqual(Array.from(centres));
    expect(new Set(globe.cells).size).toBe(cellCount);
    const [shown] = frames(received);
    expect(shown?.mode).toBe("globe");
    expect([shown?.width, shown?.height, shown?.depth]).toEqual([cellCount, 1, 1]);
    const [layer] = reference.layers;
    if (layer === undefined) {
      throw new Error("the planet has a layer");
    }
    expect(Array.from(shown?.values ?? [])).toEqual(
      Array.from(Float32Array.from(reference.layerData(layer.kind, layer.field).values)),
    );
    for (const { marks } of shown?.agents ?? []) {
      expect(marks.z).toHaveLength(marks.x.length);
      for (const [index, x] of marks.x.entries()) {
        const y = marks.y[index] ?? 0;
        const z = marks.z[index] ?? 0;
        expect(Math.hypot(x, y, z)).toBeCloseTo(1, UNIT_DIGITS);
      }
    }
  });

  it("tells what is at an entry: the cell, its coordinates and every layer's value", () => {
    const { handle, received } = started(
      "life-cubic",
      { density: 0.5, size: CUBE_SIDE },
      worldView("volume3d", [0, 0, 0]),
    );
    handle({ entry: INSPECTED, type: "inspect" });
    const inspection = received.at(-1);
    if (inspection?.type !== "inspection") {
      throw new Error("the runner answers an inspection");
    }
    using reference = createModelWorld("life-cubic", { density: 0.5, size: CUBE_SIDE }, SEED);
    const coordinates = [INSPECTED % CUBE_SIDE, Math.floor(INSPECTED / CUBE_SIDE), 0];
    expect(inspection.centre).toEqual(coordinates);
    expect(inspection.cell).toBe(reference.cellContaining(coordinates));
    expect(inspection.values.map((entry) => entry.label)).toEqual(
      reference.layers.map((layer) => layer.label),
    );
    const alive = reference.layerData("cell", "alive").values[inspection.cell];
    expect(inspection.values[0]?.value).toBe(alive);
    expect(inspection.centre).toHaveLength(DIMENSIONS);
    handle({ entry: CUBE_SIDE ** DIMENSIONS, type: "inspect" });
    expect(received.at(-1)?.type).toBe("error");
  });

  it("renders Heaven's River across orbital, topopolis, and slice views while preserving snapshot digest", () => {
    const { handle, received } = started("heavens-river", {}, worldView("orbital", []));
    const { modes, topopolis } = onlySpace(received);
    if (topopolis === undefined) {
      throw new Error("heavens-river publishes topopolis metadata");
    }
    expect(modes).toEqual(["orbital", "topopolis", "slice"]);
    expect(topopolis.segments).toBe(HEAVENS_RIVER_SEGMENTS);
    expect(topopolis.dockSegments).toHaveLength(DOCK_COUNT);
    const [orbitalFrame] = frames(received);
    if (orbitalFrame?.orbital === undefined) {
      throw new Error("orbital frame missing");
    }
    expect(orbitalFrame.mode).toBe("orbital");
    expect(orbitalFrame.orbital.bodies.length).toBeGreaterThan(0);
    // The patrols fly among the bodies; the other agents are in the ring's segments, and are counted there.
    const [patrols, ...inside] = orbitalFrame.agents.map(({ marks }) => marks);
    expect(patrols?.x.length).toBeGreaterThan(0);
    expect(patrols?.x.length).toBe(patrols?.total);
    expect(inside.length).toBeGreaterThan(0);
    expect(inside.every(({ total, x }) => x.length === 0 && total > 0)).toBe(true);
    const baselineDigest = orbitalFrame.digest;

    handle({
      type: "view",
      view: {
        ...worldView("topopolis", [TEST_SEGMENT, 0, 0]),
        cutaway: "interior",
        segment: TEST_SEGMENT,
      },
    });
    const topoFrame = frames(received).at(-1);
    expect(topoFrame?.mode).toBe("topopolis");
    expect(topoFrame?.segmentFrame?.segment).toBe(TEST_SEGMENT);
    expect(topoFrame?.values).toHaveLength(TOPOPOLIS_CELLS);
    expect(topoFrame?.digest).toBe(baselineDigest);

    handle({ entry: 0, type: "inspect" });
    const inspection = received.at(-1);
    if (inspection?.type !== "inspection") {
      throw new Error("expected topopolis inspection");
    }
    expect(inspection.centre).toHaveLength(TOPOPOLIS_COORD_PARTS);
    expect(inspection.centre[0]).toBe(TEST_SEGMENT);
    expect(inspection.values.every((entry) => Number.isFinite(entry.value))).toBe(true);

    handle({
      type: "view",
      view: {
        axes: [0, 1],
        cells: true,
        fixed: [TEST_SEGMENT, 0, 0],
        hiddenAgents: [],
        layer: 0,
        segment: TEST_SEGMENT,
      },
    });
    const sliceFrame = frames(received).at(-1);
    expect(sliceFrame?.mode).toBe("slice");
    expect([sliceFrame?.width, sliceFrame?.height]).toEqual([SLICE_WIDTH, SLICE_HEIGHT]);
    expect(sliceFrame?.values).toHaveLength(SLICE_CELLS);
    expect(sliceFrame?.segmentFrame?.segment).toBe(TEST_SEGMENT);
    expect(sliceFrame?.digest).toBe(baselineDigest);
  });
});

describe("the runner of a loaded program", () => {
  it("answers with the error when the program fails to build its world, as it does for a request that fails", async () => {
    const source = [
      'import { model } from "@mearman/motes-wasm/model";',
      'export const build = () => { throw new RangeError("this world cannot be built"); };',
      "",
    ].join("\n");
    const received: WorkerResponse[] = [];
    const handle = createRunner((response) => {
      received.push(response);
    });
    handle({
      model: "life",
      seed: SEED,
      source,
      tick: 0,
      type: "init",
      values: {},
      view: { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0 },
    });
    // The runner builds the program once it has loaded, in a task after the load settles.
    await loadPrintedModel(source);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(received).toEqual([
      {
        message: "this world cannot be built",
        offset: source.indexOf("new RangeError"),
        type: "error",
      },
    ]);
  });
});

/** The slice the failing program's world is drawn as. */
const FAILING_VIEW = {
  axes: [0, 1],
  cells: true,
  fixed: [0, 0],
  hiddenAgents: [],
  layer: 0,
} as const;
/** A tick past the one the failing program fails in. */
const PAST_FAILURE = FAILS_AFTER + 1;
/** A speed at which a frame draws several ticks, so the run fails with ticks computed that no frame has drawn. */
const FAST = 240;

/**
 * Builds the program whose rule fails after {@link FAILS_AFTER} ticks.
 * @param tick - The tick its build goes to.
 * @returns What the runner says, and a function that asks it something more and settles once it has answered.
 */
async function failingRunner(tick: number): Promise<{
  readonly ask: (request: WorkerRequest) => Promise<void>;
  readonly received: WorkerResponse[];
}> {
  const received: WorkerResponse[] = [];
  const handle = createRunner((response) => {
    received.push(response);
  });
  const ask = async (request: WorkerRequest): Promise<void> =>
    new Promise((answered) => {
      handle(request, answered);
    });
  await ask({
    model: "grazing",
    seed: SEED,
    source: failingModel("rule"),
    tick,
    type: "init",
    values: {},
    view: FAILING_VIEW,
  });

  return { ask, received };
}

describe("the last whole tick of a run that fails", () => {
  const WAYS: readonly {
    readonly from: number;
    readonly request?: WorkerRequest;
    readonly way: string;
  }[] = [
    { from: PAST_FAILURE, way: "a link opens past it" },
    { from: 0, request: { tick: PAST_FAILURE, type: "seek" }, way: "the scrubber goes past it" },
    { from: FAILS_AFTER, request: { type: "step" }, way: "a step goes past it" },
    {
      from: 0,
      request: { ticksPerSecond: FAST, type: "play" },
      way: "a run plays past it, several ticks to a frame",
    },
  ];
  it.each(WAYS)("is drawn before the failure is said when $way", async ({ from, request }) => {
    const { ask, received } = await failingRunner(from);
    if (request !== undefined) {
      await ask(request);
    }
    await expect.poll(() => received.at(-1)?.type).toBe("error");
    expect(received.at(-1)).toMatchObject({ tick: FAILS_AFTER, type: "error" });
    const whole = await failingRunner(FAILS_AFTER);
    const expected = frames(whole.received).at(-1);
    const shown = frames(received).at(-1);
    expect(received.slice(0, -1).at(-1)).toBe(shown);
    expect(shown).toMatchObject({
      digest: expected?.digest,
      metrics: expected?.metrics,
      playing: false,
      tick: FAILS_AFTER,
    });
    expect(Array.from(shown?.values ?? [])).toEqual(Array.from(expected?.values ?? []));
  });
});

/**
 * The view the viewer opens a registered model's world with: its default slice, and its preferred three-dimensional view where it has one.
 * @param model - The model's id.
 * @param values - Values over its defaults.
 * @returns The view.
 */
function openingView(model: string, values: Values): ViewSelection {
  using world = createModelWorld(model, values, SEED);
  const slice = defaultSlice(world);
  const box = defaultWorldView(spaceShape(world));

  return {
    axes: slice.axes,
    cells: true,
    fixed: slice.fixed,
    hiddenAgents: [],
    layer: 0,
    ...(box === undefined ? {} : { world: box }),
  };
}

/**
 * Builds a model, then rebuilds it with other values while the page still holds the first build's view, as a change in the parameters panel does, and sends that view again, as the page may before it has heard of the rebuild.
 * @param model - The model's id.
 * @param from - The values of the first build.
 * @param to - The values of the rebuild.
 * @returns What the runner said after the rebuild.
 */
function rebuilt(model: string, from: Values, to: Values): WorkerResponse[] {
  const view = openingView(model, from);
  const { handle, received } = started(model, from, view);
  received.length = 0;
  handle({ model, seed: SEED, tick: 0, type: "init", values: to, view });
  handle({ type: "view", view });

  return received;
}

describe("the runner rebuilt on another space", () => {
  // Every parameter of every registered model that changes its space: the number of axes (a model's dimensions), the cells along them (a size, or a radius that bins a continuous space), or the cells of a space without axes (a planet's subdivisions, a network's nodes).
  for (const { model, parameter, values } of shapeChanges().flatMap((change) =>
    change.parameters.map((shape) => ({ ...shape, model: change.model })),
  )) {
    for (const value of values) {
      const changed: Values = { [parameter]: value };
      const rebuilds: readonly (readonly [Values, Values, string])[] = [
        [{}, changed, "from its defaults to"],
        [changed, {}, "back to its defaults from"],
      ];
      for (const [from, to, direction] of rebuilds) {
        it(
          `draws ${model} rebuilt ${direction} ${parameter} ${String(value)} while the page holds the old view`,
          {
            timeout: budgetFor(WORLDS_PER_REBUILD, MS_PER_REBUILT_WORLD),
          },
          () => {
            const received = rebuilt(model, from, to);
            expect(received.filter((response) => response.type === "error")).toEqual([]);
            expect(received.map((response) => response.type)).toEqual(["ready", "frame", "frame"]);
            // The rebuilt world is the one a link to these values opens.
            const opened = started(model, to, openingView(model, to)).received;
            expect(frames(received).at(-1)?.digest).toBe(frames(opened).at(-1)?.digest);
          },
        );
      }
    }
  }
});
