import { describe, expect, it } from "vitest";
import { defaultCamera, viewProjection, ZOOM_STEP } from "@mearman/motes/web";
import type { AgentMarks, ReadyResponse, WorldView } from "@mearman/motes/web";
import {
  agentUnderPointer,
  axisName,
  cellReadout,
  fitWorldView,
  heldAxes,
  modeLabel,
  openingView,
  pinchSteps,
  readoutText,
  worldSummary,
} from "../src/components/world-view/view-model.ts";

const SIDE = 5;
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

function ready(
  axisSizes: readonly number[],
  modes: ReadyResponse["modes"],
  topopolis?: ReadyResponse["topopolis"],
): ReadyResponse {
  return {
    agentLayers: [],
    axisSizes,
    globe: undefined,
    layers: [],
    modes,
    // The fit of a view reads the axis sizes and the modes, never the kind itself.
    space: { axes: axisSizes.map((size) => ({ size, wrap: true })), kind: "cubic" },
    ...(topopolis === undefined ? {} : { topopolis }),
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
    const cube = ready([SIDE, SIDE, SIDE], ["volume3d", "slice"]);
    expect(fitWorldView(BOX, cube, true)?.mode).toBe("volume3d");
    expect(fitWorldView(BOX, cube, false)).toBeUndefined();
    expect(fitWorldView({ ...BOX, mode: "globe" }, cube, true)).toBeUndefined();
    expect(fitWorldView(undefined, cube, true)).toBeUndefined();
    const sphere = ready([], ["globe", "slice"]);
    expect(fitWorldView({ ...BOX, mode: "globe" }, sphere, true)?.mode).toBe("globe");
    const hr = ready([TOPOPOLIS_SEGMENTS, 1, 1], ["orbital", "topopolis", "slice"], {
      dockSegments: [0],
      focusSegment: 0,
      segments: TOPOPOLIS_SEGMENTS,
    });
    expect(fitWorldView({ ...BOX, mode: "orbital" }, hr, true)?.mode).toBe("orbital");
    expect(fitWorldView({ ...BOX, mode: "topopolis" }, hr, true)?.mode).toBe("topopolis");
    expect(fitWorldView({ ...BOX, mode: "orbital" }, hr, false)).toBeUndefined();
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
      openingView(held, ready([SIDE, SIDE, SIDE, SIDE], ["volume4d", "volume3d", "slice"])),
    ).toEqual({
      ...held,
      axes: [0, 1],
      fixed: [],
      world: { ...BOX, camera: defaultCamera("volume4d"), mode: "volume4d" },
    });
    expect(openingView({ ...held, world: BOX }, ready([SIDE], ["slice"]))).toEqual({
      ...held,
      axes: [0, 1],
      fixed: [],
      world: undefined,
    });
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
      type: "inspection",
      values: [{ kind: "cell", label: "Alive", value: 1 }],
    });
    expect(readoutText(cell)).toBe("Cell 12 at (1, 2, 0.250): Alive 1");
    const empty = cellReadout({
      cell: INSPECTED_CELL,
      centre: [1, 2, FRACTION],
      entry: 0,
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
  });
});
