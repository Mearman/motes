import type { DescribeResult } from "./describe-protocol.ts";
import type { PythonRunRequest, PythonRunResult } from "./python.ts";

/** A request to the Python worker, numbered so its answer can be matched: to run a model, or to read the definition of one written with the model API. */
export type PythonRequest =
  | (PythonRunRequest & { readonly id: number; readonly type: "run" })
  | { readonly id: number; readonly source: string; readonly type: "describe" };

/** The worker's answer to a request: a run's to a run, a description's to a description, or a failure to either. */
export interface PythonResponse {
  readonly id: number;
  readonly result: DescribeResult | PythonRunResult;
}

/**
 * Whether a message is a request to the Python worker.
 * @param value - The message.
 * @returns Whether it has a number id and a source, and for a run a seed and ticks.
 */
export function isPythonRequest(value: unknown): value is PythonRequest {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "number" &&
    "source" in value &&
    typeof value.source === "string" &&
    "type" in value &&
    (value.type === "describe" ||
      (value.type === "run" &&
        "seed" in value &&
        typeof value.seed === "number" &&
        "ticks" in value &&
        typeof value.ticks === "number"))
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
