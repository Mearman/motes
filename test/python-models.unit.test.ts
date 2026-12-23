import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import { diskTemplates } from "./support/documents.ts";
import { runPrinted } from "./support/printed-corpus.ts";
import { isRecord } from "./support/records.ts";
import { fnv1a64 } from "../src/web/index.ts";
import { budgetFor } from "./support/test-budget.ts";
import { msPerTick } from "./support/model-costs.ts";

const ROOT = join(import.meta.dirname, "..");
const EXPECTED_FORMAT_VERSION = 3;
/** How many worlds a model's test runs for the baseline's ticks: the registered model and the TypeScript its template prints. */
const WORLDS_RUN = 2;
const MANIFEST_SCHEMA_DESCRIPTOR =
  "motes-v3-manifest|top:baselines,crossLanguageModels,formatVersion,maths,noise,rng,schemaHash,search,searchNumeric,spaces,transfers,worlds|space:axisSizes,cellContaining,cellCount,cellsWithin(0, 2),centres,kind,reverseEdge,rowStart,sources,targets|world:probesAfterEachTick,snapshots";

/** The snapshot digests the programs printed from the models' templates must reproduce, read from `v3_manifest.json`. */
interface ModelDigests {
  readonly seed: number;
  readonly ticks: number;
  readonly models: Readonly<Record<string, { readonly digest: string }>>;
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

const directory = mkdtempSync(join(tmpdir(), "motes-printed-models-"));
afterAll(() => {
  rmSync(directory, { force: true, recursive: true });
});

describe("the models printed from their templates", () => {
  const digests = readDigests();

  // The Python the same templates print runs on the wheel (`crates/motes-py/tests/test_models.py`) and in Pyodide (`app/test/python-runtime.unit.test.ts`) against the same digests.
  it.each(Object.entries(digests.models))(
    "%s printed as TypeScript reaches the world of the registered model",
    {
      timeout: budgetFor(
        digests.ticks * WORLDS_RUN,
        Math.max(...Object.keys(digests.models).map(msPerTick)),
      ),
    },
    async (id, { digest }) => {
      using registered = createModelWorld(id, {}, digests.seed);
      registered.run(digests.ticks);
      expect(fnv1a64(registered.serialise())).toBe(digest);
      const template = await diskTemplates(id);
      if (template === undefined) {
        throw new Error(`${id} has no template`);
      }
      const printed = await runPrinted(template, id, directory, {
        seed: digests.seed,
        ticks: digests.ticks,
      });
      expect(printed.digest).toBe(digest);
    },
  );
});
