import type * as api from "@mearman/motes-wasm/model";
import type { SpaceKind } from "@mearman/motes-wasm";
import type { ViewMode } from "@mearman/motes/web";

// The spaces the tiers of a test's models have.

/** What building a model of two tiers and drawing its layers in every mode costs on an idle host in milliseconds, taken as the slowest of repeated runs there: two spheres. */
export const MS_PER_WORLD = 400;
/** The range of every layer; a picture's values are the marks themselves whatever it is. */
export const RANGE = [0, 1] as const;
/** The axes of the continuous box, and the nodes of a network for each unit of its size. */
const BOX_AXES = 3;
const NODES_PER_SIDE = 4;
/** The segments and the shape of a segment of the models' rings. */
export const SEGMENT = { axial: 2, circ: 4, shells: 2 };
export const STAR = { angle: 0, au: 0, kind: "star", speed: 0 } as const;

/** A mode a space is drawn in, and whether its picture shows every cell of the space. */
export interface Drawing {
  readonly mode: ViewMode;
  readonly whole: boolean;
}

/** A way to declare the space of a tier. */
export interface SpaceCase {
  readonly name: string;
  readonly drawings: readonly Drawing[];
  /** Declares the space, larger or smaller. */
  readonly declare: (tier: api.Tier, size: number, m: api.Model) => void;
}

const PICTURE: readonly Drawing[] = [{ mode: "slice", whole: true }];

/** For every kind of space a document can declare, the ways a tier can have it that are drawn differently. Keyed by the `kind` of `SpaceKind`, so a kind added to the engine's union fails to compile here until it has a case. */
const SPACES: Readonly<Record<SpaceKind["kind"], readonly SpaceCase[]>> = {
  continuous: [
    {
      declare: (tier, size) => {
        tier.continuous(2, size, 1);
      },
      drawings: PICTURE,
      name: "a continuous plane",
    },
    {
      declare: (tier, size) => {
        tier.continuous(BOX_AXES, size, 1);
      },
      drawings: [
        { mode: "volume3d", whole: true },
        { mode: "slice", whole: false },
      ],
      name: "a continuous box",
    },
  ],
  cubic: [
    {
      declare: (tier, size) => {
        tier.torus([size]);
      },
      drawings: PICTURE,
      name: "a line",
    },
    {
      declare: (tier, size) => {
        tier.torus([size, size]);
      },
      drawings: PICTURE,
      name: "a square lattice",
    },
    {
      declare: (tier, size) => {
        tier.bounded([size, size, size]);
      },
      drawings: [
        { mode: "volume3d", whole: true },
        { mode: "slice", whole: false },
      ],
      name: "a cube",
    },
    {
      declare: (tier, size) => {
        tier.torus([size, size, size, 2]);
      },
      drawings: [
        { mode: "volume4d", whole: false },
        { mode: "volume3d", whole: false },
        { mode: "slice", whole: false },
      ],
      name: "a hypercube",
    },
  ],
  geodesic: [
    {
      declare: (tier, size) => {
        tier.sphere(size);
      },
      drawings: [
        { mode: "globe", whole: true },
        { mode: "slice", whole: false },
      ],
      name: "a sphere",
    },
  ],
  hex: [
    {
      declare: (tier, size) => {
        tier.hex(size, size + 1);
      },
      drawings: PICTURE,
      name: "a hexagonal lattice",
    },
  ],
  network: [
    {
      declare: (tier, size) => {
        tier.smallWorld(size * NODES_PER_SIDE, 1, 0, 1);
      },
      drawings: PICTURE,
      name: "a network",
    },
  ],
  orbitalSystem: [
    {
      declare: (tier, size, m) => {
        const ring = m.tier(`${tier.name}ring`);
        tier.ringSystem({
          bodies: [{ ...STAR, name: `${tier.name}Star` }],
          ring,
          sectors: size,
          spin: 0,
          star: `${tier.name}Star`,
        });
        ring.topopolis(size + 1, SEGMENT.axial, SEGMENT.circ, SEGMENT.shells);
      },
      drawings: [{ mode: "slice", whole: true }],
      name: "a star system",
    },
  ],
  topopolis: [
    {
      declare: (tier, size) => {
        tier.topopolis(size + 1, SEGMENT.axial, SEGMENT.circ, SEGMENT.shells);
      },
      drawings: [
        { mode: "topopolis", whole: false },
        { mode: "slice", whole: false },
      ],
      name: "a ring",
    },
  ],
};

export const CASES: readonly SpaceCase[] = Object.values(SPACES).flat();
export const RING_CASES: readonly SpaceCase[] = SPACES.topopolis;
export const SYSTEM_CASES: readonly SpaceCase[] = SPACES.orbitalSystem;
export const SMALL = 2;
export const MEDIUM = 3;
export const LARGE = 4;
