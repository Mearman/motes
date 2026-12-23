import { describe, expect, test } from "vitest";
import * as api from "@mearman/motes-wasm/model";
import type { SpaceKind } from "@mearman/motes-wasm";

// Where a mote is, asked in every callback, is a place in the space of the mote's own tier: a patch's cell is its slot, and a free mote's the cell its position is in.

const SEED = 7;
const SALT = 3;
const SIDE = 4;
/** The fewest segments a topopolis has. */
const SEGMENTS = 3;
const ONE_STEP = 1;
/** The cell a walker of each space starts in; every space but the smallest lattice has it. */
const WALKED = 2;

/** For every kind of space the engine defines, how a tier declares one. Keyed by the `kind` of `SpaceKind`, so a kind added to the engine's union fails to compile here until it has a case. */
const SPACES: Readonly<Record<SpaceKind["kind"], (tier: api.Tier, m: api.Model) => void>> = {
  continuous: (tier) => {
    tier.continuous(2, SIDE, 1);
  },
  cubic: (tier) => {
    tier.bounded([SIDE, SIDE]);
  },
  geodesic: (tier) => {
    tier.sphere(2);
  },
  hex: (tier) => {
    tier.hex(SIDE, SIDE);
  },
  network: (tier) => {
    tier.smallWorld(SIDE * 2, 1, 0, 1);
  },
  orbitalSystem: (tier, m) => {
    const ring = m.tier("strand");
    tier.ringSystem({
      // Two bodies at the star's own place, so three share one whatever the ring's sectors and docks do.
      bodies: ["Sun", "Twin", "Third"].map((name) => ({
        angle: 0,
        au: 0,
        kind: "star" as const,
        name,
        speed: 0,
      })),
      ring,
      sectors: 2,
      spin: 0,
      star: "Sun",
    });
    ring.topopolis(SEGMENTS, 1, 1, 1);
  },
  topopolis: (tier) => {
    tier.topopolis(SEGMENTS, 1, 1, 1);
  },
};

/** The tiers before the one a case asks about: none, or one of a single cell, whose space has none of the other cells. */
const PLACES = [
  { before: false, where: "on the first tier" },
  { before: true, where: "on a later tier than a world of one cell" },
] as const;

/** What a callback saw of a tier's motes. */
interface Seen {
  /** The index of each patch's cell, in slot order. */
  readonly cells: readonly number[];
  readonly centres: readonly (readonly number[])[];
  readonly neighbours: readonly (readonly number[])[];
  readonly within: readonly (readonly number[])[];
  /** The cell each patch says it is on. */
  readonly own: readonly number[];
}

/**
 * Reads where every patch of a kind is, each way a mote can be asked.
 * @param kind - The patches.
 * @returns What they said.
 */
function seenOf<F extends api.Fields>(kind: api.PatchKind<F>): Seen {
  const patches = [...kind.all()];
  const slots = (list: Readonly<Iterable<{ readonly slot: number }>>): readonly number[] =>
    Array.from(list, ({ slot }) => slot);

  return {
    cells: patches.map((patch) => api.cellIndex(patch)),
    centres: patches.map((patch) => patch.position),
    neighbours: patches.map((patch) => slots(patch.neighbours())),
    own: patches.map((patch) => patch.cell.slot),
    within: patches.map((patch) => slots(patch.within(ONE_STEP))),
  };
}

describe("where a mote is", () => {
  for (const [name, declare] of Object.entries(SPACES)) {
    for (const { before, where } of PLACES) {
      test(`is read in its own tier's space from every callback, for a space of kind ${name} ${where}`, () => {
        const m = api.model("places");
        const seen = new Map<string, Seen>();
        const generated = new Map<number, number>();
        const walkers = new Map<string, number>();
        const occupants: number[] = [];
        const first = before ? m.tier("dot") : undefined;
        first?.bounded([1, 1]);
        first?.patches("point", { mark: api.f64(0) });
        const tier = m.tier("tier");
        declare(tier, m);
        const index = before ? 1 : 0;
        const patch = tier.patches("patch", {
          made: api.generated(1, (me) => {
            generated.set(me.slot, api.cellIndex(me));

            return 0;
          }),
          mark: api.f64(0),
        });
        const walker = tier.agents("walker", {});
        const child = m.tier("child");
        child.bounded([1, 1]);
        child.patches("spot", { mark: api.f64(0) });
        const look = (place: string): void => {
          seen.set(place, seenOf(patch));
        };
        const find = (place: string): void => {
          walkers.set(place, api.cellIndex(api.itemAt(walker.all(), 0)));
        };
        tier.setup(SALT, () => {
          api.spawn(walker, {}, api.centreOf(WALKED));
          look("the setup");
          find("the setup");
        });
        const visited: (readonly [number, number])[] = [];
        tier.rule("visit", patch, "sequential", (me) => {
          visited.push([me.slot, api.cellIndex(me)]);
        });
        m.coupling("tie", { child, ledgers: [], parent: tier, period: 1 });
        // A coupling lists no free motes, so it is asked of the patches alone.
        m.down("tie", () => {
          look("a coupling");
        });
        m.metric("made", () => api.total(patch.made));
        m.metric("look", () => {
          look("a metric");
          find("a metric");
          const one = api.itemAt(walker.all(), 0);
          walkers.set("its cell in a metric", one.cell.slot);
          occupants.push(...Array.from(walker.occupantsAt(one.cell.slot), ({ slot }) => slot));

          return 0;
        });
        const world = m.build(SEED);
        world.step();
        world.metrics();

        const { cellCount, spaceKind } = world.tierSpace(index);
        expect(spaceKind.kind).toBe(name);
        const cells = Array.from({ length: cellCount }, (_, cell) => cell);
        const view = world.tierView("patch");
        expect([...seen.keys()].toSorted()).toEqual(["a coupling", "a metric", "the setup"]);
        const inside = seen.get("the setup");
        for (const [place, found] of seen) {
          expect(found.cells, place).toEqual(cells);
          expect(found.own, place).toEqual(cells);
          expect(found.centres, place).toEqual(cells.map((cell) => view.centreOf(cell)));
          // The setup acts in the tier itself, so its neighbours are the space's own.
          expect(found.neighbours, place).toEqual(inside?.neighbours);
          expect(found.within, place).toEqual(inside?.within);
        }
        expect(visited.toSorted(([a], [b]) => a - b)).toEqual(cells.map((cell) => [cell, cell]));
        expect([...generated].toSorted(([a], [b]) => a - b)).toEqual(
          cells.map((cell) => [cell, cell]),
        );
        const standing = view.cellContaining(view.centreOf(WALKED));
        for (const [place, cell] of walkers) {
          expect(cell, place).toBe(standing);
        }
        expect(occupants).toEqual([0]);
        if (spaceKind.kind === "orbitalSystem") {
          // Bodies do share a place here, and the free mote among them is in the first.
          expect(standing).toBe(0);
        }
      });
    }
  }
});
