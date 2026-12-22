import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createModelWorld, listModels } from "@mearman/motes-wasm";
import type { Values } from "@mearman/motes-wasm";
import { defaultSlice, deflateCodec, ENGINE_MAJOR_VERSION, encodeState } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import type { ViewerState } from "../src/web/index.ts";

/**
 * Regenerates the share links the Rust encoder must reproduce byte for byte (`crates/motes-cli/tests/fixtures/link-reference.json`), which the command line, the WebAssembly package and the Python package all call: one for every model at its defaults, as the interface opens it, the number and text spellings the encoder is least obvious about, and runs of models at other values, seeds and ticks. A case built from a model's world (`fromModel`) is one `motes link` reproduces from its model, values, seed and tick. Run with `node scripts/link-reference.ts`.
 */
interface Case {
  readonly name: string;
  readonly fromModel: boolean;
  readonly state: ViewerState;
}

const cases: Case[] = listModels().map((model) => {
  using world = createModelWorld(model.id, {}, 1);
  const slice = defaultSlice(world);

  return {
    name: `${model.id} defaults`,
    fromModel: true,
    state: {
      engine: ENGINE_MAJOR_VERSION,
      model: { id: model.id, kind: "id" },
      seed: 1,
      tick: 0,
      values: world.values,
      view: { axes: slice.axes, cells: true, fixed: slice.fixed, hiddenAgents: [], layer: 0 },
    },
  };
});

const MIDDLE = 24;
const life: Pick<ViewerState, "engine" | "model" | "view"> = {
  engine: ENGINE_MAJOR_VERSION,
  model: { id: "life", kind: "id" },
  view: { axes: [0, 1], cells: true, fixed: [MIDDLE, MIDDLE], hiddenAgents: [], layer: 0 },
};
cases.push(
  {
    name: "largest seed and a late tick",
    fromModel: false,
    state: { ...life, seed: 4_294_967_295, tick: 123_456, values: { density: 0.3, size: 48 } },
  },
  {
    name: "number spellings",
    fromModel: false,
    state: {
      ...life,
      seed: 0,
      tick: 0,
      values: {
        a: 0.1,
        b: 1e-7,
        c: 1e21,
        d: 123_456_789_012_345_680_000,
        e: -0,
        f: 0.000_001,
        g: 1.5e300,
        h: -2.5e-10,
        i: 100,
        j: 1.234_567_890_123_456e-5,
        k: 5e-324,
        l: Number.MAX_VALUE,
        m: 999_999_999_999_999_900_000,
      },
    },
  },
  {
    name: "text and unsorted names",
    fromModel: false,
    state: { ...life, seed: 7, tick: 9, values: { zebra: "stripe", alpha: 2, mode: "b-c" } },
  },
);

/** Runs of registered models away from their defaults, seed 1 and tick 0, as a search row or a binding's share link holds them: chosen values over the defaults, a seed and a tick, in the view the app opens the run with. */
const runs: readonly {
  readonly name: string;
  readonly model: string;
  readonly values: Values;
  readonly seed: number;
  readonly tick: number;
}[] = [
  {
    name: "life as a search row",
    model: "life",
    values: { density: 0.400_184_198_189_526_8, size: 8 },
    seed: 3_815_847_871,
    tick: 5,
  },
  {
    name: "sandpile with a chosen drive",
    model: "sandpile",
    values: { drive: "centre", size: 6 },
    seed: 477_975_848,
    tick: 20,
  },
  {
    name: "particles in three dimensions",
    model: "particles",
    values: { count: 20, dimensions: 3, size: 9 },
    seed: 11,
    tick: 40,
  },
  { name: "trails drawing", model: "trails", values: { size: 8, walkers: 2 }, seed: 7, tick: 3 },
  {
    name: "hex trails drawing",
    model: "hex-trails",
    values: { size: 6, walkers: 2 },
    seed: 7,
    tick: 3,
  },
  { name: "heavens-river at a later tick", model: "heavens-river", values: {}, seed: 7, tick: 20 },
];
for (const run of runs) {
  using world = createModelWorld(run.model, run.values, run.seed);
  const slice = defaultSlice(world);
  cases.push({
    name: run.name,
    fromModel: true,
    state: {
      engine: ENGINE_MAJOR_VERSION,
      model: { id: run.model, kind: "id" },
      seed: run.seed,
      tick: run.tick,
      values: world.values,
      view: { axes: slice.axes, cells: true, fixed: slice.fixed, hiddenAgents: [], layer: 0 },
    },
  });
}

const rows = await Promise.all(
  cases.map(async ({ name, fromModel, state }) => ({
    name,
    fromModel,
    model: state.model.kind === "id" ? state.model.id : "",
    seed: state.seed,
    tick: state.tick,
    values: state.values,
    // The command line writes every layer drawn, so the fixture holds only the view keys it spells.
    view: { axes: state.view.axes, fixed: state.view.fixed, layer: state.view.layer },
    fragment: await encodeState(state, deflateCodec, diskTemplates),
  })),
);
/** Orders the keys of every object, which the lint of JSON files requires and which changes nothing the Rust test reads. */
function sortKeys(_key: string, value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value).toSorted(([left], [right]) => (left < right ? -1 : 1)),
  );
}

writeFileSync(
  join(
    import.meta.dirname,
    "..",
    "crates",
    "motes-cli",
    "tests",
    "fixtures",
    "link-reference.json",
  ),
  `${JSON.stringify(rows, sortKeys, 2)}\n`,
);
