import { describe, expect, test } from "vitest";
import { callbackOf } from "@mearman/motes-wasm";
import type { ModelCallback } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";

const SEED = 7;
const SIDE = 3;
const CHUNK = 4;

/** A model of one patches kind on a small torus, with nothing that fails. */
function declared(): {
  readonly cell: api.PatchKind<{ readonly heat: api.FieldSpec }>;
  readonly m: api.Model;
} {
  const m = api.model("failing");
  m.torus([SIDE, SIDE], "moore");

  return { cell: m.patches("cell", { heat: api.f64(0) }), m };
}

/** What a function throws. */
function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("nothing was thrown");
}

/** The error every failing callback here throws. */
class Failure extends Error {}

function fail(): never {
  throw new Failure("this callback fails");
}

describe("the callback an error left", () => {
  const cases: readonly {
    readonly expected: ModelCallback;
    readonly run: () => unknown;
    readonly what: string;
  }[] = [
    {
      expected: { name: "side", role: "constant" },
      run: () => {
        const m = api.model("failing");
        m.torus([m.constant("side", fail), SIDE], "moore");
        m.patches("cell", {});
        m.build(SEED);
      },
      what: "a constant, in the space it sizes",
    },
    {
      expected: { role: "space", tier: undefined },
      run: () => {
        const m = api.model("failing");
        m.torus([fail, SIDE], "moore");
        m.patches("cell", {});
        m.build(SEED);
      },
      what: "the space",
    },
    {
      expected: { label: "Heat", role: "layer" },
      run: () => {
        const { cell, m } = declared();
        m.layer(cell.heat, "Heat", "sequential", [0, fail]);
        m.build(SEED);
      },
      what: "a layer",
    },
    {
      expected: { name: "graze", role: "rule", tier: undefined },
      run: () => {
        const { cell, m } = declared();
        m.rule("graze", cell, "synchronous", fail);
        m.build(SEED).step();
      },
      what: "a rule",
    },
    {
      expected: { role: "setup", tier: undefined },
      run: () => {
        const { m } = declared();
        m.setup(1, fail);
        m.build(SEED);
      },
      what: "the setup",
    },
    {
      expected: { name: "warmth", role: "metric" },
      run: () => {
        const { m } = declared();
        m.metric("warmth", fail);
        m.build(SEED).metrics();
      },
      what: "a metric",
    },
    {
      expected: { kind: "cell", name: "height", role: "field" },
      run: () => {
        const m = api.model("failing");
        m.torus([SIDE, SIDE], "moore");
        const cell = m.patches("cell", { height: api.generated(CHUNK, fail) });
        // The field is computed when the metric first reads it, so the error crosses both.
        m.metric("height", () => api.total(cell.height));
        m.build(SEED).metrics();
      },
      what: "a generated field, in the metric that reads it",
    },
    {
      expected: { name: "work", role: "rule", tier: "low" },
      run: () => {
        const { low, m } = tiered();
        low.rule("work", low.patches("floor", { heat: api.f64(0) }), "synchronous", fail);
        m.build(SEED).step();
      },
      what: "a rule of a tier",
    },
    {
      expected: { name: "rain", role: "coupling" },
      run: () => {
        const { high, low, m } = tiered();
        low.patches("floor", { heat: api.f64(0) });
        m.coupling("rain", { child: low, ledgers: [], parent: high, period: 1 });
        m.down("rain", fail);
        m.build(SEED).step();
      },
      what: "a coupling",
    },
  ];

  test.each(cases)("is $what, and the error is the one thrown", ({ expected, run }) => {
    const error = thrownBy(run);
    expect(error).toBeInstanceOf(Failure);
    expect(callbackOf(error)).toStrictEqual(expected);
  });

  test("is none for an error no callback threw", () => {
    const { m } = declared();
    expect(callbackOf(thrownBy(() => m.build(SEED, { nothing: 1 })))).toBeUndefined();
    expect(callbackOf("not an error")).toBeUndefined();
  });
});

/** A model of two tiers, the first with a patches kind. */
function tiered(): { readonly high: api.Tier; readonly low: api.Tier; readonly m: api.Model } {
  const m = api.model("failing");
  const high = m.tier("high");
  const low = m.tier("low");
  high.torus([SIDE, SIDE], "moore");
  low.torus([SIDE, SIDE], "moore");
  high.patches("sky", { heat: api.f64(0) });

  return { high, low, m };
}
