import { describe, expect, it } from "vitest";
import { f64, model, spawn } from "@mearman/motes-wasm/model";
import type { AgentLayerSpec, ModelWorld } from "@mearman/motes-wasm";
import { agentProjection, agentVolumeProjection, projectAgents } from "../src/web/agents.ts";
import { axisSizes, defaultSlice, sliceLayout } from "../src/web/slice.ts";
import { spaceShape, viewModes, volumeLayout } from "../src/web/volume.ts";

/** Each axis of the probe's space is six long and cut into bins of one and a half, so it has four bins. */
const EXTENT = 6;
const BIN = 1.5;
const BINS = 4;
/** A space whose extent is not a whole number of bins: the last of its five bins is a fifth as wide. */
const UNEVEN_EXTENT = 6.3;
const UNEVEN_BINS = 5;
const MOST_DIMENSIONS = 4;
const THREE_DIMENSIONS = 3;
const HALF = 0.5;
/** How far across its bin each coordinate of a probe mote lies, so none is on a bin's edge. */
const FIRST_SHARE = 0.2;
const SECOND_SHARE = 0.6;
/** Where the two probe motes stand: the bin of each coordinate, and the share of the way across it. */
const FIRST = [0, BINS - 1, 1, BINS - 1].map((bin) => (bin + FIRST_SHARE) * BIN);
const SECOND = [2, 1, 0, 2].map((bin) => (bin + SECOND_SHARE) * BIN);
const SEED = 7;
const DOTS: AgentLayerSpec = { colour: { by: "class", class: 1 }, kind: "dot", label: "Dots" };
/** Float32 marks hold a coordinate over a bin to about seven digits. */
const DIGITS = 5;

/**
 * A model world on a continuous space of some dimensions with two motes at known points.
 * @param dimensions - The number of axes.
 * @param extent - The length of every axis.
 * @returns The world.
 */
function continuousWorld(dimensions: number, extent = EXTENT): ModelWorld {
  const probe = model("probe");
  const count = probe.integer("dimensions", { initial: 1, max: MOST_DIMENSIONS, min: 1 });
  probe.continuous(count, extent, BIN);
  const dot = probe.agents("dot", { energy: f64(0) });
  probe.setup(1, () => {
    spawn(dot, {}, FIRST.slice(0, count.value));
    spawn(dot, {}, SECOND.slice(0, count.value));
  });
  probe.agentLayer(dot, "Dots", { class: 1 });

  return probe.build(SEED, { dimensions });
}

/**
 * An entry of a list the test indexes within its length.
 * @param list - The list.
 * @param index - The index.
 * @returns The entry.
 */
function entry(list: readonly number[], index: number): number {
  const found = list[index];
  if (found === undefined) {
    throw new RangeError(`no entry ${String(index)}`);
  }

  return found;
}

const DIMENSIONS = [1, 2, THREE_DIMENSIONS, MOST_DIMENSIONS];

describe("a continuous space in the viewer", () => {
  it.each(DIMENSIONS)("in %i dimensions has one axis of bins per dimension", (dimensions) => {
    using world = continuousWorld(dimensions);
    expect(axisSizes(world)).toEqual(Array.from({ length: dimensions }, () => BINS));
  });

  it("counts a narrow last bin as the engine does", () => {
    using world = continuousWorld(2, UNEVEN_EXTENT);
    expect(axisSizes(world)).toEqual([UNEVEN_BINS, UNEVEN_BINS]);
    expect(world.space().cellCount).toBe(UNEVEN_BINS * UNEVEN_BINS);
  });

  it.each(DIMENSIONS)(
    "in %i dimensions is offered the slice and the boxes of a lattice of as many axes, never a globe",
    (dimensions) => {
      using world = continuousWorld(dimensions);
      const modes = viewModes(spaceShape(world));
      expect(modes).not.toContain("globe");
      expect(modes.at(-1)).toBe("slice");
      expect(modes.includes("volume3d")).toBe(dimensions >= THREE_DIMENSIONS);
      expect(modes.includes("volume4d")).toBe(dimensions >= MOST_DIMENSIONS);
    },
  );

  it.each(DIMENSIONS)(
    "in %i dimensions slices into bins, each pixel the engine's bin of a point inside it",
    (dimensions) => {
      using world = continuousWorld(dimensions);
      const choice = defaultSlice(world);
      const layout = sliceLayout(world, choice);
      const drawn = dimensions === 1 ? [0] : choice.axes;
      expect(layout.width * layout.height).toBe(dimensions === 1 ? BINS : BINS * BINS);
      for (const [pixel, cell] of layout.cells.entries()) {
        const column = pixel % layout.width;
        const row = Math.floor(pixel / layout.width);
        const point = Array.from({ length: dimensions }, (_, axis) => {
          const index =
            axis === drawn[0] ? column : axis === drawn[1] ? row : entry(choice.fixed, axis);

          return (index + HALF) * BIN;
        });
        expect(cell).toBe(world.cellContaining(point));
      }
    },
  );

  it.each(DIMENSIONS)(
    "in %i dimensions draws a mote at its own coordinates over the bins, in bin units",
    (dimensions) => {
      using world = continuousWorld(dimensions);
      // A cut through the bins holding the first mote, so it is shown on every slice.
      const fixed = FIRST.slice(0, dimensions).map((value) => Math.floor(value / BIN));
      const choice = { axes: [0, Math.min(1, dimensions - 1)] as const, fixed };
      const layout = sliceLayout(world, choice);
      const marks = projectAgents(world.agentData(0), DOTS, agentProjection(world, layout, choice));
      expect(marks.total).toBe(2);
      const across = entry(FIRST, 0);
      expect(marks.x[0]).toBeCloseTo(across / BIN, DIGITS);
      if (dimensions > 1) {
        expect(marks.y[0]).toBeCloseTo(entry(FIRST, 1) / BIN, DIGITS);
      }
    },
  );

  it("draws a box of bins in three dimensions with every mote at its own coordinates", () => {
    using world = continuousWorld(THREE_DIMENSIONS);
    const axes = [0, 1, 2] as const;
    const layout = volumeLayout(world, axes, [0, 0, 0]);
    expect(layout.size).toEqual([BINS, BINS, BINS]);
    const marks = projectAgents(
      world.agentData(0),
      DOTS,
      agentVolumeProjection(world, layout, axes),
    );
    expect(Array.from(marks.x)).toEqual([
      expect.closeTo(entry(FIRST, 0) / BIN, DIGITS),
      expect.closeTo(entry(SECOND, 0) / BIN, DIGITS),
    ]);
    expect(marks.z[1]).toBeCloseTo(entry(SECOND, 2) / BIN, DIGITS);
  });
});
