import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { printPython } from "@mearman/motes/document";
import { fnv1a64 } from "@mearman/motes/web";
import { createModelWorld } from "@mearman/motes-wasm";
import { loadPyodide } from "pyodide";
import type { PyodideAPI } from "pyodide";
import { beforeAll, describe, expect, it } from "vitest";
import { createPythonRuntime } from "../src/runtime/python.ts";
import type {
  PythonDigestRequest,
  PythonDigestResult,
  PythonRuntime,
} from "../src/runtime/python.ts";
import { checkInPython } from "../src/runtime/python-check.ts";
import { diskTemplates } from "../../test/support/documents.ts";
import { pyodideWheel } from "../../test/support/pyodide-wheel.ts";
import { budgetFor } from "../../test/support/test-budget.ts";
import { msPerTick } from "../../test/support/model-costs.ts";

const ROOT = join(import.meta.dirname, "..", "..");
/** What starting Pyodide and installing the engine costs on an idle host in milliseconds, taken as the slowest of repeated runs there: it reads the wheel and the interpreter and compiles them. */
const MS_TO_START = 5000;
/** How many times the cost of a tick of the model in model-costs.ts a tick costs in Python, taken as the slowest of repeated runs on an idle host over every model. */
const PYTHON_FACTOR = 2.5;
/** The runs of one tick that show an edited source runs afresh: the source as printed and as edited. */
const EDITED_RUNS = 2;
/** The tick a program is checked at, and ticks up to it in an order that goes back as well as on. */
const CHECKED_TICK = 12;
const CHECKED_TICKS = [CHECKED_TICK, 0, CHECKED_TICK / 2, 1];
const CHECKED_VALUES = { density: 0.25, size: 16 };
/** The tick a program made to part from the stage does so after. */
const PARTS_AFTER = 6;
const EXPECTED_FORMAT_VERSION = 3;
const MANIFEST_SCHEMA_DESCRIPTOR =
  "motes-v3-manifest|top:baselines,crossLanguageModels,formatVersion,maths,noise,rng,schemaHash,search,searchNumeric,spaces,transfers,worlds|space:axisSizes,cellContaining,cellCount,cellsWithin(0, 2),centres,kind,reverseEdge,rowStart,sources,targets|world:probesAfterEachTick,snapshots";

interface ModelDigests {
  readonly seed: number;
  readonly ticks: number;
  readonly models: Readonly<Record<string, { readonly digest: string }>>;
}

function isObjectRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isModelDigests(value: unknown): value is ModelDigests {
  return (
    isObjectRecord(value) &&
    "seed" in value &&
    typeof value.seed === "number" &&
    "ticks" in value &&
    typeof value.ticks === "number" &&
    "models" in value &&
    isObjectRecord(value.models)
  );
}

function readDigests(): ModelDigests {
  const parsed: unknown = JSON.parse(
    readFileSync(join(ROOT, "crates", "motes", "tests", "golden", "v3_manifest.json"), "utf8"),
  );
  if (!isObjectRecord(parsed)) {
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

/**
 * The Python a library model's template prints.
 * @param id - The model's id.
 * @returns The source.
 * @throws Error when the library has no template of that id.
 */
async function printedTemplate(id: string): Promise<string> {
  const template = await diskTemplates(id);
  if (template === undefined) {
    throw new Error(`${id} has no template`);
  }

  return printPython(template).text;
}

let pyodide: PyodideAPI;
let runtime: PythonRuntime;

beforeAll(
  async () => {
    const indexURL = dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));
    pyodide = await loadPyodide({ indexURL });
    runtime = await createPythonRuntime(pyodide, pyodideWheel());
  },
  budgetFor(1, MS_TO_START),
);

describe("the Python runtime", () => {
  const digests = readDigests();

  // Pyodide installs a wheel from its URL without what the wheel depends on.
  it("imports every module of the package with nothing installed beside it", () => {
    const script = join(ROOT, "crates", "motes-py", "tests", "import_modules.py");
    expect(() => {
      pyodide.runPython(readFileSync(script, "utf8"));
    }).not.toThrow();
  });

  it.each(Object.entries(digests.models))(
    "runs the Python %s on the motes engine to the registered model's world",
    {
      timeout: budgetFor(
        digests.ticks,
        Math.max(...Object.keys(digests.models).map(msPerTick)) * PYTHON_FACTOR,
      ),
    },
    async (id, { digest }) => {
      const result = runtime.run({
        seed: digests.seed,
        source: await printedTemplate(id),
        ticks: digests.ticks,
      });
      expect(result.type === "ran" ? fnv1a64(result.snapshot) : result).toBe(digest);
      expect(result).toMatchObject({ tick: digests.ticks });
    },
  );

  it(
    "runs an edited source afresh",
    { timeout: budgetFor(EDITED_RUNS, msPerTick("life") * PYTHON_FACTOR) },
    async () => {
      const source = await printedTemplate("life");
      const first = runtime.run({ seed: 1, source, ticks: 1 });
      const edited = runtime.run({
        seed: 1,
        source: source.replace("initial=0.3", "initial=0.6"),
        ticks: 1,
      });
      expect(first.type === "ran" && edited.type === "ran").toBe(true);
      expect(first).not.toEqual(edited);
    },
  );

  it("reports an exception with the line of the model it was raised on", () => {
    const source =
      'import motes\n\n\ndef build(seed: int) -> motes.World:\n    raise ValueError("no world")\n';
    expect(runtime.run({ seed: 1, source, ticks: 1 })).toEqual({
      line: 5,
      message: "ValueError: no world",
      type: "failed",
    });
  });

  it(
    "gives the digest of any tick at the values asked for, equal to the registered model's",
    { timeout: budgetFor(CHECKED_TICKS.length * CHECKED_TICK, msPerTick("life") * PYTHON_FACTOR) },
    async () => {
      const source = await printedTemplate("life");
      using world = createModelWorld("life", CHECKED_VALUES, digests.seed);
      const straight = [fnv1a64(world.serialise())];
      for (let tick = 1; tick <= CHECKED_TICK; tick++) {
        world.step();
        straight.push(fnv1a64(world.serialise()));
      }
      for (const tick of CHECKED_TICKS) {
        expect(
          runtime.digest({ seed: digests.seed, source, tick, values: CHECKED_VALUES }),
        ).toEqual({ digest: straight[tick], type: "digested" });
      }
    },
  );

  it("finds the tick a program parts from another at, and the line of one that fails there", async () => {
    const digestIn = async (request: PythonDigestRequest): Promise<PythonDigestResult> =>
      Promise.resolve(runtime.digest(request));
    const model = (body: string): string =>
      [
        "from motes.model import model, pick, tick, u8",
        "",
        'fading = model("fading")',
        'fading.torus([4, 4], "moore")',
        'cell = fading.patches("cell", grass=u8(0))',
        '@fading.rule("fade", cell, "synchronous")',
        "def fade(me):",
        `    ${body}`,
        'fading.metric("ticks", lambda: tick())',
        'fading.layer(cell.grass, "Grass", "binary", (0, 1))',
        "build = fading.build",
        "",
      ].join("\n");
    const plain = model("me.set(cell.grass, 0)");
    const parts = model(`me.set(cell.grass, 1 if tick() >= ${String(PARTS_AFTER)} else 0)`);
    const stage = {
      digestAt: async (tick: number): Promise<string> => {
        const result = await digestIn({ seed: 1, source: plain, tick, values: {} });
        if (result.type === "failed") {
          throw new Error(result.message);
        }

        return result.digest;
      },
      seed: 1,
      tick: CHECKED_TICK,
      values: {},
    };
    await expect(checkInPython(plain, stage, digestIn)).resolves.toEqual({
      digest: await stage.digestAt(CHECKED_TICK),
      tick: CHECKED_TICK,
      type: "identical",
    });
    // The rule that reads a tick makes the world of the next.
    await expect(checkInPython(parts, stage, digestIn)).resolves.toMatchObject({
      tick: PARTS_AFTER + 1,
      type: "differs",
    });
    const fails = plain.replace("me.set(cell.grass, 0)", "me.set(cell.grass, pick([]))");
    await expect(checkInPython(fails, stage, digestIn)).resolves.toEqual({
      line: fails.split("\n").findIndex((line) => line.includes("pick([])")) + 1,
      message: "ValueError: pick needs a non-empty list",
      type: "failed",
    });
  });

  it("reports a syntax error with its line", () => {
    const result = runtime.run({ seed: 1, source: "x = 1\ndef build(:\n", ticks: 1 });
    expect(result).toMatchObject({ line: 2, type: "failed" });
  });
});
