import { describe, expect, it } from "vitest";
import * as api from "@mearman/motes-wasm/model";
import type { ModelWorld } from "@mearman/motes-wasm";
import type { DrawnSpace, ViewMode, ViewSelection } from "@mearman/motes/web";
import { budgetFor } from "../../test/support/test-budget.ts";
import { framed, readyIn, SEED, staged, VIEWED_SEGMENT, viewOf } from "./support/runner-stage.ts";
import { CASES, LARGE, MEDIUM, MS_PER_WORLD, RANGE, SEGMENT, STAR } from "./support/tier-spaces.ts";

// Every cell and every mote of every tier of a model is in some picture the viewer offers, whichever layers the model declares, however its tiers are arranged and in every mode.

/** What stands on a tier: patches, free motes or both, and which of them a layer draws. Motes are drawn by an agent layer (`layered`), by a cell layer of a field of theirs alone (`valued`) or by none (`undrawn`). */
interface Population {
  readonly name: string;
  readonly patches: "bare" | "layered" | "none";
  readonly motes: "layered" | "none" | "undrawn" | "valued";
}

const LAYERED: Population = { motes: "layered", name: "a layer of each", patches: "layered" };
const POPULATIONS: readonly Population[] = [
  { motes: "none", name: "patches no layer draws", patches: "bare" },
  { motes: "undrawn", name: "patches and agents no layer draws", patches: "bare" },
  { motes: "undrawn", name: "agents alone, which no layer draws", patches: "none" },
  { motes: "valued", name: "agents a cell layer alone draws", patches: "none" },
  { motes: "layered", name: "agents with a layer over patches without one", patches: "bare" },
  LAYERED,
];

/** The cells of a segment of a ring or window coarser than the usual one. */
const COARSE = { axial: 1, circ: 1, shells: 1 };
/** The segments of a ring a window simulates some of. */
const RING_SEGMENTS = 6;

/** The motes that stand on a tier, on cells of their own. */
const STANDING = 3;

/**
 * Puts a population on a tier.
 * @param m - The model.
 * @param tier - The tier.
 * @param population - What stands on it and which of it is drawn.
 */
function populate(m: api.Model, tier: api.Tier, population: Population): void {
  if (population.patches !== "none") {
    const patch = tier.patches(`${tier.name}patch`, { mark: api.f64(1) });
    if (population.patches === "layered") {
      m.layer(patch.mark, `Ground of ${tier.name}`, "sequential", RANGE);
    }
  }
  if (population.motes === "none") {
    return;
  }
  const mote = tier.agents(`${tier.name}mote`, { number: api.f64(0) });
  tier.setup(1, () => {
    for (let cell = 0; cell < STANDING; cell++) {
      api.spawn(mote, { number: cell }, api.centreOf(cell));
    }
  });
  if (population.motes === "valued") {
    m.layer(mote.number, `Numbers of ${tier.name}`, "sequential", RANGE);
  }
  if (population.motes === "layered") {
    m.agentLayer(mote, `Motes of ${tier.name}`, { class: 1 });
  }
}

/** The axes of a lattice or a continuous space each mode draws; it cuts through the others at the coordinates a view holds. */
const DRAWN_AXES: Readonly<Partial<Record<ViewMode, number>>> = {
  slice: 2,
  volume3d: 3,
  volume4d: 3,
};

/**
 * Every view that shows a part of a picture: a ring's segments, or the cuts through a space of more axes than the mode draws.
 * @param space - The space of the picture.
 * @param layer - The layer.
 * @param mode - The mode.
 * @returns The views, which together show the whole of the space.
 */
function viewsOf(space: DrawnSpace, layer: number, mode: ViewMode): readonly ViewSelection[] {
  const view = viewOf(layer, mode);
  if (space.topopolis !== undefined && mode !== "orbital") {
    return Array.from({ length: space.topopolis.segments }, (_, segment) => ({ ...view, segment }));
  }
  if (space.space.kind !== "cubic" && space.space.kind !== "continuous") {
    return [view];
  }
  const drawn = DRAWN_AXES[mode] ?? 0;
  const places = space.axisSizes.reduce<readonly (readonly number[])[]>(
    (held, size, axis) =>
      held.flatMap((fixed) =>
        Array.from({ length: axis < drawn ? 1 : size }, (_, place) => [...fixed, place]),
      ),
    [[]],
  );

  return places.map((fixed) => ({ ...view, fixed }));
}

/**
 * Checks that every picture shows what stands on its tier, and that together they show every mote and every cell of every tier of a world.
 * @param build - Builds the world.
 */
async function expectAllSeen(build: (seed: number) => ModelWorld): Promise<void> {
  using world = build(SEED);
  const stage = await staged(build);
  const ready = readyIn(stage);
  const seen = new Set<number>();
  const bodies = new Set<string>();
  for (const [layer, info] of ready.layers.entries()) {
    const space = ready.spaces[info.space];
    if (space === undefined) {
      throw new Error(`${info.label} is drawn on no space`);
    }
    const numbers = new Set<number>();
    for (const mode of space.modes) {
      const frames = viewsOf(space, layer, mode).map((view) => framed(stage, view));
      for (const value of frames.flatMap(({ values }) => [...values])) {
        if (Number.isFinite(value)) {
          numbers.add(value);
        }
      }
      const names = frames.flatMap(({ orbital }) => orbital?.bodies ?? []).map(({ name }) => name);
      for (const name of names) {
        bodies.add(name);
      }
      for (const [index, { kind, label }] of world.agentLayers.entries()) {
        const marks = frames.flatMap(({ agents }) =>
          agents.filter((entry) => entry.index === index),
        );
        const shown = marks.reduce((sum, entry) => sum + entry.marks.x.length, 0);
        // Every frame that has the layer counts what it shows against all the layer's motes.
        expect(new Set(marks.map((entry) => entry.marks.total)), label).toEqual(
          new Set(marks.length === 0 ? [] : [STANDING]),
        );
        const tier = world.tierView(kind);
        const system = tier.ring !== undefined && tier.ring !== tier;
        const own = JSON.stringify(tier.space().spaceKind) === JSON.stringify(space.space);
        const standsHere = own && (!space.modes.includes("topopolis") || mode !== "orbital");
        if (standsHere) {
          expect(shown, `${label} in the ${mode} of ${info.label}`).toBe(STANDING);
        }
        if (shown > 0) {
          expect(shown, `${label} in the ${mode} of ${info.label}`).toBeLessThanOrEqual(STANDING);
          expect(own || (system && mode === "orbital"), `${label} in the ${mode}`).toBe(true);
        }
        if (shown === STANDING) {
          seen.add(index);
        }
      }
    }
    if (info.label.startsWith("Numbers")) {
      // Motes in cells one cell of the picture shows are drawn as their mean, which is the middle one's number.
      expect([[0, 1, 2], [1]]).toContainEqual([...numbers].toSorted((a, b) => a - b));
    }
  }
  expect([...seen].toSorted((a, b) => a - b)).toEqual([...world.agentLayers.keys()]);
  const unseen = world.tierViews().filter((view) => {
    const { spaceKind } = view.space();

    return spaceKind.kind === "orbitalSystem"
      ? !bodies.has(spaceKind.starName)
      : !ready.spaces.some(({ space }) => JSON.stringify(space) === JSON.stringify(spaceKind));
  });
  expect(unseen.map(({ name }) => name)).toEqual([]);
  // A page tells the pictures apart by their names.
  expect(new Set(ready.layers.map(({ label }) => label)).size).toBe(ready.layers.length);
}

/**
 * Declares a star system about a ring.
 * @param sky - The star system's tier.
 * @param ring - The ring's tier.
 * @param star - The star's name.
 */
function about(sky: api.Tier, ring: api.Tier, star: string): void {
  sky.ringSystem({ bodies: [{ ...STAR, name: star }], ring, sectors: 2, spin: 0, star });
}

const TIMED = { timeout: budgetFor(1, MS_PER_WORLD) };

describe("every cell and every mote of every tier is seen", TIMED, () => {
  for (const { declare, name } of CASES) {
    for (const population of POPULATIONS) {
      it(`of ${name} with ${population.name}`, async () => {
        const m = api.model("alone");
        const tier = m.tier("only");
        declare(tier, LARGE, m);
        populate(m, tier, population);
        await expectAllSeen(m.build);
      });

      for (const first of [true, false]) {
        it(`of ${name} with ${population.name}, ${first ? "before" : "after"} a tier with a layer`, async () => {
          const m = api.model("beside");
          const [before, after] = [m.tier("before"), m.tier("after")];
          const [tier, other] = first ? [before, after] : [after, before];
          declare(tier, LARGE, m);
          // No other tier of a case has this space.
          other.torus([MEDIUM, MEDIUM + LARGE]);
          populate(m, tier, population);
          populate(m, other, LAYERED);
          await expectAllSeen(m.build);
        });
      }
    }
  }
});

describe("every mote of a star system and its ring is seen", TIMED, () => {
  for (const population of POPULATIONS) {
    for (const strand of [...POPULATIONS, undefined]) {
      it(`of a star system with ${population.name} about a ring with ${strand?.name ?? "nothing on it"}`, async () => {
        const m = api.model("system");
        const [sky, ring] = [m.tier("sky"), m.tier("ring")];
        about(sky, ring, "Sun");
        ring.topopolis(MEDIUM, SEGMENT.axial, SEGMENT.circ, SEGMENT.shells);
        populate(m, sky, population);
        if (strand !== undefined) {
          populate(m, ring, strand);
        }
        await expectAllSeen(m.build);
      });
    }

    it(`of two star systems about one ring, each with ${population.name}`, async () => {
      const m = api.model("two-systems");
      const [first, second, ring] = [m.tier("first"), m.tier("second"), m.tier("ring")];
      about(first, ring, "Sun");
      about(second, ring, "Moon");
      ring.topopolis(MEDIUM, SEGMENT.axial, SEGMENT.circ, SEGMENT.shells);
      for (const tier of [first, second, ring]) {
        populate(m, tier, population);
      }
      await expectAllSeen(m.build);
    });

    for (const [how, ringCells, windowCells] of [
      ["finer than", COARSE, SEGMENT],
      ["coarser than", SEGMENT, COARSE],
      ["as fine as", SEGMENT, SEGMENT],
    ] as const) {
      it(`of a ring and a window ${how} it, each with ${population.name}`, async () => {
        const m = api.model("window");
        const [sky, ring, window] = [m.tier("sky"), m.tier("ring"), m.tier("window")];
        about(sky, ring, "Sun");
        ring.topopolis(RING_SEGMENTS, ringCells.axial, ringCells.circ, ringCells.shells);
        window.topopolis(MEDIUM, windowCells.axial, windowCells.circ, windowCells.shells);
        for (const tier of [sky, ring, window]) {
          populate(m, tier, population);
        }
        m.projection({ ring, segment: (local) => local + 1, window });
        await expectAllSeen(m.build);
      });
    }
  }

  it("places a mote of the ring in the cells of the window's grid that show its own", async () => {
    const m = api.model("placed");
    const [ring, window] = [m.tier("ring"), m.tier("window")];
    ring.topopolis(RING_SEGMENTS, 1, SEGMENT.circ, 1);
    window.topopolis(MEDIUM, 2, 2 * SEGMENT.circ, 1);
    const patch = ring.patches("patch", { mark: api.f64(0) });
    const mote = ring.agents("mote", {});
    // The second of the cells round the segment.
    const cell = VIEWED_SEGMENT * SEGMENT.circ + 1;
    ring.setup(1, () => {
      for (const one of patch.all()) {
        one.set(patch.mark, api.cellIndex(one));
      }
      api.spawn(mote, {}, api.centreOf(cell));
    });
    m.layer(patch.mark, "Mark", "sequential", RANGE);
    m.projection({ ring, segment: (local) => local, window });
    const frame = framed(await staged(m.build), viewOf(0, "slice"));
    const [marks] = frame.agents.map((entry) => entry.marks);
    const [x, y] = [marks?.x[0], marks?.y[0]];
    if (x === undefined || y === undefined) {
      throw new Error("the mote is not drawn");
    }
    // The middle of the block of cells its own covers: the second pair of those round the segment, and all along it.
    expect([x, y].toSorted((a, b) => a - b)).toEqual([1, MEDIUM]);
    expect(frame.values[Math.floor(y) * frame.width + Math.floor(x)]).toBe(cell);
  });

  it("switches a star system's agents off in the orbital view with their layer", async () => {
    const m = api.model("switched");
    const [sky, ring] = [m.tier("sky"), m.tier("ring")];
    about(sky, ring, "Sun");
    ring.topopolis(MEDIUM, 1, 1, 1);
    populate(m, sky, LAYERED);
    populate(m, ring, LAYERED);
    const stage = await staged(m.build);
    const { layers } = readyIn(stage);
    const picture = layers.findIndex(({ label }) => label === "Ground of ring");
    const shown = (hiddenAgents: readonly number[]): readonly (readonly [number, number])[] =>
      framed(stage, { ...viewOf(picture, "orbital"), hiddenAgents }).agents.map(
        ({ index, marks }) => [index, marks.x.length] as const,
      );
    expect(shown([])).toEqual([
      [0, STANDING],
      [1, 0],
    ]);
    expect(shown([0])).toEqual([[1, 0]]);
  });
});
