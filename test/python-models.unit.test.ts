import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createModelWorld, listModels } from "@mearman/motes-wasm";
import type { ModelDefinition, ModelWorld, Values, World } from "@mearman/motes-wasm";
import {
  build as buildForestFireModel,
  definition as forestFireDefinition,
} from "../examples/typescript/model/forest-fire.ts";
import {
  build as buildLifeModel,
  definition as lifeDefinition,
} from "../examples/typescript/model/life.ts";
import { build as buildFlocking } from "../examples/typescript/flocking.ts";
import { build as buildForestFire } from "../examples/typescript/forest-fire.ts";
import { build as buildHeatDiffusion } from "../examples/typescript/heat-diffusion.ts";
import { build as buildLife } from "../examples/typescript/life.ts";
import { isRecord } from "./support/records.ts";
import { fnv1a64 } from "../src/web/index.ts";

const ROOT = join(import.meta.dirname, "..");

/** The snapshot digests the Python and TypeScript sources of the models must reproduce, which crates/motes-py's tests check from Python against the same file. */
interface ModelDigests {
  readonly seed: number;
  readonly ticks: number;
  readonly models: Readonly<
    Record<
      string,
      { readonly digest: string; readonly module: string; readonly modelApi?: boolean }
    >
  >;
}

function isModelDigests(value: unknown): value is ModelDigests {
  return (
    isRecord(value) &&
    typeof value.seed === "number" &&
    typeof value.ticks === "number" &&
    isRecord(value.models)
  );
}

function readDigests(): ModelDigests {
  const parsed: unknown = JSON.parse(
    readFileSync(join(ROOT, "test", "fixtures", "python-model-digests.json"), "utf8"),
  );
  if (!isModelDigests(parsed)) {
    throw new TypeError("python-model-digests.json is malformed");
  }

  return parsed;
}

/** The TypeScript sources of the models, each building a world on the WebAssembly engine as its Python source does on the Python package. */
const TYPESCRIPT_MODELS: Readonly<Record<string, (seed: number) => World>> = {
  flocking: buildFlocking,
  "forest-fire": (seed) => buildForestFire(seed),
  "heat-diffusion": (seed) => buildHeatDiffusion(seed),
  life: buildLife,
};

describe("the models written in Python and TypeScript", () => {
  const digests = readDigests();

  it.each(Object.entries(digests.models))(
    "%s has a Python source, and the registered model and the TypeScript source reach its world",
    (id, { digest, module }) => {
      expect(readFileSync(join(ROOT, "examples", "python", `${module}.py`), "utf8")).toMatch(
        /^def build\(\s*seed: int/mu,
      );
      using registered = createModelWorld(id, {}, digests.seed);
      registered.run(digests.ticks);
      expect(fnv1a64(registered.serialise())).toBe(digest);
      const build = TYPESCRIPT_MODELS[id];
      if (build === undefined) {
        throw new Error(`${id} has no TypeScript source`);
      }
      const world = build(digests.seed);
      world.run(digests.ticks);
      expect(fnv1a64(world.serialise())).toBe(digest);
    },
  );
});

/** The models written against the model API, which declare the registered model's parameters, layers and metrics as well as its world. */
const MODEL_API_SOURCES: Readonly<
  Record<
    string,
    {
      readonly build: (seed: number, values?: Values) => ModelWorld;
      readonly definition: () => ModelDefinition;
    }
  >
> = {
  "forest-fire": { build: buildForestFireModel, definition: forestFireDefinition },
  life: { build: buildLifeModel, definition: lifeDefinition },
};

/** Values that differ from every default, so a parameter that was not wired through changes the world. */
const CHOSEN: Readonly<Record<string, Values>> = {
  "forest-fire": { density: 0.4, growth: 0.02, neighbourhood: "moore", size: 20 },
  life: { density: 0.25, size: 24 },
};

describe("the models declared with the model API", () => {
  const digests = readDigests();
  const declared = Object.entries(digests.models).filter(([, entry]) => entry.modelApi === true);

  it("are every model the fixture marks", () => {
    expect(declared.map(([id]) => id).toSorted()).toStrictEqual(
      Object.keys(MODEL_API_SOURCES).toSorted(),
    );
  });

  it.each(declared)(
    "%s reaches the registered world and describes the registered model",
    (id, { digest }) => {
      const source = MODEL_API_SOURCES[id];
      const registered = listModels().find((model) => model.id === id);
      if (source === undefined || registered === undefined) {
        throw new Error(`${id} has no model API source or no registered model`);
      }
      expect(source.definition()).toStrictEqual(registered);
      using world = source.build(digests.seed);
      world.run(digests.ticks);
      expect(fnv1a64(world.serialise())).toBe(digest);
      using reference = createModelWorld(id, {}, digests.seed);
      reference.run(digests.ticks);
      expect(world.metrics()).toStrictEqual(reference.metrics());
      expect(world.layers).toStrictEqual(reference.layers);
      expect(world.space()).toStrictEqual(reference.space());
      for (const layer of reference.layers) {
        expect(world.layerData(layer.kind, layer.field)).toStrictEqual(
          reference.layerData(layer.kind, layer.field),
        );
      }
    },
  );

  it.each(declared)("%s follows chosen values as the registered model does", (id) => {
    const source = MODEL_API_SOURCES[id];
    const values = CHOSEN[id];
    if (source === undefined || values === undefined) {
      throw new Error(`${id} has no model API source or chosen values`);
    }
    using world = source.build(digests.seed, values);
    using reference = createModelWorld(id, values, digests.seed);
    world.run(digests.ticks);
    reference.run(digests.ticks);
    expect(world.values).toStrictEqual(reference.values);
    expect(fnv1a64(world.serialise())).toBe(fnv1a64(reference.serialise()));
    expect(world.metrics()).toStrictEqual(reference.metrics());
  });
});
