import type { SpaceKind } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";

type Kind = SpaceKind["kind"];

/** A model declared with the model API and the tier whose space is of the kind it is listed under. */
export interface Declared {
  readonly m: api.Model;
  readonly tier: number;
}

const SIDE = 4;
/** The fewest segments a topopolis has. */
const SEGMENTS = 3;

/**
 * A model of one world declared by a space member, with a patch kind so it builds.
 * @param space - Declares the space on the model.
 * @returns The model and its only tier.
 */
function oneWorld(space: (m: api.Model) => void): Declared {
  const m = api.model("probe");
  space(m);
  m.patches("cell", { mark: api.u8() });

  return { m, tier: 0 };
}

/** For every kind of space the engine defines, a model declared with the model API whose world, or the tier given with it, has a space of that kind: the hexagonal lattice and the continuous space wrapped, so their seams are exercised. Keyed by the `kind` of `SpaceKind`, so a kind added to the engine's union fails to compile here until the model API can declare it. */
export const DECLARED: Readonly<Record<Kind, () => Declared>> = {
  continuous: () =>
    oneWorld((m) => {
      m.continuous(2, SIDE, 1);
    }),
  cubic: () =>
    oneWorld((m) => {
      m.torus([SIDE, SIDE]);
    }),
  geodesic: () =>
    oneWorld((m) => {
      m.sphere(2);
    }),
  hex: () =>
    oneWorld((m) => {
      m.hex(SIDE, SIDE);
    }),
  network: () =>
    oneWorld((m) => {
      m.smallWorld(SIDE * 2, 1, 0, 1);
    }),
  orbitalSystem: () => {
    const m = api.model("system");
    const sky = m.tier("sky");
    const ring = m.tier("ring");
    sky.ringSystem({
      bodies: [{ angle: 0, au: 0, kind: "star", name: "Sun", speed: 0 }],
      ring,
      sectors: 2,
      spin: 0,
      star: "Sun",
    });
    ring.topopolis(SEGMENTS, 1, 1, 1);
    sky.patches("body", { mark: api.u8() });
    ring.patches("segment", { mark: api.u8() });

    return { m, tier: 0 };
  },
  topopolis: () =>
    oneWorld((m) => {
      m.topopolis(SEGMENTS, 1, 1, 1);
    }),
};
