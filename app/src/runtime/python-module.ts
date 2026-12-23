/** The module name a model is imported as, from Pyodide's home directory. */
export const MODULE = "motes_model";
/** The directory a model is imported from. */
export const HOME = "/home/pyodide";
/** The file a model's code is of in its tracebacks. */
export const MODEL_FILE = `${HOME}/${MODULE}.py`;

const MODEL_LINE = new RegExp(`File "${MODEL_FILE}", line (\\d+)`, "gu");

/** An exception a model raised: its message and the line of the model it points at, or undefined when no frame of it is in the model. */
interface PythonFailure {
  readonly type: "failed";
  readonly message: string;
  readonly line: number | undefined;
}

/**
 * Reads the exception a run raised: the traceback's last line, and the line of the model its innermost frame in the model points at.
 * @param error - What `runPython` threw.
 * @returns The failure.
 */
export function failureOf(error: unknown): PythonFailure {
  const text = error instanceof Error ? error.message : String(error);
  const lines = text.trimEnd().split("\n");
  const last = [...text.matchAll(MODEL_LINE)].at(-1)?.[1];

  return {
    line: last === undefined ? undefined : Number(last),
    message: lines.at(-1) ?? text,
    type: "failed",
  };
}
