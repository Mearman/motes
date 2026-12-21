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
import { budgetFor } from "./support/test-budget.ts";
import { msPerTick } from "./support/model-costs.ts";

const ROOT = join(import.meta.dirname, "..");
const EXPECTED_FORMAT_VERSION = 3;
/** How many worlds a model's test runs for the baseline's ticks: the registered model and the TypeScript source. */
const WORLDS_RUN = 2;
/** How many times the engine's own cost of a tick the test costs for each tick of each world it runs, taken as the slowest of repeated runs on an idle host over every model: the registered model and the TypeScript source are stepped to the digest. */
const SOURCE_FACTOR = 2;
const MANIFEST_SCHEMA_DESCRIPTOR =
  "motes-v3-manifest|top:baselines,crossLanguageModels,formatVersion,maths,noise,rng,schemaHash,search,searchNumeric,spaces,transfers,worlds|space:axisSizes,cellContaining,cellCount,cellsWithin(0, 2),centres,kind,reverseEdge,rowStart,sources,targets|world:probesAfterEachTick,snapshots";

/** The snapshot digests the Python and TypeScript sources of the models must reproduce, read from `v3_manifest.json`. */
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
    readFileSync(join(ROOT, "crates", "motes", "tests", "golden", "v3_manifest.json"), "utf8"),
  );
  if (!isRecord(parsed)) {
    throw new TypeError("v3_manifest.json is malformed");
  }
  if (parsed.formatVersion !== EXPECTED_FORMAT_VERSION) {
    throw new Error(`expected formatVersion === 3, got ${String(parsed.formatVersion)}`);
  }
  const expectedHash = fnv1a64(new TextEncoder().encode(MANIFEST_SCHEMA_DESCRIPTOR));
  if (parsed.schemaHash !== expectedHash) {
    throw new Error(`expected schemaHash ${expectedHash}, got ${String(parsed.schemaHash)}`);
  }
  const crossLanguage = parsed.crossLanguageModels;
  if (!isModelDigests(crossLanguage)) {
    throw new TypeError("v3_manifest.json crossLanguageModels is malformed");
  }

  return crossLanguage;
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
    {
      timeout: budgetFor(
        digests.ticks * WORLDS_RUN,
        Math.max(...Object.keys(digests.models).map(msPerTick)) * SOURCE_FACTOR,
      ),
    },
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
