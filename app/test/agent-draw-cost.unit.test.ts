import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentMarks } from "@mearman/motes/web";
import { drawMarkGroups, markGroups, markRadii } from "../src/agent-drawing.ts";
import type { MarkCanvas, MarkContext, MarkStyle } from "../src/agent-drawing.ts";

/** The agents the overlay must draw without a cost per agent beyond tracing them. */
const AGENTS = 10_000;
/** The count the larger one is compared with, to show the draw calls do not move with it. */
const FEW_AGENTS = 100;
/** The halo's stroke and the outline's stroke, which every pass makes once over the path of all marks. */
const STROKES_PER_PASS = 2;
/** Each mark is traced into its colour group's path, which its fill uses, and into the path of every mark, which both strokes use. */
const TRACES_PER_MARK = 2;
/** The path operations that trace a dot: `moveTo` and `arc`. */
const DOT_OPERATIONS = 2;
/** The path operations that trace an arrow: `moveTo`, two `lineTo` and `closePath`. */
const ARROW_OPERATIONS = 4;
/** The colours of the first and the second layer drawn together. */
const FIRST_LAYER_COLOURS = 3;
const SECOND_LAYER_COLOURS = 4;
const COLOURS = [FIRST_LAYER_COLOURS, SECOND_LAYER_COLOURS];
const UNIT: MarkStyle = { halo: "#fff", left: 0, outline: "#000", ratio: 1, top: 0 };
const SCALE = { ratio: 1, x: 1, y: 1 };
const CELL = 10;

/** Counts the path operations of every path made while it is installed as `Path2D`. */
class RecordingPath {
  static operations = 0;

  moveTo(): void {
    RecordingPath.operations += 1;
  }

  lineTo(): void {
    RecordingPath.operations += 1;
  }

  arc(): void {
    RecordingPath.operations += 1;
  }

  closePath(): void {
    RecordingPath.operations += 1;
  }
}

/** A canvas context that keeps the name of each draw call made on it. */
class RecordingContext implements MarkContext {
  readonly drawn: string[] = [];

  fillStyle = "";

  lineJoin: CanvasLineJoin = "miter";

  lineWidth = 1;

  strokeStyle = "";

  fill(): void {
    this.drawn.push("fill");
  }

  restore(): void {
    // A state change, not a draw call.
  }

  save(): void {
    // A state change, not a draw call.
  }

  stroke(): void {
    this.drawn.push("stroke");
  }

  translate(): void {
    // A state change, not a draw call.
  }
}

/**
 * One layer's marks: every colour in turn, and a heading on each when asked.
 * @param count - The marks.
 * @param colours - How many colours they use.
 * @param headed - Whether each mark has a heading, which draws an arrow instead of a dot.
 * @returns The marks.
 */
function layer(count: number, colours: number, headed: boolean): AgentMarks {
  return {
    colour: Uint32Array.from({ length: count }, (_, index) => index % colours),
    dx: headed ? new Float32Array(count).fill(1) : new Float32Array(0),
    dy: new Float32Array(headed ? count : 0),
    dz: new Float32Array(0),
    size: new Float32Array(0),
    total: count,
    x: Float32Array.from({ length: count }, (_, index) => index),
    y: Float32Array.from({ length: count }, (_, index) => index),
    z: new Float32Array(0),
  };
}

/**
 * Draws agents of the given layers as the overlay does and counts the work.
 * @param total - How many agents in all, split evenly between the layers.
 * @param headed - Whether the marks are arrows.
 * @returns The draw calls made, the path operations performed and the colour groups drawn.
 */
function pass(
  total: number,
  headed: boolean,
): { calls: string[]; groups: number; operations: number } {
  const layers = COLOURS.map((colours) => layer(total / COLOURS.length, colours, headed));
  const groups = markGroups(layers, SCALE, markRadii(CELL, 1));
  const context = new RecordingContext();
  const canvas: MarkCanvas = { getContext: () => context };
  RecordingPath.operations = 0;
  vi.stubGlobal("Path2D", RecordingPath);
  drawMarkGroups(canvas, groups, UNIT);

  return { calls: context.drawn, groups: groups.length, operations: RecordingPath.operations };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the cost of drawing agents", () => {
  it("makes one draw call per colour group and two strokes, however many agents there are", () => {
    const groups = COLOURS.reduce((sum, colours) => sum + colours, 0);
    const few = pass(FEW_AGENTS, false);
    const many = pass(AGENTS, false);
    expect(few.groups).toBe(groups);
    expect(many.groups).toBe(groups);
    expect(many.calls).toHaveLength(groups + STROKES_PER_PASS);
    expect(few.calls).toHaveLength(groups + STROKES_PER_PASS);
    expect(many.calls.filter((call) => call === "stroke")).toHaveLength(STROKES_PER_PASS);
    expect(many.calls.filter((call) => call === "fill")).toHaveLength(groups);
  });

  it("traces each dot with a fixed number of path operations, so the operations grow with the agents alone", () => {
    expect(pass(AGENTS, false).operations).toBe(AGENTS * TRACES_PER_MARK * DOT_OPERATIONS);
    expect(pass(FEW_AGENTS, false).operations).toBe(FEW_AGENTS * TRACES_PER_MARK * DOT_OPERATIONS);
  });

  it("traces each arrow with a fixed number of path operations and the same draw calls", () => {
    const arrows = pass(AGENTS, true);
    expect(arrows.operations).toBe(AGENTS * TRACES_PER_MARK * ARROW_OPERATIONS);
    expect(arrows.calls).toHaveLength(arrows.groups + STROKES_PER_PASS);
  });
});
