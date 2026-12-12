import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import type { World } from "@mearman/motes-wasm";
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
  readonly models: Readonly<Record<string, { readonly digest: string; readonly module: string }>>;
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
