import { describe, expect, it } from "vitest";
import type { AgentMarks, StrokeMarks } from "@mearman/motes/web";
import type { AgentLayerSpec } from "@mearman/motes-wasm";
import {
  agentSwatch,
  channels,
  cssColour,
  markAt,
  markGroups,
  markRadii,
  MARK_RADIUS_MAX,
  MARK_RADIUS_MIN,
  marksByColour,
  radiusOf,
} from "../src/agent-drawing.ts";
import {
  agentEncoding,
  agentLayerState,
  agentSummary,
  overlayLabel,
} from "../src/agent-summary.ts";

const RATIO = 2;
const LARGE_CELL = 100;
const SMALL_CELL = 1;
const MEDIUM_CELL = 10;
const SHARE = 0.45;
const RED = 0xff_00_00;
const BLUE = 0x00_00_ff;
const TOTAL = 5;
const HALF = 0.5;
const UNIT = { ratio: 1, x: 1, y: 1 };
const SCALE = 10;
const THREE = 3;
const BYTE = 0xff;

/**
 * Marks from their positions and optional extras.
 * @param count - How many.
 * @param extras - Colours, sizes and a heading.
 * @returns The marks.
 */
function marks(count: number, extras: Partial<AgentMarks>): AgentMarks {
  return {
    colour: new Uint32Array(count),
    dx: new Float32Array(0),
    dy: new Float32Array(0),
    dz: new Float32Array(0),
    size: new Float32Array(0),
    total: TOTAL,
    x: Float32Array.from({ length: count }, (_, index) => index),
    y: Float32Array.from({ length: count }, (_, index) => index),
    z: new Float32Array(0),
    ...extras,
  };
}

const BOIDS: AgentLayerSpec = {
  colour: { by: "class", class: 0 },
  heading: ["vx", "vy"],
  kind: "boid",
  label: "Boids",
};

describe("mark sizes", () => {
  it("keeps marks between the smallest and largest radius whatever the cell size", () => {
    expect(markRadii(LARGE_CELL, RATIO).large).toBe(MARK_RADIUS_MAX * RATIO);
    expect(markRadii(SMALL_CELL, RATIO).large).toBe(MARK_RADIUS_MIN * RATIO);
    expect(markRadii(MEDIUM_CELL, 1).large).toBeCloseTo(MEDIUM_CELL * SHARE);
    const radii = markRadii(LARGE_CELL, 1);
    expect(radii.small).toBeLessThan(radii.large);
    expect(radii.small).toBeGreaterThanOrEqual(MARK_RADIUS_MIN);
  });

  it("draws an unsized layer small and interpolates a sized one", () => {
    const radii = { large: SCALE, small: 2 };
    expect(radiusOf(marks(1, {}), 0, radii)).toBe(2);
    const sized = marks(2, { size: Float32Array.from([0, HALF]) });
    expect(radiusOf(sized, 0, radii)).toBe(2);
    expect(radiusOf(sized, 1, radii)).toBe((2 + SCALE) / 2);
  });
});

describe("mark geometry", () => {
  it("scales positions to the canvas and keeps a dot without a heading", () => {
    const mark = markAt(marks(2, {}), 1, { ratio: 1, x: SCALE, y: SCALE }, { large: 1, small: 1 });
    expect(mark).toEqual({ dx: 0, dy: 0, radius: 1, x: SCALE, y: SCALE });
  });

  it("carries a heading when the layer has one", () => {
    const headed = marks(1, { dx: Float32Array.from([1]), dy: Float32Array.from([0]) });
    expect(markAt(headed, 0, UNIT, { large: 1, small: 1 })).toMatchObject({ dx: 1, dy: 0 });
    expect(() => markAt(headed, 1, UNIT, { large: 1, small: 1 })).toThrow(RangeError);
  });
});

describe("mark groups", () => {
  it("groups each layer's marks by colour in drawing order", () => {
    const groups = markGroups(
      [marks(THREE, { colour: Uint32Array.from([RED, BLUE, RED]) }), marks(1, {})],
      UNIT,
      { large: 1, small: 1 },
    );
    expect(
      groups.map(({ colour, marks: grouped }) => [colour, grouped.map((mark) => mark.x)]),
    ).toEqual([
      ["#ff0000", [0, 2]],
      ["#0000ff", [1]],
      ["#000000", [0]],
    ]);
  });
});

describe("colours", () => {
  it("groups marks by colour so each colour is filled once", () => {
    const grouped = marksByColour(marks(THREE, { colour: Uint32Array.from([RED, BLUE, RED]) }));
    expect([...grouped.entries()]).toEqual([
      [RED, [0, 2]],
      [BLUE, [1]],
    ]);
  });

  it("writes packed colours as CSS and reads their channels", () => {
    expect(cssColour(BLUE)).toBe("#0000ff");
    expect(channels(RED)).toEqual([BYTE, 0, 0]);
  });

  it("gives a class one colour and a ranged field a gradient", () => {
    expect(agentSwatch(BOIDS)).toMatch(/^#[0-9a-f]{6}$/u);
    expect(
      agentSwatch({
        ...BOIDS,
        colour: { by: "field", field: "e", palette: "sequential", range: "auto" },
      }),
    ).toMatch(/^linear-gradient/u);
  });
});

/** A drawing with no strokes, and one of three strokes of which two lines are shown. */
const NO_STROKES: StrokeMarks = {
  colour: new Uint32Array(0),
  total: 0,
  width: new Float32Array(0),
  x0: new Float32Array(0),
  x1: new Float32Array(0),
  y0: new Float32Array(0),
  y1: new Float32Array(0),
  z0: new Float32Array(0),
  z1: new Float32Array(0),
};
const TWO_STROKES: StrokeMarks = {
  ...NO_STROKES,
  colour: Uint32Array.of(0, 0),
  total: 3,
  width: Float32Array.of(1, 1),
  x0: Float32Array.of(0, 1),
  x1: Float32Array.of(1, 2),
  y0: Float32Array.of(0, 0),
  y1: Float32Array.of(0, 0),
};

describe("words for agents", () => {
  it("tells a layer that was switched off from one of another tier, and both from one not drawn yet", () => {
    const view = { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [1], layer: 0 } as const;
    const drawn = marks(2, {});
    const frame = { agents: [{ index: 0, marks: drawn }], view };
    expect([0, 1, 2].map((index) => agentLayerState(frame, index))).toEqual([
      drawn,
      "hidden",
      "another tier",
    ]);
    expect(agentLayerState(undefined, 0)).toBeUndefined();
  });

  it("says how a layer encodes its motes and how many are shown", () => {
    expect(agentEncoding(BOIDS)).toBe("pointing where each heads");
    expect(agentSummary(BOIDS, marks(2, {}), "Water")).toBe(
      "2 of 5 shown, pointing where each heads",
    );
    expect(agentSummary(BOIDS, "hidden", "Water")).toBe("hidden");
    expect(agentSummary(BOIDS, "another tier", "Water")).toBe("on another tier than Water");
    expect(agentSummary(BOIDS, undefined, "Water")).toBe("");
    expect(overlayLabel([BOIDS], [{ index: 0, marks: marks(2, {}) }], NO_STROKES)).toBe(
      "Boids: 2 of 5 shown.",
    );
    expect(overlayLabel([BOIDS], [], NO_STROKES)).toBe("No agents drawn.");
    expect(overlayLabel([], [], TWO_STROKES)).toBe(
      "No agents drawn. Drawing: 2 lines shown from 3 strokes.",
    );
    expect(() => overlayLabel([], [{ index: 0, marks: marks(1, {}) }], NO_STROKES)).toThrow(
      RangeError,
    );
  });
});
