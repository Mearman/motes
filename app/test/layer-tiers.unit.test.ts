import { describe, expect, it } from "vitest";
import * as api from "@mearman/motes-wasm/model";
import { listModels } from "@mearman/motes-wasm";
import type { ModelWorld } from "@mearman/motes-wasm";
import { parseTypeScript, printTypeScript } from "@mearman/motes/document";
import { sliceModel } from "@mearman/motes/web";
import type { FrameResponse, WorkerRequest } from "@mearman/motes/web";
import { withModelWorld } from "../src/catalogue.ts";
import { loadPrintedModel } from "../src/runtime/printed-model.ts";
import { categoricalColour } from "../../src/web/agents.ts";
import { budgetFor } from "../../test/support/test-budget.ts";
import {
  framed,
  inspected,
  readyIn,
  SEED,
  staged,
  VIEWED_SEGMENT,
  viewOf,
} from "./support/runner-stage.ts";
import type { Ready, Stage } from "./support/runner-stage.ts";
import {
  CASES,
  LARGE,
  MEDIUM,
  MS_PER_WORLD,
  RANGE,
  SEGMENT,
  SMALL,
  RING_CASES,
  STAR,
  SYSTEM_CASES,
} from "./support/tier-spaces.ts";
import type { Drawing, SpaceCase } from "./support/tier-spaces.ts";

// Every layer of a model is drawn on the space of its own tier, whatever the other tiers are, in whichever order they are declared and whichever is the larger.

/** What the marks of each tier's cells start from, so a value says which tier it was read from: a tier has fewer cells than this. */
const TIER_BASE = 1000;
const TICKS = 3;
const SEGMENT_CELLS = SEGMENT.axial * SEGMENT.circ * SEGMENT.shells;

type Mark = api.PatchKind<{ readonly mark: api.FieldSpec }>;

/** The sizes of the first and the second tier. */
const SIZES = [
  { how: "the second larger", sizes: [SMALL, LARGE] },
  { how: "the first larger", sizes: [LARGE, SMALL] },
  { how: "both of a size", sizes: [MEDIUM, MEDIUM] },
] as const;

/**
 * Fills the patches of a tier with marks that say which tier and which cell each is of.
 * @param tier - The tier.
 * @param index - Which of the model's layers its patches are shown by.
 * @param name - The kind's name.
 * @returns The kind.
 */
function marked(tier: api.Tier, index: number, name: string): Mark {
  const kind = tier.patches(name, { mark: api.f64(0) });
  tier.setup(index + 1, () => {
    for (const patch of kind.all()) {
      patch.set(kind.mark, TIER_BASE * (index + 1) + api.cellIndex(patch));
    }
  });

  return kind;
}

/**
 * A model of one tier a case, each with a patch kind marked by its cells and a layer of it, in order.
 * @param cases - Each tier's space and size.
 * @returns The model.
 */
function tieredModel(cases: readonly (readonly [SpaceCase, number])[]): api.Model {
  const m = api.model("tiers");
  cases.forEach(([{ declare }, size], index) => {
    const tier = m.tier(`tier${String(index)}`);
    declare(tier, size, m);
    const kind = marked(tier, index, `patch${String(index)}`);
    m.layer(kind.mark, `Layer ${String(index)}`, "sequential", RANGE);
  });

  return m;
}

/** The marks of cells, in cell order. */
function marksOf(index: number, first: number, count: number): number[] {
  return Array.from({ length: count }, (_, cell) => TIER_BASE * (index + 1) + first + cell);
}

/** What a frame is expected to show. */
interface Shown {
  /** The mode it is drawn in. */
  readonly drawing: Drawing;
  /** The layer's index. */
  readonly index: number;
  /** Whether the layer's tier is a ring. */
  readonly ring: boolean;
  /** The space of the layer's tier. */
  readonly space: ReturnType<ModelWorld["space"]>;
}

/**
 * Checks that a frame shows a layer's own tier, and that what the inspector reads of its picture is of that tier alone.
 * @param stage - The runner, whose last frame it is.
 * @param frame - The frame.
 * @param shown - What the frame shows.
 */
function expectOwnTier(stage: Stage, frame: FrameResponse, shown: Shown): void {
  const { drawing, index, ring, space } = shown;
  expect(frame.mode).toBe(drawing.mode);
  expect(frame.values).toHaveLength(frame.width * frame.height * frame.depth);
  const cells = marksOf(index, 0, space.cellCount);
  const values = [...frame.values];
  expect(cells).toEqual(expect.arrayContaining(values));
  if (drawing.whole) {
    expect(values.toSorted((a, b) => a - b)).toEqual(cells);
  }
  if (drawing.mode === "topopolis") {
    expect(values).toEqual(marksOf(index, VIEWED_SEGMENT * SEGMENT_CELLS, SEGMENT_CELLS));
  }
  for (const entry of new Set([0, Math.floor(values.length / 2), values.length - 1])) {
    const found = inspected(stage, entry);
    expect(found.values).toEqual([
      {
        kind: `patch${String(index)}`,
        label: `Layer ${String(index)}`,
        value: values[entry],
      },
    ]);
    if (!ring) {
      const { dimensions } = space;
      expect(TIER_BASE * (index + 1) + found.cell).toBe(values[entry]);
      expect(found.centre).toEqual(
        Array.from(space.centres.subarray(found.cell * dimensions, (found.cell + 1) * dimensions)),
      );
    }
  }
}

/**
 * The description of the space of a tier of a two-tier model, whose star systems declare their rings between the tiers.
 * @param world - The world.
 * @param cases - The tiers' spaces.
 * @param index - The tier's place among the cases.
 * @returns The space.
 */
function spaceOf(
  world: ModelWorld,
  cases: readonly SpaceCase[],
  index: number,
): ReturnType<ModelWorld["space"]> {
  const rings = cases.slice(0, index).filter((one) => SYSTEM_CASES.includes(one)).length;

  return world.tierSpace(index + rings);
}

describe(
  "a layer is drawn on the space of its own tier",
  { timeout: budgetFor(1, MS_PER_WORLD) },
  () => {
    for (const first of CASES) {
      for (const second of CASES) {
        for (const { how, sizes } of SIZES) {
          it(`of ${first.name} and ${second.name}, ${how}, in every mode`, async () => {
            const cases = [first, second];
            const m = tieredModel([
              [first, sizes[0]],
              [second, sizes[1]],
            ]);
            using world = m.build(SEED);
            const stage = await staged(m.build);
            expect(stage.opened.map(({ type }) => type)).toEqual(["ready", "frame"]);
            // From the first layer to the second and back, so nothing drawn of one tier is kept for the other.
            for (const index of [0, 1, 0]) {
              const spaceCase = cases[index];
              const layer = world.layers[index];
              if (spaceCase === undefined || layer === undefined) {
                throw new Error("the model has a layer for each tier");
              }
              const space = spaceOf(world, cases, index);
              const ring = RING_CASES.includes(spaceCase);
              for (const drawing of spaceCase.drawings) {
                const frame = framed(stage, viewOf(index, drawing.mode));
                expectOwnTier(stage, frame, { drawing, index, ring, space });
              }
              const { axisSizes, spaceKind } = space;
              const axes =
                spaceKind.kind === "continuous"
                  ? spaceKind.axes.length
                  : Math.max(1, axisSizes.length);
              const slice = sliceModel(world, layer, {
                axes: [0, Math.min(1, axes - 1)],
                fixed: Array.from({ length: axes }, () => 0),
                ...(ring ? { segment: VIEWED_SEGMENT } : {}),
              });
              expect(marksOf(index, 0, space.cellCount)).toEqual(
                expect.arrayContaining([...slice.values]),
              );
              expect(slice.values).toHaveLength(slice.width * slice.height);
            }
          });
        }
      }
    }
  },
);

/** The spaces whose tiers hold free motes that walk from cell to cell, each with the modes it is drawn in. */
const WALKED: readonly SpaceCase[] = CASES.filter((one) => !SYSTEM_CASES.includes(one));

/**
 * Adds to a tier a walker that draws as it steps to a neighbouring cell each tick, with an agent layer of it.
 * @param m - The model.
 * @param tier - The tier.
 * @param walkers - How many walkers start on the tier.
 * @returns The walkers' field that counts their steps.
 */
function walking(m: api.Model, tier: api.Tier, walkers: number): api.FieldRef {
  const walker = tier.agents(`walker${tier.name}`, { steps: api.f64(0) });
  tier.setup(walkers, () => {
    for (let each = 0; each < walkers; each++) {
      api.spawn(walker, {}, api.centreOf(0));
    }
  });
  tier.rule(`step${tier.name}`, walker, "sequential", (me) => {
    me.penDown();
    me.moveTo(api.centreOf(api.pick(api.neighboursOf(api.cellIndex(me)))));
    me.set(walker.steps, api.tick() + 1);
  });
  m.agentLayer(walker, `Walkers of ${tier.name}`, { class: walkers });

  return walker.steps;
}

/**
 * Adds to a tier walkers as `walking` does, and a cell layer of them.
 * @param m - The model.
 * @param tier - The tier.
 * @param walkers - How many walkers start on the tier.
 */
function walked(m: api.Model, tier: api.Tier, walkers: number): void {
  m.layer(walking(m, tier, walkers), `Steps of ${tier.name}`, "sequential", RANGE);
}

/** The size of each space the walkers walk. */
const SIZE = 3;

/**
 * How many motes the agent layers of frames show or, in a picture cut through its space, hold, leaving out a layer that shows none. A segment shows some of a ring's motes, which are counted over all of them.
 * @param frames - The frames.
 * @returns The motes counted for each layer, by its index.
 */
function walkersIn(frames: readonly FrameResponse[]): ReadonlyMap<number, number> {
  const counts = new Map<number, number>();
  for (const { agents, segmentFrame } of frames) {
    for (const { index, marks } of agents) {
      const count = segmentFrame === undefined ? marks.total : marks.x.length;
      if (count > 0) {
        counts.set(index, (counts.get(index) ?? 0) + count);
      }
    }
  }

  return counts;
}

describe(
  "free motes and strokes are drawn with the layers of their own tier",
  { timeout: budgetFor(1, MS_PER_WORLD) },
  () => {
    for (const first of WALKED) {
      for (const second of WALKED) {
        it(`of ${first.name} and ${second.name}`, async () => {
          const m = api.model("walks");
          [first, second].forEach(({ declare }, index) => {
            const tier = m.tier(`tier${String(index)}`);
            declare(tier, SIZE, m);
            tier.patches(`patch${String(index)}`, { mark: api.f64(0) });
            walked(m, tier, index + 1);
          });
          const stage = await staged(m.build, TICKS);
          [first, second, first].forEach((spaceCase, turn) => {
            const layer = turn % 2;
            const ring = RING_CASES.includes(spaceCase);
            for (const { mode, whole } of spaceCase.drawings) {
              const frame = framed(stage, viewOf(layer, mode));
              expect(frame.mode).toBe(mode);
              // A frame of a ring holds the motes of one segment, so its walkers are counted over all of them.
              const frames = ring
                ? Array.from({ length: SIZE + 1 }, (_, segment) =>
                    framed(stage, { ...viewOf(layer, mode), segment }),
                  )
                : [frame];
              expect(walkersIn(frames)).toEqual(new Map([[layer, layer + 1]]));
              if (whole) {
                expect(frame.agents.map(({ marks }) => marks.x.length)).toEqual([layer + 1]);
                // The layer of a free kind has a value where a mote stands and none elsewhere.
                const occupied = [...frame.values].filter((value) => Number.isFinite(value));
                expect(new Set(occupied)).toEqual(new Set([TICKS]));
              }
              // A segment drawn as a curved cylinder shows no strokes.
              if (mode !== "topopolis") {
                expect(frame.strokes.total).toBeGreaterThanOrEqual(TICKS * (layer + 1));
                // A stroke split at a seam is two, so the first tier's one walker never draws as many as this only when they are counted by tier.
                expect(frame.strokes.total).toBeLessThanOrEqual(2 * TICKS * (layer + 1));
              }
            }
          });
        });
      }
    }
  },
);

/** The cells of a ring's space. */
interface RingShape {
  /** The cells along a segment. */
  readonly axial: number;
  /** The cells around it. */
  readonly circ: number;
  /** The segments of the ring. */
  readonly segments: number;
}

/** A ring of segments and a window of three of them, the fewest a ring has, in finer cells, and how many steps their walkers take: more than either is long, so each walker crosses every segment and every seam of its own tier. */
const TRAILED = {
  ring: { axial: 2, circ: 4, segments: 4 },
  steps: 13,
  window: { axial: 4, circ: 8, segments: 3 },
};
/** The ring's segment the first of the window's is. */
const WINDOW_START = 1;

/**
 * Adds to a ring a walker that steps one cell along it and one around it each tick, drawing in a colour of its own.
 * @param tier - The tier.
 * @param shape - The cells of the tier's space.
 * @param colour - The class its pen draws in.
 */
function spiralling(tier: api.Tier, shape: RingShape, colour: number): void {
  const walker = tier.agents(`spiral${String(colour)}`, {});
  tier.topopolis(shape.segments, shape.axial, shape.circ, 1);
  tier.setup(colour + 1, () => {
    api.spawn(walker, {}, [0, 0, 0]);
  });
  tier.rule(`spiral${String(colour)}`, walker, "sequential", (me) => {
    const [along = 0, around = 0] = me.position;
    me.penDown();
    me.setPenColour(colour);
    me.moveTo([(along + 1) % (shape.segments * shape.axial), (around + 1) % shape.circ, 0]);
  });
}

describe("the slice of a ring's segments", { timeout: budgetFor(1, MS_PER_WORLD) }, () => {
  it("draws the trails of the ring and of its window, each step the short way round and in the segments it is in", async () => {
    const { ring: coarse, steps, window: fine } = TRAILED;
    const m = api.model("trails");
    const ring = m.tier("ring");
    const window = m.tier("window");
    spiralling(ring, coarse, 0);
    spiralling(window, fine, 1);
    m.projection({ ring, segment: (local) => local + WINDOW_START, window });
    m.layer(ring.patches("cell", { mark: api.f64(0) }).mark, "Cells", "sequential", RANGE);
    const stage = await staged(m.build, steps);
    const frames = Array.from({ length: coarse.segments }, (_, segment) =>
      framed(stage, { ...viewOf(0, "slice"), segment }),
    );
    const lengths = new Map<number, readonly [number, number]>();
    for (const { height, strokes, width } of frames) {
      expect([width, height]).toEqual([fine.circ, fine.axial]);
      for (const [line, colour] of strokes.colour.entries()) {
        const [x0 = Number.NaN, x1 = Number.NaN] = [strokes.x0[line], strokes.x1[line]];
        const [y0 = Number.NaN, y1 = Number.NaN] = [strokes.y0[line], strokes.y1[line]];
        for (const [value, most] of [
          [x0, width],
          [x1, width],
          [y0, height],
          [y1, height],
        ] as const) {
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThanOrEqual(most);
        }
        const [across, down] = lengths.get(colour) ?? [0, 0];
        lengths.set(colour, [across + Math.abs(x1 - x0), down + Math.abs(y1 - y0)]);
      }
    }
    // A step of the ring's walker is one of its cells each way, which is this many of the window's.
    const cell = [fine.circ / coarse.circ, fine.axial / coarse.axial];
    const [ringTrail, windowTrail] = [0, 1].map((colour) => lengths.get(categoricalColour(colour)));
    expect(ringTrail?.map((length) => Math.round(length * TIER_BASE) / TIER_BASE)).toEqual(
      cell.map((length) => length * steps),
    );
    expect(windowTrail?.map((length) => Math.round(length * TIER_BASE) / TIER_BASE)).toEqual([
      steps,
      steps,
    ]);
    // The window's strokes are held where it simulates the segment, and the ring's everywhere.
    expect(frames.map(({ strokes }) => strokes.total)).toEqual([
      steps,
      2 * steps,
      2 * steps,
      2 * steps,
    ]);
  });
});

/**
 * Checks that bare cells are drawn in every mode their space offers, hold no value, and can be inspected.
 * @param stage - The runner.
 * @param ready - What it offers.
 * @param layer - The index of the bare cells.
 * @returns The frames of the modes that show cells, a ring's once for each segment.
 */
function bareFrames(stage: Stage, ready: Ready, layer: number): readonly FrameResponse[] {
  const info = ready.layers[layer];
  const space = info === undefined ? undefined : ready.spaces[info.space];
  if (info?.bare !== true || space === undefined) {
    throw new Error(`layer ${String(layer)} is not the bare cells of a space`);
  }
  const segments = Array.from({ length: space.topopolis?.segments ?? 1 }, (_, index) => index);

  return space.modes.flatMap((mode) => {
    if (mode === "orbital") {
      const frame = framed(stage, viewOf(layer, mode));
      expect(frame.mode).toBe(mode);
      // A ring in no star system has no bodies about it, and is drawn all the same.
      expect(frame.orbital?.knotCenterline.length).toBeGreaterThan(0);

      return [];
    }

    return segments.map((segment) => {
      const frame = framed(stage, { ...viewOf(layer, mode), segment });
      expect(frame.mode).toBe(mode);
      expect(frame.values.length).toBeGreaterThan(0);
      expect(frame.values).toHaveLength(frame.width * frame.height * frame.depth);
      expect(frame.values.every((value) => Number.isNaN(value))).toBe(true);
      for (const entry of new Set([0, frame.values.length - 1])) {
        const found = inspected(stage, entry);
        expect(found.space).toBe(info.space);
        expect(found.values).toEqual([]);
      }

      return frame;
    });
  });
}

/** Asks for something that is answered with a frame. */
function answeredFrame({ ask }: Stage, request: WorkerRequest): FrameResponse {
  const answer = ask(request);
  if (answer.type !== "frame") {
    throw new Error(`the runner answered ${JSON.stringify(answer)}`);
  }

  return answer;
}

describe("a tier no cell layer is drawn on", { timeout: budgetFor(1, MS_PER_WORLD) }, () => {
  for (const { declare, name } of CASES) {
    it(`is drawn as bare cells of ${name} where the model declares no layer at all, and runs`, async () => {
      const m = api.model("bare");
      const tier = m.tier("tier");
      declare(tier, SIZE, m);
      tier.patches("patch", { mark: api.f64(1) });
      const stage = await staged(m.build);
      expect(stage.opened.map(({ type }) => type)).toEqual(["ready", "frame"]);
      const ready = readyIn(stage);
      expect(ready.layers.map(({ bare, label }) => ({ bare, label }))).toEqual([
        { bare: true, label: "Cells" },
      ]);
      const frames = bareFrames(stage, ready, 0);
      expect(frames.length).toBeGreaterThan(0);
      expect(frames.flatMap(({ agents }) => agents)).toEqual([]);
      expect(answeredFrame(stage, { type: "step" }).tick).toBe(1);
      expect(answeredFrame(stage, { ticksPerSecond: 1, type: "play" }).playing).toBe(true);
      expect(answeredFrame(stage, { type: "pause" }).playing).toBe(false);
      expect(answeredFrame(stage, { type: "back" }).tick).toBe(0);
    });
  }

  for (const { declare, drawings, name } of WALKED) {
    it(`shows the agents and strokes of ${name} over its bare cells`, async () => {
      const m = api.model("bare-walks");
      const tier = m.tier("tier");
      declare(tier, SIZE, m);
      walking(m, tier, 2);
      const stage = await staged(m.build, TICKS);
      const ready = readyIn(stage);
      expect(ready.layers.map(({ label }) => label)).toEqual(["Cells under Walkers of tier"]);
      const frames = bareFrames(stage, ready, 0);
      for (const { mode } of drawings) {
        const own = frames.filter((frame) => frame.mode === mode);
        expect(walkersIn(own), mode).toEqual(new Map([[0, 2]]));
        if (mode !== "topopolis") {
          expect(own.every(({ strokes }) => strokes.total > 0)).toBe(true);
          expect(own.some(({ strokes }) => strokes.x0.length > 0)).toBe(true);
        }
      }
    });

    for (const place of [0, 1]) {
      it(`offers the walkers of ${name} after the layer of another tier, declared ${place === 0 ? "before" : "after"} it`, async () => {
        const m = api.model("one-layer");
        const tiers = [m.tier("a"), m.tier("b")];
        const [walkers, field] = place === 0 ? tiers : tiers.toReversed();
        if (walkers === undefined || field === undefined) {
          throw new Error("the model has two tiers");
        }
        declare(walkers, SIZE, m);
        field.torus([MEDIUM, MEDIUM]);
        m.layer(marked(field, 0, "patch").mark, "Field", "sequential", RANGE);
        walking(m, walkers, 2);
        const stage = await staged(m.build, TICKS);
        const ready = readyIn(stage);
        expect(ready.layers.map(({ bare, label }) => ({ bare, label }))).toEqual([
          { bare: undefined, label: "Field" },
          { bare: true, label: `Cells under Walkers of ${walkers.name}` },
        ]);
        const slice = bareFrames(stage, ready, 1).filter(({ mode }) => mode === "slice");
        expect(walkersIn(slice)).toEqual(new Map([[0, 2]]));
        const drawn = framed(stage, viewOf(0, "slice"));
        expect(drawn.agents).toEqual([]);
        expect([...drawn.values]).toEqual(marksOf(0, 0, MEDIUM * MEDIUM));
      });
    }
  }

  it("shows the agents of a star system over its bodies", async () => {
    const m = api.model("bare-system");
    const sky = m.tier("sky");
    for (const { declare } of SYSTEM_CASES) {
      declare(sky, SIZE, m);
    }
    const probe = sky.agents("probe", {});
    sky.setup(1, () => {
      api.spawn(probe, {}, api.centreOf(0));
    });
    m.agentLayer(probe, "Probes", { class: 1 });
    const stage = await staged(m.build);
    const ready = readyIn(stage);
    expect(ready.spaces.map(({ space }) => space.kind)).toEqual(["orbitalSystem"]);
    expect(walkersIn(bareFrames(stage, ready, 0))).toEqual(new Map([[0, 1]]));
  });

  for (const layered of [true, false]) {
    it(`leaves a star system to the picture of its ring, where the ring has ${layered ? "a cell layer" : "an agent layer alone"}`, async () => {
      const m = api.model("shown-by-ring");
      const sky = m.tier("sky");
      const ring = m.tier("ring");
      sky.ringSystem({
        bodies: [{ ...STAR, name: "Sun" }],
        ring,
        sectors: 2,
        spin: 0,
        star: "Sun",
      });
      ring.topopolis(SIZE, SEGMENT.axial, SEGMENT.circ, SEGMENT.shells);
      const probe = sky.agents("probe", {});
      m.agentLayer(probe, "Probes", { class: 1 });
      if (layered) {
        m.layer(marked(ring, 0, "patch").mark, "Ground", "sequential", RANGE);
      } else {
        walking(m, ring, 1);
      }
      const ready = readyIn(await staged(m.build));
      expect(ready.layers.map(({ label }) => label)).toEqual([
        layered ? "Ground" : "Cells under Walkers of ring",
      ]);
      expect(ready.spaces.map(({ space }) => space.kind)).toEqual(["topopolis"]);
    });
  }
});

/** The lattice of the projected model, across and down, and the cells of its star system. */
const FLAT = [MEDIUM, SMALL] as const;
const SYSTEM_CELLS = 12;
/** The segments of the projected model's rings. */
const RINGS = { other: 4, ring: 6, window: 3 };

/**
 * A ring simulated in part by a window, the star system it lies in, a second ring, and a lattice of its own, with a layer of each.
 * @param order - The order of the layers, by tier.
 * @returns The model.
 */
function projected(order: readonly string[]): api.Model {
  const m = api.model("projected");
  const flat = m.tier("flat");
  const sky = m.tier("sky");
  const ring = m.tier("ring");
  const window = m.tier("window");
  const other = m.tier("other");
  flat.torus([...FLAT]);
  sky.ringSystem({
    bodies: [{ ...STAR, name: "Sun" }],
    ring,
    sectors: 2,
    spin: 0,
    star: "Sun",
  });
  ring.topopolis(RINGS.ring, 1, 1, 1);
  window.topopolis(RINGS.window, SEGMENT.axial, SEGMENT.circ, SEGMENT.shells);
  other.topopolis(RINGS.other, 1, SEGMENT.circ, 1);
  const kinds = new Map(
    [flat, sky, ring, window, other].map((tier, index) => [
      tier.name,
      marked(tier, index, tier.name),
    ]),
  );
  const markOf = (name: string): Mark => {
    const kind = kinds.get(name);
    if (kind === undefined) {
      throw new Error(`no kind on ${name}`);
    }

    return kind;
  };
  for (const name of order) {
    m.layer(markOf(name).mark, name, "sequential", RANGE);
  }
  m.projection({
    ring,
    segment: (local) => local + 2,
    temperature: markOf("sky").mark,
    window,
  });

  return m;
}

describe("the tiers of a model with a projection", { timeout: budgetFor(1, MS_PER_WORLD) }, () => {
  const names = ["flat", "sky", "ring", "window", "other"];
  /** What each tier's layer shows in the slice of segment 2, the first the window simulates, or in the whole picture of a tier that is no ring. */
  const FIRST_SIMULATED = 2;
  const slices: Readonly<
    Record<string, { readonly size: readonly number[]; readonly marks: readonly number[] }>
  > = {
    flat: { marks: marksOf(0, 0, FLAT[0] * FLAT[1]), size: FLAT },
    other: {
      marks: marksOf(names.indexOf("other"), FIRST_SIMULATED * SEGMENT.circ, SEGMENT.circ),
      size: [SEGMENT.circ, 1],
    },
    ring: {
      marks: marksOf(names.indexOf("ring"), FIRST_SIMULATED, 1),
      size: [SEGMENT.circ, SEGMENT.axial],
    },
    sky: { marks: marksOf(1, 0, SYSTEM_CELLS), size: [SYSTEM_CELLS, 1] },
    window: {
      marks: marksOf(names.indexOf("window"), 0, SEGMENT_CELLS),
      size: [SEGMENT.circ, SEGMENT.axial],
    },
  };
  for (const order of [names, names.toReversed()]) {
    it(`draws each on its own space, and the window as the ring's segments, with the layer of ${order[0] ?? "none"} first`, async () => {
      const m = projected(order);
      const stage = await staged(m.build);
      for (const [layer, name] of order.entries()) {
        const expected = slices[name];
        if (expected === undefined) {
          throw new Error(`nothing is expected of ${name}`);
        }
        const frame = framed(stage, { ...viewOf(layer, "slice"), segment: FIRST_SIMULATED });
        expect([frame.width, frame.height], name).toEqual(expected.size);
        expect(expected.marks, name).toEqual(expect.arrayContaining([...frame.values]));
        // The ring and its window are one space; no other two tiers are.
        const others = inspected(stage, 0).values.map(({ label }) => label);
        expect(others.toSorted(), name).toEqual(
          name === "ring" || name === "window" ? ["ring", "window"] : [name],
        );
      }
    });

    it(`draws the star system about its ring for every tier of it, with the layer of ${order[0] ?? "none"} first`, async () => {
      const stage = await staged(projected(order).build);
      const bodies = (name: string): readonly string[] =>
        (framed(stage, viewOf(order.indexOf(name), "orbital")).orbital?.bodies ?? []).map(
          (body) => `${body.name} ${String(body.tempK)}`,
        );
      expect(bodies("sky")).toContain("Sun 2000");
      expect(bodies("ring")).toEqual(bodies("sky"));
      expect(bodies("window")).toEqual(bodies("sky"));
      // The other ring lies in no star system.
      expect(bodies("other").filter((body) => body.startsWith("Sun"))).toEqual([]);
      const flat = framed(stage, viewOf(order.indexOf("flat"), "orbital"));
      expect(flat.mode).toBe("slice");
    });
  }

  it("inspects a segment the window does not simulate, where its layer has no value", async () => {
    const stage = await staged(projected(names).build);
    framed(stage, { ...viewOf(names.indexOf("ring"), "slice"), segment: 0 });
    expect(inspected(stage, 0).values).toEqual([
      { kind: "ring", label: "ring", value: 3000 },
      { kind: "window", label: "window", value: undefined },
    ]);
  });
});

/** What the marks of the second lattice's cells start from. */
const SECOND_BASE = 100;

/** The program of a model of two square lattices of different sizes, the way a user's document prints. */
function latticeProgram(first: number, second: number): string {
  return `import { cellIndex, model, u8 } from "@mearman/motes-wasm/model";

const m = model("two-tiers");
const a = m.tier("a");
const b = m.tier("b");
a.torus([${String(first)}, ${String(first)}], "moore");
b.torus([${String(second)}, ${String(second)}], "moore");
const p = a.patches("p", { mark: u8(0) });
const q = b.patches("q", { mark: u8(0) });
a.setup(1, () => {
  for (const patch of p.all()) {
    patch.set(p.mark, cellIndex(patch));
  }
});
b.setup(1, () => {
  for (const patch of q.all()) {
    patch.set(q.mark, ${String(SECOND_BASE)} + cellIndex(patch));
  }
});
m.layer(p.mark, "P", "sequential", [0, 200]);
m.layer(q.mark, "Q", "sequential", [0, 200]);

export const build = m.build;
`;
}

describe(
  "a document with a layer on a second tier",
  { timeout: budgetFor(1, MS_PER_WORLD) },
  () => {
    for (const [first, second] of [
      [LARGE, SMALL],
      [SMALL, LARGE],
    ] as const) {
      it(`draws both layers whole as it is printed, with tiers of ${String(first)} and ${String(second)} cells a side`, async () => {
        const parsed = parseTypeScript(latticeProgram(first, second));
        if (!parsed.ok) {
          throw new Error(JSON.stringify(parsed.diagnostics));
        }
        const stage = await staged(await loadPrintedModel(printTypeScript(parsed.document).text));
        const shown = [0, 1, 0].map((layer) => {
          const { height, values, width } = framed(stage, viewOf(layer, "slice"));

          return { height, values: [...values], width };
        });
        const whole = (side: number, base: number): object => ({
          height: side,
          values: Array.from({ length: side * side }, (_, cell) => base + cell),
          width: side,
        });
        expect(shown).toEqual([whole(first, 0), whole(second, SECOND_BASE), whole(first, 0)]);
      });
    }
  },
);

describe("a registered model", { timeout: budgetFor(1, MS_PER_WORLD) }, () => {
  for (const model of listModels()) {
    it(`gives the one tier ${model.id} is drawn on`, () => {
      withModelWorld(model, { seed: SEED, values: {} }, (world) => {
        const [view, ...others] = world.tierViews();
        expect(others).toEqual([]);
        expect(view?.space()).toEqual(world.space());
        for (const { kind } of world.agentLayers) {
          expect(world.tierView(kind)).toBe(view);
        }
      });
    });

    it(`draws every layer and free kind of ${model.id} on the space its world describes`, () => {
      withModelWorld(model, { seed: SEED, values: {} }, (world) => {
        const kinds = [...world.layers, ...world.agentLayers].map(({ kind }) => kind);
        const views = new Set(kinds.map((kind) => world.tierView(kind)));
        expect(views.size).toBe(1);
        const [view] = views;
        expect(view?.space()).toEqual(world.space());
        expect(view?.layers).toEqual(world.layers);
        expect(() => world.tierView("no such kind")).toThrow(RangeError);
        // A layer whose kind has as many motes as the space has cells is of the space's own cells.
        for (const { field, kind } of world.layers) {
          const { anchored, slots } = world.layerData(kind, field);
          if (anchored && world.space().spaceKind.kind !== "topopolis") {
            expect(slots).toHaveLength(world.space().cellCount);
          }
        }
      });
    });
  }
});
