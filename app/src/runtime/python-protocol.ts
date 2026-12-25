import type { DescribeResult } from "./describe-protocol.ts";
import type {
  PythonDigestRequest,
  PythonDigestResult,
  PythonRunRequest,
  PythonRunResult,
} from "./python.ts";

/** A request to the Python worker, numbered so its answer can be matched: to run a model, to read the definition of one written with the model API, or to give the digest of its world at a tick. */
export type PythonRequest =
  | (PythonDigestRequest & { readonly id: number; readonly type: "digest" })
  | (PythonRunRequest & { readonly id: number; readonly type: "run" })
  | { readonly id: number; readonly source: string; readonly type: "describe" };

/** The worker's answer to a request: a run's to a run, a description's to a description, a digest's to a digest, or a failure to any. */
export interface PythonResponse {
  readonly id: number;
  readonly result: DescribeResult | PythonDigestResult | PythonRunResult;
}

/**
 * Whether a message is a request to the Python worker.
 * @param value - The message.
 * @returns Whether it has a number id and a source, and for a run a seed and ticks, for a digest a seed, values and a tick.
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
      (value.type === "digest" &&
        "seed" in value &&
        typeof value.seed === "number" &&
        "tick" in value &&
        typeof value.tick === "number" &&
        "values" in value &&
        typeof value.values === "object" &&
        value.values !== null) ||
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
