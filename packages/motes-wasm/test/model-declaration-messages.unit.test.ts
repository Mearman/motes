import { describe, expect, test } from "vitest";
import { model } from "@mearman/motes-wasm/model";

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

  test("names the constant it was given to", () => {
    expect(() => {
      Reflect.apply(model("probe").constant, undefined, ["side", undefined]);
    }).toThrow(/the constant side/u);
  });
});
