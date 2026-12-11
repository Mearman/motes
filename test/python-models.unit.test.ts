import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { instantiate, modelById } from "../src/models/index.ts";
import { isRecord } from "../src/search/internal.ts";
import { fnv1a64 } from "../src/web/index.ts";

const ROOT = join(import.meta.dirname, "..");

/** The snapshot digests the Python models must reproduce, which crates/motes-py's tests check from Python against the same file. */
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

describe("the models written in Python", () => {
  const digests = readDigests();

  it.each(Object.entries(digests.models))(
    "%s has a Python source whose world the TypeScript model reproduces",
    (id, { digest, module }) => {
      expect(readFileSync(join(ROOT, "src", "models", "python", `${module}.py`), "utf8")).toMatch(
        /^def build\(\s*seed: int/mu,
      );
      const instance = instantiate(modelById(id), {}, digests.seed);
      instance.world.run(digests.ticks);
      expect(fnv1a64(instance.world.serialise())).toBe(digest);
    },
  );
});
