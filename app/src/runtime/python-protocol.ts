import type { PythonRunRequest, PythonRunResult } from "./python.ts";

/** A request to the Python worker: a run, numbered so its answer can be matched. */
export interface PythonRequest extends PythonRunRequest {
  readonly id: number;
}

/** The worker's answer to a request. */
export interface PythonResponse {
  readonly id: number;
  readonly result: PythonRunResult;
}

/**
 * Whether a message is a request to the Python worker.
 * @param value - The message.
 * @returns Whether it has a number id, a source, a seed and ticks.
 */
export function isPythonRequest(value: unknown): value is PythonRequest {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "number" &&
    "source" in value &&
    typeof value.source === "string" &&
    "seed" in value &&
    typeof value.seed === "number" &&
    "ticks" in value &&
    typeof value.ticks === "number"
  );
}

/**
 * Whether a message is an answer of the Python worker.
 * @param value - The message.
 * @returns Whether it has a number id and a result.
 */
export function isPythonResponse(value: unknown): value is PythonResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "number" &&
    "result" in value &&
    typeof value.result === "object" &&
    value.result !== null
  );
}
