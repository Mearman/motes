import { describe, expect, test } from "vitest";
import type { SpaceKind } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";
import { storedManifest } from "./stored-goldens.ts";

type Kind = SpaceKind["kind"];

/** A model declared with the model API and the tier whose space is of the kind it is listed under. */
interface Declared {
  readonly m: api.Model;
  readonly tier: number;
}

const SEED = 7;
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

/** For every kind of space the engine defines, a model whose world has a space of that kind. Keyed by the `kind` of `SpaceKind`, so a kind added to the engine's union fails to compile here until the model API can declare it. */
const DECLARED: Readonly<Record<Kind, () => Declared>> = {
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

describe("the kinds of space the model API declares", () => {
  test("are every kind of space the engine's golden spaces hold", () => {
    const engineKinds = new Set(
      Object.values(storedManifest().spaces).map((entry) => {
        if (typeof entry !== "object" || entry === null || !("kind" in entry)) {
          throw new TypeError("a golden space has no kind");
        }
        const { kind } = entry;
        if (
          typeof kind !== "object" ||
          kind === null ||
          !("kind" in kind) ||
          typeof kind.kind !== "string"
        ) {
          throw new TypeError("a golden space's kind has no kind");
        }

        return kind.kind;
      }),
    );
    const byName = (a: string, b: string): number => a.localeCompare(b);
    expect([...engineKinds].toSorted(byName)).toStrictEqual(Object.keys(DECLARED).toSorted(byName));
  });

  for (const [kind, declared] of Object.entries(DECLARED)) {
    test(`include a space of kind ${kind}`, () => {
      const { m, tier } = declared();
      expect(m.build(SEED).tierSpace(tier).spaceKind.kind).toBe(kind);
    });
  }
});
