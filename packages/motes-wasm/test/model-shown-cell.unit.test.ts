import { describe, expect, test } from "vitest";
import * as api from "@mearman/motes-wasm/model";
import { isShownAt, moteIdentity } from "@mearman/motes-wasm";
import type { ShownCell } from "@mearman/motes-wasm";

// A mote is in a cell a view shows exactly when reading the view at that cell reads the mote, whichever tier it is of and however the tiers' grids differ.

const SEED = 7;
const SIDE = 3;
/** The ring's segments, and those the window simulates: the last two. */
const RING_SEGMENTS = 5;
const WINDOW_SEGMENTS = 3;
const WINDOW_START = 2;
const COARSE = { axial: 1, circ: 4, shells: 1 };
const FINE = { axial: 2, circ: 8, shells: 2 };
const FINE_CELLS = FINE.axial * FINE.circ * FINE.shells;

/** A mote of any kind. */
type Reference = Parameters<typeof api.cellIndex>[0];

/** Which cells the motes of a kind that were found in each cell asked about are in, by the kind. */
type Found = Map<string, readonly number[][]>;

/**
 * Fills a tier with patches, each marked with its own cell, and a free mote in every cell, and gives each a rule that asks of every cell whether the mote is there.
 * @param tier - The tier.
 * @param salt - The salt of its setup.
 * @param asked - The cells asked about.
 * @param found - Where the answers go.
 */
function peopled(tier: api.Tier, salt: number, asked: readonly ShownCell[], found: Found): void {
  const cell = tier.patches(`${tier.name}_cell`, { mark: api.f64(0) });
  const walker = tier.agents(`${tier.name}_walker`, { home: api.f64(0) });
  tier.setup(salt, () => {
    for (const patch of cell.all()) {
      patch.set(cell.mark, api.cellIndex(patch));
      api.spawn(walker, { home: api.cellIndex(patch) }, patch.position);
    }
  });

  const asking = (kind: string): ((me: Reference) => void) => {
    const cells = asked.map((): number[] => []);
    found.set(kind, cells);

    return (me) => {
      asked.forEach((shown, at) => {
        if (isShownAt(me, shown)) {
          cells[at]?.push(api.cellIndex(me));
        }
      });
    };
  };
  tier.rule(`ask_${cell.name}`, cell, "synchronous", asking(cell.name));
  tier.rule(`ask_${walker.name}`, walker, "synchronous", asking(walker.name));
}

/** A model of a lattice, a ring with a finer window and a ring of its own, and which cell of each kind was found in each cell asked about. */
function model(asked: readonly ShownCell[]): {
  readonly m: api.Model;
  readonly found: Found;
} {
  const m = api.model("shown");
  const flat = m.tier("flat");
  const ring = m.tier("ring");
  const window = m.tier("window");
  const other = m.tier("other");
  flat.bounded([SIDE, SIDE]);
  ring.topopolis(RING_SEGMENTS, COARSE.axial, COARSE.circ, COARSE.shells);
  window.topopolis(WINDOW_SEGMENTS, FINE.axial, FINE.circ, FINE.shells);
  other.topopolis(RING_SEGMENTS, FINE.axial, FINE.circ, FINE.shells);
  m.projection({ ring, segment: (local) => local + WINDOW_START, window });
  const found: Found = new Map();
  for (const [index, tier] of [flat, ring, window, other].entries()) {
    peopled(tier, index + 1, asked, found);
  }

  return { found, m };
}

/** The views of the model in the order its world gives them, with the cells of each and the kinds drawn on it. */
const VIEWS = [
  { kinds: ["ring", "window"], tier: 0 },
  { kinds: ["flat"], tier: 1 },
  { kinds: ["other"], tier: 2 },
] as const;

function segmentsOf(tier: number): readonly ShownCell[] {
  return Array.from({ length: RING_SEGMENTS * FINE_CELLS }, (_, index) => ({
    cell: index % FINE_CELLS,
    segment: Math.floor(index / FINE_CELLS),
    tier,
  }));
}

const FLAT_CELLS: readonly ShownCell[] = Array.from({ length: SIDE * SIDE }, (_, cell) => ({
  cell,
  tier: 1,
}));

describe("a cell a view shows", () => {
  const asked = [...segmentsOf(0), ...FLAT_CELLS, ...segmentsOf(2)];
  const { found, m } = model(asked);
  const world = m.build(SEED);
  world.step();
  const views = world.tierViews();

  test("is of the view its number says", () => {
    expect(views.map(({ name }) => name)).toEqual(VIEWS.map(({ kinds: [first] }) => first));
  });

  test.each(["flat", "ring", "window", "other"])(
    "holds the patches and motes of the tier %s that reading the view there reads",
    (tier) => {
      const kind = `${tier}_cell`;
      const read = asked.map(({ cell, segment, tier: index }) => {
        const view = views[index];
        if (view === undefined || view !== world.tierView(kind)) {
          return [];
        }
        const value =
          segment === undefined ? cell : view.inspectSegmentCell(segment, "mark", cell, kind);

        return Number.isNaN(value) ? [] : [value];
      });
      expect(read.flat().length).toBeGreaterThan(0);
      expect(found.get(kind)).toEqual(read);
      expect(found.get(`${tier}_walker`)).toEqual(read);
    },
  );
});

describe("which mote a value is", () => {
  test("is its kind and slot, and none for anything else a callback computes", () => {
    const m = api.model("identity");
    m.torus([SIDE], "moore");
    const cell = m.patches("cell", { mark: api.f64(0) });
    const seen: unknown[] = [];
    m.rule("look", cell, "synchronous", (me) => {
      if (me.slot === 1) {
        seen.push(
          ...[me, me.neighbours(), me.position, me.mark, true].map((value) => moteIdentity(value)),
        );
        expect(() => isShownAt(1, { cell: 0, tier: 0 })).toThrow("only a mote");
      }
    });
    m.build(SEED).step();
    expect(seen).toEqual([{ kind: "cell", slot: 1 }, undefined, undefined, undefined, undefined]);
  });
});
