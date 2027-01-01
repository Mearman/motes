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

  /** The parameter's value in the world built from the advised form, which adds two to it. */
  const SIZE = 10;

  // Arithmetic on the parameter or the constant itself, which untyped code can write.
  const slips: readonly (readonly [string, (named: unknown) => unknown, RegExp])[] = [
    ["a number added to it", (named) => (named as number) + 2, /made by adding to a/u],
    ["it added to a number", (named) => 2 + (named as number), /made by adding to a/u],
    ["a number taken from it", (named) => (named as number) - 2, /arithmetic other than adding/u],
    ["it multiplied", (named) => (named as number) * 2, /arithmetic other than adding/u],
    ["it divided", (named) => (named as number) / 2, /arithmetic other than adding/u],
    ["it raised to a power", (named) => (named as number) ** 2, /arithmetic other than adding/u],
  ];

  describe.each(["a parameter", "a constant"])("made from %s itself", (which) => {
    test.each(slips)("with %s is refused with one way that works", (_, slip, made) => {
      const m = model("probe");
      const parameter = m.integer("size", { initial: SIZE, max: 40, min: 4 });
      const size: Readonly<{ value: number }> =
        which === "a parameter" ? parameter : m.constant("size2", () => parameter.value);
      let refusal = "";
      try {
        Reflect.apply(m.constant, undefined, ["side", slip(size)]);
      } catch (error) {
        refusal = String(error);
      }
      expect(refusal).toMatch(made);
      expect(refusal).not.toMatch(/object Object/u);
      // Every form the message advises is this one, and it is accepted where the refused value was.
      expect([...refusal.matchAll(/as in ([^,]+)/gu)].map(([, form]) => form)).toEqual([
        "() => size.value + 2",
      ]);
      const side = m.constant("side", () => size.value + 2);
      m.torus([side, side]);
      m.patches("cell", {});
      expect(m.build(1).space().axisSizes).toEqual([SIZE + 2, SIZE + 2]);
    });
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
