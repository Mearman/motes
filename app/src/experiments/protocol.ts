import type { EvaluationRecord, RunRequest, SearchOptions } from "@mearman/motes-wasm";

/** A run sent to an experiment worker, with the search it belongs to and a number to match the answer by. */
export interface EvaluateMessage {
  readonly id: number;
  readonly options: SearchOptions;
  readonly run: RunRequest;
}

/** A worker's answer: the record of the run, or why it failed. */
export type EvaluatedMessage =
  | { readonly id: number; readonly kind: "record"; readonly record: EvaluationRecord }
  | { readonly id: number; readonly kind: "error"; readonly message: string };
