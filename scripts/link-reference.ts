import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createModelWorld, listModels } from "@mearman/motes-wasm";
import { defaultSlice, deflateCodec, ENGINE_MAJOR_VERSION, encodeState } from "../src/web/index.ts";
import type { ViewerState } from "../src/web/index.ts";

/**
 * Regenerates the share links the Rust command line must reproduce byte for byte (`crates/motes-cli/tests/fixtures/link-reference.json`): one for every model at its defaults, as the interface opens it, and the number and text spellings the encoder is least obvious about. Run with `node scripts/link-reference.ts`.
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
    fragment: await encodeState(state, deflateCodec),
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
