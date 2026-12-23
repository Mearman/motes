import type { ModelDefinition } from "@mearman/motes-wasm";

/** A request to the describing worker: a program, numbered so its answer can be matched. */
export interface DescribeRequest {
  readonly id: number;
  readonly source: string;
}

/** What describing a program gives: its definition, or why it did not load or build, with the line at fault where the message does not name it. */
export type DescribeResult =
  | { readonly type: "described"; readonly definition: ModelDefinition }
  | { readonly type: "failed"; readonly message: string; readonly line?: number | undefined };

/** The describing worker's answer to a request. */
export interface DescribeResponse {
  readonly id: number;
  readonly result: DescribeResult;
}

/**
 * Whether a message is a request to the describing worker.
 * @param value - The message.
 * @returns Whether it has a number id and a source.
 */
export function isDescribeRequest(value: unknown): value is DescribeRequest {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "number" &&
    "source" in value &&
    typeof value.source === "string"
  );
}

/**
 * Whether a message is an answer of the describing worker.
 * @param value - The message.
 * @returns Whether it has a number id and a result.
 */
export function isDescribeResponse(value: unknown): value is DescribeResponse {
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
