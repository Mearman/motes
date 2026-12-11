import { describe, expect, it } from "vitest";
import { createCubicLattice, createWorld } from "../src/core/index.ts";
import { defineModel, evaluateModel, instantiate, resolveValues } from "../src/models/index.ts";
import type { ModelDefinition } from "../src/models/index.ts";

const RING_SIZE = 6;
const STEPS = 7;
const SEED_A = 11;
const SEED_B = 12;
const HIGH = 10;
const OUT_OF_RANGE = 11;
const FRACTION = 2.5;
const DEFAULT_RATE = 0.5;

/** A small model whose only behaviour is a random walk of one counter, so metrics depend on the seed. */
function toy(overrides: Partial<ModelDefinition> = {}): ModelDefinition {
  return {
    baselineTicks: STEPS,
    build: (values, seed) => {
      const space = createCubicLattice([{ size: RING_SIZE, wrap: true }], "von-neumann");
      const world = createWorld({
        kinds: [{ anchored: true, fields: { n: { initial: 0, type: "f64" } }, name: "c" }],
        seed,
        space,
        systems: [
          {
            kind: "c",
            mode: "sequential",
            name: "step",
            run: (mote, context) => {
              mote.set("n", mote.get("n") + Number(values.rate) * context.rng.nextFloat());
            },
          },
        ],
      });

      return {
        layers: [{ field: "n", kind: "c", label: "n", palette: "sequential", range: "auto" }],
        metrics: () => ({ total: world.total("c", "n") }),
        space,
        world,
      };
    },
    category: "lattice",
    defaults: { mode: "a", rate: DEFAULT_RATE, size: RING_SIZE },
    id: "toy",
    parameters: {
      mode: { choices: ["a", "b"], kind: "choice" },
      rate: { kind: "real", max: 1, min: 0 },
      size: { kind: "integer", max: HIGH, min: 1 },
    },
    summary: "A test model.",
    title: "Toy",
    ...overrides,
  };
}

describe("resolveValues", () => {
  it("fills every parameter from the defaults and lets chosen values win", () => {
    const model = defineModel(toy());
    expect(resolveValues(model, {})).toEqual({ mode: "a", rate: DEFAULT_RATE, size: RING_SIZE });
    expect(resolveValues(model, { mode: "b" })).toEqual({
      mode: "b",
      rate: DEFAULT_RATE,
      size: RING_SIZE,
    });
  });

  it("rejects unknown names, out-of-range numbers, fractions for integers and non-choices", () => {
    const model = defineModel(toy());
    expect(() => resolveValues(model, { nope: 1 })).toThrow(RangeError);
    expect(() => resolveValues(model, { size: OUT_OF_RANGE })).toThrow(RangeError);
    expect(() => resolveValues(model, { size: FRACTION })).toThrow(RangeError);
    expect(() => resolveValues(model, { rate: -1 })).toThrow(RangeError);
    expect(() => resolveValues(model, { rate: Number.NaN })).toThrow(RangeError);
    expect(() => resolveValues(model, { mode: "c" })).toThrow(RangeError);
    expect(() => resolveValues(model, { rate: "fast" })).toThrow(RangeError);
  });
});

describe("defineModel", () => {
  it("rejects a default that is missing, unknown or out of range, and a bad baseline length", () => {
    expect(() => defineModel(toy({ defaults: { mode: "a", rate: DEFAULT_RATE } }))).toThrow(
      RangeError,
    );
    expect(() =>
      defineModel(toy({ defaults: { mode: "a", rate: DEFAULT_RATE, size: OUT_OF_RANGE } })),
    ).toThrow(RangeError);
    expect(() => defineModel(toy({ baselineTicks: -1 }))).toThrow(RangeError);
    expect(() => defineModel(toy({ baselineTicks: FRACTION }))).toThrow(RangeError);
  });
});

describe("instantiate and evaluateModel", () => {
  it("builds a world at tick 0 with the model's layers", () => {
    const instance = instantiate(defineModel(toy()), {}, SEED_A);
    expect(instance.world.tick).toBe(0);
    expect(instance.layers.map((layer) => layer.field)).toEqual(["n"]);
  });

  it("is deterministic for a seed and varies across seeds", () => {
    const model = defineModel(toy());
    const first = evaluateModel(model, {}, SEED_A, STEPS);
    expect(evaluateModel(model, {}, SEED_A, STEPS)).toEqual(first);
    expect(evaluateModel(model, {}, SEED_B, STEPS)).not.toEqual(first);
  });

  it("uses chosen parameter values", () => {
    const model = defineModel(toy());
    expect(evaluateModel(model, { rate: 0 }, SEED_A, STEPS)).toEqual({ total: 0 });
  });
});
