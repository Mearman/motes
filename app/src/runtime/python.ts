import type { PyodideAPI } from "pyodide";
import { definitionOf } from "./definition.ts";
import type { DescribeResult } from "./describe-protocol.ts";
import { failureOf, HOME, MODEL_FILE, MODULE } from "./python-module.ts";
import { createPythonPrograms } from "./python-program.ts";

/** A model to run: its Python source, which defines `build(seed)` returning a `motes.World`, the seed and how many ticks to run. */
export interface PythonRunRequest {
  readonly source: string;
  readonly seed: number;
  readonly ticks: number;
}

/** What a run gives: the world's tick and snapshot, or the Python exception it raised with the line of the model it points at. */
export type PythonRunResult =
  | { readonly type: "failed"; readonly message: string; readonly line?: number | undefined }
  | { readonly type: "ran"; readonly tick: number; readonly snapshot: Uint8Array };

/** Runs Python models on the motes engine inside one Pyodide. */
export interface PythonRuntime {
  /**
   * Runs a model afresh: its module is imported anew, so an edited source takes effect.
   * @param request - The model, the seed and the ticks.
   * @returns The result.
   */
  readonly run: (request: PythonRunRequest) => PythonRunResult;
  /**
   * Reads the definition of a model written with the model API, loading its module anew.
   * @param source - The model's source.
   * @returns The definition, or why the module did not load or its world did not build.
   */
  readonly describe: (source: string) => DescribeResult;
}

/**
 * Python that writes the model's source where it is imported from, imports it afresh, builds and runs it, and ends with the tick and the snapshot as hex, so only one plain string crosses back into JavaScript. The source is written into the code as a JSON string, which is also a Python string literal.
 * @param request - The model, the seed and the ticks.
 * @returns The code.
 */
function runCode(request: PythonRunRequest): string {
  return `
import importlib, os, sys
os.makedirs(${JSON.stringify(HOME)}, exist_ok=True)
with open(${JSON.stringify(MODEL_FILE)}, "w", encoding="utf-8") as model:
    model.write(${JSON.stringify(request.source)})
if ${JSON.stringify(HOME)} not in sys.path:
    sys.path.insert(0, ${JSON.stringify(HOME)})
sys.modules.pop(${JSON.stringify(MODULE)}, None)
_motes_world = importlib.import_module(${JSON.stringify(MODULE)}).build(${String(request.seed)})
_motes_world.run(${String(request.ticks)})
f"{_motes_world.tick} {_motes_world.serialise().hex()}"
`;
}

const HEX_BASE = 16;
const HEX_PAIR = /../gu;

function bytesOfHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(HEX_PAIR) ?? [], (pair) => Number.parseInt(pair, HEX_BASE));
}

/**
 * Installs the motes engine into a Pyodide and returns a runner of models on it.
 * @param pyodide - A loaded Pyodide.
 * @param wheel - The URL or path of the motes wheel built for Pyodide; its file name must be the wheel's own, which Pyodide reads the package from.
 * @returns The runtime.
 */
export async function createPythonRuntime(
  pyodide: PyodideAPI,
  wheel: string,
): Promise<PythonRuntime> {
  await pyodide.loadPackage(wheel);
  const load = createPythonPrograms(pyodide);

  return {
    describe: (source) => {
      try {
        return { definition: definitionOf(load(source)), type: "described" };
      } catch (error) {
        return { message: error instanceof Error ? error.message : String(error), type: "failed" };
      }
    },
    run: (request) => {
      let result: unknown;
      try {
        result = pyodide.runPython(runCode(request));
      } catch (error) {
        return failureOf(error);
      }
      if (typeof result !== "string") {
        throw new TypeError("the model run gave no result");
      }
      const [tick = "", hex = ""] = result.split(" ");

      return { snapshot: bytesOfHex(hex), tick: Number(tick), type: "ran" };
    },
  };
}
