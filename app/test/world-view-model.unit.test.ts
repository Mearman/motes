import { describe, expect, it } from "vitest";
import { defaultCamera, viewProjection, ZOOM_STEP } from "@mearman/motes/web";
import type { AgentMarks, DrawnSpace, ReadyResponse, WorldView } from "@mearman/motes/web";
import {
  agentUnderPointer,
  axisName,
  cellReadout,
  drawnSpace,
  fitWorldView,
  heldAxes,
  linkedView,
  modeLabel,
  namedView,
  openingView,
  pinchSteps,
  readoutText,
  withLayer,
  worldSummary,
} from "../src/components/world-view/view-model.ts";

const SIDE = 5;
const MIDDLE = Math.floor(SIDE / 2);
const FOUR = 4;
const FIFTH_AXIS = 4;
const SPREAD = 100;
const DIGITS = 9;
const PICK_RADIUS = 6;
const PICTURE = 400;
const FAR = 0.5;
const PLANET_CELLS = 362;
const INSPECTED_CELL = 12;
const FRACTION = 0.25;
const TOPOPOLIS_SEGMENTS = 1_800_000;
const VIEWED_SEGMENT = 42;
const BODY_COUNT = 12;
const QUIN_TEMP = 180;
const SEGMENT_CELLS = 384;

function cubic(axisSizes: readonly number[], modes: DrawnSpace["modes"]): DrawnSpace {
  return {
    axisSizes,
    globe: undefined,
    modes,
    space: { axes: axisSizes.map((size) => ({ size, wrap: true })), kind: "cubic" },
  };
}

const SPHERE: DrawnSpace = {
  axisSizes: [],
  globe: undefined,
  modes: ["globe", "slice"],
  space: { frequency: SIDE, kind: "geodesic" },
};

const RING: DrawnSpace = {
  axisSizes: [TOPOPOLIS_SEGMENTS, 1, 1],
  globe: undefined,
  modes: ["orbital", "topopolis", "slice"],
  space: {
    axialCells: 1,
    braidRadiusAu: FRACTION,
    circumferentialCells: 1,
    kind: "topopolis",
    orbitRadiusAu: 1,
    radialShells: 1,
    segmentLengthMiles: 1,
    segments: TOPOPOLIS_SEGMENTS,
    strands: 1,
    tubeRadiusMiles: 1,
    twists: 1,
  },
  topopolis: { dockSegments: [0], focusSegment: 0, segments: TOPOPOLIS_SEGMENTS },
};

/** A system with one layer on each of some spaces. */
function layeredOn(...spaces: readonly DrawnSpace[]): ReadyResponse {
  return {
    agentLayers: [],
    layers: spaces.map((_space, index) => ({
      label: `Layer ${String(index)}`,
      palette: "binary",
      range: "auto",
      space: index,
    })),
    spaces,
    type: "ready",
  };
}

function marks(points: readonly (readonly [number, number, number])[]): AgentMarks {
  const empty = new Float32Array(0);

  return {
    colour: new Uint32Array(points.length),
    dx: empty,
    dy: empty,
    dz: empty,
    size: empty,
    total: points.length,
    x: Float32Array.from(points, (point) => point[0]),
    y: Float32Array.from(points, (point) => point[1]),
    z: Float32Array.from(points, (point) => point[2]),
  };
}

const BOX: WorldView = {
  axes: [0, 1, 2],
  camera: defaultCamera("volume3d"),
  clip: undefined,
  mode: "volume3d",
};

describe("the world view's model", () => {
  it("names axes x to w and numbers the rest, and labels a sphere's slice as its map", () => {
    expect([0, 1, 2, FOUR - 1, FIFTH_AXIS].map(axisName)).toEqual(["x", "y", "z", "w", "axis 5"]);
    expect(modeLabel("slice", true)).toBe("Map");
    expect(modeLabel("slice", false)).toBe("Slice");
    expect(modeLabel("volume4d", false)).toBe("4D");
    expect(modeLabel("orbital", false)).toBe("Orbital");
    expect(modeLabel("topopolis", false)).toBe("Topopolis");
  });

  it("keeps a view the system offers and the browser can draw, and drops it otherwise", () => {
    const cube = cubic([SIDE, SIDE, SIDE], ["volume3d", "slice"]);
    expect(fitWorldView(BOX, cube, true)?.mode).toBe("volume3d");
    expect(fitWorldView(BOX, cube, false)).toBeUndefined();
    expect(fitWorldView({ ...BOX, mode: "globe" }, cube, true)).toBeUndefined();
    expect(fitWorldView(undefined, cube, true)).toBeUndefined();
    expect(fitWorldView({ ...BOX, mode: "globe" }, SPHERE, true)?.mode).toBe("globe");
    expect(fitWorldView({ ...BOX, mode: "orbital" }, RING, true)?.mode).toBe("orbital");
    expect(fitWorldView({ ...BOX, mode: "topopolis" }, RING, true)?.mode).toBe("topopolis");
    expect(fitWorldView({ ...BOX, mode: "orbital" }, RING, false)).toBeUndefined();
  });

  it("opens a space rebuilt on other axes as a link to it opens, keeping what the view shows", () => {
    const held = {
      axes: [1, 0],
      cells: false,
      fixed: [SIDE - 1, 0],
      hiddenAgents: [0],
      layer: 1,
    } as const;
    expect(
      openingView(held, cubic([SIDE, SIDE, SIDE, SIDE], ["volume4d", "volume3d", "slice"])),
    ).toEqual({
      ...held,
      axes: [0, 1],
      fixed: [],
      world: { ...BOX, camera: defaultCamera("volume4d"), mode: "volume4d" },
    });
    expect(openingView({ ...held, world: BOX }, cubic([SIDE], ["slice"]))).toEqual({
      ...held,
      axes: [0, 1],
      fixed: [],
      world: undefined,
    });
  });

  const CUBE = cubic([SIDE, SIDE, SIDE], ["volume3d", "slice"]);
  const PLANE = { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0 } as const;

  it.each([
    [CUBE, "volume3d"],
    [SPHERE, "globe"],
    [RING, "orbital"],
  ] as const)(
    "opens a link that names no view as the space opens, and one that names the slice as the slice",
    (space, mode) => {
      // As the command line writes a run's link.
      const opened = linkedView(PLANE, space);
      expect(fitWorldView(opened.world, space, true)?.mode).toBe(mode);
      expect(namedView(opened, space)).toBe(opened);
      const flat = namedView(PLANE, space);
      expect(flat.world?.mode).toBe("slice");
      expect(linkedView(flat, space)).toBe(flat);
      expect(fitWorldView(flat.world, space, true)).toBeUndefined();
    },
  );

  it.each([
    ["another plane", [0, 1], [0, 0, 0]],
    ["other axes", [0, 2], [MIDDLE, MIDDLE, MIDDLE]],
  ] as const)("keeps the slice of a link that names %s of a lattice", (_what, axes, fixed) => {
    const chosen = { ...PLANE, axes, fixed };
    expect(linkedView(chosen, CUBE)).toBe(chosen);
  });

  it("keeps the slice of a segment a link names", () => {
    const segment = { ...PLANE, segment: VIEWED_SEGMENT };
    expect(linkedView(segment, RING)).toBe(segment);
  });

  it("names no view for a space that has only the slice, whose links stay as they were", () => {
    const flat = cubic([SIDE, SIDE], ["slice"]);
    expect(linkedView(PLANE, flat).world).toBeUndefined();
    expect(namedView(PLANE, flat).world).toBeUndefined();
  });

  it("finds the space of a view's layer, the first for a layer past the last, and refuses a system that offers no layer", () => {
    const flat = cubic([SIDE, SIDE], ["slice"]);
    const ready = layeredOn(flat, SPHERE);
    expect(drawnSpace(ready, 0)).toBe(flat);
    expect(drawnSpace(ready, 1)).toBe(SPHERE);
    expect(drawnSpace(ready, 2)).toBe(flat);
    // The worker offers a layer for every model, the bare cells of one that declares none.
    expect(() => drawnSpace({ ...layeredOn(), spaces: [RING] }, 0)).toThrow(RangeError);
  });

  it("keeps the view for a layer of a like space and opens the space's own view for a layer of another", () => {
    const flat = cubic([SIDE, SIDE], ["slice"]);
    const smaller = cubic([2, SIDE], ["slice"]);
    const box = cubic([SIDE, SIDE, SIDE], ["volume3d", "slice"]);
    const ready = layeredOn(flat, smaller, box, SPHERE, flat);
    const held = {
      axes: [1, 0],
      cells: false,
      fixed: [1, 1],
      hiddenAgents: [0],
      layer: 0,
    } as const;
    expect(withLayer(held, 1, ready)).toEqual({ ...held, layer: 1 });
    expect(withLayer(held, FOUR, ready)).toEqual({ ...held, layer: FOUR });
    expect(withLayer(held, 2, ready)).toEqual({
      ...held,
      axes: [0, 1],
      fixed: [],
      layer: 2,
      world: BOX,
    });
    const sphere = withLayer(held, FOUR - 1, ready);
    expect(sphere.world?.mode).toBe("globe");
    // Back on the lattice, the globe gives way to the slice.
    expect(withLayer(sphere, 0, ready).world).toBeUndefined();
  });

  it("holds every axis a box does not draw", () => {
    expect(heldAxes(FOUR, [0, 2, FOUR - 1])).toEqual([1]);
    expect(heldAxes(FOUR - 1, [0, 1, 2])).toEqual([]);
  });

  it("zooms a pinch by the ratio of the spreads, one step per zoom factor", () => {
    expect(pinchSteps(SPREAD, SPREAD * ZOOM_STEP)).toBeCloseTo(1, DIGITS);
    expect(pinchSteps(SPREAD * ZOOM_STEP, SPREAD)).toBeCloseTo(-1, DIGITS);
    expect(pinchSteps(0, SPREAD)).toBe(0);
  });

  it("finds the mark under the pointer, and the nearer of two in line", () => {
    const camera = { distance: 2, pitch: 0, target: [0, 0, 0] as const, yaw: 0 };
    const matrix = viewProjection(camera, 1);
    const layer = marks([
      [0, 0, -FAR],
      [0, 0, FAR],
      [FAR, FAR, 0],
    ]);
    const place = (index: number): [number, number, number] => [
      layer.x[index] ?? 0,
      layer.y[index] ?? 0,
      layer.z[index] ?? 0,
    ];
    const pointer = { height: PICTURE, width: PICTURE, x: 0, y: 0 };
    expect(agentUnderPointer([{ marks: layer, place }], matrix, pointer, PICK_RADIUS)?.index).toBe(
      1,
    );
    expect(
      agentUnderPointer(
        [{ marks: layer, place }],
        matrix,
        { ...pointer, x: -FAR, y: -FAR },
        PICK_RADIUS,
      ),
    ).toBeUndefined();
  });

  it("reads a cell, orbital body, or agent as one line", () => {
    const cell = cellReadout({
      cell: INSPECTED_CELL,
      centre: [1, 2, FRACTION],
      entry: 0,
      space: 0,
      type: "inspection",
      values: [{ kind: "cell", label: "Alive", value: 1 }],
    });
    expect(readoutText(cell)).toBe("Cell 12 at (1, 2, 0.250): Alive 1");
    const bare = cellReadout({
      cell: INSPECTED_CELL,
      centre: [1, 2, FRACTION],
      entry: 0,
      space: 0,
      type: "inspection",
      values: [],
    });
    expect(readoutText(bare)).toBe("Cell 12 at (1, 2, 0.250)");
    const empty = cellReadout({
      cell: INSPECTED_CELL,
      centre: [1, 2, FRACTION],
      entry: 0,
      space: 0,
      type: "inspection",
      values: [{ kind: "boid", label: "Horizontal velocity", value: undefined }],
    });
    expect(readoutText(empty)).toBe("Cell 12 at (1, 2, 0.250): Horizontal velocity No boid here");
    expect(
      readoutText({ index: 0, kind: "agent", layer: "Boids", position: [FRACTION, 0, 1] }),
    ).toBe("Boids 1 at (0.250, 0, 1)");
    expect(
      readoutText({
        alert: FAR,
        bodyKind: "rockyDead",
        kind: "body",
        name: "Quin",
        population: 0,
        position: [1, 0, 0],
        tempK: QUIN_TEMP,
      }),
    ).toContain("Quin (rockyDead)");
  });

  it("summarises what the view shows for a screen reader", () => {
    const text = worldSummary({
      agents: [
        { shown: 2, spec: { colour: { by: "class", class: 0 }, kind: "o", label: "Organisms" } },
      ],
      axes: [0, 1, 2],
      camera: { ...defaultCamera("globe"), yaw: 0 },
      drawn: PLANET_CELLS,
      layer: { high: 1, label: "Height", low: 0 },
      mode: "globe",
      size: [PLANET_CELLS],
    });
    expect(text).toBe(
      "Globe of 362 cells, 362 drawn. Height from 0 to 1. Agents: 2 organisms. Viewed from the front, 26 degrees above, at distance 3.2.",
    );
    expect(
      worldSummary({
        agents: [],
        axes: [0, 1, 2],
        camera: defaultCamera("orbital"),
        drawn: BODY_COUNT,
        layer: { high: 1, label: "Water", low: 0 },
        mode: "orbital",
        size: [BODY_COUNT],
      }),
    ).toContain("Orbital view of Eta Leporis, 12 bodies.");
    expect(
      worldSummary({
        agents: [],
        axes: [0, 1, 2],
        camera: defaultCamera("topopolis"),
        drawn: SEGMENT_CELLS,
        layer: { high: 1, label: "Water", low: 0 },
        mode: "topopolis",
        segment: VIEWED_SEGMENT,
        size: [SEGMENT_CELLS],
      }),
    ).toContain("Topopolis segment 42, 384 cells drawn.");
    expect(
      worldSummary({
        agents: [],
        axes: [0, 1, 2],
        camera: defaultCamera("globe"),
        drawn: PLANET_CELLS,
        layer: undefined,
        mode: "globe",
        size: [PLANET_CELLS],
      }),
    ).toContain("Globe of 362 cells, 362 drawn. No layer shows the cells.");
  });
});
