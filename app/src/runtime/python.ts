import type { PyodideAPI } from "pyodide";

/** A model to run: its Python source, which defines `build(seed)` returning a `motes.World`, the seed and how many ticks to run. */
export interface PythonRunRequest {
  readonly source: string;
  readonly seed: number;
  readonly ticks: number;
}

/** What a run gives: the world's tick and snapshot, or the Python exception it raised with the line of the model it points at. */
export type PythonRunResult =
  | { readonly type: "failed"; readonly message: string; readonly line: number | undefined }
  | { readonly type: "ran"; readonly tick: number; readonly snapshot: Uint8Array };

/** Runs Python models on the motes engine inside one Pyodide. */
export interface PythonRuntime {
  /**
   * Runs a model afresh: its module is imported anew, so an edited source takes effect.
   * @param request - The model, the seed and the ticks.
   * @returns The result.
   */
  readonly run: (request: PythonRunRequest) => PythonRunResult;
}

/** The module name a model is imported as, from Pyodide's home directory. */
const MODULE = "motes_model";
const HOME = "/home/pyodide";
const MODEL_FILE = `${HOME}/${MODULE}.py`;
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

const MODEL_LINE = new RegExp(`File "${MODEL_FILE}", line (\\d+)`, "gu");
const HEX_BASE = 16;
const HEX_PAIR = /../gu;

function bytesOfHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(HEX_PAIR) ?? [], (pair) => Number.parseInt(pair, HEX_BASE));
}

/**
 * Reads the exception a run raised: the traceback's last line, and the line of the model its innermost frame in the model points at.
 * @param error - What `runPython` threw.
 * @returns The failure.
 */
function failureOf(error: unknown): Extract<PythonRunResult, { type: "failed" }> {
  const text = error instanceof Error ? error.message : String(error);
  const lines = text.trimEnd().split("\n");
  const last = [...text.matchAll(MODEL_LINE)].at(-1)?.[1];

  return {
    line: last === undefined ? undefined : Number(last),
    message: lines.at(-1) ?? text,
    type: "failed",
  };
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

  return {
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
