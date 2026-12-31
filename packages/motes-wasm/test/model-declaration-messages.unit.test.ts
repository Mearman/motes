import { describe, expect, test } from "vitest";
import { callbackOf } from "@mearman/motes-wasm";
import { model } from "@mearman/motes-wasm/model";
import type { Constant, Model } from "@mearman/motes-wasm/model";

const SIDE = 4;

describe("a constant's name", () => {
  test.each(["SIDE", "sideLength", "side_length", "S1"])("may be %s", (name) => {
    const m = model("probe");
    const side = m.constant(name, SIDE);
    m.torus([side, side]);
    m.patches("cell", {});
    expect(m.build(1).space().axisSizes).toEqual([SIDE, SIDE]);
  });
});

describe("a name that is not allowed", () => {
  test.each([
    ["a constant", (name: string): unknown => model("probe").constant(name, 1), "side-length"],
    ["a kind", (name: string): unknown => model("probe").patches(name, {}), "Cell"],
    [
      "a parameter",
      (name: string): unknown => model("probe").integer(name, { initial: 1, max: 2, min: 0 }),
      "Size",
    ],
    ["the model id", (name: string): unknown => model(name), "Game of Life"],
    ["a tier", (name: string): unknown => model("probe").tier(name), "Ring"],
  ])("of %s is refused with what is allowed", (_what, declare, name) => {
    expect(() => declare(name)).toThrow(/is not an allowed name; .*letter/u);
  });
});

describe("a value that is no number", () => {
  // What untyped JavaScript can hand a declaration that TypeScript refuses.
  const wrong = [undefined, null, "4", Number.NaN, true, {}, [SIDE], "[object Object]2"];
  const declarations: readonly (readonly [string, (given: unknown) => void])[] = [
    [
      "a constant",
      (given) => {
        Reflect.apply(model("probe").constant, undefined, ["side", given]);
      },
    ],
    [
      "a size",
      (given) => {
        Reflect.apply(model("probe").torus, undefined, [[SIDE, given]]);
      },
    ],
    [
      "a frequency",
      (given) => {
        Reflect.apply(model("probe").sphere, undefined, [given]);
      },
    ],
    [
      "a node count",
      (given) => {
        Reflect.apply(model("probe").smallWorld, undefined, [given, 1, 0, 1]);
      },
    ],
    [
      "an end of a range",
      (given) => {
        const m = model("probe");
        const cell = m.patches("cell", {});

        Reflect.apply(m.layer, undefined, [
          { field: "on", kind: cell.name },
          "On",
          "binary",
          [0, given],
        ]);
      },
    ],
  ];

  test.each(declarations)("is refused where %s is declared", (_what, declare) => {
    for (const given of wrong) {
      expect(() => {
        declare(given);
      }).toThrow(/a number, a parameter, a constant or a function/u);
    }
  });

  test.each([
    ["a parameter plus a number", (size: unknown): unknown => (size as number) + 2],
    ["a number plus a parameter", (size: unknown): unknown => 2 + (size as number)],
  ])("says what %s is without the words JavaScript gives an object", (_, sum) => {
    const m = model("probe");
    const size = m.integer("size", { initial: 10, max: 40, min: 4 });
    const refused = (): unknown => Reflect.apply(m.constant, undefined, ["side", sum(size)]);
    expect(refused).toThrow(/adding to a parameter or a constant itself.*size\.value$/u);
    expect(refused).not.toThrow(/object Object/u);
  });

  test("names the constant it was given to", () => {
    expect(() => {
      Reflect.apply(model("probe").constant, undefined, ["side", undefined]);
    }).toThrow(/the constant side/u);
  });
});

describe("a constant that works out to no size", () => {
  const FRACTION = 9.6;

  test.each([
    [
      "a lattice",
      (m: Readonly<Model>, side: Readonly<Constant>): void => {
        m.torus([side, SIDE]);
      },
    ],
    [
      "a hexagonal lattice",
      (m: Readonly<Model>, side: Readonly<Constant>): void => {
        m.hex(side, SIDE);
      },
    ],
    [
      "a sphere",
      (m: Readonly<Model>, side: Readonly<Constant>): void => {
        m.sphere(side);
      },
    ],
  ])("is refused by its name in %s", (_what, declare) => {
    const m = model("probe");
    declare(
      m,
      m.constant("side", () => FRACTION),
    );
    m.patches("cell", {});
    let thrown: unknown;
    try {
      m.build(1);
    } catch (error) {
      thrown = error;
    }
    expect(String(thrown)).toContain(
      "is a whole number of at least 1, and the constant side is 9.6",
    );
    expect(callbackOf(thrown)).toEqual({ name: "side", role: "constant" });
  });
});
