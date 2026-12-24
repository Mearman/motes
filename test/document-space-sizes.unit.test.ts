import { describe, expect, it } from "vitest";
import type { SpaceKind } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";
import { findings } from "./support/life-findings.ts";
import { budgetFor } from "./support/test-budget.ts";

/** A space of constant sizes, as a document holds it and as the model API declares it. */
interface Sized {
  readonly declare: (m: api.Model) => void;
  readonly space: Readonly<Record<string, unknown>>;
}

/**
 * The whole numbers from 0 to a most, so every count is tried from one the engine never takes.
 * @param most - The most.
 * @returns The numbers.
 */
const upTo = (most: number): readonly number[] => Array.from({ length: most + 1 }, (_, n) => n);

/** The cells around a ring's tube are one or a multiple of this. */
const RIVERS = 4;
/** The most cells tried around it: past the second multiple. */
const MOST_AROUND = 2 * RIVERS + 1;
/** The fewest segments the engine takes of a ring, and the most tried. */
const FEWEST_SEGMENTS = 3;
const MOST_SEGMENTS = FEWEST_SEGMENTS + 1;
/** The most nodes tried of a network, enough for the greatest reach tried. */
const MOST_NODES = 9;
/** The greatest reach tried of a network. */
const MOST_REACH = 3;
/** The most tried of a size whose only limit is that there is one. */
const MOST_COUNT = 3;

/** The small spaces of every kind whose sizes a document gives. Keyed by the engine's kinds of space, so a kind added there fails to compile here until its sizes are tried; a star system's are the schema's own whole numbers. */
const SPACES: Readonly<Record<Exclude<SpaceKind["kind"], "orbitalSystem">, readonly Sized[]>> = {
  continuous: upTo(MOST_COUNT).flatMap((dimensions) =>
    upTo(2).flatMap((extent) =>
      upTo(2).map((bin) => ({
        declare: (m) => {
          m.continuous(dimensions, extent, bin);
        },
        space: { bin, dimensions, edge: "torus", extent, shape: "continuous" },
      })),
    ),
  ),
  cubic: (["torus", "bounded"] as const).flatMap((edge) =>
    upTo(MOST_COUNT).flatMap((across) =>
      upTo(MOST_COUNT).map((down) => ({
        declare: (m) => {
          m[edge]([across, down]);
        },
        space: { edge, nbr: "moore", sizes: [across, down] },
      })),
    ),
  ),
  geodesic: upTo(MOST_COUNT).map((frequency) => ({
    declare: (m) => {
      m.sphere(frequency);
    },
    space: { frequency, shape: "sphere" },
  })),
  hex: (["torus", "bounded"] as const).flatMap((edge) =>
    upTo(MOST_COUNT).flatMap((columns) =>
      upTo(MOST_COUNT).map((rows) => ({
        declare: (m) => {
          m.hex(columns, rows, edge === "torus");
        },
        space: { columns, edge, rows, shape: "hex" },
      })),
    ),
  ),
  network: upTo(MOST_NODES).flatMap((nodes) =>
    // The engine also builds a network of no links, whose reach is 0, which a document may not hold: every size is at least 1.
    upTo(MOST_REACH - 1).flatMap((below) =>
      upTo(2).map((rewiring) => ({
        declare: (m) => {
          m.smallWorld(nodes, below + 1, rewiring, 1);
        },
        space: { nodes, reach: below + 1, rewiring, salt: 1, shape: "smallWorld" },
      })),
    ),
  ),
  topopolis: upTo(MOST_SEGMENTS).flatMap((segments) =>
    upTo(MOST_AROUND).flatMap((circ) =>
      upTo(1).flatMap((axial) =>
        upTo(1).map((shells) => ({
          declare: (m) => {
            m.topopolis(segments, axial, circ, shells);
          },
          space: { axial, circ, segments, shape: "topopolis", shells },
        })),
      ),
    ),
  ),
};

/**
 * Whether the engine builds a world on a space.
 * @param declare - Declares the space.
 * @returns Whether it did.
 */
function builds(declare: Sized["declare"]): boolean {
  const m = api.model("sized");
  declare(m);
  m.patches("cell", { mark: api.f64(0) });
  try {
    using world = m.build(1);

    return world.tick === 0;
  } catch {
    return false;
  }
}

/**
 * The rules the Game of Life's document breaks on a space, for the space itself: its rules may read what the space has not.
 * @param space - The space.
 * @param params - Parameters to add.
 * @returns The rules, with the member of the space each is of.
 */
function refusals(
  space: Sized["space"],
  params: readonly Readonly<Record<string, unknown>>[] = [],
): readonly string[] {
  return findings([
    ...params.map((value, index) => ({ path: ["params", 2 + index], value })),
    { path: ["space"], value: space },
  ])
    .filter(({ path }) => path[0] === "space")
    .map(({ path, rule }) => `${path.slice(1).join(".")}: ${rule}`);
}

/** What building one small world costs on an idle host, in milliseconds. */
const MS_PER_WORLD = 2;

describe("a space of constant sizes", () => {
  for (const [kind, sized] of Object.entries(SPACES)) {
    it(
      `is accepted exactly where the engine builds it: ${kind}`,
      { timeout: budgetFor(sized.length, MS_PER_WORLD) },
      () => {
        const built = sized.map(({ declare }) => builds(declare));
        // Sizes that are all taken or all refused would compare nothing.
        expect(new Set(built).size).toBe(2);
        const accepted = sized.map(({ space }) => refusals(space).length === 0);
        const apart = sized.flatMap(({ space }, index) =>
          accepted[index] === built[index]
            ? []
            : [`${JSON.stringify(space)}: ${accepted[index] === true ? "accepted" : "refused"}`],
        );
        expect(apart).toEqual([]);
      },
    );
  }
});

describe("a size of a ring that a parameter gives", () => {
  /** What the validator says of a ring whose member is a whole-number parameter of a range. */
  const ranged = (member: "circ" | "segments", min: number, max: number): readonly string[] =>
    refusals(
      {
        axial: 1,
        circ: 1,
        segments: MOST_SEGMENTS,
        shape: "topopolis",
        shells: 1,
        [member]: { k: "param", name: "count" },
      },
      [{ def: min, id: "count", max, min, t: "int" }],
    );

  it.each([
    ["segments", 1, 2],
    ["circ", 2, RIVERS - 1],
    ["circ", RIVERS + 1, 2 * RIVERS - 1],
  ] as const)("is refused where no value of it makes one: %s from %d to %d", (member, min, max) => {
    expect(ranged(member, min, max)).toEqual([`${member}: space-size`]);
  });

  it.each([
    ["segments", 1, FEWEST_SEGMENTS],
    ["circ", 1, 2],
    ["circ", RIVERS - 1, RIVERS + 1],
    ["circ", 2 * RIVERS, 2 * RIVERS],
  ] as const)("is accepted where one does: %s from %d to %d", (member, min, max) => {
    expect(ranged(member, min, max)).toEqual([]);
  });
});
