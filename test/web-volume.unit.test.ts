import { describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import type { AgentLayerSpec } from "@mearman/motes-wasm";
import { pixelsOfCells, projectAgents } from "../src/web/agents.ts";
import type { AgentProjection } from "../src/web/agents.ts";
import { rayThrough } from "../src/web/camera.ts";
import type { Ray, Vector3 } from "../src/web/camera.ts";
import { colourise } from "../src/web/palettes.ts";
import { readSlice, sliceLayout } from "../src/web/slice.ts";
import {
  boxCoordinates,
  boxPlacement,
  BYTES_PER_INSTANCE,
  cellOrderLayout,
  defaultWorldView,
  insideClip,
  MIN_OPACITY,
  normaliseWorldView,
  pickVoxel,
  spaceShape,
  viewModes,
  volumeInstances,
  volumeLayout,
} from "../src/web/volume.ts";
import cases from "./fixtures/web-world-view-cases.json" with { type: "json" };
import { budgetFor } from "./support/test-budget.ts";

const VOLUME = cases.volume;
const CUBE_SIDE = VOLUME.cubeSide;
/** What comparing one layer of a cube with the slice through the same plane costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_LAYER = 2.3;
const TOPOPOLIS_SEGMENTS = 1_800_000;
const LIFE = { field: "alive", kind: "cell" };
const BINARY = { palette: "binary", range: [0, 1] } as const;
const OPAQUE = 255;
const CHANNELS = 4;
const AXES = 3;
const DIGITS = 5;
const HALF = 0.5;

function triple(values: readonly number[]): [number, number, number] {
  const [x = 0, y = 0, z = 0] = values;

  return [x, y, z];
}

function cubic(): ReturnType<typeof createModelWorld> {
  return createModelWorld("life-cubic", { size: CUBE_SIDE }, 1);
}

function entryOf(position: readonly number[], size: readonly [number, number, number]): number {
  const [x = 0, y = 0, z = 0] = position;

  return x + size[0] * (y + size[1] * z);
}

describe("view modes", () => {
  it("offers the box on three axes, the box and its fourth-axis player on four, the globe on a sphere, and the slice everywhere", () => {
    expect(
      viewModes({ axisSizes: [CUBE_SIDE, CUBE_SIDE], dimensions: 2, drawsSegments: false }),
    ).toEqual(["slice"]);
    expect(viewModes({ axisSizes: [CUBE_SIDE], dimensions: 1, drawsSegments: false })).toEqual([
      "slice",
    ]);
    expect(viewModes({ axisSizes: [], dimensions: 1, drawsSegments: false })).toEqual(["slice"]);
    const cube = Array.from({ length: AXES }, () => 1);
    expect(viewModes({ axisSizes: cube, dimensions: AXES, drawsSegments: false })).toEqual([
      "volume3d",
      "slice",
    ]);
    expect(
      viewModes({ axisSizes: [...cube, 1], dimensions: AXES + 1, drawsSegments: false }),
    ).toEqual(["volume4d", "volume3d", "slice"]);
    expect(viewModes({ axisSizes: [], dimensions: AXES, drawsSegments: false })).toEqual([
      "globe",
      "slice",
    ]);
  });

  it("reads each registered model's space and opens the three-dimensional spaces in three dimensions", () => {
    using cube = cubic();
    expect(spaceShape(cube)).toEqual({
      axisSizes: [CUBE_SIDE, CUBE_SIDE, CUBE_SIDE],
      dimensions: AXES,
      drawsSegments: false,
      spaceKind: "cubic",
    });
    expect(defaultWorldView(spaceShape(cube))?.mode).toBe("volume3d");
    using planet = createModelWorld("planet", { size: 2 }, 1);
    expect(defaultWorldView(spaceShape(planet))?.mode).toBe("globe");
    using life = createModelWorld("life", {}, 1);
    expect(defaultWorldView(spaceShape(life))).toBeUndefined();
    using hr = createModelWorld("heavens-river", {}, 1);
    expect(viewModes(spaceShape(hr))).toEqual(["orbital", "topopolis", "slice"]);
    expect(defaultWorldView(spaceShape(hr))?.mode).toBe("orbital");
  });

  it("fits a view to the space: unknown modes to the slice, axes made different, the clip into its axis", () => {
    const shape = VOLUME.unequalShape;
    const view = defaultWorldView(shape);
    if (view === undefined) {
      throw new Error("a four-axis lattice has a three-dimensional view");
    }
    const fitted = normaliseWorldView(
      { ...view, axes: triple(VOLUME.wildAxes), clip: VOLUME.wildClip },
      shape,
    );
    expect(fitted?.axes).toEqual(VOLUME.fittedAxes);
    expect(fitted?.clip).toEqual(VOLUME.fittedClip);
    expect(normaliseWorldView({ ...view, mode: "globe" }, shape)).toBeUndefined();
    expect(
      normaliseWorldView(view, { axisSizes: [1, 1], dimensions: 2, drawsSegments: false }),
    ).toBeUndefined();
    expect(normaliseWorldView(undefined, shape)).toBeUndefined();
    const topopolisShape = {
      axisSizes: [TOPOPOLIS_SEGMENTS, 1, 1],
      dimensions: 3,
      drawsSegments: true,
      spaceKind: "topopolis" as const,
    };
    const topopolisView = defaultWorldView(topopolisShape);
    if (topopolisView === undefined) {
      throw new Error("a topopolis has a three-dimensional view");
    }
    expect(topopolisView.mode).toBe("orbital");
    expect(normaliseWorldView(topopolisView, topopolisShape)?.mode).toBe("orbital");
    expect(normaliseWorldView(undefined, topopolisShape)).toBeUndefined();
    // A topopolis whose segments cannot be drawn has no slice, so the slice and every mode it lacks open on its orbital view.
    const undrawnShape = { ...topopolisShape, drawsSegments: false };
    expect(viewModes(undrawnShape)).toEqual(["orbital"]);
    expect(normaliseWorldView(undefined, undrawnShape)?.mode).toBe("orbital");
    expect(normaliseWorldView({ ...topopolisView, mode: "topopolis" }, undrawnShape)?.mode).toBe(
      "orbital",
    );
  });
});

describe("box layouts", () => {
  it("lays out a cube x fastest, every position the cell at its coordinates", () => {
    using world = cubic();
    const layout = volumeLayout(world, [0, 1, 2], [0, 0, 0]);
    expect(layout.size).toEqual([CUBE_SIDE, CUBE_SIDE, CUBE_SIDE]);
    expect(layout.width).toBe(CUBE_SIDE);
    expect(layout.height).toBe(CUBE_SIDE * CUBE_SIDE);
    for (const entry of VOLUME.layoutProbes) {
      expect(layout.cells[entry]).toBe(world.cellContaining(boxCoordinates(entry, layout.size)));
    }
  });

  it(
    "agrees with the slice through the same plane, layer by layer",
    { timeout: budgetFor(CUBE_SIDE, MS_PER_LAYER) },
    () => {
      using world = cubic();
      const layout = volumeLayout(world, [2, 0, 1], [0, 0, 0]);
      const plane = CUBE_SIDE * CUBE_SIDE;
      for (let z = 0; z < CUBE_SIDE; z++) {
        const slice = sliceLayout(world, { axes: [2, 0], fixed: [0, z, 0] });
        expect(Array.from(layout.cells.subarray(z * plane, (z + 1) * plane))).toEqual(
          Array.from(slice.cells),
        );
      }
    },
  );

  it("draws three of a hypercube's axes at the held coordinate of the fourth", () => {
    const { axes, held, side } = VOLUME.hyper;
    using world = createModelWorld("life-hypercubic", { size: side }, 1);
    const fixed = [held, 0, 0, 0];
    const layout = volumeLayout(world, triple(axes), fixed);
    for (const [entry, cell] of layout.cells.entries()) {
      expect(cell).toBe(world.cellContaining([held, ...boxCoordinates(entry, layout.size)]));
    }
    expect(() => volumeLayout(world, [1, 1, 2], fixed)).toThrow(RangeError);
    expect(() => volumeLayout(world, triple(axes), [side, 0, 0, 0])).toThrow(RangeError);
    using flat = createModelWorld("life", {}, 1);
    expect(() => volumeLayout(flat, [0, 1, 2], [0, 0])).toThrow(RangeError);
  });

  it("reads a layer through the box as through a slice", () => {
    using world = createModelWorld("life-cubic", { density: HALF, size: CUBE_SIDE }, 1);
    const layout = volumeLayout(world, [0, 1, 2], [0, 0, 0]);
    const read = readSlice(world, layout, LIFE);
    expect(read.values).toHaveLength(CUBE_SIDE ** AXES);
    const byCell = readSlice(world, cellOrderLayout(CUBE_SIDE ** AXES), LIFE).values;
    for (const [entry, cell] of layout.cells.entries()) {
      expect(read.values[entry]).toBe(byCell[cell]);
    }
  });
});

describe("box instances", () => {
  const { instances: example } = VOLUME;
  const size = triple(example.size);

  it("draws only cells above the low end, opaque first, in the legend's colours", () => {
    const values = example.values.map((value) => value ?? Number.NaN);
    const layer = { palette: "sequential", range: [0, 1] } as const;
    const instances = volumeInstances(values, size, layer, undefined);
    expect(instances.count).toBe(example.count);
    expect(instances.opaque).toBe(example.opaque);
    expect(Array.from(instances.entries)).toEqual(example.entries);
    const pixels = colourise(values, layer.range, layer.palette);
    for (const [at, entry] of instances.entries.entries()) {
      expect(Array.from(instances.colours.subarray(at * CHANNELS, at * CHANNELS + AXES))).toEqual(
        Array.from(pixels.subarray(entry * CHANNELS, entry * CHANNELS + AXES)),
      );
      expect(Array.from(instances.offsets.subarray(at * AXES, at * AXES + AXES))).toEqual(
        boxCoordinates(entry, size),
      );
    }
    expect(instances.colours[AXES]).toBe(OPAQUE);
    expect(instances.colours[CHANNELS * example.faintest + AXES]).toBe(
      Math.round((MIN_OPACITY + (1 - MIN_OPACITY) * example.faintestValue) * OPAQUE),
    );
  });

  it("clips the cells beyond the plane along the chosen drawn axis", () => {
    const { axis, kept, outside, position } = VOLUME.clip;
    const values = new Float64Array(size[0] * size[1] * size[2]).fill(1);
    const clipped = volumeInstances(values, size, BINARY, { axis, position });
    expect(Array.from(clipped.entries)).toEqual(kept);
    expect(insideClip(triple(outside), { axis, position })).toBe(false);
    expect(insideClip(triple(outside), undefined)).toBe(true);
  });

  it("uploads the drawn cells times the bytes of one, and draws only the visible share of a dense box", () => {
    const side = VOLUME.denseSide;
    const stride = VOLUME.denseStride;
    const values = new Float64Array(side ** AXES).map((_, index) => (index % stride === 0 ? 1 : 0));
    const instances = volumeInstances(values, [side, side, side], BINARY, undefined);
    expect(instances.count).toBe(Math.ceil(side ** AXES / stride));
    expect(instances.offsets.byteLength + instances.colours.byteLength).toBe(
      instances.count * BYTES_PER_INSTANCE,
    );
  });

  it("refuses values that do not fill the box", () => {
    expect(() => volumeInstances([1], size, BINARY, undefined)).toThrow(RangeError);
  });
});

describe("picking a cell of a box", () => {
  const size = triple(VOLUME.pickSize);

  /** The scene position of the centre of a box position. */
  function centre(position: readonly number[]): Vector3 {
    const { corner, unit } = boxPlacement(size);
    const [x = 0, y = 0, z = 0] = position;

    return [
      corner[0] + (x + HALF) * unit,
      corner[1] + (y + HALF) * unit,
      corner[2] + (z + HALF) * unit,
    ];
  }

  function rayAt(from: Vector3, to: Vector3): Ray {
    const d: Vector3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const length = Math.hypot(...d);

    return { direction: [d[0] / length, d[1] / length, d[2] / length], origin: from };
  }

  it("finds the only drawn cell a ray passes through", () => {
    const { from, target } = VOLUME.pick;
    const entry = entryOf(target, size);
    expect(pickVoxel(rayAt(triple(from), centre(target)), size, (at) => at === entry)).toBe(entry);
  });

  it("finds the nearest drawn cell when another lies behind it", () => {
    const { behind, cell, far } = VOLUME.pickDepth;
    const [x, y] = centre(cell);
    const drawn = new Set([entryOf(behind, size), entryOf(cell, size)]);
    expect(pickVoxel(rayAt([x, y, -far], centre(behind)), size, (at) => drawn.has(at))).toBe(
      entryOf(cell, size),
    );
  });

  it("finds nothing for a ray that misses the box or meets no drawn cell", () => {
    const { from, through, to } = VOLUME.miss;
    expect(pickVoxel(rayAt(triple(from), triple(to)), size, () => true)).toBeUndefined();
    const [start = [], end = []] = through;
    expect(pickVoxel(rayAt(triple(start), triple(end)), size, () => false)).toBeUndefined();
  });

  it("finds the cell under the centre of the picture from a camera looking at it", () => {
    const { cell, distance, pitch, yaw } = VOLUME.pickCamera;
    const camera = { distance, pitch, target: centre(cell), yaw };
    const entry = entryOf(cell, size);
    expect(pickVoxel(rayThrough(camera, 1, { x: 0, y: 0 }), size, (at) => at === entry)).toBe(
      entry,
    );
  });
});

describe("agents in a box", () => {
  const spec: AgentLayerSpec = {
    colour: { by: "class", class: 0 },
    heading: ["hx", "hy", "hz", "hw"],
    kind: "boid",
    label: "Boids",
  };

  it("places a mote within its cell in box coordinates, its heading in the drawn axes, and hides motes outside the box", () => {
    const { agents } = VOLUME;
    const { side } = agents;
    const cellCount = side ** AXES;
    const size = triple([side, side, side]);
    const layout = {
      cells: Int32Array.from({ length: cellCount }, (_, cell) => cell),
      height: side * side,
      size,
      width: side,
    };
    // The cell at (x, y, z, w) is the box's cell at (x, y, z) when w is 0, and a cell outside the box otherwise.
    const frame: AgentProjection = {
      cellContaining: (point) => {
        const [x = 0, y = 0, z = 0, w = 0] = point.map((value) => Math.round(value));

        return w === 0 ? entryOf([x, y, z], size) : cellCount;
      },
      dimensions: AXES + 1,
      layout,
      pixelOf: pixelsOfCells(layout, cellCount + 1),
      plane: { axes: [0, 1, 2], kind: "volume", size },
    };
    const data = {
      colour: new Float64Array(0),
      heading: Float64Array.from(agents.heading),
      positions: Float64Array.from(agents.positions),
      size: new Float64Array(0),
      slots: Uint32Array.from([0, 1]),
    };
    const marks = projectAgents(data, spec, frame);
    expect(marks.total).toBe(2);
    expect(marks.x).toHaveLength(1);
    expect(marks.x[0]).toBeCloseTo(agents.x, DIGITS);
    expect(marks.y[0]).toBeCloseTo(agents.y, DIGITS);
    expect(marks.z[0]).toBeCloseTo(agents.z, DIGITS);
    expect(marks.dx[0]).toBeCloseTo(agents.dx, DIGITS);
    expect(marks.dy[0]).toBeCloseTo(agents.dy, DIGITS);
    expect(marks.dz[0]).toBeCloseTo(agents.dz, DIGITS);
  });
});
